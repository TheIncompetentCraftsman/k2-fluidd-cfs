# K2 Plus Fluidd Extras — Standalone Moonraker Component
#
# Provides lightweight, read-mostly endpoints for K2 Plus Fluidd enhancements:
#   - GET    /server/k2/disk        -> Live /mnt/UDISK storage usage
#   - GET    /server/k2/timelapses  -> List Creality K2 recorded timelapse videos
#   - DELETE /server/k2/timelapses?filename=<name> -> Delete a timelapse video
#
# Completely standalone (does not patch stock Moonraker files) and safe to remove.

from __future__ import annotations

import logging
import os
from typing import TYPE_CHECKING, Any, Dict, List

if TYPE_CHECKING:
    from confighelper import ConfigHelper
    from websockets import WebRequest

ALLOWED_VIDEO_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".avi")
THUMB_EXTS = (".jpg", ".jpeg", ".png", ".webp")


class K2Extras:
    def __init__(self, config: ConfigHelper) -> None:
        self.server = config.get_server()
        self.timelapse_dir: str = config.get(
            "timelapse_dir", "/mnt/UDISK/creality/userdata/delay_image/video"
        )
        self.disk_path: str = config.get("disk_path", "/mnt/UDISK")
        self.public_url_prefix: str = config.get(
            "timelapse_url_prefix", "/timelapses"
        ).rstrip("/")

        self.server.register_endpoint(
            "/server/k2/disk", ["GET"], self._handle_disk
        )
        self.server.register_endpoint(
            "/server/k2/timelapses", ["GET", "DELETE"], self._handle_timelapses
        )
        logging.info(
            "k2_extras loaded (timelapse_dir=%s, disk_path=%s)",
            self.timelapse_dir,
            self.disk_path,
        )

    def _stat_path(self, path: str) -> Dict[str, Any]:
        target = path if os.path.exists(path) else "/"
        st = os.statvfs(target)
        total = int(st.f_frsize * st.f_blocks)
        free = int(st.f_frsize * st.f_bavail)
        used = max(0, total - free)
        pct = round((used / total) * 100.0, 1) if total > 0 else 0.0
        return {
            "path": target,
            "total": total,
            "used": used,
            "free": free,
            "percent": pct,
        }

    async def _handle_disk(self, web_request: WebRequest) -> Dict[str, Any]:
        try:
            return {"disk": self._stat_path(self.disk_path)}
        except Exception as err:
            raise self.server.error(f"Failed to read disk usage: {err}", 500)

    def _list_timelapses(self) -> List[Dict[str, Any]]:
        if not os.path.isdir(self.timelapse_dir):
            return []
        try:
            entries = os.listdir(self.timelapse_dir)
        except OSError:
            return []

        entry_set = set(entries)
        videos: List[Dict[str, Any]] = []
        for name in entries:
            lower = name.lower()
            if not lower.endswith(ALLOWED_VIDEO_EXTS):
                continue
            full_path = os.path.join(self.timelapse_dir, name)
            if not os.path.isfile(full_path):
                continue
            try:
                stat = os.stat(full_path)
            except OSError:
                continue

            stem = os.path.splitext(name)[0]
            thumb_name = None
            for ext in THUMB_EXTS:
                if stem + ext in entry_set:
                    thumb_name = stem + ext
                    break

            videos.append(
                {
                    "filename": name,
                    "size": int(stat.st_size),
                    "modified": float(stat.st_mtime),
                    "url": f"{self.public_url_prefix}/{name}",
                    "thumbnail": (
                        f"{self.public_url_prefix}/{thumb_name}"
                        if thumb_name
                        else None
                    ),
                }
            )

        videos.sort(key=lambda item: item["modified"], reverse=True)
        return videos

    async def _handle_timelapses(self, web_request: WebRequest) -> Dict[str, Any]:
        action = web_request.get_action()
        if action == "GET":
            return {
                "directory": self.timelapse_dir,
                "exists": os.path.isdir(self.timelapse_dir),
                "timelapses": self._list_timelapses(),
            }

        if action == "DELETE":
            filename = web_request.get_str("filename", "").strip()
            if (
                not filename
                or os.path.basename(filename) != filename
                or "/" in filename
                or "\\" in filename
                or not filename.lower().endswith(ALLOWED_VIDEO_EXTS)
            ):
                raise self.server.error("Invalid timelapse filename", 400)

            full_path = os.path.join(self.timelapse_dir, filename)
            if not os.path.isfile(full_path):
                raise self.server.error(f"Timelapse '{filename}' not found", 404)

            try:
                os.remove(full_path)
            except OSError as err:
                raise self.server.error(f"Failed to delete '{filename}': {err}", 500)

            # Best-effort cleanup of matching sidecar thumbnail
            stem = os.path.splitext(filename)[0]
            for ext in THUMB_EXTS:
                thumb_path = os.path.join(self.timelapse_dir, stem + ext)
                if os.path.isfile(thumb_path):
                    try:
                        os.remove(thumb_path)
                    except OSError:
                        pass

            return {"deleted": filename}

        raise self.server.error(f"Unsupported action: {action}", 405)


def load_component(config: ConfigHelper) -> K2Extras:
    return K2Extras(config)

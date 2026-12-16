# K2 Plus Fluidd Extras — Standalone Moonraker Component
#
# Provides lightweight, on-demand endpoints for K2 Plus Fluidd enhancements:
#   - GET    /server/k2/disk        -> Live /mnt/UDISK storage usage
#   - GET    /server/k2/timelapses  -> List Creality K2 recorded timelapse videos
#   - DELETE /server/k2/timelapses?filename=<name> -> Delete a timelapse video
#   - POST   /server/k2/metascan?filename=<path>   -> Re-parse single G-code metadata
#
# Completely standalone (does not patch stock Moonraker files), no startup
# background loops or event hooks, and safe to remove.

from __future__ import annotations

import asyncio
import inspect
import logging
import os
import time
from typing import TYPE_CHECKING, Any, Dict, List, Optional

if TYPE_CHECKING:
    from confighelper import ConfigHelper
    from websockets import WebRequest

ALLOWED_VIDEO_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".avi")
THUMB_EXTS = (".jpg", ".jpeg", ".png", ".webp")
GCODE_EXTS = (".gcode", ".gco", ".g")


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
        self.server.register_endpoint(
            "/server/k2/metascan", ["POST"], self._handle_metascan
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

    def _get_gcodes_dir(self, fm: Any) -> Optional[str]:
        if fm is not None:
            if hasattr(fm, "get_registered_path"):
                try:
                    p = fm.get_registered_path("gcodes")
                    if p and os.path.isdir(p):
                        return p
                except Exception:
                    pass
            file_paths = getattr(fm, "file_paths", None)
            if isinstance(file_paths, dict):
                p = file_paths.get("gcodes")
                if p and os.path.isdir(p):
                    return p
        for candidate in (
            "/mnt/UDISK/printer_data/gcodes",
            "/usr/data/printer_data/gcodes",
        ):
            if os.path.isdir(candidate):
                return candidate
        return None

    def _get_cached_meta(self, gmeta: Any, filename: str) -> Optional[Dict[str, Any]]:
        if gmeta is None:
            return None
        if hasattr(gmeta, "get"):
            try:
                val = gmeta.get(filename, None)
                if isinstance(val, dict):
                    return val
            except Exception:
                pass
        meta_dict = getattr(gmeta, "metadata", None)
        if isinstance(meta_dict, dict):
            val = meta_dict.get(filename)
            if isinstance(val, dict):
                return val
        return None

    async def _handle_metascan(self, web_request: WebRequest) -> Dict[str, Any]:
        """Re-parse metadata for one G-code file using Moonraker's own metadata.py subprocess."""
        raw_name = web_request.get_str("filename", "").strip()
        filename = raw_name.lstrip("/")
        if (
            not filename
            or "\\" in filename
            or not filename.lower().endswith(GCODE_EXTS)
        ):
            raise self.server.error("Invalid G-code filename", 400)
        parts = filename.split("/")
        if any(p in ("", ".", "..") for p in parts):
            raise self.server.error("Invalid G-code path", 400)

        try:
            fm = self.server.lookup_component("file_manager")
        except Exception as err:
            raise self.server.error(f"file_manager unavailable: {err}", 500)

        gcodes_dir = self._get_gcodes_dir(fm)
        if not gcodes_dir:
            raise self.server.error("gcodes directory not found", 500)

        gcodes_real = os.path.realpath(gcodes_dir)
        full_path = os.path.realpath(os.path.join(gcodes_real, *parts))
        if not full_path.startswith(gcodes_real + os.sep) or not os.path.isfile(full_path):
            raise self.server.error(f"G-code file '{filename}' not found", 404)

        gmeta = getattr(fm, "gcode_metadata", None)
        if gmeta is None or not hasattr(gmeta, "parse_metadata"):
            raise self.server.error("Moonraker metadata parser unavailable", 500)

        path_info: Optional[Dict[str, Any]] = None
        if hasattr(fm, "get_path_info"):
            try:
                path_info = fm.get_path_info(full_path, "gcodes")
            except TypeError:
                try:
                    path_info = fm.get_path_info(full_path)
                except Exception:
                    path_info = None
            except Exception:
                path_info = None
        if not isinstance(path_info, dict):
            try:
                st = os.stat(full_path)
            except OSError as err:
                raise self.server.error(f"Cannot stat '{filename}': {err}", 500)
            path_info = {
                "modified": float(st.st_mtime),
                "size": int(st.st_size),
                "permissions": "rw",
            }

        try:
            if hasattr(gmeta, "remove_file_metadata"):
                rm_ret = gmeta.remove_file_metadata(filename)
                if inspect.isawaitable(rm_ret):
                    await asyncio.wait_for(rm_ret, timeout=5.0)

            sig = inspect.signature(gmeta.parse_metadata)
            if "force" in sig.parameters:
                parse_ret = gmeta.parse_metadata(filename, path_info, force=True)
            else:
                parse_ret = gmeta.parse_metadata(filename, path_info)

            if inspect.isawaitable(parse_ret):
                await asyncio.wait_for(parse_ret, timeout=30.0)
            else:
                deadline = time.monotonic() + 25.0
                while time.monotonic() < deadline:
                    cur = self._get_cached_meta(gmeta, filename)
                    if cur:
                        break
                    await asyncio.sleep(0.2)
        except asyncio.TimeoutError:
            raise self.server.error(f"Metadata scan timed out for '{filename}'", 504)
        except Exception as err:
            logging.warning("k2_extras: metascan failed for %s: %s", filename, err)
            raise self.server.error(f"Metadata scan failed for '{filename}': {err}", 500)

        meta = self._get_cached_meta(gmeta, filename) or {}
        result = dict(meta)
        result.setdefault("filename", filename)
        return result


def load_component(config: ConfigHelper) -> K2Extras:
    return K2Extras(config)

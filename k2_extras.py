# K2 Series (K2 / K2 Pro / K2 Plus) Fluidd Extras — Standalone Moonraker Component
#
# Provides lightweight, on-demand endpoints for K2 series Fluidd enhancements:
#   - GET    /server/k2/disk                 -> Live /mnt/UDISK storage usage
#   - GET    /server/k2/timelapses           -> List Creality K2 recorded timelapse videos
#   - DELETE /server/k2/timelapses?filename=<name> -> Delete a timelapse video
#   - POST   /server/k2/metascan?filename=<path>   -> Re-parse single G-code metadata
#   - GET    /server/k2/nozzle-cam/status    -> Nozzle camera power/ready status
#   - POST   /server/k2/nozzle-cam/power     -> Power on/off nozzle camera (with auto-off)
#   - GET    /server/k2/nozzle-cam/snapshot  -> Capture 1600x1200 JPEG via ai_capture
#
# Completely standalone (does not patch stock Moonraker files), no startup
# background loops or event hooks, and safe to remove.

from __future__ import annotations

import asyncio
import base64
import glob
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
        self.nozzle_capture_bin: str = config.get(
            "nozzle_capture_bin", "/usr/bin/ai_capture"
        )
        self.nozzle_snapshot_dir: str = config.get(
            "nozzle_snapshot_dir",
            "/mnt/UDISK/ai_image/flowdetect_img",
        )
        self.nozzle_idle_timeout: float = float(
            config.getfloat("nozzle_idle_timeout", 45.0, minval=10.0)
        )
        self._nozzle_lock = asyncio.Lock()
        self._nozzle_managed: bool = False
        self._nozzle_supported: Optional[bool] = None
        self._nozzle_last_activity: float = 0.0
        self._nozzle_watchdog_task: Optional[asyncio.Task] = None

        self.server.register_endpoint(
            "/server/k2/disk", ["GET"], self._handle_disk
        )
        self.server.register_endpoint(
            "/server/k2/timelapses", ["GET", "DELETE"], self._handle_timelapses
        )
        self.server.register_endpoint(
            "/server/k2/metascan", ["POST"], self._handle_metascan
        )
        self.server.register_endpoint(
            "/server/k2/nozzle-cam/status", ["GET"], self._handle_nozzle_status
        )
        self.server.register_endpoint(
            "/server/k2/nozzle-cam/power", ["POST"], self._handle_nozzle_power
        )
        self.server.register_endpoint(
            "/server/k2/nozzle-cam/snapshot", ["GET"], self._handle_nozzle_snapshot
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

    # ------------------------------------------------------------------
    # Nozzle Camera (Creality K2 Pro / K2 Plus USB sub-camera + ai_capture)
    # ------------------------------------------------------------------
    def _find_nozzle_device(self) -> Optional[str]:
        matches = sorted(glob.glob("/dev/v4l/by-id/sub-video*"))
        for path in matches:
            if os.path.exists(path):
                return path
        return None

    def _pid_file_alive(self, pid_path: str) -> bool:
        try:
            with open(pid_path, "r", encoding="utf-8") as f:
                raw = f.read().strip()
            pid = int(raw)
            return pid > 1 and os.path.isdir(f"/proc/{pid}")
        except Exception:
            return False

    def _is_nozzle_service_alive(self, device: Optional[str]) -> bool:
        # sub_ai_image.pid is written by cam_sub_app once V4L2 + shm are ready
        if self._pid_file_alive("/var/run/sub_ai_image.pid"):
            return True
        if device:
            base = os.path.basename(device)
            if self._pid_file_alive(f"/var/run/{base}.pid"):
                return True
        return False

    def _nozzle_status_dict(self) -> Dict[str, Any]:
        dev = self._find_nozzle_device()
        powered = dev is not None
        ready = powered and self._is_nozzle_service_alive(dev)
        if not powered and self._nozzle_managed:
            self._nozzle_managed = False
            self._cancel_nozzle_watchdog()
        return {
            "available": (self._nozzle_supported is not False)
            and os.path.isfile(self.nozzle_capture_bin),
            "device": dev,
            "powered": powered,
            "ready": ready,
            "managed": self._nozzle_managed,
            "idle_timeout": int(self.nozzle_idle_timeout),
        }

    def _cancel_nozzle_watchdog(self) -> None:
        task = self._nozzle_watchdog_task
        self._nozzle_watchdog_task = None
        if task is not None and not task.done():
            task.cancel()

    def _arm_nozzle_watchdog(self) -> None:
        self._nozzle_last_activity = time.monotonic()
        if self._nozzle_watchdog_task is None or self._nozzle_watchdog_task.done():
            self._nozzle_watchdog_task = asyncio.create_task(
                self._nozzle_idle_watchdog()
            )

    async def _run_klipper_gcode(self, script: str) -> None:
        try:
            klippy_apis = self.server.lookup_component("klippy_apis")
        except Exception as err:
            raise self.server.error(f"klippy_apis unavailable: {err}", 503)
        try:
            await asyncio.wait_for(klippy_apis.run_gcode(script), timeout=10.0)
        except asyncio.TimeoutError:
            raise self.server.error(f"G-code '{script}' timed out", 504)
        except Exception as err:
            raise self.server.error(f"G-code '{script}' failed: {err}", 500)

    async def _nozzle_idle_watchdog(self) -> None:
        try:
            while self._nozzle_managed:
                elapsed = time.monotonic() - self._nozzle_last_activity
                remaining = self.nozzle_idle_timeout - elapsed
                if remaining > 0.25:
                    await asyncio.sleep(min(remaining, 5.0))
                    continue
                async with self._nozzle_lock:
                    if not self._nozzle_managed:
                        break
                    if time.monotonic() - self._nozzle_last_activity < self.nozzle_idle_timeout:
                        continue
                    self._nozzle_managed = False
                    if self._find_nozzle_device() is not None:
                        logging.info(
                            "k2_extras: nozzle camera idle timeout reached; powering off"
                        )
                        try:
                            await self._run_klipper_gcode("load_ai_nozzle_cam_power_off")
                        except Exception as err:
                            logging.warning(
                                "k2_extras: nozzle idle power-off failed: %s", err
                            )
                break
        except asyncio.CancelledError:
            pass
        finally:
            if self._nozzle_watchdog_task is asyncio.current_task():
                self._nozzle_watchdog_task = None

    async def _ensure_nozzle_powered_on(self) -> Dict[str, Any]:
        if self._nozzle_supported is False or not os.path.isfile(self.nozzle_capture_bin):
            raise self.server.error(
                "Nozzle camera is not available on this printer", 404
            )
        dev = self._find_nozzle_device()
        if dev is None:
            try:
                await self._run_klipper_gcode("load_ai_nozzle_cam_power_on")
            except Exception as err:
                if "unknown command" in str(err).lower():
                    self._nozzle_supported = False
                    raise self.server.error(
                        "Nozzle camera is not supported on this printer model", 404
                    )
                raise
            self._nozzle_supported = True
            self._nozzle_managed = True
            self._arm_nozzle_watchdog()
        elif self._nozzle_managed:
            self._arm_nozzle_watchdog()

        deadline = time.monotonic() + 8.0
        while time.monotonic() < deadline:
            dev_now = self._find_nozzle_device()
            if dev_now is not None and self._pid_file_alive("/var/run/sub_ai_image.pid"):
                return self._nozzle_status_dict()
            await asyncio.sleep(0.25)

        return self._nozzle_status_dict()

    async def _power_off_nozzle(self, only_if_managed: bool = False) -> Dict[str, Any]:
        if only_if_managed and not self._nozzle_managed:
            return self._nozzle_status_dict()
        self._nozzle_managed = False
        self._cancel_nozzle_watchdog()
        if self._find_nozzle_device() is not None:
            await self._run_klipper_gcode("load_ai_nozzle_cam_power_off")
            deadline = time.monotonic() + 2.5
            while time.monotonic() < deadline:
                if self._find_nozzle_device() is None:
                    break
                await asyncio.sleep(0.2)
        return self._nozzle_status_dict()

    async def _handle_nozzle_status(self, web_request: WebRequest) -> Dict[str, Any]:
        return self._nozzle_status_dict()

    async def _handle_nozzle_power(self, web_request: WebRequest) -> Dict[str, Any]:
        raw_state = web_request.get_str("state", "").strip().lower()
        only_if_managed = web_request.get_str("only_if_managed", "0").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        if raw_state not in ("on", "off"):
            raise self.server.error("Parameter 'state' must be 'on' or 'off'", 400)
        async with self._nozzle_lock:
            if raw_state == "on":
                return await self._ensure_nozzle_powered_on()
            return await self._power_off_nozzle(only_if_managed=only_if_managed)

    async def _handle_nozzle_snapshot(self, web_request: WebRequest) -> Dict[str, Any]:
        if not os.path.isfile(self.nozzle_capture_bin):
            raise self.server.error("Nozzle capture tool (/usr/bin/ai_capture) not found", 404)

        auto_power = web_request.get_str("auto_power", "0").strip().lower() in (
            "1",
            "true",
            "yes",
        )

        async with self._nozzle_lock:
            status = self._nozzle_status_dict()
            if not status["ready"]:
                if auto_power:
                    status = await self._ensure_nozzle_powered_on()
                if not status["ready"]:
                    raise self.server.error(
                        "Nozzle camera is powered off or still initializing", 409
                    )

            if self._nozzle_managed:
                self._arm_nozzle_watchdog()

            before_files: Dict[str, float] = {}
            if os.path.isdir(self.nozzle_snapshot_dir):
                try:
                    for name in os.listdir(self.nozzle_snapshot_dir):
                        if name.lower().endswith(".jpg"):
                            p = os.path.join(self.nozzle_snapshot_dir, name)
                            try:
                                before_files[name] = os.stat(p).st_mtime
                            except OSError:
                                pass
                except OSError:
                    pass

            timed_out = False
            try:
                proc = await asyncio.create_subprocess_exec(
                    self.nozzle_capture_bin,
                    "1",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                try:
                    await asyncio.wait_for(proc.communicate(), timeout=6.0)
                except asyncio.TimeoutError:
                    timed_out = True
                    try:
                        proc.kill()
                    except Exception:
                        pass
            except Exception as err:
                raise self.server.error(f"Failed to run ai_capture: {err}", 500)

            if timed_out:
                raise self.server.error("Nozzle camera capture timed out", 504)

            target_path: Optional[str] = None
            target_mtime: float = -1.0
            is_new_file = False
            if os.path.isdir(self.nozzle_snapshot_dir):
                try:
                    for name in os.listdir(self.nozzle_snapshot_dir):
                        if not name.lower().endswith(".jpg"):
                            continue
                        p = os.path.join(self.nozzle_snapshot_dir, name)
                        try:
                            mt = os.stat(p).st_mtime
                        except OSError:
                            continue
                        prev_mt = before_files.get(name)
                        if prev_mt is None or mt > prev_mt:
                            if not is_new_file or mt >= target_mtime:
                                target_path = p
                                target_mtime = mt
                                is_new_file = True
                        elif not is_new_file and mt >= target_mtime:
                            target_path = p
                            target_mtime = mt
                except OSError:
                    pass

            if not target_path or not os.path.isfile(target_path):
                raise self.server.error("Nozzle camera snapshot not produced", 502)

            try:
                st = os.stat(target_path)
                with open(target_path, "rb") as f:
                    jpg_bytes = f.read()
            except OSError as err:
                raise self.server.error(f"Failed to read nozzle snapshot: {err}", 500)
            finally:
                if is_new_file:
                    try:
                        os.remove(target_path)
                    except OSError:
                        pass

            if len(jpg_bytes) < 64 or not jpg_bytes.startswith(b"\xff\xd8"):
                raise self.server.error("Invalid JPEG returned by nozzle camera", 502)

            b64 = base64.b64encode(jpg_bytes).decode("ascii")
            return {
                "image": f"data:image/jpeg;base64,{b64}",
                "size": len(jpg_bytes),
                "timestamp": float(st.st_mtime),
                "device": status["device"],
                "managed": self._nozzle_managed,
            }

    async def close(self) -> None:
        self._cancel_nozzle_watchdog()
        if self._nozzle_managed:
            self._nozzle_managed = False
            try:
                await self._run_klipper_gcode("load_ai_nozzle_cam_power_off")
            except Exception:
                pass


def load_component(config: ConfigHelper) -> K2Extras:
    return K2Extras(config)

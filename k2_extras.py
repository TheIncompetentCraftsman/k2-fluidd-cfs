# K2 Plus Fluidd Extras — Standalone Moonraker Component
#
# Provides lightweight endpoints and helpers for K2 Plus Fluidd enhancements:
#   - GET    /server/k2/disk               -> Live /mnt/UDISK storage usage
#   - GET    /server/k2/timelapses         -> List Creality K2 recorded timelapse videos
#   - DELETE /server/k2/timelapses?filename=<name> -> Delete a timelapse video
#   - GET    /server/k2/thumbnails         -> G-code thumbnail coverage summary
#   - POST   /server/k2/thumbnails/rescan  -> Rescan G-code files missing thumbnails
#
# Also performs a lightweight background scan on Moonraker startup and watches
# for newly uploaded G-code files (e.g. from Creality Print / Creality Slicer)
# so thumbnails appear automatically in Fluidd even after partial-write races
# or previously cached thumbnail-less metadata.
#
# Completely standalone (does not patch stock Moonraker files) and safe to remove.

from __future__ import annotations

import asyncio
import base64
import inspect
import logging
import os
import re
import struct
import time
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

if TYPE_CHECKING:
    from confighelper import ConfigHelper
    from websockets import WebRequest

ALLOWED_VIDEO_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".avi")
THUMB_EXTS = (".jpg", ".jpeg", ".png", ".webp")
GCODE_EXTS = (".gcode", ".gco", ".g")

THUMB_QUICK_MARKER_RE = re.compile(
    rb";\s*(?:thumbnail(?:_[A-Za-z0-9]+)?|png|jpg|jpeg)\s+begin\b",
    re.IGNORECASE,
)

THUMB_BLOCK_PATTERNS = (
    re.compile(
        r";\s*(thumbnail(?:_[A-Za-z0-9]+)?)\s+begin\s+(\d+)\s*[xX*]\s*(\d+)\s+(\d+)[^\r\n]*\r?\n(.*?);\s*\1\s+end",
        re.DOTALL | re.IGNORECASE,
    ),
    re.compile(
        r";\s*(png|jpg|jpeg)\s+begin\s+(\d+)\s*[*xX]\s*(\d+)\s+(\d+)[^\r\n]*\r?\n(.*?);\s*\1\s+end",
        re.DOTALL | re.IGNORECASE,
    ),
)


def extract_thumbnails_from_gcode(gcode_path: str) -> List[Dict[str, Any]]:
    """Extract embedded PNG/JPEG/QOI thumbnails from a G-code file into .thumbs/."""
    if not gcode_path or not os.path.isfile(gcode_path):
        return []

    try:
        file_size = os.path.getsize(gcode_path)
        with open(gcode_path, "r", encoding="utf-8", errors="ignore") as f:
            head = f.read(2 * 1024 * 1024)
            tail = ""
            if file_size > 2 * 1024 * 1024:
                f.seek(max(0, file_size - 512 * 1024))
                tail = f.read(512 * 1024)
    except OSError:
        return []

    matches: List[re.Match[str]] = []
    for chunk in (head, tail):
        if not chunk:
            continue
        for pat in THUMB_BLOCK_PATTERNS:
            matches.extend(pat.finditer(chunk))
        if matches:
            break

    if not matches:
        return []

    gcode_dir = os.path.dirname(gcode_path)
    thumb_dir = os.path.join(gcode_dir, ".thumbs")
    try:
        os.makedirs(thumb_dir, exist_ok=True)
    except OSError:
        return []

    stem = os.path.splitext(os.path.basename(gcode_path))[0]
    results: List[Dict[str, Any]] = []
    seen = set()

    for m in matches:
        tag = (m.group(1) or "").lower()
        try:
            w = int(m.group(2))
            h = int(m.group(3))
        except (TypeError, ValueError):
            continue

        body = m.group(5) or ""
        b64_parts: List[str] = []
        for line in body.splitlines():
            s = line.strip()
            if s.startswith(";"):
                s = s[1:].strip()
            if s:
                b64_parts.append(s)
        b64_str = "".join(b64_parts)
        if not b64_str:
            continue

        pad = len(b64_str) % 4
        if pad:
            b64_str += "=" * (4 - pad)
        try:
            img = base64.b64decode(b64_str, validate=False)
        except Exception:
            continue
        if len(img) < 16:
            continue

        ext: Optional[str] = None
        if img.startswith(b"\x89PNG\r\n\x1a\n"):
            ext = "png"
            if len(img) >= 24 and img[12:16] == b"IHDR":
                try:
                    pw, ph = struct.unpack(">II", img[16:24])
                    if pw > 0 and ph > 0:
                        w, h = int(pw), int(ph)
                except Exception:
                    pass
        elif img.startswith(b"\xff\xd8\xff"):
            ext = "jpg"
            try:
                import io
                from PIL import Image

                im = Image.open(io.BytesIO(img))
                w, h = im.size
                buf = io.BytesIO()
                im.save(buf, format="PNG")
                img = buf.getvalue()
                ext = "png"
            except Exception:
                pass
        elif img.startswith(b"qoif") or tag.endswith("_qoi"):
            try:
                import io
                from PIL import Image

                im = Image.open(io.BytesIO(img))
                w, h = im.size
                buf = io.BytesIO()
                im.save(buf, format="PNG")
                img = buf.getvalue()
                ext = "png"
            except Exception:
                continue
        else:
            continue

        key = (w, h, ext)
        if key in seen:
            continue
        seen.add(key)

        thumb_name = f"{stem}-{w}x{h}.{ext}"
        thumb_path = os.path.join(thumb_dir, thumb_name)
        try:
            with open(thumb_path, "wb") as out:
                out.write(img)
            try:
                os.chmod(thumb_path, 0o644)
            except OSError:
                pass
        except OSError:
            continue

        results.append(
            {
                "width": w,
                "height": h,
                "size": len(img),
                "relative_path": f".thumbs/{thumb_name}",
            }
        )

    results.sort(key=lambda item: (item["width"] * item["height"], item["size"]))
    return results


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

        self._thumb_lock = asyncio.Lock()
        self._thumb_scanning = False
        self._last_thumb_scan: Optional[Dict[str, Any]] = None
        self._checked_files: Dict[str, Tuple[int, float]] = {}

        self.server.register_endpoint(
            "/server/k2/disk", ["GET"], self._handle_disk
        )
        self.server.register_endpoint(
            "/server/k2/timelapses", ["GET", "DELETE"], self._handle_timelapses
        )
        self.server.register_endpoint(
            "/server/k2/thumbnails", ["GET"], self._handle_thumbnails_status
        )
        self.server.register_endpoint(
            "/server/k2/thumbnails/rescan",
            ["POST"],
            self._handle_thumbnails_rescan,
        )

        # Watch for newly uploaded files (e.g. Creality Print LAN upload)
        try:
            self.server.register_event_handler(
                "file_manager:filelist_changed", self._on_filelist_changed
            )
        except Exception as err:
            logging.debug("k2_extras: could not hook filelist_changed: %s", err)

        # Schedule a single lightweight startup scan for existing G-codes missing thumbnails
        try:
            el = self.server.get_event_loop()
            if hasattr(el, "delay_callback"):
                el.delay_callback(8.0, self._schedule_startup_thumb_scan)
            elif hasattr(el, "create_task"):
                el.create_task(self._delayed_startup_thumb_scan())
        except Exception as err:
            logging.debug("k2_extras: startup thumb scan not scheduled: %s", err)

        logging.info(
            "k2_extras loaded (timelapse_dir=%s, disk_path=%s)",
            self.timelapse_dir,
            self.disk_path,
        )

    # ------------------------------------------------------------------
    # Disk usage & Timelapses
    # ------------------------------------------------------------------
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

    # ------------------------------------------------------------------
    # G-code Thumbnail Repair & Rescan (Creality Print / Creality Slicer)
    # ------------------------------------------------------------------
    def _get_file_manager(self) -> Any:
        try:
            return self.server.lookup_component("file_manager", None)
        except TypeError:
            try:
                return self.server.lookup_component("file_manager")
            except Exception:
                return None
        except Exception:
            return None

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

    def _list_gcode_files(self, gcodes_dir: str) -> List[Tuple[str, str]]:
        """Return list of (rel_path_posix, full_path) for all G-code files."""
        found: List[Tuple[str, str]] = []
        if not gcodes_dir or not os.path.isdir(gcodes_dir):
            return found
        for root, dirs, files in os.walk(gcodes_dir):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for fname in files:
                if fname.startswith("."):
                    continue
                if not fname.lower().endswith(GCODE_EXTS):
                    continue
                full = os.path.join(root, fname)
                rel = os.path.relpath(full, gcodes_dir).replace(os.sep, "/")
                found.append((rel, full))
        return found

    def _get_cached_meta(self, fm: Any, rel_path: str) -> Optional[Dict[str, Any]]:
        if fm is None:
            return None
        gmeta = getattr(fm, "gcode_metadata", None)
        if gmeta is None:
            return None
        if hasattr(gmeta, "get"):
            try:
                val = gmeta.get(rel_path, None)
                if isinstance(val, dict):
                    return val
            except Exception:
                pass
        meta_dict = getattr(gmeta, "metadata", None)
        if isinstance(meta_dict, dict):
            val = meta_dict.get(rel_path)
            if isinstance(val, dict):
                return val
        return None

    def _has_valid_thumbnails(
        self, full_path: str, meta: Optional[Dict[str, Any]]
    ) -> bool:
        if not isinstance(meta, dict):
            return False
        thumbs = meta.get("thumbnails")
        if not isinstance(thumbs, list) or not thumbs:
            return False
        gcode_dir = os.path.dirname(full_path)
        for t in thumbs:
            if not isinstance(t, dict):
                continue
            rp = t.get("relative_path")
            if isinstance(rp, str) and rp:
                if os.path.isfile(os.path.join(gcode_dir, rp)):
                    return True
        return False

    def _file_has_embedded_thumb(self, full_path: str) -> bool:
        try:
            size = os.path.getsize(full_path)
            with open(full_path, "rb") as f:
                head = f.read(512 * 1024)
                if THUMB_QUICK_MARKER_RE.search(head):
                    return True
                if size > 512 * 1024:
                    more = f.read(1536 * 1024)
                    if THUMB_QUICK_MARKER_RE.search(more):
                        return True
                if size > 2 * 1024 * 1024:
                    f.seek(max(0, size - 512 * 1024))
                    tail = f.read(512 * 1024)
                    if THUMB_QUICK_MARKER_RE.search(tail):
                        return True
        except OSError:
            return False
        return False

    async def _maybe_await(self, val: Any) -> Any:
        if inspect.isawaitable(val):
            return await val
        return val

    async def _reparse_single_file(
        self, fm: Any, rel_path: str, full_path: str
    ) -> bool:
        """Ask Moonraker to re-parse metadata; fall back to direct extraction if needed."""
        if fm is None or not os.path.isfile(full_path):
            return False

        gmeta = getattr(fm, "gcode_metadata", None)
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
                path_info = {
                    "modified": st.st_mtime,
                    "size": st.st_size,
                    "permissions": "rw",
                }
            except OSError:
                return False

        # 1. Preferred: trigger Moonraker's own metadata parser (uses patched metadata.py)
        if gmeta is not None and hasattr(gmeta, "parse_metadata"):
            try:
                if hasattr(gmeta, "remove_file_metadata"):
                    await self._maybe_await(gmeta.remove_file_metadata(rel_path))
                sig = inspect.signature(gmeta.parse_metadata)
                if "force" in sig.parameters:
                    await self._maybe_await(
                        gmeta.parse_metadata(rel_path, path_info, force=True)
                    )
                else:
                    await self._maybe_await(
                        gmeta.parse_metadata(rel_path, path_info)
                    )
            except Exception as err:
                logging.debug(
                    "k2_extras: parse_metadata failed for %s: %s", rel_path, err
                )

        # Check if Moonraker now has valid thumbnails cached
        meta = self._get_cached_meta(fm, rel_path)
        if self._has_valid_thumbnails(full_path, meta):
            return True

        # 2. Fallback: extract directly to .thumbs/ and persist into Moonraker's metadata DB
        thumbs = await asyncio.get_event_loop().run_in_executor(
            None, extract_thumbnails_from_gcode, full_path
        )
        if not thumbs:
            return False

        updated_meta = dict(meta) if isinstance(meta, dict) else {}
        updated_meta.setdefault("size", path_info.get("size", 0))
        updated_meta.setdefault("modified", path_info.get("modified", 0.0))
        updated_meta["thumbnails"] = thumbs

        saved = False
        if gmeta is not None:
            meta_dict = getattr(gmeta, "metadata", None)
            if isinstance(meta_dict, dict):
                meta_dict[rel_path] = updated_meta
                saved = True
            for method_name in ("_insert_file_metadata", "insert_file_metadata"):
                if hasattr(gmeta, method_name):
                    try:
                        await self._maybe_await(
                            getattr(gmeta, method_name)(rel_path, updated_meta)
                        )
                        saved = True
                        break
                    except Exception:
                        pass

        # Persist to Moonraker database so thumbnails survive Moonraker restarts
        try:
            db = self.server.lookup_component("database")
            if db is not None and hasattr(db, "insert_item"):
                await self._maybe_await(
                    db.insert_item("gcode_metadata", rel_path, updated_meta)
                )
                saved = True
        except Exception:
            pass

        if saved:
            try:
                self.server.send_event(
                    "file_manager:filelist_changed",
                    {
                        "action": "modify_file",
                        "item": {
                            "path": rel_path,
                            "root": "gcodes",
                            "size": path_info.get("size", 0),
                            "modified": path_info.get("modified", 0.0),
                        },
                    },
                )
            except Exception:
                pass
        return saved

    async def _rescan_thumbnails(self, force: bool = False) -> Dict[str, Any]:
        async with self._thumb_lock:
            self._thumb_scanning = True
            started = time.time()
            summary: Dict[str, Any] = {
                "total": 0,
                "scanned": 0,
                "updated": 0,
                "skipped": 0,
                "errors": 0,
                "force": bool(force),
                "timestamp": started,
            }
            try:
                fm = self._get_file_manager()
                gcodes_dir = self._get_gcodes_dir(fm)
                if not gcodes_dir:
                    return summary
                files = self._list_gcode_files(gcodes_dir)
                summary["total"] = len(files)

                for rel_path, full_path in files:
                    try:
                        st = os.stat(full_path)
                    except OSError:
                        summary["skipped"] += 1
                        continue
                    sig = (int(st.st_size), float(st.st_mtime))
                    meta = self._get_cached_meta(fm, rel_path)
                    if not force and self._has_valid_thumbnails(full_path, meta):
                        self._checked_files[rel_path] = sig
                        summary["skipped"] += 1
                        continue

                    has_embed = await asyncio.get_event_loop().run_in_executor(
                        None, self._file_has_embedded_thumb, full_path
                    )
                    if not has_embed:
                        self._checked_files[rel_path] = sig
                        summary["skipped"] += 1
                        continue

                    summary["scanned"] += 1
                    try:
                        ok = await self._reparse_single_file(fm, rel_path, full_path)
                        self._checked_files[rel_path] = sig
                        if ok:
                            summary["updated"] += 1
                    except Exception as err:
                        summary["errors"] += 1
                        logging.warning(
                            "k2_extras: thumbnail rescan failed for %s: %s",
                            rel_path,
                            err,
                        )
                    await asyncio.sleep(0.02)

                summary["duration_s"] = round(time.time() - started, 2)
                self._last_thumb_scan = summary
                if summary["updated"] > 0:
                    logging.info(
                        "k2_extras: thumbnail rescan updated %d/%d G-code file(s) in %.2fs",
                        summary["updated"],
                        summary["scanned"],
                        summary["duration_s"],
                    )
                return summary
            finally:
                self._thumb_scanning = False

    def _schedule_startup_thumb_scan(self) -> None:
        try:
            el = self.server.get_event_loop()
            if hasattr(el, "create_task"):
                el.create_task(self._rescan_thumbnails(force=False))
            else:
                asyncio.ensure_future(self._rescan_thumbnails(force=False))
        except Exception as err:
            logging.debug("k2_extras: could not start startup thumb scan: %s", err)

    async def _delayed_startup_thumb_scan(self) -> None:
        await asyncio.sleep(8.0)
        await self._rescan_thumbnails(force=False)

    def _on_filelist_changed(self, data: Dict[str, Any]) -> None:
        try:
            if not isinstance(data, dict):
                return
            action = data.get("action")
            if action not in ("create_file", "modify_file"):
                return
            item = data.get("item")
            if not isinstance(item, dict) or item.get("root") != "gcodes":
                return
            rel_path = item.get("path")
            if not isinstance(rel_path, str) or not rel_path.lower().endswith(
                GCODE_EXTS
            ):
                return
            if rel_path.startswith(".") or "/." in rel_path:
                return
            el = self.server.get_event_loop()
            if hasattr(el, "create_task"):
                el.create_task(self._check_new_file_after_delay(rel_path))
            else:
                asyncio.ensure_future(self._check_new_file_after_delay(rel_path))
        except Exception:
            pass

    async def _check_new_file_after_delay(self, rel_path: str) -> None:
        await asyncio.sleep(3.0)
        fm = self._get_file_manager()
        gcodes_dir = self._get_gcodes_dir(fm)
        if not gcodes_dir:
            return
        full_path = os.path.join(gcodes_dir, rel_path.replace("/", os.sep))
        if not os.path.isfile(full_path):
            return
        try:
            st = os.stat(full_path)
        except OSError:
            return
        sig = (int(st.st_size), float(st.st_mtime))
        if self._checked_files.get(rel_path) == sig:
            return
        meta = self._get_cached_meta(fm, rel_path)
        if self._has_valid_thumbnails(full_path, meta):
            self._checked_files[rel_path] = sig
            return
        has_embed = await asyncio.get_event_loop().run_in_executor(
            None, self._file_has_embedded_thumb, full_path
        )
        self._checked_files[rel_path] = sig
        if not has_embed:
            return
        async with self._thumb_lock:
            await self._reparse_single_file(fm, rel_path, full_path)

    async def _handle_thumbnails_status(
        self, web_request: WebRequest
    ) -> Dict[str, Any]:
        fm = self._get_file_manager()
        gcodes_dir = self._get_gcodes_dir(fm)
        files = self._list_gcode_files(gcodes_dir) if gcodes_dir else []
        with_thumbs = 0
        for rel_path, full_path in files:
            meta = self._get_cached_meta(fm, rel_path)
            if self._has_valid_thumbnails(full_path, meta):
                with_thumbs += 1
        return {
            "gcodes_dir": gcodes_dir,
            "total_gcodes": len(files),
            "with_thumbnails": with_thumbs,
            "missing_thumbnails": max(0, len(files) - with_thumbs),
            "scanning": self._thumb_scanning,
            "last_scan": self._last_thumb_scan,
        }

    async def _handle_thumbnails_rescan(
        self, web_request: WebRequest
    ) -> Dict[str, Any]:
        force = web_request.get_boolean("force", False)
        result = await self._rescan_thumbnails(force=force)
        return {"rescan": result}


def load_component(config: ConfigHelper) -> K2Extras:
    return K2Extras(config)

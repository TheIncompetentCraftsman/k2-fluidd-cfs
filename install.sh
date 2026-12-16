#!/bin/sh
# K2 Series (K2 / K2 Pro / K2 Plus) Fluidd CFS Card + Native Camera Fix Installer / Uninstaller
# Compatible with OpenWrt / BusyBox /bin/ash on Creality K2, K2 Pro, and K2 Plus.
#
# One-line install directly from GitHub on your K2 printer (via SSH as root):
#   python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh
#
# One-line uninstall:
#   python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh -s -- uninstall
#
# Local usage (if cloned / copied onto printer):
#   sh install.sh                 # Install CFS/AI cards + camera & thumbnail fixes
#   sh install.sh --camera-only   # Install only the Fluidd native camera fix
#   sh install.sh uninstall       # Uninstall and restore all original backups
#
# Optional environment variables:
#   FLUIDD_DIR=/usr/share/fluidd
#   MOONRAKER_DIR=/usr/share/moonraker
#   MOONRAKER_CONF=/usr/share/moonraker/moonraker.conf
#   SKIP_CAMERA=1                 # Skip Fluidd native camera fix
#   SKIP_THUMBNAILS=1             # Skip Moonraker Creality thumbnail fix
#   CAMERA_ONLY=1                 # Same as --camera-only
#   REPO_RAW_URL=https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main

set -e

FLUIDD_DIR="${FLUIDD_DIR:-/usr/share/fluidd}"
MOONRAKER_DIR="${MOONRAKER_DIR:-/usr/share/moonraker}"
REPO_RAW_URL="${REPO_RAW_URL:-https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main}"

INDEX_HTML="$FLUIDD_DIR/index.html"
BACKUP_HTML="$FLUIDD_DIR/index.html.cfs-bak"
TARGET_JS="$FLUIDD_DIR/cfs-card.js"
TARGET_MATS="$FLUIDD_DIR/cfs-materials.json"
TARGET_CAM_HTML="$FLUIDD_DIR/camera.html"
TARGET_SNAP_HTML="$FLUIDD_DIR/snapshot.html"
TARGET_TL_LINK="$FLUIDD_DIR/timelapses"
CACHE_VER="$(date +%s 2>/dev/null || echo 3)"
SCRIPT_TAG="<script src=\"/cfs-card.js?v=${CACHE_VER}\" defer></script>"

WEBCAM_PY="$MOONRAKER_DIR/components/webcam.py"
WEBCAM_PY_BAK="$MOONRAKER_DIR/components/webcam.py.cfs-bak"
METADATA_PY="$MOONRAKER_DIR/components/file_manager/metadata.py"
METADATA_PY_BAK="$MOONRAKER_DIR/components/file_manager/metadata.py.cfs-bak"
EXTRAS_PY="$MOONRAKER_DIR/components/k2_extras.py"
if [ -z "${MOONRAKER_CONF:-}" ]; then
  if [ -f "$MOONRAKER_DIR/moonraker.conf" ]; then
    MOONRAKER_CONF="$MOONRAKER_DIR/moonraker.conf"
  elif [ -f "/mnt/UDISK/printer_data/config/moonraker.conf" ]; then
    MOONRAKER_CONF="/mnt/UDISK/printer_data/config/moonraker.conf"
  elif [ -f "/usr/data/printer_data/config/moonraker.conf" ]; then
    MOONRAKER_CONF="/usr/data/printer_data/config/moonraker.conf"
  elif [ -f "/usr/data/moonraker/moonraker.conf" ]; then
    MOONRAKER_CONF="/usr/data/moonraker/moonraker.conf"
  else
    MOONRAKER_CONF="$MOONRAKER_DIR/moonraker.conf"
  fi
fi
MOONRAKER_CONF_BAK="${MOONRAKER_CONF}.cfs-bak"
TIMELAPSE_SRC_DIR="/mnt/UDISK/creality/userdata/delay_image/video"

ACTION="install"
for arg in "$@"; do
  case "$arg" in
    uninstall|--uninstall) ACTION="uninstall" ;;
    --camera-only) CAMERA_ONLY=1 ;;
    --skip-camera) SKIP_CAMERA=1 ;;
    --skip-extras) SKIP_EXTRAS=1 ;;
    --skip-thumbnails) SKIP_THUMBNAILS=1 ;;
  esac
done

TMP_FILES=""
cleanup() {
  for f in $TMP_FILES; do
    [ -n "$f" ] && [ -f "$f" ] && rm -f "$f"
  done
}
trap cleanup EXIT

download_file() {
  url="$1"
  dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$dest" && return 0
  fi
  if command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$url" 2>/dev/null && return 0
    wget --no-check-certificate -qO "$dest" "$url" 2>/dev/null && return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$url" "$dest" <<'PYDL' && return 0
import ssl, sys, urllib.request
url, dest = sys.argv[1], sys.argv[2]
try:
    with urllib.request.urlopen(url, timeout=20) as r, open(dest, "wb") as f:
        f.write(r.read())
except Exception:
    ctx = ssl._create_unverified_context()
    with urllib.request.urlopen(url, timeout=20, context=ctx) as r, open(dest, "wb") as f:
        f.write(r.read())
PYDL
  fi
  echo "Error: could not download $url (tried curl, wget, and python3)" >&2
  exit 1
}

resolve_asset() {
  filename="$1"
  marker="$2"
  if [ -f "$0" ]; then
    SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
    if [ -f "$SCRIPT_DIR/$filename" ]; then
      printf '%s\n' "$SCRIPT_DIR/$filename"
      return 0
    fi
  fi
  tmp_path="/tmp/${filename}.$$"
  TMP_FILES="$TMP_FILES $tmp_path"
  echo "Downloading $filename from $REPO_RAW_URL/$filename ..." >&2
  download_file "$REPO_RAW_URL/$filename" "$tmp_path"
  if [ ! -s "$tmp_path" ] || ! grep -q "$marker" "$tmp_path"; then
    echo "Error: downloaded $filename looks invalid or incomplete." >&2
    exit 1
  fi
  printf '%s\n' "$tmp_path"
}

restart_moonraker() {
  if [ -x "/etc/init.d/moonraker" ]; then
    echo "  Restarting Moonraker..."
    /etc/init.d/moonraker restart
  else
    echo "  Note: /etc/init.d/moonraker not found; please restart Moonraker manually."
  fi
}

if [ ! -f "$INDEX_HTML" ]; then
  echo "Error: Fluidd index.html not found at $INDEX_HTML" >&2
  echo "Set FLUIDD_DIR=/path/to/fluidd if Fluidd is installed elsewhere." >&2
  exit 1
fi

if [ "$ACTION" = "uninstall" ]; then
  echo "Uninstalling K2 Series Fluidd CFS Card & Camera Fix from $FLUIDD_DIR ..."
  if [ -f "$BACKUP_HTML" ]; then
    cp "$BACKUP_HTML" "$INDEX_HTML"
    rm -f "$BACKUP_HTML"
    echo "  Restored original $INDEX_HTML from backup."
  elif grep -q 'cfs-card\.js' "$INDEX_HTML"; then
    TMP_HTML="${INDEX_HTML}.cfs-tmp"
    grep -v 'cfs-card\.js' "$INDEX_HTML" > "$TMP_HTML"
    mv "$TMP_HTML" "$INDEX_HTML"
    echo "  Removed cfs-card.js script tag from $INDEX_HTML."
  fi
  rm -f "$TARGET_JS" "$TARGET_MATS" "$TARGET_CAM_HTML" "$TARGET_SNAP_HTML"
  if [ -L "$TARGET_TL_LINK" ]; then
    rm -f "$TARGET_TL_LINK"
    echo "  Removed timelapse symlink $TARGET_TL_LINK."
  fi

  MR_CHANGED=0
  if [ -f "$EXTRAS_PY" ]; then
    rm -f "$EXTRAS_PY"
    echo "  Removed $EXTRAS_PY."
    MR_CHANGED=1
  fi
  if [ -f "$WEBCAM_PY_BAK" ]; then
    cp "$WEBCAM_PY_BAK" "$WEBCAM_PY"
    rm -f "$WEBCAM_PY_BAK"
    echo "  Restored original $WEBCAM_PY from backup."
    MR_CHANGED=1
  fi
  if [ -f "$METADATA_PY_BAK" ]; then
    cp "$METADATA_PY_BAK" "$METADATA_PY"
    rm -f "$METADATA_PY_BAK"
    echo "  Restored original $METADATA_PY from backup."
    MR_CHANGED=1
  fi

  if [ -f "$MOONRAKER_CONF" ] && grep -qE '^# BEGIN K2-FLUIDD-(CAMERA|EXTRAS)' "$MOONRAKER_CONF"; then
    TMP_CONF="${MOONRAKER_CONF}.cfs-tmp"
    awk '
      /^# BEGIN K2-FLUIDD-CAMERA/ { skip=1; next }
      /^# END K2-FLUIDD-CAMERA/ { skip=0; next }
      /^# BEGIN K2-FLUIDD-EXTRAS/ { skip=1; next }
      /^# END K2-FLUIDD-EXTRAS/ { skip=0; next }
      !skip { print }
    ' "$MOONRAKER_CONF" > "$TMP_CONF"
    mv "$TMP_CONF" "$MOONRAKER_CONF"
    chmod 644 "$MOONRAKER_CONF"
    echo "  Removed K2 Fluidd sections from $MOONRAKER_CONF."
    MR_CHANGED=1
  elif [ -f "$MOONRAKER_CONF_BAK" ]; then
    cp "$MOONRAKER_CONF_BAK" "$MOONRAKER_CONF"
    echo "  Restored original $MOONRAKER_CONF from backup."
    MR_CHANGED=1
  fi
  rm -f "$MOONRAKER_CONF_BAK"

  if [ "$MR_CHANGED" = "1" ]; then
    restart_moonraker
  fi

  echo "Done. Hard-refresh Fluidd (Ctrl+Shift+R) in your browser."
  exit 0
fi

# =========================================================================
# Part 1: CFS & AI Dashboard Cards (unless CAMERA_ONLY=1)
# =========================================================================
if [ "${CAMERA_ONLY:-0}" != "1" ]; then
  SRC_JS="$(resolve_asset 'cfs-card.js' '__K2_CFS_CARD_LOADED__')"

  echo "Installing K2 Series Fluidd CFS Card into $FLUIDD_DIR ..."

  # 1. Preserve original index.html once
  if [ ! -f "$BACKUP_HTML" ]; then
    cp "$INDEX_HTML" "$BACKUP_HTML"
    echo "  Backed up $INDEX_HTML -> $BACKUP_HTML"
  fi

  # 2. Copy widget script
  cp "$SRC_JS" "$TARGET_JS"
  chmod 644 "$TARGET_JS"
  echo "  Installed $TARGET_JS"

  # 3. Inject or refresh cache-busted script tag in index.html (idempotent)
  if grep -q 'cfs-card\.js' "$INDEX_HTML"; then
    TMP_HTML="${INDEX_HTML}.cfs-tmp"
    sed "s|/cfs-card\.js[^\"']*\"|/cfs-card.js?v=${CACHE_VER}\"|g" "$INDEX_HTML" > "$TMP_HTML"
    mv "$TMP_HTML" "$INDEX_HTML"
    chmod 644 "$INDEX_HTML"
    echo "  Updated cfs-card.js cache-bust tag in $INDEX_HTML (?v=${CACHE_VER})."
  else
    TMP_HTML="${INDEX_HTML}.cfs-tmp"
    if grep -q '</body>' "$INDEX_HTML"; then
      awk -v tag="$SCRIPT_TAG" '{
        if (!done && index($0, "</body>") > 0) {
          sub("</body>", tag "</body>")
          done = 1
        }
        print
      }' "$INDEX_HTML" > "$TMP_HTML"
    else
      cp "$INDEX_HTML" "$TMP_HTML"
      printf '\n%s\n' "$SCRIPT_TAG" >> "$TMP_HTML"
    fi
    mv "$TMP_HTML" "$INDEX_HTML"
    chmod 644 "$INDEX_HTML"
    echo "  Injected script tag into $INDEX_HTML (?v=${CACHE_VER})"
  fi

  # 4. Optional: extract compact filament material lookup from printer's material_database.json
  MAT_DB=""
  if [ -f "/mnt/UDISK/creality/userdata/box/material_database.json" ]; then
    MAT_DB="/mnt/UDISK/creality/userdata/box/material_database.json"
  elif [ -f "/etc/sysConfig/defData/material_database.json" ]; then
    MAT_DB="/etc/sysConfig/defData/material_database.json"
  fi

  if [ -n "$MAT_DB" ] && command -v python3 >/dev/null 2>&1; then
    python3 - "$MAT_DB" "$TARGET_MATS" <<'PYEOF' || true
import json, sys

src, dst = sys.argv[1], sys.argv[2]
try:
    with open(src, "r", encoding="utf-8", errors="ignore") as f:
        raw = json.load(f)
except Exception as e:
    sys.stderr.write("  Note: could not parse material_database.json (%s); using built-in table.\n" % e)
    sys.exit(0)

out = {}

def add_item(item):
    if not isinstance(item, dict):
        return
    base = item.get("base") if isinstance(item.get("base"), dict) else item
    fid = base.get("id") or base.get("filament_id") or item.get("id")
    if not fid:
        return
    fid = str(fid).strip()
    name = str(base.get("name") or base.get("materialType") or "").strip()
    brand = str(base.get("brand") or "").strip()
    mtype = str(base.get("meterialType") or base.get("materialType") or base.get("type") or name).strip()
    kv = item.get("kvParam") if isinstance(item.get("kvParam"), dict) else {}
    def num(v):
        try:
            if isinstance(v, list) and v: v = v[0]
            return float(v)
        except Exception:
            return None
    min_t = num(base.get("minTemp")) or num(kv.get("nozzle_temperature_range_low")) or num(kv.get("nozzle_temperature"))
    max_t = num(base.get("maxTemp")) or num(kv.get("nozzle_temperature_range_high")) or min_t
    pa = num(base.get("pressure")) or num(kv.get("pressure_advance"))
    if name or mtype:
        entry = {"id": fid, "name": name or mtype, "brand": brand or "Generic", "type": mtype or name}
        if min_t: entry["minTemp"] = int(round(min_t))
        if max_t: entry["maxTemp"] = int(round(max_t))
        if pa is not None and pa > 0: entry["pressure"] = round(pa, 4)
        out[fid] = entry
        if fid.isdigit() and len(fid) == 5:
            out["0" + fid] = entry

def walk(node):
    if isinstance(node, list):
        for el in node:
            walk(el)
    elif isinstance(node, dict):
        if "base" in node or "id" in node or "filament_id" in node:
            add_item(node)
        for v in node.values():
            if isinstance(v, (list, dict)):
                walk(v)

walk(raw)
if out:
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("  Extracted %d filament profiles from %s -> %s" % (len(out), src, dst))
PYEOF
  fi
fi

MR_NEEDS_RESTART=0

# =========================================================================
# Part 2: Fluidd Native Camera Card Fix (leaves Creality Print untouched)
# =========================================================================
if [ "${SKIP_CAMERA:-0}" != "1" ]; then
  echo ""
  echo "Configuring Fluidd native Camera card..."

  SRC_CAM_HTML="$(resolve_asset 'camera.html' 'webrtc_local')"
  SRC_SNAP_HTML="$(resolve_asset 'snapshot.html' 'webrtc_local')"

  cp "$SRC_CAM_HTML" "$TARGET_CAM_HTML"
  chmod 644 "$TARGET_CAM_HTML"
  echo "  Installed $TARGET_CAM_HTML"

  cp "$SRC_SNAP_HTML" "$TARGET_SNAP_HTML"
  chmod 644 "$TARGET_SNAP_HTML"
  echo "  Installed $TARGET_SNAP_HTML"

  # 2a. Patch Moonraker webcam.py so Fluidd receives uid, enabled, aspect_ratio,
  #     target_fps_idle, icon, and extra_data (and supports uid-based CRUD).
  WEBCAM_PATCH_OK=1
  if [ -f "$WEBCAM_PY" ]; then
    PYTHON_BIN=""
    if [ -x "/usr/share/moonraker-env/bin/python" ]; then
      PYTHON_BIN="/usr/share/moonraker-env/bin/python"
    elif command -v python3 >/dev/null 2>&1; then
      PYTHON_BIN="python3"
    fi

    if [ -n "$PYTHON_BIN" ]; then
      if [ ! -f "$WEBCAM_PY_BAK" ]; then
        cp "$WEBCAM_PY" "$WEBCAM_PY_BAK"
        echo "  Backed up $WEBCAM_PY -> $WEBCAM_PY_BAK"
      fi

      PATCH_RC=0
      "$PYTHON_BIN" - "$WEBCAM_PY" "$WEBCAM_PY_BAK" <<'PYCAM' || PATCH_RC=$?
import py_compile, shutil, sys

path, bak = sys.argv[1], sys.argv[2]
with open(path, "r", encoding="utf-8") as f:
    src = f.read()

MARKER = "# K2-FLUIDD-CAMERA-PATCH v1"
if MARKER in src:
    print("  Moonraker webcam.py already patched.")
    sys.exit(0)

# If a newer Moonraker already exposes enabled + aspect_ratio + uid natively, skip.
if "self.enabled" in src and "self.aspect_ratio" in src and "self.uid" in src:
    print("  Moonraker webcam.py already supports Fluidd camera fields; skipping patch.")
    sys.exit(0)

replacements = [
    (
        '''CAM_FIELDS = {
    "name": "name", "service": "service", "target_fps": "targetFps",
    "stream_url": "urlStream", "snapshot_url": "urlSnapshot",
    "flip_horizontal": "flipX", "flip_vertical": "flipY"
}''',
        '''# K2-FLUIDD-CAMERA-PATCH v1
CAM_FIELDS = {
    "name": "name", "service": "service", "target_fps": "targetFps",
    "target_fps_idle": "targetFpsIdle",
    "stream_url": "urlStream", "snapshot_url": "urlSnapshot",
    "flip_horizontal": "flipX", "flip_vertical": "flipY",
    "enabled": "enabled", "aspect_ratio": "aspectRatio", "icon": "icon"
}'''
    ),
    (
        '''        for cam_data in saved_cams.values():
            try:
                webcam = WebCam.from_database(self.server, cam_data)''',
        '''        for uid, cam_data in saved_cams.items():
            try:
                cam_entry = dict(cam_data)
                cam_entry.setdefault("uid", uid)
                webcam = WebCam.from_database(self.server, cam_entry)'''
    ),
    (
        '''    async def _save_cam(self, webcam: WebCam) -> None:
        uid, cam_data = await self._find_dbcam_by_uuid(webcam.name)
        if not uid:
            uid = str(uuid.uuid4())
        for mfield, dbfield in CAM_FIELDS.items():
            cam_data[dbfield] = getattr(webcam, mfield)
        cam_data["location"] = webcam.location
        cam_data["rotation"] = webcam.rotation
        if "icon" not in cam_data:
            cam_data["icon"] = "mdi-webcam"
        db: MoonrakerDatabase = self.server.lookup_component("database")
        db.insert_item("webcams", uid, cam_data)''',
        '''    async def _save_cam(self, webcam: WebCam) -> None:
        uid, cam_data = await self._find_dbcam_by_uuid(webcam.name)
        if not uid:
            uid = webcam.uid or str(uuid.uuid4())
        webcam.uid = uid
        for mfield, dbfield in CAM_FIELDS.items():
            cam_data[dbfield] = getattr(webcam, mfield)
        cam_data["location"] = webcam.location
        cam_data["rotation"] = webcam.rotation
        cam_data["extra_data"] = webcam.extra_data
        if not cam_data.get("icon"):
            cam_data["icon"] = "mdiWebcam"
        db: MoonrakerDatabase = self.server.lookup_component("database")
        db.insert_item("webcams", uid, cam_data)'''
    ),
    (
        '''    async def _handle_webcam_request(
        self, web_request: WebRequest
    ) -> Dict[str, Any]:
        action = web_request.get_action()
        name = web_request.get_str("name")
        webcam_data: Dict[str, Any] = {}
        if action == "GET":
            if name not in self.webcams:
                raise self.server.error(f"Webcam {name} not found", 404)
            webcam_data = self.webcams[name].as_dict()
        elif action == "POST":
            if (
                name in self.webcams and
                self.webcams[name].source == "config"
            ):
                raise self.server.error(
                    f"Cannot overwrite webcam '{name}' sourced from "
                    "Moonraker configuration"
                )
            webcam = WebCam.from_web_request(self.server, web_request)
            self.webcams[name] = webcam
            webcam_data = webcam.as_dict()
            await self._save_cam(webcam)
        elif action == "DELETE":
            if name not in self.webcams:
                raise self.server.error(f"Webcam {name} not found", 404)
            elif self.webcams[name].source == "config":
                raise self.server.error(
                    f"Cannot delete webcam '{name}' sourced from "
                    "Moonraker configuration"
                )
            webcam = self.webcams.pop(name)
            webcam_data = webcam.as_dict()
            await self._delete_cam(webcam)
        if action != "GET":
            self.server.send_event(
                "webcam:webcams_changed", {"webcams": self._list_webcams()}
            )
        return {"webcam": webcam_data}''',
        '''    def _find_webcam(
        self, uid: Optional[str] = None, name: Optional[str] = None
    ) -> Optional[WebCam]:
        if uid:
            for cam in self.webcams.values():
                if cam.uid == uid:
                    return cam
        if name and name in self.webcams:
            return self.webcams[name]
        return None

    async def _handle_webcam_request(
        self, web_request: WebRequest
    ) -> Dict[str, Any]:
        action = web_request.get_action()
        uid = web_request.get_str("uid", None)
        name = web_request.get_str("name", None)
        existing = self._find_webcam(uid=uid, name=name)
        webcam_data: Dict[str, Any] = {}
        if action == "GET":
            if existing is None:
                raise self.server.error(f"Webcam {uid or name} not found", 404)
            webcam_data = existing.as_dict()
        elif action == "POST":
            if existing is not None and existing.source == "config":
                raise self.server.error(
                    f"Cannot overwrite webcam '{existing.name}' sourced from "
                    "Moonraker configuration"
                )
            webcam = WebCam.from_web_request(self.server, web_request)
            if existing is not None and existing.name != webcam.name:
                self.webcams.pop(existing.name, None)
                await self._delete_cam(existing)
            if existing is not None and not uid:
                webcam.uid = existing.uid
            self.webcams[webcam.name] = webcam
            await self._save_cam(webcam)
            webcam_data = webcam.as_dict()
        elif action == "DELETE":
            if existing is None:
                raise self.server.error(f"Webcam {uid or name} not found", 404)
            elif existing.source == "config":
                raise self.server.error(
                    f"Cannot delete webcam '{existing.name}' sourced from "
                    "Moonraker configuration"
                )
            self.webcams.pop(existing.name, None)
            webcam_data = existing.as_dict()
            await self._delete_cam(existing)
        if action != "GET":
            self.server.send_event(
                "webcam:webcams_changed", {"webcams": self._list_webcams()}
            )
        return {"webcam": webcam_data}'''
    ),
    (
        '''        self.rotation: int = kwargs["rotation"]
        self.source: str = kwargs["source"]''',
        '''        self.rotation: int = kwargs["rotation"]
        self.source: str = kwargs["source"]
        self.enabled: bool = kwargs.get("enabled", True)
        self.icon: str = kwargs.get("icon", "mdiWebcam")
        self.aspect_ratio: str = kwargs.get("aspect_ratio", "16:9")
        self.target_fps_idle: int = kwargs.get("target_fps_idle", 5)
        self.extra_data: Dict[str, Any] = kwargs.get("extra_data", {})
        self.uid: str = kwargs.get(
            "uid",
            str(uuid.uuid5(uuid.NAMESPACE_DNS, f"moonraker.webcam.{self.name}"))
        )'''
    ),
    (
        '''        webcam["target_fps"] = config.getint("target_fps", 15)
        webcam["stream_url"] = config.get("stream_url")
        webcam["snapshot_url"] = config.get("snapshot_url")
        webcam["flip_horizontal"] = config.getboolean("flip_horizontal", False)
        webcam["flip_vertical"] = config.getboolean("flip_vertical", False)
        webcam["rotation"] = config.getint("rotation", 0)
        if webcam["rotation"] not in [0, 90, 180, 270]:
            raise config.error("Invalid value for option 'rotation'")
        webcam["source"] = "config"''',
        '''        webcam["enabled"] = config.getboolean("enabled", True)
        webcam["icon"] = config.get("icon", "mdiWebcam")
        webcam["aspect_ratio"] = config.get("aspect_ratio", "16:9")
        webcam["target_fps"] = config.getint("target_fps", 15)
        webcam["target_fps_idle"] = config.getint("target_fps_idle", 5)
        webcam["stream_url"] = config.get("stream_url", "")
        webcam["snapshot_url"] = config.get("snapshot_url", "")
        webcam["flip_horizontal"] = config.getboolean("flip_horizontal", False)
        webcam["flip_vertical"] = config.getboolean("flip_vertical", False)
        webcam["rotation"] = config.getint("rotation", 0)
        if webcam["rotation"] not in [0, 90, 180, 270]:
            raise config.error("Invalid value for option 'rotation'")
        webcam["extra_data"] = {}
        webcam["uid"] = str(
            uuid.uuid5(uuid.NAMESPACE_DNS, f"moonraker.webcam.{webcam['name']}")
        )
        webcam["source"] = "config"'''
    ),
    (
        '''        webcam["target_fps"] = web_request.get_int("target_fps", 15)
        webcam["stream_url"] = web_request.get_str("stream_url")
        webcam["snapshot_url"] = web_request.get_str("snapshot_url")
        webcam["flip_horizontal"] = web_request.get_boolean(
            "flip_horizontal", False
        )
        webcam["flip_vertical"] = web_request.get_boolean(
            "flip_vertical", False
        )
        webcam["rotation"] = web_request.get_int("rotation", 0)
        if webcam["rotation"] not in [0, 90, 180, 270]:
            raise server.error("Invalid value for parameter 'rotation'")
        webcam["source"] = "database"''',
        '''        webcam["uid"] = web_request.get_str("uid", None) or str(uuid.uuid4())
        webcam["enabled"] = web_request.get_boolean("enabled", True)
        webcam["icon"] = web_request.get_str("icon", "mdiWebcam")
        webcam["aspect_ratio"] = web_request.get_str("aspect_ratio", "16:9")
        webcam["target_fps"] = web_request.get_int("target_fps", 15)
        webcam["target_fps_idle"] = web_request.get_int("target_fps_idle", 5)
        webcam["stream_url"] = web_request.get_str("stream_url", "")
        webcam["snapshot_url"] = web_request.get_str("snapshot_url", "")
        webcam["flip_horizontal"] = web_request.get_boolean(
            "flip_horizontal", False
        )
        webcam["flip_vertical"] = web_request.get_boolean(
            "flip_vertical", False
        )
        webcam["rotation"] = web_request.get_int("rotation", 0)
        if webcam["rotation"] not in [0, 90, 180, 270]:
            raise server.error("Invalid value for parameter 'rotation'")
        webcam["extra_data"] = web_request.get("extra_data", {})
        webcam["source"] = "database"'''
    ),
    (
        '''    @classmethod
    def from_database(cls, server: Server, cam_data: Dict[str, Any]) -> WebCam:
        webcam: Dict[str, Any] = {}
        for mfield, dbfield in CAM_FIELDS.items():
            webcam[mfield] = cam_data[dbfield]
        webcam["location"] = webcam.get("location", "printer")
        webcam["rotation"] = webcam.get("rotation", 0)
        webcam["source"] = "database"
        return cls(server, **webcam)''',
        '''    @classmethod
    def from_database(cls, server: Server, cam_data: Dict[str, Any]) -> WebCam:
        defaults = {
            "enabled": True,
            "aspect_ratio": "16:9",
            "target_fps_idle": 5,
            "icon": "mdiWebcam",
            "snapshot_url": "",
            "stream_url": "",
        }
        webcam: Dict[str, Any] = {}
        for mfield, dbfield in CAM_FIELDS.items():
            if dbfield in cam_data:
                webcam[mfield] = cam_data[dbfield]
            elif mfield in defaults:
                webcam[mfield] = defaults[mfield]
            else:
                webcam[mfield] = cam_data[dbfield]
        webcam["location"] = cam_data.get("location", "printer")
        webcam["rotation"] = cam_data.get("rotation", 0)
        webcam["extra_data"] = cam_data.get("extra_data", {})
        if cam_data.get("uid"):
            webcam["uid"] = cam_data["uid"]
        webcam["source"] = "database"
        return cls(server, **webcam)'''
    ),
]

patched = src
for idx, (old, new) in enumerate(replacements):
    if old not in patched:
        sys.stderr.write("  Error: webcam.py anchor #%d did not match; restoring backup.\n" % (idx + 1))
        shutil.copyfile(bak, path)
        sys.exit(2)
    patched = patched.replace(old, new, 1)

with open(path, "w", encoding="utf-8") as f:
    f.write(patched)

try:
    py_compile.compile(path, doraise=True)
except Exception as e:
    sys.stderr.write("  Error: patched webcam.py failed syntax check (%s); restoring backup.\n" % e)
    shutil.copyfile(bak, path)
    sys.exit(2)

print("  Patched %s (added Fluidd camera fields + uid support)" % path)
sys.exit(10)
PYCAM

      if [ "$PATCH_RC" = "10" ]; then
        MR_NEEDS_RESTART=1
      elif [ "$PATCH_RC" != "0" ]; then
        WEBCAM_PATCH_OK=0
        echo "  Warning: failed to patch $WEBCAM_PY (exit $PATCH_RC); backup restored." >&2
        if [ "${CAMERA_ONLY:-0}" = "1" ]; then
          exit 1
        fi
        echo "  Skipping [webcam K2Camera] moonraker.conf section and continuing remaining install steps." >&2
      fi
    else
      echo "  Warning: Python not found; skipping $WEBCAM_PY patch." >&2
    fi
  else
    echo "  Note: $WEBCAM_PY not found; skipping Moonraker webcam.py patch."
  fi

  # 2b. Add [webcam K2Camera] section to moonraker.conf (idempotent)
  if [ "$WEBCAM_PATCH_OK" = "1" ] && [ -f "$MOONRAKER_CONF" ]; then
    if [ ! -f "$MOONRAKER_CONF_BAK" ]; then
      cp "$MOONRAKER_CONF" "$MOONRAKER_CONF_BAK"
      echo "  Backed up $MOONRAKER_CONF -> $MOONRAKER_CONF_BAK"
    fi

    if grep -q '^# BEGIN K2-FLUIDD-CAMERA' "$MOONRAKER_CONF"; then
      TMP_CONF="${MOONRAKER_CONF}.cfs-tmp"
      awk -v ver="$CACHE_VER" '
        /^# BEGIN K2-FLUIDD-CAMERA/ { inblk=1 }
        /^# END K2-FLUIDD-CAMERA/ { inblk=0 }
        inblk && /^stream_url:[ \t]*\/camera\.html($|\?v=[0-9]+[ \t]*$)/ {
          print "stream_url: /camera.html?v=" ver
          next
        }
        inblk && /^snapshot_url:[ \t]*\/snapshot\.html($|\?v=[0-9]+[ \t]*$)/ {
          print "snapshot_url: /snapshot.html?v=" ver
          next
        }
        { print }
      ' "$MOONRAKER_CONF" > "$TMP_CONF"
      mv "$TMP_CONF" "$MOONRAKER_CONF"
      chmod 644 "$MOONRAKER_CONF"
      echo "  Updated [webcam K2Camera] cache-bust URLs in $MOONRAKER_CONF (?v=${CACHE_VER})"
      MR_NEEDS_RESTART=1
    elif grep -q '^\[webcam ' "$MOONRAKER_CONF"; then
      echo "  [webcam ...] section already present in $MOONRAKER_CONF."
    else
      cat >> "$MOONRAKER_CONF" <<CAMCONF

# BEGIN K2-FLUIDD-CAMERA
[webcam K2Camera]
location: printer
enabled: True
service: iframe
stream_url: /camera.html?v=${CACHE_VER}
snapshot_url: /snapshot.html?v=${CACHE_VER}
aspect_ratio: 16:9
target_fps: 15
target_fps_idle: 5
icon: mdiWebcam
flip_horizontal: False
flip_vertical: False
rotation: 0
# END K2-FLUIDD-CAMERA
CAMCONF
      chmod 644 "$MOONRAKER_CONF"
      echo "  Added [webcam K2Camera] to $MOONRAKER_CONF (?v=${CACHE_VER})"
      MR_NEEDS_RESTART=1
    fi
  elif [ "$WEBCAM_PATCH_OK" = "1" ]; then
    echo "  Note: $MOONRAKER_CONF not found; skipping moonraker.conf update."
  fi
fi

# =========================================================================
# Part 3: Moonraker G-code Thumbnail Fix (Creality Print / Creality Slicer)
# =========================================================================
if [ "${CAMERA_ONLY:-0}" != "1" ] && [ "${SKIP_THUMBNAILS:-0}" != "1" ]; then
  echo ""
  echo "Configuring Moonraker G-code thumbnail fix (Creality Slicer / Creality Print)..."

  if [ -f "$METADATA_PY" ]; then
    PYTHON_BIN=""
    if [ -x "/usr/share/moonraker-env/bin/python" ]; then
      PYTHON_BIN="/usr/share/moonraker-env/bin/python"
    elif command -v python3 >/dev/null 2>&1; then
      PYTHON_BIN="python3"
    fi

    if [ -n "$PYTHON_BIN" ]; then
      if [ ! -f "$METADATA_PY_BAK" ]; then
        cp "$METADATA_PY" "$METADATA_PY_BAK"
        echo "  Backed up $METADATA_PY -> $METADATA_PY_BAK"
      fi

      THUMB_RC=0
      "$PYTHON_BIN" - "$METADATA_PY" "$METADATA_PY_BAK" <<'PYTHUMB' || THUMB_RC=$?
import py_compile, re, shutil, sys

path, bak = sys.argv[1], sys.argv[2]
with open(path, "r", encoding="utf-8") as f:
    src = f.read()

BEGIN_MARKER = "# BEGIN K2-FLUIDD-THUMBNAIL-PATCH v3"
END_MARKER = "# END K2-FLUIDD-THUMBNAIL-PATCH v3"

if BEGIN_MARKER in src and END_MARKER in src:
    print("  Moonraker metadata.py already patched for Creality thumbnails.")
    sys.exit(0)

# Strip any earlier patch revision cleanly before applying current version
src = re.sub(
    r"\n?# BEGIN K2-FLUIDD-THUMBNAIL-PATCH[^\n]*\n.*?# END K2-FLUIDD-THUMBNAIL-PATCH[^\n]*\n?",
    "\n",
    src,
    flags=re.DOTALL,
)

PATCH_BLOCK = '''
# BEGIN K2-FLUIDD-THUMBNAIL-PATCH v3
def _k2_apply_thumbnail_patch():
    import base64 as _k2_b64
    import os as _k2_os
    import re as _k2_re
    import struct as _k2_struct

    _k2_extra_aliases = [
        ("Creality Print", r"(?:generated by\\s+)?Creality[_\\s]?Print\\s*(?:[Vv])?([^\\s;,\\r\\n]+)"),
        ("Creality Slicer", r"(?:generated by\\s+)?Creality[_\\s]?Slicer\\s*(?:[Vv])?([^\\s;,\\r\\n]+)"),
        ("OrcaSlicer", r"(?:generated by\\s+)?OrcaSlicer\\s*(?:[Vv])?([^\\s;,\\r\\n]+)"),
        ("BambuStudio", r"(?:generated by\\s+)?BambuStudio\\s*(?:[Vv])?([^\\s;,\\r\\n]+)"),
        ("QIDISlicer", r"(?:generated by\\s+)?QIDISlicer\\s*(?:[Vv])?([^\\s;,\\r\\n]+)"),
        ("ElegooSlicer", r"(?:generated by\\s+)?ElegooSlicer\\s*(?:[Vv])?([^\\s;,\\r\\n]+)"),
    ]

    def _k2_match_creality_or_fork(data):
        if not data:
            return None
        for _name, _expr in _k2_extra_aliases:
            _m = _k2_re.search(_expr, data, _k2_re.IGNORECASE)
            if _m:
                return (_name, _m.group(1).strip())
        if _k2_re.search(r"creality_uuid\\s*:", data, _k2_re.IGNORECASE):
            return ("Creality Print", "unknown")
        if _k2_re.search(r"HEADER_BLOCK_START", data) and _k2_re.search(
            r"Creality", data, _k2_re.IGNORECASE
        ):
            return ("Creality Print", "unknown")
        return None

    _prusa = globals().get("PrusaSlicer")
    if _prusa is not None:
        if hasattr(_prusa, "check_identity") and not getattr(
            _prusa.check_identity, "_k2_patched", False
        ):
            _orig_check = _prusa.check_identity

            def _k2_check_identity(self, data):
                _res = _orig_check(self, data)
                if _res:
                    return _res
                _hit = _k2_match_creality_or_fork(data)
                if _hit:
                    return {"slicer": _hit[0], "slicer_version": _hit[1]}
                return None

            _k2_check_identity._k2_patched = True
            _prusa.check_identity = _k2_check_identity
        elif hasattr(_prusa, "identify") and not getattr(
            _prusa.identify, "_k2_patched", False
        ):
            _orig_ident = _prusa.identify
            _ident_returns_dict = False
            try:
                _probe = _orig_ident("; generated by PrusaSlicer 2.7.0 on 2024-01-01 at 00:00:00")
                _ident_returns_dict = isinstance(_probe, dict)
            except Exception:
                _ident_returns_dict = False

            def _k2_identify(cls, data):
                _res = _orig_ident(data)
                if _res:
                    return _res
                _hit = _k2_match_creality_or_fork(data)
                if _hit:
                    if _ident_returns_dict:
                        return {"slicer": _hit[0], "slicer_version": _hit[1]}
                    return _hit
                return None

            _k2_identify._k2_patched = True
            _prusa.identify = classmethod(_k2_identify)

    _k2_begin_re = _k2_re.compile(
        r"^;\\s*(thumbnail(?:_[A-Za-z0-9]+)?|png|jpg|jpeg)\\s+begin\\s+(\\d+)\\s*(?:[xX*]|\\s)\\s*(\\d+)(?:\\s+(\\d+))?",
        _k2_re.IGNORECASE,
    )
    _k2_end_re = _k2_re.compile(
        r"^;\\s*(thumbnail(?:_[A-Za-z0-9]+)?|png|jpg|jpeg)\\s+end\\b",
        _k2_re.IGNORECASE,
    )

    def _k2_scan_blocks(text):
        _blocks = []
        _cur = None
        for _raw in text.splitlines():
            _s = _raw.strip()
            if not _s:
                continue
            if not _s.startswith(";"):
                if _cur is not None:
                    _cur = None
                continue
            if _cur is None:
                _bm = _k2_begin_re.match(_s)
                if _bm:
                    _cur = (
                        _bm.group(1).lower(),
                        int(_bm.group(2)),
                        int(_bm.group(3)),
                        [],
                    )
            else:
                _em = _k2_end_re.match(_s)
                if _em and _em.group(1).lower() == _cur[0]:
                    _blocks.append((_cur[0], _cur[1], _cur[2], "".join(_cur[3])))
                    _cur = None
                else:
                    _payload = _s[1:].strip()
                    if _payload:
                        _cur[3].append(_payload)
        return _blocks

    def _k2_extract_thumbnails(slicer_obj):
        _gcode_path = getattr(slicer_obj, "path", None) or getattr(
            slicer_obj, "file_path", None
        )
        if not _gcode_path or not _k2_os.path.isfile(_gcode_path):
            return None

        _blocks = []
        for _attr in ("header_data", "footer_data"):
            _val = getattr(slicer_obj, _attr, None)
            if isinstance(_val, str) and _val:
                _blocks.extend(_k2_scan_blocks(_val))

        if not _blocks:
            try:
                _fsize = _k2_os.path.getsize(_gcode_path)
                with open(_gcode_path, "r", encoding="utf-8", errors="ignore") as _f:
                    _head = _f.read(2 * 1024 * 1024)
                    _blocks = _k2_scan_blocks(_head)
                    if not _blocks and _fsize > 2 * 1024 * 1024:
                        _f.seek(max(0, _fsize - 512 * 1024))
                        _tail = _f.read(512 * 1024)
                        _blocks = _k2_scan_blocks(_tail)
            except OSError:
                return None

        if not _blocks:
            return None

        _gcode_dir = _k2_os.path.dirname(_gcode_path)
        _thumb_dir = _k2_os.path.join(_gcode_dir, ".thumbs")
        try:
            _k2_os.makedirs(_thumb_dir, exist_ok=True)
        except OSError:
            return None

        _stem = _k2_os.path.splitext(_k2_os.path.basename(_gcode_path))[0]
        _results = []
        _seen = set()

        for _tag, _w, _h, _b64_str in _blocks:
            if not _b64_str:
                continue
            _pad = len(_b64_str) % 4
            if _pad:
                _b64_str += "=" * (4 - _pad)
            try:
                _img = _k2_b64.b64decode(_b64_str, validate=False)
            except Exception:
                continue
            if len(_img) < 16:
                continue

            _ext = None
            if _img.startswith(b"\\x89PNG\\r\\n\\x1a\\n"):
                _ext = "png"
                if len(_img) >= 24 and _img[12:16] == b"IHDR":
                    try:
                        _pw, _ph = _k2_struct.unpack(">II", _img[16:24])
                        if _pw > 0 and _ph > 0:
                            _w, _h = int(_pw), int(_ph)
                    except Exception:
                        pass
            elif _img.startswith(b"\\xff\\xd8\\xff"):
                _ext = "jpg"
                try:
                    import io as _k2_io
                    from PIL import Image as _k2_Image
                    _pil_im = _k2_Image.open(_k2_io.BytesIO(_img))
                    _w, _h = _pil_im.size
                    _buf = _k2_io.BytesIO()
                    _pil_im.save(_buf, format="PNG")
                    _img = _buf.getvalue()
                    _ext = "png"
                except Exception:
                    pass
            elif _img.startswith(b"qoif") or _tag.endswith("_qoi"):
                try:
                    import io as _k2_io
                    from PIL import Image as _k2_Image
                    _pil_im = _k2_Image.open(_k2_io.BytesIO(_img))
                    _w, _h = _pil_im.size
                    _buf = _k2_io.BytesIO()
                    _pil_im.save(_buf, format="PNG")
                    _img = _buf.getvalue()
                    _ext = "png"
                except Exception:
                    continue
            else:
                continue

            _key = (_w, _h, _ext)
            if _key in _seen:
                continue
            _seen.add(_key)

            _thumb_name = f"{_stem}-{_w}x{_h}.{_ext}"
            _thumb_path = _k2_os.path.join(_thumb_dir, _thumb_name)
            try:
                with open(_thumb_path, "wb") as _out:
                    _out.write(_img)
                try:
                    _k2_os.chmod(_thumb_path, 0o644)
                except OSError:
                    pass
            except OSError:
                continue

            _results.append({
                "width": _w,
                "height": _h,
                "size": len(_img),
                "relative_path": f".thumbs/{_thumb_name}",
            })

        if _results:
            _results.sort(key=lambda item: (item["width"] * item["height"], item["size"]))
            if _results[0]["width"] > 64 and _results[0]["height"] > 64:
                try:
                    import io as _k2_io
                    from PIL import Image as _k2_Image
                    _src_path = _k2_os.path.join(_gcode_dir, _results[-1]["relative_path"])
                    with _k2_Image.open(_src_path) as _im:
                        _im.thumbnail((32, 32))
                        _sw, _sh = _im.size
                        _buf = _k2_io.BytesIO()
                        _im.save(_buf, format="PNG")
                        _simg = _buf.getvalue()
                    _sname = f"{_stem}-{_sw}x{_sh}.png"
                    _spath = _k2_os.path.join(_thumb_dir, _sname)
                    with open(_spath, "wb") as _out:
                        _out.write(_simg)
                    try:
                        _k2_os.chmod(_spath, 0o644)
                    except OSError:
                        pass
                    _results.insert(0, {
                        "width": _sw,
                        "height": _sh,
                        "size": len(_simg),
                        "relative_path": f".thumbs/{_sname}",
                    })
                except Exception:
                    pass
            return _results
        return None

    def _k2_thumbs_valid(slicer_obj, thumbs):
        if not thumbs or not isinstance(thumbs, list):
            return False
        _gcode_path = getattr(slicer_obj, "path", None) or getattr(
            slicer_obj, "file_path", None
        )
        if not _gcode_path:
            return True
        _gcode_dir = _k2_os.path.dirname(_gcode_path)
        for _t in thumbs:
            _rp = _t.get("relative_path") if isinstance(_t, dict) else None
            if _rp and _k2_os.path.isfile(_k2_os.path.join(_gcode_dir, _rp)):
                return True
        return False

    def _k2_wrap_parse_thumbnails(cls):
        if cls is None or "parse_thumbnails" not in cls.__dict__:
            return
        _orig = cls.__dict__["parse_thumbnails"]
        if getattr(_orig, "_k2_patched", False):
            return

        def _wrapped_parse_thumbnails(self):
            _res = None
            try:
                _res = _orig(self)
            except Exception:
                _res = None
            if _k2_thumbs_valid(self, _res):
                return _res
            _fallback = _k2_extract_thumbnails(self)
            return _fallback if _fallback else _res

        _wrapped_parse_thumbnails._k2_patched = True
        cls.parse_thumbnails = _wrapped_parse_thumbnails

    def _k2_iter_slicer_classes():
        _visited = set()
        _base_cls = globals().get("BaseSlicer")
        if _base_cls is not None:
            _stack = [_base_cls]
            while _stack:
                _c = _stack.pop()
                if _c in _visited:
                    continue
                _visited.add(_c)
                yield _c
                try:
                    _stack.extend(_c.__subclasses__())
                except Exception:
                    pass
        for _cls_name in (
            "BaseSlicer",
            "PrusaSlicer",
            "UnknownSlicer",
            "Cura",
            "Slic3rPE",
            "SuperSlicer",
            "Simplify3D",
            "IdeaMaker",
            "KISSlicer",
            "Slic3r",
        ):
            _c = globals().get(_cls_name)
            if _c is not None and _c not in _visited:
                _visited.add(_c)
                yield _c

    for _scls in _k2_iter_slicer_classes():
        _k2_wrap_parse_thumbnails(_scls)
    _base = globals().get("BaseSlicer")
    if _base is not None and not hasattr(_base, "parse_thumbnails"):
        _base.parse_thumbnails = _k2_extract_thumbnails

try:
    _k2_apply_thumbnail_patch()
except Exception:
    pass
# END K2-FLUIDD-THUMBNAIL-PATCH v3
'''

main_anchor = re.search(r'^if\s+__name__\s*==\s*[\'"]__main__[\'"]\s*:', src, flags=re.MULTILINE)
if main_anchor:
    patched = src[:main_anchor.start()] + PATCH_BLOCK + "\n" + src[main_anchor.start():]
else:
    patched = src.rstrip() + "\n" + PATCH_BLOCK + "\n"

with open(path, "w", encoding="utf-8") as f:
    f.write(patched)

try:
    py_compile.compile(path, doraise=True)
except Exception as e:
    sys.stderr.write("  Error: patched metadata.py failed syntax check (%s); restoring backup.\n" % e)
    shutil.copyfile(bak, path)
    sys.exit(2)

print("  Patched %s (added Creality Print / Creality Slicer thumbnail extraction)" % path)
sys.exit(10)
PYTHUMB

      if [ "$THUMB_RC" = "10" ]; then
        MR_NEEDS_RESTART=1
      elif [ "$THUMB_RC" != "0" ]; then
        echo "Error: failed to patch $METADATA_PY (exit $THUMB_RC)." >&2
        exit 1
      fi
    else
      echo "  Warning: Python not found; skipping $METADATA_PY patch." >&2
    fi
  else
    echo "  Note: $METADATA_PY not found; skipping Moonraker thumbnail patch."
  fi
fi

# =========================================================================
# Part 4: K2 Extras Moonraker Component (Timelapses + Disk Metrics)
# =========================================================================
if [ "${CAMERA_ONLY:-0}" != "1" ] && [ "${SKIP_EXTRAS:-0}" != "1" ]; then
  echo ""
  echo "Configuring K2 Extras (timelapse viewer + UDISK storage metrics)..."

  # Symlink K2 timelapse video directory into Fluidd static root (read-only serving)
  if [ -d "$TIMELAPSE_SRC_DIR" ] && [ ! -e "$TARGET_TL_LINK" ]; then
    ln -s "$TIMELAPSE_SRC_DIR" "$TARGET_TL_LINK"
    echo "  Linked $TARGET_TL_LINK -> $TIMELAPSE_SRC_DIR"
  elif [ -L "$TARGET_TL_LINK" ]; then
    echo "  Timelapse symlink already present at $TARGET_TL_LINK."
  fi

  if [ -d "$MOONRAKER_DIR/components" ]; then
    SRC_EXTRAS_PY="$(resolve_asset 'k2_extras.py' 'class K2Extras')"
    cp "$SRC_EXTRAS_PY" "$EXTRAS_PY"
    chmod 644 "$EXTRAS_PY"

    PYTHON_BIN=""
    if [ -x "/usr/share/moonraker-env/bin/python" ]; then
      PYTHON_BIN="/usr/share/moonraker-env/bin/python"
    elif command -v python3 >/dev/null 2>&1; then
      PYTHON_BIN="python3"
    fi

    if [ -n "$PYTHON_BIN" ]; then
      if "$PYTHON_BIN" -m py_compile "$EXTRAS_PY" 2>/dev/null; then
        echo "  Installed and verified $EXTRAS_PY"
        MR_NEEDS_RESTART=1
      else
        echo "  Warning: $EXTRAS_PY failed syntax check; removing." >&2
        rm -f "$EXTRAS_PY"
      fi
    fi

    if [ -f "$EXTRAS_PY" ] && [ -f "$MOONRAKER_CONF" ]; then
      if [ ! -f "$MOONRAKER_CONF_BAK" ]; then
        cp "$MOONRAKER_CONF" "$MOONRAKER_CONF_BAK"
        echo "  Backed up $MOONRAKER_CONF -> $MOONRAKER_CONF_BAK"
      fi
      if grep -q '^\[k2_extras\]' "$MOONRAKER_CONF"; then
        echo "  [k2_extras] section already present in $MOONRAKER_CONF."
      else
        cat >> "$MOONRAKER_CONF" <<'EXTCONF'

# BEGIN K2-FLUIDD-EXTRAS
[k2_extras]
timelapse_dir: /mnt/UDISK/creality/userdata/delay_image/video
disk_path: /mnt/UDISK
timelapse_url_prefix: /timelapses
# END K2-FLUIDD-EXTRAS
EXTCONF
        chmod 644 "$MOONRAKER_CONF"
        echo "  Added [k2_extras] to $MOONRAKER_CONF"
        MR_NEEDS_RESTART=1
      fi
    fi
  fi
fi

if [ "$MR_NEEDS_RESTART" = "1" ]; then
  restart_moonraker
fi

echo ""
echo "Installation complete!"
echo "Open Fluidd at http://<your-k2-ip>:4408 and do a hard refresh (Ctrl+Shift+R)."

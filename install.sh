#!/bin/sh
# K2 Plus Fluidd CFS Card Installer / Uninstaller
# Compatible with OpenWrt / BusyBox /bin/ash on Creality K2 Plus.
#
# One-line install directly from GitHub on your K2 Plus (via SSH as root):
#   wget -qO- https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh | sh
#   # or if BusyBox wget has SSL cert issues:
#   wget --no-check-certificate -qO- https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh | sh
#
# One-line uninstall:
#   wget -qO- https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh | sh -s -- uninstall
#
# Local usage (if cloned / copied onto printer):
#   sh install.sh
#   sh install.sh uninstall
#
# Optional environment variables:
#   FLUIDD_DIR=/usr/share/fluidd
#   REPO_RAW_URL=https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main

set -e

FLUIDD_DIR="${FLUIDD_DIR:-/usr/share/fluidd}"
REPO_RAW_URL="${REPO_RAW_URL:-https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main}"
INDEX_HTML="$FLUIDD_DIR/index.html"
BACKUP_HTML="$FLUIDD_DIR/index.html.cfs-bak"
TARGET_JS="$FLUIDD_DIR/cfs-card.js"
TARGET_MATS="$FLUIDD_DIR/cfs-materials.json"
SCRIPT_TAG='<script src="/cfs-card.js" defer></script>'

TMP_DOWNLOAD=""
cleanup() {
  if [ -n "$TMP_DOWNLOAD" ] && [ -f "$TMP_DOWNLOAD" ]; then
    rm -f "$TMP_DOWNLOAD"
  fi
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

if [ ! -f "$INDEX_HTML" ]; then
  echo "Error: Fluidd index.html not found at $INDEX_HTML" >&2
  echo "Set FLUIDD_DIR=/path/to/fluidd if Fluidd is installed elsewhere." >&2
  exit 1
fi

if [ "$1" = "uninstall" ] || [ "$1" = "--uninstall" ]; then
  echo "Uninstalling K2 Plus Fluidd CFS Card from $FLUIDD_DIR ..."
  if [ -f "$BACKUP_HTML" ]; then
    cp "$BACKUP_HTML" "$INDEX_HTML"
    rm -f "$BACKUP_HTML"
    echo "  Restored original $INDEX_HTML from backup."
  else
    TMP_HTML="${INDEX_HTML}.cfs-tmp"
    grep -v 'cfs-card\.js' "$INDEX_HTML" > "$TMP_HTML"
    mv "$TMP_HTML" "$INDEX_HTML"
    echo "  Removed cfs-card.js script tag from $INDEX_HTML."
  fi
  rm -f "$TARGET_JS" "$TARGET_MATS"
  echo "Done. Hard-refresh Fluidd (Ctrl+Shift+R) in your browser."
  exit 0
fi

# Locate cfs-card.js locally (when run as a file) or download from GitHub (when piped to sh)
SRC_JS=""
if [ -f "$0" ]; then
  SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
  if [ -f "$SCRIPT_DIR/cfs-card.js" ]; then
    SRC_JS="$SCRIPT_DIR/cfs-card.js"
  fi
fi

if [ -z "$SRC_JS" ]; then
  TMP_DOWNLOAD="/tmp/cfs-card.js.$$"
  echo "Downloading cfs-card.js from $REPO_RAW_URL/cfs-card.js ..."
  download_file "$REPO_RAW_URL/cfs-card.js" "$TMP_DOWNLOAD"
  if [ ! -s "$TMP_DOWNLOAD" ] || ! grep -q '__K2_CFS_CARD_LOADED__' "$TMP_DOWNLOAD"; then
    echo "Error: downloaded cfs-card.js looks invalid or incomplete." >&2
    exit 1
  fi
  SRC_JS="$TMP_DOWNLOAD"
fi

echo "Installing K2 Plus Fluidd CFS Card into $FLUIDD_DIR ..."

# 1. Preserve original index.html once
if [ ! -f "$BACKUP_HTML" ]; then
  cp "$INDEX_HTML" "$BACKUP_HTML"
  echo "  Backed up $INDEX_HTML -> $BACKUP_HTML"
fi

# 2. Copy widget script
cp "$SRC_JS" "$TARGET_JS"
chmod 644 "$TARGET_JS"
echo "  Installed $TARGET_JS"

# 3. Inject script tag into index.html (idempotent)
if grep -q 'cfs-card\.js' "$INDEX_HTML"; then
  echo "  Script tag already present in $INDEX_HTML (updated cfs-card.js in place)."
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
  echo "  Injected script tag into $INDEX_HTML"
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

echo ""
echo "Installation complete!"
echo "Open Fluidd at http://<your-k2-ip>:4408 and do a hard refresh (Ctrl+Shift+R)."

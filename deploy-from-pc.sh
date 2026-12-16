#!/bin/sh
# Deploy the K2 Series (K2 / K2 Pro / K2 Plus) Fluidd CFS Card & Native Camera Fix from your computer via SSH.
# Uses `scp -O` (legacy SCP) because K2 series Dropbear does not include sftp-server.
#
# Usage:
#   sh deploy-from-pc.sh <k2-printer-ip>
#   sh deploy-from-pc.sh <k2-printer-ip> --camera-only
#   sh deploy-from-pc.sh <k2-printer-ip> uninstall

set -e

if [ -z "$1" ]; then
  echo "Usage: sh $0 <k2-printer-ip> [uninstall|--camera-only|--skip-camera]" >&2
  echo "Example: sh $0 192.168.1.50" >&2
  exit 1
fi

PRINTER_IP="$1"
shift
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REMOTE_DIR="/tmp/k2-fluidd-cfs"

echo "Connecting to root@$PRINTER_IP ..."
ssh "root@$PRINTER_IP" "mkdir -p $REMOTE_DIR"

echo "Copying files with legacy SCP (-O)..."
scp -O \
  "$SCRIPT_DIR/cfs-card.js" \
  "$SCRIPT_DIR/camera.html" \
  "$SCRIPT_DIR/snapshot.html" \
  "$SCRIPT_DIR/k2_extras.py" \
  "$SCRIPT_DIR/install.sh" \
  "root@$PRINTER_IP:$REMOTE_DIR/"

ssh "root@$PRINTER_IP" "sh $REMOTE_DIR/install.sh $* && rm -rf $REMOTE_DIR"

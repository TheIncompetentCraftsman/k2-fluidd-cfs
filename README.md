# K2 Plus CFS Dashboard Card for Fluidd

A lightweight, self-contained dashboard card that adds Creality Filament System (CFS) status and controls directly to your K2 Plus Fluidd web UI (`http://<printer-ip>:4408`), without replacing or rebuilding Fluidd.

## Quick Install (Directly from GitHub on Your K2 Plus)

1. Enable root SSH on your K2 Plus touchscreen (**Settings → General → Root Account Information**; default login is `root` / `creality_2024`).
2. SSH into your K2 Plus (`ssh root@<your-k2-ip>`) and run:

```sh
wget --no-check-certificate -qO- https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh | sh
```
*(Stock K2 Plus uses BusyBox `wget` and does not include `curl`. If your BusyBox `wget` doesn't support HTTPS, use `python3` instead:)*
```sh
python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh
```

3. Open Fluidd (`http://<your-k2-ip>:4408`) and hard-refresh (`Ctrl+Shift+R` / `Cmd+Shift+R`).

### Update
Re-run the exact same install command above — it updates `/usr/share/fluidd/cfs-card.js` in place without duplicating the script tag or overwriting your original `index.html.cfs-bak` backup.

### Uninstall
```sh
wget --no-check-certificate -qO- https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh | sh -s -- uninstall
```
This restores your original `/usr/share/fluidd/index.html` from `/usr/share/fluidd/index.html.cfs-bak` and removes `cfs-card.js` and `cfs-materials.json`.

---

## Alternative: Deploy from a PC/Mac/Linux Computer

```sh
git clone https://github.com/TheIncompetentCraftsman/k2-fluidd-cfs.git
cd k2-fluidd-cfs
sh deploy-from-pc.sh <your-k2-ip>
```
> `deploy-from-pc.sh` uses `scp -O` (legacy SCP) because K2 Plus Dropbear does not include `sftp-server`.

---

## What It Shows

- **Connected CFS units (`T1`–`T4`)** with firmware version, internal temperature (°C), and color-coded humidity (% RH)
- **All 4 slots (`A`–`D`) per unit**:
  - Filament color spool swatch (decodes Creality's 7-character `color_value` format like `0000000` / `0ffffff`, with contrast-aware borders for black & white spools)
  - Material name resolved from live `box.same_material`, your printer's own `/mnt/UDISK/creality/userdata/box/material_database.json` (extracted automatically on install), and a built-in Creality/Generic material ID table
  - Active/loaded slot badge (`Loaded`), RFID vs. `Manual` badge, vendor name, and remaining % bar (when reported by RFID)
- **Active tool remaps** from `box.map` (only displays non-identity remaps, e.g., `T2A → T1B`)
- **System flags**: CFS connection/enable status, Auto-Refill status, and filament runout alerts
- **Real-time updates**: Moonraker WebSocket (`printer.objects.subscribe`) with low-overhead HTTP polling fallback (paused when tab is hidden)
- **Native Fluidd look**: Automatically matches Fluidd's Dark & Light themes and lets you cycle placement (`Left` / `Right` / `Top full-width`) or collapse the card

## Controls (With Safety Locks)

All motion/filament controls require a 1-click inline confirmation and are **automatically locked** whenever `print_stats.state` is `printing` or `paused`:

| Action | K2 Plus G-code Executed |
| --- | --- |
| **Load Slot** | Unloads active slot if needed, then `SAVE_GCODE_STATE` → `BOX_GO_TO_EXTRUDE_POS` → `CR_BOX_PRE_OPT` → `CR_BOX_EXTRUDE TNN=<slot>` → `CR_BOX_WASTE` → `CR_BOX_FLUSH TNN=<slot>` → `CR_BOX_END_OPT` → `BOX_MOVE_TO_SAFE_POS` → `RESTORE_GCODE_STATE` |
| **Unload** | `BOX_QUIT_MATERIAL` (auto-detected via `/printer/gcode/help`, with `CR_BOX_CUT` + `CR_BOX_RETRUDE` fallback) |
| **Scan RFID** | `BOX_INFO_REFRESH ADDR=<1-4> NUM=15` |
| **Auto-Refill** | `BOX_ENABLE_AUTO_REFILL ENABLE=<0\|1>` |
| **Clear Error** | `BOX_ERROR_CLEAR` |

## Firmware Updates

K2 Plus OTA updates replace `/usr/share/fluidd/` (or switch A/B rootfs). After a firmware update, simply re-run the one-line install command above to re-apply the card.

## Local Preview

Open [demo.html](demo.html) in any browser to preview the card using sample K2 Plus `box` JSON data and simulate all controls without connecting to a printer.

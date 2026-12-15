# K2 Plus CFS & AI/Calibration Dashboard Cards for Fluidd

A lightweight, self-contained Fluidd drop-in script for the **Creality K2 Plus** (`http://<printer-ip>:4408`). Adds **two** native Fluidd-styled dashboard cards without replacing or rebuilding Fluidd:

1. **CFS Filament System** — Live CFS units (`T1`–`T4`), External Spool Holder (`Box 0`), CFS settings, full filament slot editor, and safe Load/Unload/Scan RFID controls.
2. **K2 AI & Calibration** — Separate tile for AI camera detection toggles & sensitivity, Waste Chute Blockage detection, Auto Pressure Advance, Flow Ratio calibration, Heated Bed Deformation calibration, Smart Chamber Light, and Power-Loss Recovery.

Connects directly from your browser to both **Moonraker** (`:4408` / `:7125`) and Creality's local WebSocket (**port `9999`**).

## Quick Install (Directly from GitHub on Your K2 Plus)

1. Enable root SSH on your K2 Plus touchscreen (**Settings → General → Root Account Information**; default login is `root` / `creality_2024`).
2. SSH into your K2 Plus (`ssh root@<your-k2-ip>`) and run:

```sh
python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh
```
*(Uses the K2 Plus built-in `python3` because stock BusyBox lacks `curl` and HTTPS-enabled `wget`.)*

3. Open Fluidd (`http://<your-k2-ip>:4408`) and hard-refresh (`Ctrl+Shift+R` / `Cmd+Shift+R`).

### Update
Re-run the exact same install command above — it updates `/usr/share/fluidd/cfs-card.js` in place without duplicating the script tag or overwriting your original `index.html.cfs-bak` backup.

### Uninstall
```sh
python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh -s -- uninstall
```
This restores your original `/usr/share/fluidd/index.html` from `/usr/share/fluidd/index.html.cfs-bak` and removes `cfs-card.js` and `cfs-materials.json`.

---

## Features

### 1. CFS Filament System Card
- **CFS Settings** (via port `9999` `boxConfig`):
  - **Insertion Detection** (`cAutoFeed`)
  - **Startup Detection** (`cSelfTest`)
  - **Auto-Refill** (`autoRefill`)
- **All Connected CFS Units (`T1`–`T4`) + External Spool Holder (`Box 0`)**:
  - Filament color spool swatch (contrast-aware borders for black & white spools)
  - Brand, Type, Name, Nozzle Min/Max Temp (°C), Pressure Advance (PA), RFID/Manual/Loaded badges, and remaining % bar for RFID spools
  - Internal temperature (°C) and color-coded humidity (% RH)
  - Active non-identity tool remaps from `box.map` (e.g., `T2A → T1B`)
- **Click-to-Edit Filament Modal** (via port `9999` `modifyMaterial`):
  - Quick Preset picker populated from the printer's own filament catalog (`reqMaterials` + `/mnt/UDISK/creality/userdata/box/material_database.json`)
  - Edit **Brand**, **Type**, **Filament Name**, **Color** (color picker + quick swatches + hex), **Min/Max Nozzle Temp**, and **PA (Pressure Advance)**
  - Syncs directly with the K2 Plus touchscreen and Creality Print *(official encrypted Creality RFID slots with `editStatus: 0` remain read-only as enforced by firmware)*
- **Safe Filament Controls** (inline confirmation + automatically locked while printing or paused):
  - **Load / Unload** (native K2 `feedInOrOut` on port `9999`, with Moonraker `BOX_QUIT_MATERIAL` / `CR_BOX_*` G-code fallback)
  - **Scan RFID** (`BOX_INFO_REFRESH ADDR=<1-4> NUM=15`)
  - **Clear Error** (`cleanErr` + `BOX_ERROR_CLEAR`)

### 2. K2 AI & Calibration Card (Separate Dashboard Tile)
- **AI Camera Detection** (via port `9999`):
  - **AI Detection Sensitivity** (`aiMode`: Low / Med / High)
  - **AI Master Switch** (`aiSw`)
  - **Spaghetti / Print Failure Detection** (`aiDetection`)
  - **Pause on Failure** (`aiPausePrint`)
  - **First-Layer Check** (`aiFirstFloor`)
  - **Waste Chute Blockage Detection** (`waste_Switch`)
- **Calibration & Print Settings**:
  - **Auto Pressure Advance** (`flow_Em_Detect`)
  - **Flow Ratio Calibration** (`flowDetect`) & **Flow Calibration Mode** (`flow_Detect_Mode`: Auto / Always)
  - **Heated Bed Deformation Calibration** (`hotbedWaitSw`)
  - **Smart Chamber Light** (`smartLightSw`)
  - **Power-Loss Recovery** (`powerLossSw`)
- Built-in **Port 9999 WebSocket debug log** (toggle via the `i` icon in the card header) to inspect live messages and acknowledgments.

Both cards match Fluidd's Dark & Light themes, can be collapsed independently, and can be moved between **Left column**, **Right column**, and **Top full-width**.

---

## Alternative: Deploy from a PC/Mac/Linux Computer

```sh
git clone https://github.com/TheIncompetentCraftsman/k2-fluidd-cfs.git
cd k2-fluidd-cfs
sh deploy-from-pc.sh <your-k2-ip>
```
> `deploy-from-pc.sh` uses `scp -O` (legacy SCP) because K2 Plus Dropbear does not include `sftp-server`.

## Firmware Updates

K2 Plus OTA updates replace `/usr/share/fluidd/` (or switch A/B rootfs). After a firmware update, simply re-run the one-line install command above.

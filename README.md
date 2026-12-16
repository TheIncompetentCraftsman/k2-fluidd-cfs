# K2 Series (K2 / K2 Pro / K2 Plus) CFS, Tools & Camera Enhancements for Fluidd

A lightweight, self-contained Fluidd drop-in mod for the **Creality K2, K2 Pro, and K2 Plus** (`http://<printer-ip>:4408`). Without replacing Fluidd or modifying Creality's camera/Creality Print services, it adds:

1. **CFS Filament System** — Live CFS units (`T1`–`T4`), External Spool Holder (`Box 0`), CFS settings, Auto-Refill backup pairing badges, full slot editor with Moonraker-synced custom presets & manual spool weight tracking, safe active-slot Load/Unload/Scan RFID controls, and a **Print with CFS Slot Mapping** launcher.
2. **K2 Controls & Tools** — Tabbed dashboard tile covering:
   - **Controls**: AI camera switches (`aiSw`, `aiDetection`, `aiPausePrint`, `aiFirstFloor`), core printer controls (`Chamber Light`, `Power-Loss Recovery`, `Filament Runout`, `Time-Lapse Video`), **Print Speed Mode** (`Silent 50%` / `Standard 100%` / `Sport 125%` / `Hyper 150%`), and **Browser Notifications, Sound Chimes & Live Tab Title**.
   - **Preheat & Tools**: Live Nozzle/Bed/Chamber strip, one-click **Material Preheat & Chamber Heat-Soak** presets with countdown timer/alert, **Waste-Chute Filament Purge/Flush**, and safe auto-detected K2 maintenance macros (Nozzle Wipe, Cut Filament, Maintenance Park, Auto Bed Mesh, Input Shaper).
   - **Timelapses**: Browse, play in-browser, download, and delete recorded K2 `.mp4` time-lapse videos directly from Fluidd (via the optional standalone `k2_extras.py` Moonraker component).
   - **Health & Errors**: Live `/mnt/UDISK` free-space meter & low-disk warnings, built-in **K2 / CFS Error Code Decoder** (live + searchable lookup), Moonraker print history totals, and hour-based **Maintenance Schedule** tracker.
3. **Fluidd Native Camera Card Fix (Enhanced)** — Enables Fluidd's built-in **Camera** dashboard card, fullscreen view, and **Settings → Cameras** using the K2 series local WebRTC stream (`:8000/call/webrtc_local`) via `/camera.html`, with fast LAN connect, **Chamber / Nozzle Camera switcher** (auto-detected for K2 Pro / K2 Plus; auto powers on/off the toolhead nozzle camera via `k2_extras.py` with live ~1 fps & single-shot modes), Chamber Light toggle, toggleable mini telemetry HUD, digital zoom/pan, Picture-in-Picture (PiP), PNG/JPG snapshots, and auto-disconnect when the tab is hidden so Creality Print always has clean camera access.
4. **Creality Slicer / Creality Print G-code Thumbnail Fix** — Patches Moonraker's `metadata.py` (with `.cfs-bak` backup & clean uninstall) so Fluidd extracts and displays thumbnails and slicer metadata from files uploaded by **Creality Print / Creality Slicer** (both `; thumbnail begin WxH` and legacy `; png begin` / `; jpg begin` blocks, across all slicers including `UnknownSlicer`, Cura, OrcaSlicer, and BambuStudio). Also includes an on-demand `POST /server/k2/metascan` helper (since K2 Moonraker v0.8.0 lacks `/server/files/metascan`) and a one-click **Rescan Thumbnails** button with live progress in the Health & Errors tab so already-uploaded G-code files get thumbnails without re-uploading.

Connects directly from your browser to both **Moonraker** (`:4408` / `:7125`) and Creality's local WebSocket (**port `9999`**).

## Supported Models (Auto-Detected)

| Feature | K2 (`260³`) | K2 Pro (`300³`) | K2 Plus (`350³`) |
| --- | --- | --- | --- |
| **CFS Filament System & Port 9999 Controls** | Supported | Supported | Supported |
| **Chamber Camera (WebRTC `:8000`) + HUD** | Supported | Supported | Supported |
| **Toolhead Nozzle Camera Switcher** | Auto-hidden when unavailable | Supported (auto-detected) | Supported |
| **Active Chamber Heater / Heat-Soak** | Auto-adapts to Bed Heat-Soak | Supported | Supported |
| **Maintenance Park & Purge Max Temp** | Auto-centered (`X130`) / `300°C` | Auto-centered (`X150`) / `300°C` | Auto-centered (`X175`) / `320°C` |

## Quick Install (Directly from GitHub on Your K2 Printer)

1. Enable root SSH on your K2 touchscreen (**Settings → General → Root Account Information**; note your printer's IP address and confirm root access is enabled).
2. Connect to your K2 printer over SSH:
   - **Windows (using [PuTTY](https://www.putty.org/)):**
     - Open **PuTTY**
     - **Host Name (or IP address):** `<your-k2-ip>` *(e.g. `192.168.1.50`)*
     - **Port:** `22`
     - **Connection type:** `SSH`
     - Click **Open** (click **Accept** if prompted about the host key on first connection)
     - **login as:** `root`
     - **password:** `creality_2024` *(nothing will appear on screen while typing — press Enter when done)*
     - *(Tip: right-click inside the PuTTY window to paste the install command below.)*
   - **macOS / Linux / Windows Terminal:** run `ssh root@<your-k2-ip>` (password: `creality_2024`).
3. Once logged in, paste and run:

```sh
python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh
```
*(Uses the K2 built-in `python3` because stock BusyBox lacks `curl` and HTTPS-enabled `wget`.)*

4. Open Fluidd (`http://<your-k2-ip>:4408`) and hard-refresh (`Ctrl+Shift+R` / `Cmd+Shift+R`).

### Update
Re-run the exact same install command above — it updates `/usr/share/fluidd/cfs-card.js`, `camera.html`, `snapshot.html`, and `k2_extras.py` in place without duplicating config sections or overwriting your `.cfs-bak` backups.

### Uninstall
```sh
python3 -c "import urllib.request,ssl; print(urllib.request.urlopen('https://raw.githubusercontent.com/TheIncompetentCraftsman/k2-fluidd-cfs/main/install.sh',context=ssl._create_unverified_context()).read().decode())" | sh -s -- uninstall
```
This restores your original `/usr/share/fluidd/index.html`, `/usr/share/moonraker/components/webcam.py`, `/usr/share/moonraker/components/file_manager/metadata.py`, and `/usr/share/moonraker/moonraker.conf` from `.cfs-bak` backups, removes `cfs-card.js`, `cfs-materials.json`, `camera.html`, `snapshot.html`, `k2_extras.py`, and the `/usr/share/fluidd/timelapses` symlink, and restarts Moonraker.

### Optional Install Flags
- Camera fix only: append `sh -s -- --camera-only`
- Skip camera fix: append `sh -s -- --skip-camera`
- Skip Creality thumbnail fix: append `sh -s -- --skip-thumbnails`
- Skip `k2_extras.py` Moonraker component (timelapse/disk/metascan endpoints): append `sh -s -- --skip-extras`

---

## Feature Highlights

### 1. CFS Filament System Card
- **CFS Settings** (via port `9999` `boxConfig`): **Insertion Detection** (`cAutoFeed`), **Startup Detection** (`cSelfTest`), and **Auto-Refill** (`autoRefill`).
- **Auto-Refill Pair Highlighting**: Automatically detects matching material + color slots and shows a `⇄` backup badge so you know before an overnight print which spools will seamlessly Auto-Refill.
- **Enhanced Slot Editor Modal**:
  - **Custom Presets** saved to Moonraker's built-in database (`k2_fluidd_cfs` namespace) so they sync across devices, grouped above the K2 Filament Database.
  - **Copy From Slot** and **Clear Slot** one-click actions.
  - **Manual Spool Weight Estimator**: Enter remaining grams for non-RFID spools and automatically deduct filament usage as prints run.
- **Print with CFS**: Browse Moonraker G-codes, automatically filter out unused slicer project presets to show only the filament(s) actually used by the print, visually pick from your live **CFS Filament System** slots (`CFS #1 (T1)`–`T4` with `Loaded` badges) or **External Spool Holder** (with material mismatch warnings), toggle Auto Bed Mesh, and start printing straight from Fluidd.
- **Safe Filament Controls**: Active-slot Load/Unload (correctly targets the active `boxId` and `slotIdx` across chained CFS units `T1`–`T4`), Scan RFID, and Clear Error.

### 2. K2 Controls & Tools Card
- **Controls Tab**: AI camera toggles, core hardware toggles, **Print Speed Mode** (`50% / 100% / 125% / 150%`), **Live Tab Title** (`64% · 1h 12m • K2 / K2 Pro / K2 Plus`), and **Browser Notifications & Sound Chimes** (print complete, paused/AI alert, errors, high CFS humidity, heat-soak complete).
- **Preheat & Tools Tab**: Live Nozzle/Bed/Chamber readouts, **Material Preheat & Chamber Heat-Soak** presets with countdown timer, custom **Waste-Chute Filament Purge/Flush**, and safe maintenance macros (Nozzle Wipe, Cut Filament, Maintenance Park, Auto Bed Mesh, Input Shaper).
- **Timelapses Tab**: Lists recorded K2 `.mp4` videos from `/mnt/UDISK/creality/userdata/delay_image/video/` with in-browser player, 1-click download, and safe deletion to free up disk space.
- **Health & Errors Tab**: Live `/mnt/UDISK` storage bar (with low-space warnings), live + searchable **K2 / CFS Error Code Decoder** (`FR*`, `CM*`, `TC*`, `TE*`, `XS*`, `FO*`), Moonraker print history totals, and an interactive **Maintenance Schedule** tracker.

### 3. Enhanced Fluidd Native Camera Card (`camera.html`)
- Performs the native WebRTC handshake against `http://<printer-ip>:8000/call/webrtc_local` (with `?nostun=1` option for fully offline networks).
- **Chamber / Nozzle Camera Switcher**: On K2 Pro and K2 Plus, toggle directly to the toolhead nozzle camera (`1600×1200` via `k2_extras.py` + Creality's `ai_capture`, zero conflicts with `cam_sub_app`). Automatically runs `load_ai_nozzle_cam_power_on` when opened, supports both **Live (~1 fps)** and **Single-shot** modes, and automatically powers off the nozzle camera & LED on switch-back, pause, tab hide, or after 45 s of inactivity. Automatically hides when a nozzle camera is unavailable (e.g., base K2).
- Hover controls: **Chamber / Nozzle toggle**, **Chamber Light toggle**, **Mini Telemetry HUD toggle** (status, nozzle/bed/chamber temps, layer, ETA, bottom progress bar), **Digital Zoom & Pan** (`1x`–`4x` + drag), **Picture-in-Picture (PiP)**, **Fullscreen**, **Pause/Resume**, **Reconnect/Grab**, and **Snapshot**.
- Releases the WebRTC stream, nozzle camera power, and light WebSocket automatically when the tab is hidden so Creality Print always has clean camera access.

---

## Deploy from a PC/Mac/Linux Computer

```sh
git clone https://github.com/TheIncompetentCraftsman/k2-fluidd-cfs.git
cd k2-fluidd-cfs
sh deploy-from-pc.sh <your-k2-ip>
```
> `deploy-from-pc.sh` uses `scp -O` (legacy SCP) because K2 series Dropbear does not include `sftp-server`.

## Firmware Updates
K2 OTA updates replace `/usr/share/fluidd/` (or switch A/B rootfs). After a firmware update, simply re-run the one-line install command above.

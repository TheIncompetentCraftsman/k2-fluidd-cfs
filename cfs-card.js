/**
 * K2 Series (K2 / K2 Pro / K2 Plus) CFS & AI/Calibration Dashboard Cards for Fluidd (v2.0)
 *
 * Self-contained drop-in script for /usr/share/fluidd/cfs-card.js
 * Renders TWO native Fluidd-styled dashboard cards:
 *   1. CFS Filament System — live slots (CFS T1-T4 + External Spool Holder),
 *      CFS settings (Insertion Detection, Startup Detection, Auto-Refill),
 *      full slot editor (Brand, Type, Name, Color, Nozzle Min/Max Temp, PA),
 *      and safe Load / Unload / Scan RFID / Clear Error controls.
 *   2. K2 AI & Calibration — AI detection toggles & sensitivity (aiMode),
 *      Waste Chute Blockage Detection (waste_Switch), Auto Pressure Advance
 *      (flow_Em_Detect), Flow Ratio Calibration (flowDetect / flow_Detect_Mode),
 *      Heated Bed Deformation Calibration (hotbedWaitSw), and Smart Light.
 *
 * Connects to BOTH Moonraker (:4408/:7125) and Creality's local WebSocket
 * (:9999) directly from the browser. Zero external dependencies.
 */
(function () {
  'use strict';

  if (window.__K2_CFS_CARD_LOADED__) return;
  window.__K2_CFS_CARD_LOADED__ = true;

  // =========================================================================
  // Configuration (override via window.K2_CFS_CONFIG before script loads)
  // =========================================================================
  const USER_CFG = window.K2_CFS_CONFIG || {};
  const CONFIG = {
    pollIntervalMs: USER_CFG.pollIntervalMs || 4000,
    wsReconnectBaseMs: 2000,
    wsReconnectMaxMs: 30000,
    confirmTimeoutMs: 6500,
    moonrakerUrl: USER_CFG.moonrakerUrl || null,
    crealityWsUrl: USER_CFG.crealityWsUrl || null, // null = ws://<hostname>:9999
    storagePrefix: 'k2_cfs_v2_',
    materialsJsonUrl: '/cfs-materials.json',
    macros: Object.assign(
      {
        unload: null,
        load: null,
        refreshRfid: null,
        autoRefill: null,
        clearError: null,
      },
      USER_CFG.macros || {}
    ),
  };

  // =========================================================================
  // Built-in Creality / Generic Material Presets (merged with printer DB)
  // =========================================================================
  const BUILTIN_MATERIALS = {
    '00001': { id: '00001', name: 'Generic PLA', brand: 'Generic', type: 'PLA', minTemp: 190, maxTemp: 240, pressure: 0.04 },
    '00002': { id: '00002', name: 'Generic PLA-Silk', brand: 'Generic', type: 'PLA-Silk', minTemp: 190, maxTemp: 230, pressure: 0.04 },
    '00003': { id: '00003', name: 'Generic PETG', brand: 'Generic', type: 'PETG', minTemp: 220, maxTemp: 270, pressure: 0.1 },
    '00004': { id: '00004', name: 'Generic ABS', brand: 'Generic', type: 'ABS', minTemp: 240, maxTemp: 280, pressure: 0.04 },
    '00005': { id: '00005', name: 'Generic TPU', brand: 'Generic', type: 'TPU', minTemp: 200, maxTemp: 240, pressure: 0.08 },
    '00006': { id: '00006', name: 'Generic PLA-CF', brand: 'Generic', type: 'PLA-CF', minTemp: 200, maxTemp: 240, pressure: 0.04 },
    '00007': { id: '00007', name: 'Generic ASA', brand: 'Generic', type: 'ASA', minTemp: 240, maxTemp: 280, pressure: 0.04 },
    '00008': { id: '00008', name: 'Generic PA', brand: 'Generic', type: 'PA', minTemp: 250, maxTemp: 300, pressure: 0.04 },
    '00009': { id: '00009', name: 'Generic PA-CF', brand: 'Generic', type: 'PA-CF', minTemp: 260, maxTemp: 300, pressure: 0.04 },
    '00014': { id: '00014', name: 'Generic PETG-CF', brand: 'Generic', type: 'PETG-CF', minTemp: 230, maxTemp: 270, pressure: 0.08 },
    '01001': { id: '01001', name: 'Hyper PLA', brand: 'Creality', type: 'PLA', minTemp: 190, maxTemp: 230, pressure: 0.04 },
    '01002': { id: '01002', name: 'Hyper PLA-CF', brand: 'Creality', type: 'PLA-CF', minTemp: 190, maxTemp: 230, pressure: 0.04 },
    '01004': { id: '01004', name: 'Hyper ABS', brand: 'Creality', type: 'ABS', minTemp: 230, maxTemp: 270, pressure: 0.04 },
    '02001': { id: '02001', name: 'CR-PLA', brand: 'Creality', type: 'PLA', minTemp: 190, maxTemp: 230, pressure: 0.04 },
    '03001': { id: '03001', name: 'CR-Silk', brand: 'Creality', type: 'PLA-Silk', minTemp: 190, maxTemp: 230, pressure: 0.04 },
    '06001': { id: '06001', name: 'CR-PETG', brand: 'Creality', type: 'PETG', minTemp: 220, maxTemp: 260, pressure: 0.07 },
    '06002': { id: '06002', name: 'Hyper PETG', brand: 'Creality', type: 'PETG', minTemp: 220, maxTemp: 260, pressure: 0.07 },
    '08001': { id: '08001', name: 'CR-ABS', brand: 'Creality', type: 'ABS', minTemp: 240, maxTemp: 270, pressure: 0.04 },
    '09001': { id: '09001', name: 'Hyper PETG', brand: 'Creality', type: 'PETG', minTemp: 220, maxTemp: 260, pressure: 0.07 },
    '09002': { id: '09002', name: 'Hyper PETG-CF', brand: 'Creality', type: 'PETG-CF', minTemp: 230, maxTemp: 270, pressure: 0.07 },
  };

  const QUICK_COLORS = [
    '#000000', '#ffffff', '#9e9e9e', '#e53935', '#fb8c00', '#fdd835',
    '#43a047', '#00acc1', '#1e88e5', '#5e35b1', '#d81b60', '#795548',
  ];

  const SLOT_LETTERS = ['A', 'B', 'C', 'D'];
  const UNIT_KEYS = ['T1', 'T2', 'T3', 'T4'];

  const MATERIAL_DENSITY = {
    PLA: 1.24, 'PLA-CF': 1.29, 'PLA-SILK': 1.24, PETG: 1.27, 'PETG-CF': 1.32,
    ABS: 1.04, ASA: 1.07, TPU: 1.21, PA: 1.14, 'PA-CF': 1.20, PC: 1.20, PVA: 1.23,
  };

  const PREHEAT_PRESETS = [
    { id: 'pla', label: 'PLA Ready', bed: 55, nozzle: 150, chamber: 0, soakMin: 0, desc: 'Bed 55°C · Nozzle 150°C' },
    { id: 'petg', label: 'PETG Ready', bed: 75, nozzle: 150, chamber: 0, soakMin: 0, desc: 'Bed 75°C · Nozzle 150°C' },
    { id: 'abs', label: 'ABS / ASA Soak', bed: 100, nozzle: 150, chamber: 55, soakMin: 15, desc: 'Bed 100°C · Chamber 55°C · 15m' },
    { id: 'pa', label: 'PA / Nylon Soak', bed: 100, nozzle: 160, chamber: 60, soakMin: 20, desc: 'Bed 100°C · Chamber 60°C · 20m' },
  ];

  const DEFAULT_MAINT_ITEMS = [
    { id: 'rods', name: 'Clean X Carbon Rods & Lube Y/Z Rails', intervalH: 100, tip: 'Wipe carbon rods with IPA (dry only, no grease on carbon). Light grease on Y/Z rods.' },
    { id: 'ptfe', name: 'Inspect PTFE Tubes & CFS Hub', intervalH: 150, tip: 'Check for wear bends, dust in the 4-way hub, and smooth filament travel.' },
    { id: 'nozzle', name: 'Check Nozzle Wear & Silicone Sock', intervalH: 200, tip: 'Inspect tip orifice and wipe heater block buildup (sooner for CF/GF filaments).' },
    { id: 'cutter', name: 'Check / Replace Filament Cutter Blade', intervalH: 250, tip: 'Dull cutter blades cause CFS retract jams (FR2836/CM2784).' },
    { id: 'filter', name: 'Replace Activated Carbon Air Filter', intervalH: 300, tip: 'Swap carbon filter cartridge inside the rear exhaust chamber.' },
  ];

  const K2_ERROR_CODES = {
    FR2834: { title: 'CFS Filament Feeding Timeout', fix: 'Check spool tangles, PTFE bends, and ensure filament tip is cut cleanly at 45°.' },
    FR2835: { title: 'CFS Filament Feed Resistance / Jam', fix: 'Inspect the CFS hub & extruder entry sensor for broken filament or debris.' },
    FR2836: { title: 'CFS Filament Retract / Unload Failed', fix: 'Verify the filament cutter blade cut cleanly; manually release extruder latch and pull stuck tail.' },
    FR2849: { title: 'Filament Runout / Break Detected', fix: 'Replace spool or clear broken piece in PTFE tube, then resume.' },
    FO2831: { title: 'CFS Communication / Connection Lost', fix: 'Check the 485 data cable between printer and CFS; power-cycle CFS if needed.' },
    CM2784: { title: 'CFS Buffer / Motor Overload', fix: 'Check for tangled spool, warped cardboard spool rim, or kinked PTFE tube.' },
    CM2785: { title: 'CFS Extruder Filament Not Detected', fix: 'Verify extruder hall sensor and push filament manually until sensor triggers.' },
    CM2788: { title: 'CFS Cutter Did Not Reset', fix: 'Check toolhead cutter lever for stuck filament stub or debris.' },
    CM2789: { title: 'Waste Chute / Poop Blockage', fix: 'Clear purged filament from the rear waste chute and wiper silicone pad.' },
    TC2841: { title: 'Chamber Heater Thermal Anomaly', fix: 'Ensure chamber door/lid are closed and chamber circulation fan is spinning.' },
    TC2842: { title: 'Chamber Temperature Sensor Fault', fix: 'Check chamber thermistor wiring or restart Klipper firmware.' },
    TE2564: { title: 'Nozzle Not Heating as Expected', fix: 'Check silicone sock, nozzle thermistor seating, and ceramic heater connector.' },
    KEY2564: { title: 'Extruder Heating Fault', fix: 'Check hotend thermistor/heater connection and silicone sock.' },
    KEY2509: { title: 'Bed Heating Fault', fix: 'Check heated bed thermistor and AC bed SSR wiring.' },
    XS2001: { title: 'Homing / Endstop Trigger Fault', fix: 'Check for obstructions on X/Y rails or build plate, then re-home.' },
    XS2002: { title: 'Z-Axis / Strain Gauge Probe Fault', fix: 'Clean nozzle tip and build plate surface before re-running leveling.' },
  };

  function decodeK2Error(rawCode, rawText) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (code && K2_ERROR_CODES[code]) {
      return Object.assign({ code: code }, K2_ERROR_CODES[code]);
    }
    const text = String(rawText || '');
    const m = /(FR\d{4}|FO\d{4}|CM\d{4}|TC\d{4}|TE\d{4}|XS\d{4}|KEY\d{4})/i.exec(code + ' ' + text);
    if (m) {
      const hit = m[1].toUpperCase();
      if (K2_ERROR_CODES[hit]) return Object.assign({ code: hit }, K2_ERROR_CODES[hit]);
    }
    if (/^FR|^FO/.test(code)) return { code: code, title: 'CFS Filament / Feed Error', fix: 'Inspect CFS spool seating, PTFE routing, and extruder filament sensor, then Clear Error.' };
    if (/^CM/.test(code)) return { code: code, title: 'CFS Motion / Buffer Error', fix: 'Check filament cutter lever, CFS buffer slider, and waste chute for jams.' };
    if (/^TC|^TE/.test(code)) return { code: code, title: 'Thermal / Heater Error', fix: 'Verify heaters, thermistors, and chamber door/fans before restarting.' };
    if (/^XS/.test(code)) return { code: code, title: 'Motion / Sensor Homing Error', fix: 'Check axes and build plate for obstructions, then home all axes.' };
    return { code: code || 'ERR', title: text || 'K2 Printer Error', fix: 'Check printer touchscreen and Klipper console for details, then Clear Error.' };
  }

  // =========================================================================
  // Persistent Preferences
  // =========================================================================
  function readPref(key, fallback) {
    try {
      const val = localStorage.getItem(CONFIG.storagePrefix + key);
      return val === null ? fallback : JSON.parse(val);
    } catch (_) {
      return fallback;
    }
  }

  function writePref(key, val) {
    try {
      localStorage.setItem(CONFIG.storagePrefix + key, JSON.stringify(val));
    } catch (_) {}
  }

  // =========================================================================
  // Shared Application State
  // =========================================================================
  const ORIG_DOC_TITLE = document.title || 'Fluidd';

  const DEFAULT_ALERTS_CFG = {
    tabTitle: true,
    desktop: false,
    sound: true,
    onComplete: true,
    onPause: true,
    onError: true,
    onHumidity: true,
    humidityLimit: 50,
    onSoakDone: true,
  };

  const state = {
    // Moonraker
    apiBase: null,
    box: null,
    printState: 'standby',
    prevPrintState: null,
    printFilename: '',
    printProgress: 0,
    printDuration: 0,
    filamentUsedMm: 0,
    lastFilamentUsedMm: 0,
    currentLayer: null,
    totalLayers: null,
    extruderTemp: null,
    extruderTarget: null,
    bedTemp: null,
    bedTarget: null,
    chamberObj: null,
    chamberTemp: null,
    chamberTarget: null,
    speedFactor: 1.0,
    lastUpdated: null,
    mrWsConnected: false,
    loading: true,
    error: null,
    gcodeHelp: null,
    printerObjects: [],
    printerModel: 'K2',
    printerModelFromWs: false,
    axisMin: null,
    axisMax: null,
    maxExtruderTemp: null,

    // Creality Port 9999 WebSocket
    c9999Connected: false,
    c9999LastMsg: null,
    c9999Log: [],
    lastK2Error: null,    // { code, raw, title, fix, ts }
    boxConfig: null,      // { autoRefill, cAutoFeed, cSelfTest, cAutoUpdateFilament }
    boxsInfo: null,       // { materialBoxs: [...], same_material: [...], enable }
    materialsCatalog: [], // Array of { id, brand, type, name, minTemp, maxTemp, pressure }
    materialDb: Object.assign({}, BUILTIN_MATERIALS),

    // Persistent User Extras (Moonraker DB + localStorage fallback)
    customPresets: readPref('custom_presets', []),
    spoolWeights: readPref('spool_weights', {}), // { T1A: { remainG: 820, capacityG: 1000 } }
    maintDone: readPref('maint_done', {}),       // { rods: 120.5 } (print hours when completed)
    alertsCfg: Object.assign({}, DEFAULT_ALERTS_CFG, readPref('alerts_cfg', {})),
    humidityAlertedAt: {},

    // Extras Data (Disk, History, Timelapses, Soak Timer)
    diskInfo: null,       // { path, total, used, free, percent, source }
    historyTotals: null,  // { total_jobs, total_time, total_filament_used, longest_print }
    timelapses: [],
    timelapseLoading: false,
    timelapseError: null,
    timelapsePreview: null, // { filename, url }
    soakTimer: null,      // { label, targetChamber, soakSec, startedAt, reachedAt, notified }
    thumbScanBusy: false,
    thumbScanProgress: null, // { done, total, updated }
    thumbScanStatus: null, // { total, scanned, updated, skipped }
    purgeTemp: readPref('purge_temp', 220),
    purgeLen: readPref('purge_len', 50),
    errorLookupQuery: '',

    // AI & Printer Controls (confirmed Port 9999 keys)
    ai: {
      aiSw: null,             // 0/1 AI master switch
      aiDetection: null,      // 0/1 Spaghetti / print failure detection
      aiPausePrint: null,     // 0/1 Pause on AI detection
      aiFirstFloor: null,     // 0/1 First-layer AI check
      powerLoss: null,        // 0/1 Power-loss recovery (set: powerLossSw)
      lightSw: null,          // 0/1 Chamber light
      materialDetect: null,   // 0/1 Filament runout detection
      videoElapse: null,      // 0/1 Time-lapse recording
    },
    aiConfirmedKeys: {},

    // UI State — CFS Card
    cfsCollapsed: readPref('cfs_collapsed', false),
    cfsPlacement: readPref('cfs_placement', 'left'),
    cfsShowDetails: readPref('cfs_details', false),
    cfsShowExternal: readPref('cfs_external', true),
    busyAction: null,
    cfsToast: null,
    pendingConfirm: null,

    // UI State — Modals
    editModal: null,
    printModal: null, // { loading, files, search, selectedFile, fileTools, mappings, autoLevel, useCfs, starting, metaError }

    // UI State — K2 Controls & Tools Card
    aiCollapsed: readPref('ai_collapsed', false),
    aiPlacement: readPref('ai_placement', 'right'),
    aiTab: readPref('ai_tab', 'controls'), // 'controls' | 'tools' | 'timelapses' | 'health'
    aiShowDebug: readPref('ai_debug', false),
    aiToast: null,
    aiPendingConfirm: null,
  };

  let cfsCardEl = null;
  let aiCardEl = null;
  let modalEl = null;

  let mrWs = null;
  let mrWsRetryMs = CONFIG.wsReconnectBaseMs;
  let mrWsTimer = null;
  let mrRpcId = 100;
  let pollTimer = null;

  let c9999Ws = null;
  let c9999RetryMs = CONFIG.wsReconnectBaseMs;
  let c9999Timer = null;

  let cfsToastTimer = null;
  let aiToastTimer = null;
  let mountDebounceTimer = null;
  let lastThemeDark = null;

  let lastCfsHtml = '';
  let lastAiHtml = '';
  let cfsPointerBusy = false;
  let aiPointerBusy = false;
  let cfsRenderDeferred = false;
  let aiRenderDeferred = false;
  let cfsPointerTimer = null;
  let aiPointerTimer = null;

  // =========================================================================
  // Helpers
  // =========================================================================
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isNoneVal(v) {
    if (v === null || v === undefined) return true;
    const s = String(v).trim().toLowerCase();
    return s === '' || s === 'none' || s === '-1' || s === 'null' || s === 'nan';
  }

  function parseColorHex(raw) {
    if (isNoneVal(raw)) return null;
    let s = String(raw).trim().replace(/^#/, '');
    if (s.length === 8 && /^[0-9a-fA-F]{8}$/.test(s)) s = s.slice(0, 6);
    if (s.length === 7 && /^[0-9a-fA-F]{7}$/.test(s)) s = s.slice(1);
    if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toLowerCase();
    return null;
  }

  function toCrealityColor(hex) {
    const clean = parseColorHex(hex) || '#ffffff';
    return '#0' + clean.slice(1).toLowerCase();
  }

  function colorLuminance(hex) {
    if (!hex || hex.length !== 7) return 0.5;
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function humidityLevel(rh) {
    const n = Number(rh);
    if (!Number.isFinite(n)) return 'neutral';
    if (n <= 30) return 'good';
    if (n <= 50) return 'warn';
    return 'bad';
  }

  function formatPa(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return '';
    return Number(n.toFixed(4)).toString();
  }

  function isPrintingOrPaused() {
    const st = String(state.printState || '').toLowerCase();
    return st === 'printing' || st === 'paused';
  }

  function normalizePrinterModel(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/k2[\s_-]*plus/i.test(s)) return 'K2 Plus';
    if (/k2[\s_-]*pro/i.test(s)) return 'K2 Pro';
    if (/\bk2\b/i.test(s)) return 'K2';
    return s.replace(/^creality[\s_-]+/i, '').trim() || 'K2';
  }

  function inferModelFromAxisMax(axisMax) {
    if (!Array.isArray(axisMax) || axisMax.length < 2) return null;
    const x = Number(axisMax[0]);
    if (!Number.isFinite(x) || x <= 0) return null;
    if (x >= 340) return 'K2 Plus';
    if (x >= 290) return 'K2 Pro';
    return 'K2';
  }

  function hasChamberHeater() {
    if (state.chamberObj && state.chamberObj.indexOf('heater_generic ') === 0) {
      return true;
    }
    if (state.printerObjects.length === 0 && hasCommand('M141') === true) {
      return true;
    }
    return false;
  }

  function getMaxPurgeTemp() {
    if (Number.isFinite(state.maxExtruderTemp) && state.maxExtruderTemp > 0) {
      // Klipper max_temp often includes a 10°C safety margin above rated hotend max (e.g. 310 for 300°C, 360 for 350°C)
      if (state.maxExtruderTemp <= 315) return Math.max(240, Math.min(300, Math.floor(state.maxExtruderTemp)));
      return Math.min(320, Math.floor(state.maxExtruderTemp));
    }
    return state.printerModel === 'K2 Plus' ? 320 : 300;
  }

  function getMaintenanceParkCoords() {
    const minX = Array.isArray(state.axisMin) && Number.isFinite(Number(state.axisMin[0])) ? Number(state.axisMin[0]) : 0;
    const minY = Array.isArray(state.axisMin) && Number.isFinite(Number(state.axisMin[1])) ? Number(state.axisMin[1]) : 0;
    const maxX = Array.isArray(state.axisMax) && Number.isFinite(Number(state.axisMax[0])) ? Number(state.axisMax[0]) : null;
    const maxY = Array.isArray(state.axisMax) && Number.isFinite(Number(state.axisMax[1])) ? Number(state.axisMax[1]) : null;
    const maxZ = Array.isArray(state.axisMax) && Number.isFinite(Number(state.axisMax[2])) ? Number(state.axisMax[2]) : null;
    const x = maxX != null && maxX > minX ? Math.round((minX + maxX) / 2) : 130;
    const y = maxY != null && maxY > minY ? Math.max(Math.ceil(minY + 10), Math.min(40, Math.round(maxY * 0.15))) : 40;
    const z = maxZ != null && maxZ > 20 ? Math.min(150, Math.round(maxZ * 0.5)) : 130;
    return { x: x, y: y, z: z };
  }

  function hasCommand(cmdName) {
    if (!state.gcodeHelp) return null;
    return Object.prototype.hasOwnProperty.call(state.gcodeHelp, cmdName.toUpperCase());
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm';
    return s + 's';
  }

  function fmtBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
    return n + ' B';
  }

  function mmToGrams(mm, matType) {
    const t = String(matType || 'PLA').toUpperCase();
    const density = MATERIAL_DENSITY[t] || MATERIAL_DENSITY[t.split('-')[0]] || 1.24;
    const volCm3 = (Number(mm) || 0) * Math.PI * 0.875 * 0.875 / 1000;
    return volCm3 * density;
  }

  function getActiveSlotObj() {
    const units = buildUnifiedUnits().filter(function (u) { return u.connected; });
    for (let i = 0; i < units.length; i++) {
      const found = units[i].slots.find(function (s) { return s.active; });
      if (found) return found;
    }
    return null;
  }

  function buildRefillPairs(units) {
    const groups = {};
    const pairsBySlot = {};
    const allSlots = [];
    for (let i = 0; i < units.length; i++) {
      if (!units[i].connected) continue;
      for (let j = 0; j < units[i].slots.length; j++) {
        const s = units[i].slots[j];
        if (s.occupied) allSlots.push(s);
      }
    }
    // Group by normalized material type + color (matches Creality auto-refill rule)
    for (let i = 0; i < allSlots.length; i++) {
      const s = allSlots[i];
      if (!s.type || !s.colorHex) continue;
      const key = String(s.type).toUpperCase() + '|' + s.colorHex.toLowerCase();
      if (!groups[key]) groups[key] = [];
      groups[key].push(s.id);
    }
    Object.keys(groups).forEach(function (k) {
      const ids = groups[k];
      if (ids.length < 2) return;
      for (let i = 0; i < ids.length; i++) {
        pairsBySlot[ids[i]] = ids.filter(function (id) { return id !== ids[i]; });
      }
    });
    return pairsBySlot;
  }

  function getTotalPrintHours() {
    if (!state.historyTotals || !Number.isFinite(Number(state.historyTotals.total_time))) return 0;
    return Number(state.historyTotals.total_time) / 3600;
  }

  function getOverdueMaintCount() {
    const totalH = getTotalPrintHours();
    if (totalH <= 0) return 0;
    let overdue = 0;
    for (let i = 0; i < DEFAULT_MAINT_ITEMS.length; i++) {
      const item = DEFAULT_MAINT_ITEMS[i];
      const lastH = Number(state.maintDone[item.id] || 0);
      if (totalH - lastH >= item.intervalH) overdue++;
    }
    return overdue;
  }

  // =========================================================================
  // Live Tab Title, Web Audio Chimes & Browser Notifications
  // =========================================================================
  let audioCtx = null;

  function playChime(kind) {
    if (!state.alertsCfg.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
      const now = audioCtx.currentTime;
      const notes = kind === 'error' || kind === 'warn'
        ? [520, 390, 520]
        : [523.25, 659.25, 783.99];
      notes.forEach(function (freq, idx) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = kind === 'error' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.13);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.13);
        gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.13 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.13 + 0.22);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.13);
        osc.stop(now + idx * 0.13 + 0.24);
      });
    } catch (_) {}
  }

  function fireAlert(kind, title, body) {
    playChime(kind);
    if (state.alertsCfg.desktop && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body: body || '', tag: 'k2-fluidd-' + kind });
      } catch (_) {}
    }
  }

  function updateTabTitle() {
    if (!state.alertsCfg.tabTitle) {
      if (document.title !== ORIG_DOC_TITLE) document.title = ORIG_DOC_TITLE;
      return;
    }
    const st = String(state.printState || '').toLowerCase();
    const modelTag = state.printerModel || 'K2';
    if (st === 'printing') {
      const pct = Math.max(0, Math.min(100, Math.round((Number(state.printProgress) || 0) * 100)));
      let eta = '';
      if (state.printProgress > 0.01 && state.printDuration > 10) {
        const rem = (state.printDuration / state.printProgress) - state.printDuration;
        if (rem > 0 && rem < 86400 * 7) eta = ' · ' + fmtDuration(rem);
      }
      document.title = pct + '%' + eta + ' • ' + modelTag;
    } else if (st === 'paused') {
      document.title = '⚠ PAUSED • ' + modelTag;
    } else if (st === 'error') {
      document.title = '✖ ERROR • ' + modelTag;
    } else if (st === 'complete') {
      document.title = '✓ Done • ' + modelTag;
    } else {
      document.title = ORIG_DOC_TITLE;
    }
  }

  function checkHumidityAlerts() {
    if (!state.alertsCfg.onHumidity) return;
    const limit = Number(state.alertsCfg.humidityLimit) || 50;
    const units = buildUnifiedUnits();
    const now = Date.now();
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.connected || u.humidity === null) continue;
      const rh = Number(u.humidity);
      if (Number.isFinite(rh) && rh >= limit) {
        const lastAt = state.humidityAlertedAt[u.key] || 0;
        if (now - lastAt > 30 * 60 * 1000) {
          state.humidityAlertedAt[u.key] = now;
          fireAlert('warn', 'K2 CFS High Humidity (' + u.key + ')', u.key + ' humidity reached ' + rh + '% RH (threshold ' + limit + '%). Consider recharging desiccant.');
        }
      }
    }
  }

  function deductSpoolWeight(deltaMm) {
    if (!(deltaMm > 0.5)) return;
    const active = getActiveSlotObj();
    if (!active || active.isRfid) return;
    const rec = state.spoolWeights[active.id];
    if (!rec || !Number.isFinite(Number(rec.remainG))) return;
    const usedG = mmToGrams(deltaMm, active.type);
    rec.remainG = Math.max(0, Math.round((Number(rec.remainG) - usedG) * 10) / 10);
    state.spoolWeights[active.id] = rec;
    writePref('spool_weights', state.spoolWeights);
    saveDbItem('spool_weights', state.spoolWeights);
  }

  function tickSoakTimer() {
    const s = state.soakTimer;
    if (!s) return;
    const now = Date.now();
    if (!s.reachedAt) {
      const cur = s.targetChamber > 0 ? state.chamberTemp : state.bedTemp;
      const tgt = s.targetChamber > 0 ? s.targetChamber : s.targetBed;
      if (cur != null && tgt > 0 && cur >= tgt - 2) {
        s.reachedAt = now;
        if (s.soakSec <= 0 && !s.notified) {
          s.notified = true;
          if (state.alertsCfg.onSoakDone) {
            fireAlert('ok', 'K2 Preheat Ready', s.label + ' reached target temperature.');
          }
          showAiToast('success', s.label + ' reached target temperature!');
        }
        renderAiCard();
      }
    } else if (s.soakSec > 0) {
      const elapsed = Math.floor((now - s.reachedAt) / 1000);
      if (elapsed >= s.soakSec && !s.notified) {
        s.notified = true;
        if (state.alertsCfg.onSoakDone) {
          fireAlert('ok', 'K2 Heat-Soak Complete', s.label + ' soak timer finished — ready to print!');
        }
        showAiToast('success', s.label + ' heat-soak complete — ready to print!');
      }
      if (state.aiTab === 'tools') renderAiCard();
    }
  }

  // =========================================================================
  // Moonraker Database & Extras API (Custom Presets, Weights, Disk, Timelapses)
  // =========================================================================
  async function loadDbState() {
    const mock = getMockBridge();
    if (mock && typeof mock.getDb === 'function') {
      const db = await mock.getDb();
      if (db) {
        if (Array.isArray(db.custom_presets)) state.customPresets = db.custom_presets;
        if (db.spool_weights) state.spoolWeights = db.spool_weights;
        if (db.maint_done) state.maintDone = db.maint_done;
      }
      return;
    }
    try {
      const base = state.apiBase != null ? state.apiBase : '';
      const res = await fetch(base + '/server/database/item?namespace=k2_fluidd_cfs', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const val = data && data.result && data.result.value;
      if (val && typeof val === 'object') {
        if (Array.isArray(val.custom_presets)) {
          state.customPresets = val.custom_presets;
          writePref('custom_presets', state.customPresets);
        }
        if (val.spool_weights && typeof val.spool_weights === 'object') {
          state.spoolWeights = val.spool_weights;
          writePref('spool_weights', state.spoolWeights);
        }
        if (val.maint_done && typeof val.maint_done === 'object') {
          state.maintDone = val.maint_done;
          writePref('maint_done', state.maintDone);
        }
      }
    } catch (_) {}
  }

  async function saveDbItem(key, value) {
    const mock = getMockBridge();
    if (mock && typeof mock.setDb === 'function') {
      mock.setDb(key, value);
      return;
    }
    try {
      const base = state.apiBase != null ? state.apiBase : '';
      await fetch(base + '/server/database/item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ namespace: 'k2_fluidd_cfs', key: key, value: value }),
      });
    } catch (_) {}
  }

  async function fetchPrinterObjectsList() {
    const mock = getMockBridge();
    if (mock && typeof mock.getObjectsList === 'function') {
      state.printerObjects = await mock.getObjectsList();
    } else {
      try {
        const base = state.apiBase != null ? state.apiBase : '';
        const res = await fetch(base + '/printer/objects/list', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.result && Array.isArray(data.result.objects)) {
            state.printerObjects = data.result.objects;
          }
        }
      } catch (_) {}
    }
    const prefs = ['heater_generic chamber_heater', 'heater_generic chamber', 'temperature_sensor chamber_temp', 'temperature_sensor chamber'];
    for (let i = 0; i < prefs.length; i++) {
      if (state.printerObjects.indexOf(prefs[i]) !== -1) {
        state.chamberObj = prefs[i];
        return;
      }
    }
    for (let j = 0; j < state.printerObjects.length; j++) {
      if (/chamber/i.test(state.printerObjects[j]) && /^(heater_generic|temperature_sensor|temperature_fan)\s/.test(state.printerObjects[j])) {
        state.chamberObj = state.printerObjects[j];
        return;
      }
    }
  }

  async function fetchPrinterCapabilities() {
    const mock = getMockBridge();
    if (mock && typeof mock.getCapabilities === 'function') {
      const caps = await mock.getCapabilities();
      if (caps) {
        if (Array.isArray(caps.axisMin)) state.axisMin = caps.axisMin;
        if (Array.isArray(caps.axisMax)) state.axisMax = caps.axisMax;
        if (Number.isFinite(Number(caps.maxExtruderTemp))) state.maxExtruderTemp = Number(caps.maxExtruderTemp);
        if (caps.model) {
          state.printerModel = normalizePrinterModel(caps.model) || state.printerModel;
        }
      }
      return;
    }
    const base = state.apiBase != null ? state.apiBase : '';
    try {
      const res = await fetch(base + '/printer/objects/query?toolhead=axis_minimum,axis_maximum', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const th = data && data.result && data.result.status && data.result.status.toolhead;
        if (th && typeof th === 'object') {
          if (Array.isArray(th.axis_minimum)) state.axisMin = th.axis_minimum;
          if (Array.isArray(th.axis_maximum)) {
            state.axisMax = th.axis_maximum;
            if (!state.printerModelFromWs) {
              const inferred = inferModelFromAxisMax(th.axis_maximum);
              if (inferred) state.printerModel = inferred;
            }
          }
        }
      }
    } catch (_) {}
    try {
      const res = await fetch(base + '/printer/objects/query?configfile=settings', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const settings = data && data.result && data.result.status && data.result.status.configfile && data.result.status.configfile.settings;
        const ext = settings && settings.extruder;
        if (ext && Number.isFinite(Number(ext.max_temp))) {
          state.maxExtruderTemp = Number(ext.max_temp);
          const cap = getMaxPurgeTemp();
          if (state.purgeTemp > cap) {
            state.purgeTemp = cap;
            writePref('purge_temp', state.purgeTemp);
          }
        }
      }
    } catch (_) {}
  }

  async function fetchDiskUsage() {
    const mock = getMockBridge();
    if (mock && typeof mock.getDisk === 'function') {
      state.diskInfo = await mock.getDisk();
      renderAll();
      return;
    }
    const base = state.apiBase != null ? state.apiBase : '';
    try {
      const res = await fetch(base + '/server/k2/disk', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        if (d && d.result && d.result.disk) {
          state.diskInfo = Object.assign({ source: 'k2_extras' }, d.result.disk);
          renderAll();
          return;
        }
      }
    } catch (_) {}
    try {
      const res = await fetch(base + '/server/files/directory?path=gcodes', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        const du = d && d.result && d.result.disk_usage;
        if (du && du.total > 0) {
          state.diskInfo = {
            path: 'gcodes',
            total: du.total,
            used: du.used,
            free: du.free,
            percent: Math.round((du.used / du.total) * 1000) / 10,
            source: 'moonraker',
          };
          renderAll();
        }
      }
    } catch (_) {}
  }

  function resolveGcodeThumbUrl(filename, meta) {
    if (!meta || !Array.isArray(meta.thumbnails) || meta.thumbnails.length === 0) return null;
    const sorted = meta.thumbnails
      .filter(function (t) { return t && typeof t.relative_path === 'string' && t.relative_path; })
      .slice()
      .sort(function (a, b) {
        return ((b.width || 0) * (b.height || 0) || (b.size || 0)) -
               ((a.width || 0) * (a.height || 0) || (a.size || 0));
      });
    if (sorted.length === 0) return null;
    const rp = sorted[0].relative_path;
    if (/^(data:|https?:\/\/|\/)/i.test(rp)) return rp;
    const slashIdx = String(filename || '').lastIndexOf('/');
    const dir = slashIdx >= 0 ? String(filename).slice(0, slashIdx + 1) : '';
    const fullRel = (dir + rp).replace(/^\/+/, '');
    const encoded = fullRel.split('/').map(function (seg) { return encodeURIComponent(seg); }).join('/');
    const base = state.apiBase != null ? state.apiBase : '';
    return base + '/server/files/gcodes/' + encoded;
  }

  async function rescanGcodeThumbnails() {
    if (state.thumbScanBusy) return;
    state.thumbScanBusy = true;
    state.thumbScanProgress = null;
    renderAiCard();
    const mock = getMockBridge();
    try {
      if (mock && typeof mock.rescanThumbnails === 'function') {
        const res = await mock.rescanThumbnails();
        state.thumbScanStatus = res;
        showAiToast('success', 'Rescanned ' + (res.scanned || 0) + ' file(s): ' + (res.updated || 0) + ' thumbnail(s) updated.');
        return;
      }
      const base = state.apiBase != null ? state.apiBase : '';
      const listRes = await fetch(base + '/server/files/list?root=gcodes', { cache: 'no-store' });
      if (!listRes.ok) throw new Error('HTTP ' + listRes.status);
      const listData = await listRes.json();
      const files = (Array.isArray(listData.result) ? listData.result : [])
        .filter(function (f) { return /\.(gcode|gco|g)$/i.test(f.path || ''); });

      const missing = [];
      for (let i = 0; i < files.length; i++) {
        const fp = files[i].path;
        try {
          const mRes = await fetch(base + '/server/files/metadata?filename=' + encodeURIComponent(fp), { cache: 'no-store' });
          const mData = mRes.ok ? await mRes.json() : null;
          const thumbs = mData && mData.result && mData.result.thumbnails;
          if (Array.isArray(thumbs) && thumbs.length > 0) continue;
        } catch (_) {}
        missing.push(fp);
      }

      if (missing.length === 0) {
        state.thumbScanStatus = { total: files.length, scanned: 0, updated: 0 };
        showAiToast('info', 'All ' + files.length + ' G-code file(s) already have thumbnails.');
        return;
      }

      let scanned = 0;
      let updated = 0;
      let useNativeMetascan = false;
      let endpointMissing = false;

      for (let i = 0; i < missing.length; i++) {
        const fp = missing[i];
        state.thumbScanProgress = { done: i, total: missing.length, updated: updated };
        renderAiCard();
        try {
          const enc = encodeURIComponent(fp);
          let sRes;
          if (!useNativeMetascan) {
            sRes = await fetch(base + '/server/k2/metascan?filename=' + enc, { method: 'POST', cache: 'no-store' });
            if (sRes.status === 404) {
              useNativeMetascan = true;
              sRes = await fetch(base + '/server/files/metascan?filename=' + enc, { method: 'POST', cache: 'no-store' });
            }
          } else {
            sRes = await fetch(base + '/server/files/metascan?filename=' + enc, { method: 'POST', cache: 'no-store' });
          }

          if (sRes.status === 404) {
            endpointMissing = true;
            break;
          }
          scanned++;
          if (sRes.ok) {
            const sData = await sRes.json();
            if (sData && sData.result && Array.isArray(sData.result.thumbnails) && sData.result.thumbnails.length > 0) {
              updated++;
            }
          }
        } catch (_) {}
        if (i + 1 < missing.length) {
          await new Promise(function (resolve) { setTimeout(resolve, 100); });
        }
      }

      state.thumbScanStatus = { total: files.length, scanned: scanned, updated: updated };
      if (endpointMissing) {
        showAiToast('error', 'Metascan endpoint unavailable (HTTP 404). Re-run install.sh without --skip-extras and restart Moonraker.');
      } else if (updated > 0) {
        showAiToast('success', 'Extracted thumbnails for ' + updated + ' of ' + scanned + ' file(s). Refresh Jobs list if needed.');
      } else {
        showAiToast('warn', 'Scanned ' + scanned + ' file(s), no embedded thumbnails found.');
      }
    } catch (err) {
      showAiToast('error', 'Thumbnail rescan failed: ' + (err && err.message ? err.message : String(err)));
    } finally {
      state.thumbScanBusy = false;
      state.thumbScanProgress = null;
      renderAiCard();
    }
  }

  async function fetchHistoryTotals() {
    const mock = getMockBridge();
    if (mock && typeof mock.getHistoryTotals === 'function') {
      state.historyTotals = await mock.getHistoryTotals();
      renderAiCard();
      return;
    }
    try {
      const base = state.apiBase != null ? state.apiBase : '';
      const res = await fetch(base + '/server/history/totals', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        if (d && d.result && d.result.job_totals) {
          state.historyTotals = d.result.job_totals;
          renderAiCard();
        }
      }
    } catch (_) {}
  }

  async function fetchTimelapses() {
    state.timelapseLoading = true;
    state.timelapseError = null;
    renderAiCard();
    const mock = getMockBridge();
    if (mock && typeof mock.getTimelapses === 'function') {
      state.timelapses = await mock.getTimelapses();
      state.timelapseLoading = false;
      renderAiCard();
      return;
    }
    const base = state.apiBase != null ? state.apiBase : '';
    try {
      const res = await fetch(base + '/server/k2/timelapses', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        if (d && d.result && Array.isArray(d.result.timelapses)) {
          state.timelapses = d.result.timelapses;
          state.timelapseLoading = false;
          renderAiCard();
          return;
        }
      }
    } catch (_) {}
    try {
      const res = await fetch(base + '/server/files/list?root=timelapse', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        if (d && Array.isArray(d.result)) {
          state.timelapses = d.result
            .filter(function (f) { return /\.(mp4|mkv|webm)$/i.test(f.path || ''); })
            .map(function (f) {
              return {
                filename: f.path,
                size: f.size || 0,
                modified: f.modified || 0,
                url: base + '/server/files/timelapse/' + encodeURIComponent(f.path),
                source: 'moonraker',
              };
            })
            .sort(function (a, b) { return b.modified - a.modified; });
          state.timelapseLoading = false;
          renderAiCard();
          return;
        }
      }
    } catch (_) {}
    state.timelapseLoading = false;
    state.timelapseError = 'No timelapse endpoint available. Re-run install.sh to enable k2_extras timelapse listing.';
    renderAiCard();
  }

  async function deleteTimelapse(filename, source) {
    const mock = getMockBridge();
    if (mock && typeof mock.deleteTimelapse === 'function') {
      await mock.deleteTimelapse(filename);
      showAiToast('success', 'Deleted ' + filename);
      fetchTimelapses();
      fetchDiskUsage();
      return;
    }
    const base = state.apiBase != null ? state.apiBase : '';
    try {
      const url = source === 'moonraker'
        ? base + '/server/files/timelapse/' + encodeURIComponent(filename)
        : base + '/server/k2/timelapses?filename=' + encodeURIComponent(filename);
      const res = await fetch(url, { method: 'DELETE' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      showAiToast('success', 'Deleted ' + filename);
      fetchTimelapses();
      fetchDiskUsage();
    } catch (err) {
      showAiToast('error', 'Failed to delete timelapse: ' + (err && err.message ? err.message : String(err)));
    }
  }

  function rebuildCatalog() {
    const map = {};
    Object.keys(state.materialDb).forEach(function (k) {
      const m = state.materialDb[k];
      if (!m || !m.name) return;
      const id = String(m.id || k).replace(/^0(?=\d{5}$)/, '');
      const key = (m.brand || 'Generic') + '|' + (m.type || '') + '|' + m.name;
      if (!map[key]) {
        map[key] = {
          id: id,
          brand: m.brand || 'Generic',
          type: m.type || m.name,
          name: m.name,
          minTemp: Number(m.minTemp) || 190,
          maxTemp: Number(m.maxTemp) || 240,
          pressure: Number(m.pressure) || 0.04,
        };
      }
    });
    state.materialsCatalog = Object.keys(map)
      .map(function (k) { return map[k]; })
      .sort(function (a, b) {
        return (a.brand + a.type + a.name).localeCompare(b.brand + b.type + b.name);
      });
  }

  // =========================================================================
  // Unified CFS Data Model (Merges Moonraker `box` + Port 9999 `boxsInfo`)
  // =========================================================================
  function buildSameMaterialLookup(box) {
    const bySlot = {};
    const byCode = {};
    const list = box && Array.isArray(box.same_material) ? box.same_material : [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!Array.isArray(entry) || entry.length < 4) continue;
      const code = String(entry[0]);
      const slots = Array.isArray(entry[2]) ? entry[2] : [];
      const matName = String(entry[3] || '').trim();
      if (matName) {
        byCode[code] = matName;
        for (let j = 0; j < slots.length; j++) {
          bySlot[String(slots[j]).toUpperCase()] = matName;
        }
      }
    }
    return { bySlot, byCode };
  }

  function lookupMaterialDb(code) {
    if (isNoneVal(code)) return null;
    const s = String(code).trim();
    const s5 = s.length === 6 && s[0] === '0' ? s.slice(1) : s;
    const s6 = s.length === 5 ? '0' + s : s;
    return state.materialDb[s5] || state.materialDb[s] || state.materialDb[s6] || null;
  }

  function findBox9999(boxId) {
    const list = state.boxsInfo && Array.isArray(state.boxsInfo.materialBoxs) ? state.boxsInfo.materialBoxs : [];
    for (let i = 0; i < list.length; i++) {
      if (Number(list[i].id) === Number(boxId)) return list[i];
    }
    return null;
  }

  function buildUnifiedUnits() {
    const box = state.box;
    const sameLookup = buildSameMaterialLookup(box);
    const units = [];

    for (let uIdx = 0; uIdx < UNIT_KEYS.length; uIdx++) {
      const unitKey = UNIT_KEYS[uIdx];
      const unitNum = uIdx + 1;
      const mrUnit = box ? box[unitKey] : null;
      const c99Unit = findBox9999(unitNum);

      const mrConnected = !!(mrUnit && String(mrUnit.state).toLowerCase() === 'connect');
      const c99Connected = !!(c99Unit && Number(c99Unit.state) === 1);
      const connected = mrConnected || c99Connected;

      const mrActiveLetter = !isNoneVal(mrUnit && mrUnit.filament)
        ? String(mrUnit.filament).trim().toUpperCase()
        : null;

      const slots = SLOT_LETTERS.map(function (letter, idx) {
        const slotId = unitKey + letter;
        const c99Mat =
          c99Unit && Array.isArray(c99Unit.materials)
            ? c99Unit.materials.find(function (m) { return Number(m.id) === idx; }) || c99Unit.materials[idx]
            : null;

        const rawColor = (c99Mat && c99Mat.color) || (mrUnit && Array.isArray(mrUnit.color_value) ? mrUnit.color_value[idx] : '-1');
        const rawMatCode = (c99Mat && c99Mat.rfid) || (mrUnit && Array.isArray(mrUnit.material_type) ? mrUnit.material_type[idx] : '-1');
        const rawVendor = (c99Mat && c99Mat.vendor) || (mrUnit && Array.isArray(mrUnit.vender) ? mrUnit.vender[idx] : 'none');

        const colorHex = parseColorHex(rawColor);
        const dbMat = lookupMaterialDb(rawMatCode);
        const liveType = sameLookup.bySlot[slotId] || sameLookup.byCode[String(rawMatCode)] || null;

        const vendor = !isNoneVal(rawVendor) && String(rawVendor).toLowerCase() !== 'none' && String(rawVendor).toLowerCase() !== 'unknown'
          ? String(rawVendor).trim()
          : (dbMat && dbMat.brand) || null;
        const matType = (c99Mat && !isNoneVal(c99Mat.type) ? String(c99Mat.type).trim() : null) || liveType || (dbMat && dbMat.type) || null;
        const matName = (c99Mat && !isNoneVal(c99Mat.name) ? String(c99Mat.name).trim() : null) || (dbMat && dbMat.name) || matType || null;

        const c99State = c99Mat ? Number(c99Mat.state) : null; // 0=empty, 1=manual, 2=RFID
        const isRfid = c99State === 2 || (!c99Mat && !!(vendor && vendor.toLowerCase() !== 'generic' && vendor.toLowerCase() !== 'unknown'));
        const occupied = c99State !== null ? c99State > 0 : !!(colorHex || matName || vendor);

        const active =
          connected &&
          (mrActiveLetter === letter || !!(c99Mat && Number(c99Mat.selected) === 1));

        const minTemp = c99Mat && Number(c99Mat.minTemp) > 0 ? Number(c99Mat.minTemp) : dbMat ? Number(dbMat.minTemp) || null : null;
        const maxTemp = c99Mat && Number(c99Mat.maxTemp) > 0 ? Number(c99Mat.maxTemp) : dbMat ? Number(dbMat.maxTemp) || null : null;
        const pressure = c99Mat && Number(c99Mat.pressure) > 0 ? Number(c99Mat.pressure) : dbMat ? Number(dbMat.pressure) || null : null;

        let remainPct = null;
        if (occupied && isRfid) {
          const pct = c99Mat && Number.isFinite(Number(c99Mat.percent))
            ? Number(c99Mat.percent)
            : mrUnit && Array.isArray(mrUnit.remain_len)
            ? Number(mrUnit.remain_len[idx])
            : 0;
          if (pct > 0) remainPct = Math.max(0, Math.min(100, Math.round(pct)));
        }

        const editStatus = c99Mat && c99Mat.editStatus !== undefined ? Number(c99Mat.editStatus) : (occupied && !isRfid ? 1 : 0);
        const canEdit = state.c9999Connected && !(isRfid && editStatus === 0);

        const rfid5 = !isNoneVal(rawMatCode)
          ? (String(rawMatCode).trim().length === 6 && String(rawMatCode).trim()[0] === '0'
              ? String(rawMatCode).trim().slice(1)
              : String(rawMatCode).trim())
          : '00001';

        return {
          id: slotId,
          boxId: unitNum,
          slotIdx: idx,
          letter: letter,
          occupied: occupied,
          active: active,
          colorHex: colorHex,
          vendor: vendor,
          type: matType,
          name: matName,
          rfid: rfid5,
          minTemp: minTemp,
          maxTemp: maxTemp,
          pressure: pressure,
          isRfid: isRfid,
          remainPct: remainPct,
          editStatus: editStatus,
          canEdit: canEdit,
        };
      });

      const activeSlotObj = slots.find(function (s) { return s.active; });

      units.push({
        key: unitKey,
        unitNum: unitNum,
        connected: connected,
        type: !isNoneVal(mrUnit && mrUnit.type) ? String(mrUnit.type) : 'CFS',
        boxName: c99Unit && c99Unit.materialBoxName ? String(c99Unit.materialBoxName) : null,
        activeSlotId: activeSlotObj ? activeSlotObj.id : null,
        temp:
          c99Unit && c99Unit.temp != null
            ? String(Math.round(Number(c99Unit.temp)))
            : !isNoneVal(mrUnit && mrUnit.temperature)
            ? String(mrUnit.temperature)
            : null,
        humidity:
          c99Unit && c99Unit.humidity != null
            ? String(Math.round(Number(c99Unit.humidity)))
            : !isNoneVal(mrUnit && mrUnit.dry_and_humidity)
            ? String(mrUnit.dry_and_humidity)
            : null,
        version: !isNoneVal(mrUnit && mrUnit.version) ? String(mrUnit.version) : null,
        sn: (c99Unit && c99Unit.sn) || (!isNoneVal(mrUnit && mrUnit.sn) ? String(mrUnit.sn) : null),
        mode: !isNoneVal(mrUnit && mrUnit.mode) ? String(mrUnit.mode) : null,
        measuringWheel:
          mrUnit && typeof mrUnit.measuring_wheel === 'number' && Number.isFinite(mrUnit.measuring_wheel)
            ? mrUnit.measuring_wheel
            : null,
        slots: slots,
      });
    }
    return units;
  }

  function buildExternalSpool() {
    const ext = findBox9999(0);
    if (!ext || !Array.isArray(ext.materials) || !ext.materials[0]) return null;
    const m = ext.materials[0];
    return {
      id: 'EXT',
      boxId: 0,
      slotIdx: 0,
      occupied: Number(m.state) > 0,
      active: Number(m.selected) === 1,
      colorHex: parseColorHex(m.color),
      vendor: !isNoneVal(m.vendor) ? String(m.vendor) : 'Generic',
      type: !isNoneVal(m.type) ? String(m.type) : 'PLA',
      name: !isNoneVal(m.name) ? String(m.name) : 'External Spool',
      rfid: !isNoneVal(m.rfid) ? String(m.rfid) : '00001',
      minTemp: Number(m.minTemp) || 190,
      maxTemp: Number(m.maxTemp) || 240,
      pressure: Number(m.pressure) || 0.04,
      canEdit: state.c9999Connected,
    };
  }

  function getActiveRemaps(box) {
    const map = box && box.map && typeof box.map === 'object' ? box.map : {};
    const remaps = [];
    Object.keys(map)
      .sort()
      .forEach(function (from) {
        const to = String(map[from] || '');
        if (to && from !== to) remaps.push({ from: from, to: to });
      });
    return remaps;
  }

  // =========================================================================
  // K2 Plus G-code Builders (Moonraker fallback / RFID / Clear Error)
  // =========================================================================
  function buildUnloadGcode() {
    if (CONFIG.macros.unload) return CONFIG.macros.unload;
    if (hasCommand('BOX_QUIT_MATERIAL') !== false) return 'BOX_QUIT_MATERIAL';
    return [
      'SAVE_GCODE_STATE NAME=cfs_ui_unload',
      'BOX_GO_TO_EXTRUDE_POS',
      'CR_BOX_PRE_OPT',
      'CR_BOX_CUT',
      'CR_BOX_RETRUDE',
      'CR_BOX_END_OPT',
      'BOX_MOVE_TO_SAFE_POS',
      'RESTORE_GCODE_STATE NAME=cfs_ui_unload',
    ].join('\n');
  }

  function buildLoadGcode(slotId, currentlyLoadedSlot) {
    if (CONFIG.macros.load) return CONFIG.macros.load.replace(/\{slot\}/g, slotId);
    const lines = [];
    if (currentlyLoadedSlot && currentlyLoadedSlot !== slotId) {
      lines.push('BOX_QUIT_MATERIAL');
    }
    if (hasCommand('CR_BOX_EXTRUDE') !== false) {
      lines.push(
        'SAVE_GCODE_STATE NAME=cfs_ui_load',
        'BOX_GO_TO_EXTRUDE_POS',
        'CR_BOX_PRE_OPT',
        'CR_BOX_EXTRUDE TNN=' + slotId,
        'CR_BOX_WASTE',
        'CR_BOX_FLUSH TNN=' + slotId,
        'CR_BOX_END_OPT',
        'BOX_MOVE_TO_SAFE_POS',
        'RESTORE_GCODE_STATE NAME=cfs_ui_load'
      );
    } else if (hasCommand('BOX_LOAD_MATERIAL_WITH_MATERIAL')) {
      lines.push('BOX_LOAD_MATERIAL_WITH_MATERIAL TNN=' + slotId);
    } else {
      lines.push('BOX_EXTRUDE_MATERIAL TNN=' + slotId);
    }
    return lines.join('\n');
  }

  function buildRefreshRfidGcode(unitNum) {
    if (CONFIG.macros.refreshRfid) return CONFIG.macros.refreshRfid.replace(/\{addr\}/g, String(unitNum));
    return 'BOX_INFO_REFRESH ADDR=' + unitNum + ' NUM=15';
  }

  // =========================================================================
  // Creality Port 9999 WebSocket Client
  // =========================================================================
  function getMockBridge() {
    return window.__K2_CFS_MOCK__ || null;
  }

  function pushC9999Log(dir, obj) {
    const ts = new Date().toLocaleTimeString();
    let txt = '';
    try {
      txt = JSON.stringify(obj);
    } catch (_) {
      txt = String(obj);
    }
    if (txt.length > 260) txt = txt.slice(0, 260) + '…';
    state.c9999Log.unshift(ts + ' ' + dir + ' ' + txt);
    if (state.c9999Log.length > 10) state.c9999Log.length = 10;
  }

  function c9999Send(payload) {
    const mock = getMockBridge();
    if (mock && typeof mock.send9999 === 'function') {
      pushC9999Log('→', payload);
      mock.send9999(payload, handleC9999Message);
      return true;
    }
    if (!c9999Ws || c9999Ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      pushC9999Log('→', payload);
      c9999Ws.send(JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  function ingestAiFields(obj) {
    if (!obj || typeof obj !== 'object') return;
    const mapPairs = [
      ['aiSw', ['aiSw', 'switch']],
      ['aiDetection', ['aiDetection', 'detection']],
      ['aiPausePrint', ['aiPausePrint', 'pausePrint']],
      ['aiFirstFloor', ['aiFirstFloor', 'firstFloor']],
      ['powerLoss', ['powerLoss', 'powerLossSw']],
      ['lightSw', ['lightSw', 'light_sw']],
      ['materialDetect', ['materialDetect']],
      ['videoElapse', ['videoElapse']],
    ];

    for (let i = 0; i < mapPairs.length; i++) {
      const targetKey = mapPairs[i][0];
      const aliases = mapPairs[i][1];
      for (let j = 0; j < aliases.length; j++) {
        const alias = aliases[j];
        if (obj[alias] !== undefined && obj[alias] !== null) {
          const val = Number(obj[alias]);
          if (Number.isFinite(val)) {
            state.ai[targetKey] = val;
            state.aiConfirmedKeys[targetKey] = true;
          }
          break;
        }
      }
    }
  }

  function ingestMaterialsCatalog(raw) {
    if (!raw) return;
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw.list)
      ? raw.list
      : Array.isArray(raw.materials)
      ? raw.materials
      : Array.isArray(raw.result)
      ? raw.result
      : null;
    if (!list) return;

    let added = 0;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object') continue;
      const base = item.base && typeof item.base === 'object' ? item.base : item;
      const id = String(base.id || base.rfid || base.filament_id || '').trim();
      const name = String(base.name || '').trim();
      const type = String(base.type || base.materialType || base.meterialType || name).trim();
      const brand = String(base.vendor || base.brand || 'Generic').trim();
      if (!id && !name) continue;
      const key = id || (brand + '_' + name);
      state.materialDb[key] = {
        id: id || '00001',
        name: name || type,
        brand: brand,
        type: type || name,
        minTemp: Number(base.minTemp) || 190,
        maxTemp: Number(base.maxTemp) || 240,
        pressure: Number(base.pressure) || 0.04,
      };
      added++;
    }
    if (added > 0) rebuildCatalog();
  }

  function handleC9999Message(msg) {
    if (!msg || typeof msg !== 'object') return;
    state.c9999LastMsg = Date.now();

    // Avoid flooding debug log with high-frequency temp/position ticks
    const keys = Object.keys(msg);
    const isTickOnly =
      keys.length <= 4 &&
      keys.every(function (k) {
        return ['nozzleTemp', 'bedTemp0', 'bedTemp1', 'bedTemp2', 'boxTemp', 'curPosition', 'autohome', 'curZOffset', 'realTimeFlow', 'realTimeSpeed'].indexOf(k) !== -1;
      });
    if (isTickOnly) return;
    pushC9999Log('←', msg);

    if (msg.model || msg.modelName) {
      const norm = normalizePrinterModel(msg.model || msg.modelName);
      if (norm) {
        state.printerModel = norm;
        state.printerModelFromWs = true;
        updateTabTitle();
      }
    }
    if (msg.boxConfig && typeof msg.boxConfig === 'object') {
      state.boxConfig = Object.assign({}, state.boxConfig || {}, msg.boxConfig);
    }
    if (msg.boxsInfo && typeof msg.boxsInfo === 'object') {
      state.boxsInfo = msg.boxsInfo;
      state.loading = false;
    }
    if (msg.boxState && typeof msg.boxState === 'object' && state.boxsInfo && Array.isArray(state.boxsInfo.materialBoxs)) {
      const target = findBox9999(msg.boxState.id);
      if (target) {
        if (msg.boxState.temp != null) target.temp = msg.boxState.temp;
        if (msg.boxState.humidity != null) target.humidity = msg.boxState.humidity;
        if (msg.boxState.state != null) target.state = msg.boxState.state;
      }
    }
    if (msg.materials || msg.reqMaterials || msg.materialList) {
      ingestMaterialsCatalog(msg.materials || msg.reqMaterials || msg.materialList);
    }

    // AI & Calibration fields (top-level or nested under aiPre / ai_control / system)
    ingestAiFields(msg);
    if (msg.aiPre && typeof msg.aiPre === 'object') ingestAiFields(msg.aiPre);
    if (msg.ai_control && typeof msg.ai_control === 'object') ingestAiFields(msg.ai_control);
    if (msg.system && typeof msg.system === 'object') ingestAiFields(msg.system);
    if (msg.user_info && typeof msg.user_info === 'object') ingestAiFields(msg.user_info);

    if (msg.err && Number(msg.err.errcode) > 0 && (msg.err.value || msg.err.key)) {
      const decoded = decodeK2Error(msg.err.key, msg.err.value);
      state.lastK2Error = {
        code: decoded.code,
        raw: String(msg.err.value || msg.err.key || ''),
        title: decoded.title,
        fix: decoded.fix,
        ts: Date.now(),
      };
      showCfsToast('error', 'K2 Error ' + decoded.code + ': ' + decoded.title);
      if (state.alertsCfg.onError) {
        fireAlert('error', 'K2 Error ' + decoded.code, decoded.title + ' — ' + decoded.fix);
      }
    }

    checkHumidityAlerts();
    renderAll();
  }

  function requestC9999Snapshot() {
    c9999Send({ method: 'get', params: { boxConfig: 1 } });
    c9999Send({ method: 'get', params: { boxsInfo: 1 } });
    c9999Send({ method: 'get', params: { reqMaterials: 1 } });
  }

  function connectC9999() {
    const mock = getMockBridge();
    if (mock && typeof mock.init9999 === 'function') {
      state.c9999Connected = true;
      mock.init9999(handleC9999Message);
      requestC9999Snapshot();
      renderAll();
      return;
    }

    if (c9999Ws && (c9999Ws.readyState === WebSocket.OPEN || c9999Ws.readyState === WebSocket.CONNECTING)) return;

    const url = CONFIG.crealityWsUrl || 'ws://' + window.location.hostname + ':9999';
    try {
      c9999Ws = new WebSocket(url);
    } catch (_) {
      return;
    }

    c9999Ws.onopen = function () {
      state.c9999Connected = true;
      c9999RetryMs = CONFIG.wsReconnectBaseMs;
      requestC9999Snapshot();
      renderAll();
    };

    c9999Ws.onmessage = function (ev) {
      try {
        handleC9999Message(JSON.parse(ev.data));
      } catch (_) {}
    };

    c9999Ws.onclose = function () {
      state.c9999Connected = false;
      c9999Ws = null;
      renderAll();
      clearTimeout(c9999Timer);
      c9999Timer = setTimeout(function () {
        if (document.visibilityState !== 'hidden') connectC9999();
      }, c9999RetryMs);
      c9999RetryMs = Math.min(c9999RetryMs * 1.6, CONFIG.wsReconnectMaxMs);
    };

    c9999Ws.onerror = function () {};
  }

  // =========================================================================
  // Moonraker Communication
  // =========================================================================
  async function detectMoonrakerBase() {
    if (getMockBridge()) return 'mock://local';
    if (CONFIG.moonrakerUrl) return CONFIG.moonrakerUrl.replace(/\/+$/, '');

    const candidates = [''];
    if (window.location.port !== '7125') {
      candidates.push(window.location.protocol + '//' + window.location.hostname + ':7125');
    }

    for (let i = 0; i < candidates.length; i++) {
      const base = candidates[i];
      try {
        const res = await fetch(base + '/printer/objects/query?box&print_stats', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && data.result && data.result.status) {
            state.apiBase = base;
            applyMoonrakerStatus(data.result);
            return base;
          }
        }
      } catch (_) {}
    }
    state.apiBase = '';
    return '';
  }

  async function loadOptionalMaterialsJson() {
    if (getMockBridge()) {
      rebuildCatalog();
      return;
    }
    try {
      const res = await fetch(CONFIG.materialsJsonUrl, { cache: 'no-store' });
      if (res.ok) {
        const db = await res.json();
        if (db && typeof db === 'object') {
          state.materialDb = Object.assign({}, BUILTIN_MATERIALS, db);
        }
      }
    } catch (_) {}
    rebuildCatalog();
    renderAll();
  }

  async function fetchGcodeHelp() {
    const mock = getMockBridge();
    if (mock && typeof mock.getGcodeHelp === 'function') {
      state.gcodeHelp = await mock.getGcodeHelp();
      return;
    }
    try {
      const base = state.apiBase != null ? state.apiBase : '';
      const res = await fetch(base + '/printer/gcode/help', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.result && typeof data.result === 'object') {
        const upper = {};
        Object.keys(data.result).forEach(function (k) { upper[k.toUpperCase()] = data.result[k]; });
        state.gcodeHelp = upper;
      }
    } catch (_) {}
  }

  function deepMergeBox(prev, next) {
    if (!prev) return next;
    const merged = Object.assign({}, prev, next);
    for (let i = 0; i < UNIT_KEYS.length; i++) {
      const k = UNIT_KEYS[i];
      if (prev[k] && next[k] && typeof prev[k] === 'object' && typeof next[k] === 'object') {
        merged[k] = Object.assign({}, prev[k], next[k]);
      }
    }
    return merged;
  }

  function applyMoonrakerStatus(payload) {
    if (!payload) return;
    const status = payload.status || payload;
    let changed = false;
    if (status.box && typeof status.box === 'object') {
      state.box = deepMergeBox(state.box, status.box);
      state.lastUpdated = Date.now();
      state.error = null;
      state.loading = false;
      changed = true;
    } else if (state.box === null && !state.boxsInfo && state.loading) {
      state.loading = false;
      changed = true;
    }
    if (status.print_stats && typeof status.print_stats === 'object') {
      const ps = status.print_stats;
      if (typeof ps.state === 'string' && state.printState !== ps.state) {
        const prev = state.printState;
        state.prevPrintState = prev;
        state.printState = ps.state;
        changed = true;
        if (prev && prev !== 'standby') {
          if (ps.state === 'complete' && state.alertsCfg.onComplete) {
            fireAlert('ok', 'K2 Print Complete', (ps.filename || state.printFilename || 'Print job') + ' finished.');
            fetchHistoryTotals();
            fetchDiskUsage();
          } else if (ps.state === 'paused' && state.alertsCfg.onPause) {
            fireAlert('warn', 'K2 Print Paused', (ps.filename || state.printFilename || 'Print job') + ' paused — check printer.');
          } else if (ps.state === 'error' && state.alertsCfg.onError) {
            fireAlert('error', 'K2 Print Error', ps.message || 'Print halted with an error.');
          }
        }
      }
      if (typeof ps.filename === 'string') state.printFilename = ps.filename;
      if (typeof ps.print_duration === 'number') state.printDuration = ps.print_duration;
      if (typeof ps.filament_used === 'number') {
        const delta = ps.filament_used - state.lastFilamentUsedMm;
        if (state.lastFilamentUsedMm > 0 && delta > 5 && delta < 50000) {
          deductSpoolWeight(delta);
        }
        state.lastFilamentUsedMm = ps.filament_used;
        state.filamentUsedMm = ps.filament_used;
      }
      if (ps.info && typeof ps.info === 'object') {
        if (ps.info.current_layer != null) state.currentLayer = ps.info.current_layer;
        if (ps.info.total_layer != null) state.totalLayers = ps.info.total_layer;
      }
    }
    if (status.display_status && typeof status.display_status.progress === 'number') {
      state.printProgress = status.display_status.progress;
    } else if (status.virtual_sdcard && typeof status.virtual_sdcard.progress === 'number') {
      state.printProgress = status.virtual_sdcard.progress;
    }
    if (status.extruder && typeof status.extruder === 'object') {
      if (typeof status.extruder.temperature === 'number') state.extruderTemp = status.extruder.temperature;
      if (typeof status.extruder.target === 'number') state.extruderTarget = status.extruder.target;
      if (state.aiTab === 'tools') changed = true;
    }
    if (status.heater_bed && typeof status.heater_bed === 'object') {
      if (typeof status.heater_bed.temperature === 'number') state.bedTemp = status.heater_bed.temperature;
      if (typeof status.heater_bed.target === 'number') state.bedTarget = status.heater_bed.target;
      if (state.aiTab === 'tools') changed = true;
    }
    if (state.chamberObj && status[state.chamberObj] && typeof status[state.chamberObj] === 'object') {
      const ch = status[state.chamberObj];
      if (typeof ch.temperature === 'number') state.chamberTemp = ch.temperature;
      if (typeof ch.target === 'number') state.chamberTarget = ch.target;
      if (state.aiTab === 'tools') changed = true;
    }
    if (status.gcode_move && typeof status.gcode_move.speed_factor === 'number') {
      if (Math.abs(state.speedFactor - status.gcode_move.speed_factor) > 0.01) {
        state.speedFactor = status.gcode_move.speed_factor;
        changed = true;
      }
    }
    updateTabTitle();
    checkHumidityAlerts();
    if (changed) renderAll();
  }

  function buildMoonrakerQueryString() {
    let q = 'box&print_stats&display_status&virtual_sdcard&extruder&heater_bed&gcode_move';
    if (state.chamberObj) q += '&' + encodeURIComponent(state.chamberObj);
    return q;
  }

  async function pollMoonrakerOnce() {
    const mock = getMockBridge();
    if (mock && typeof mock.queryBox === 'function') {
      try {
        const res = await mock.queryBox();
        if (res && res.result) applyMoonrakerStatus(res.result);
      } catch (e) {
        state.error = e.message || 'Mock query failed';
        state.loading = false;
        renderAll();
      }
      return;
    }
    try {
      const base = state.apiBase != null ? state.apiBase : '';
      const res = await fetch(base + '/printer/objects/query?' + buildMoonrakerQueryString(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.result) applyMoonrakerStatus(data.result);
    } catch (err) {
      state.error = 'Unable to query Moonraker: ' + (err && err.message ? err.message : String(err));
      state.loading = false;
      renderAll();
    }
  }

  async function sendGcode(script, label, opts) {
    const allowWhilePrinting = !!(opts && opts.allowWhilePrinting);
    const toastTarget = (opts && opts.target) || 'cfs';
    const notify = toastTarget === 'ai' ? showAiToast : showCfsToast;
    if (state.busyAction) return;
    if (!allowWhilePrinting && isPrintingOrPaused()) {
      notify('warn', 'Motion controls are locked while printing or paused.');
      return;
    }
    state.busyAction = label || 'Running command...';
    clearPendingConfirm();
    clearAiPendingConfirm();
    renderAll();

    const mock = getMockBridge();
    if (mock && typeof mock.runGcode === 'function') {
      try {
        await mock.runGcode(script, label);
        notify('success', label + ' sent');
        await pollMoonrakerOnce();
      } catch (e) {
        notify('error', (e && e.message) || 'Command failed');
      } finally {
        state.busyAction = null;
        renderAll();
      }
      return;
    }

    try {
      const base = state.apiBase != null ? state.apiBase : '';
      const res = await fetch(base + '/printer/gcode/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script: script }),
      });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok || data.error) {
        throw new Error((data && data.error && data.error.message) || 'HTTP ' + res.status);
      }
      notify('success', label + ' completed');
      setTimeout(function () {
        pollMoonrakerOnce();
        if (state.c9999Connected) c9999Send({ method: 'get', params: { boxsInfo: 1 } });
      }, 600);
    } catch (err) {
      notify('error', label + ' failed: ' + (err && err.message ? err.message : String(err)));
    } finally {
      state.busyAction = null;
      renderAll();
    }
  }

  function connectMoonrakerWs() {
    if (getMockBridge()) return;
    if (mrWs && (mrWs.readyState === WebSocket.OPEN || mrWs.readyState === WebSocket.CONNECTING)) return;

    const wsUrl = state.apiBase
      ? state.apiBase.replace(/^http/, 'ws') + '/websocket'
      : (window.location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + window.location.host + '/websocket';

    try {
      mrWs = new WebSocket(wsUrl);
    } catch (_) {
      return;
    }

    mrWs.onopen = function () {
      state.mrWsConnected = true;
      mrWsRetryMs = CONFIG.wsReconnectBaseMs;
      const subObjs = {
        box: null,
        print_stats: ['state', 'filename', 'print_duration', 'filament_used', 'info', 'message'],
        display_status: ['progress'],
        virtual_sdcard: ['progress'],
        extruder: ['temperature', 'target'],
        heater_bed: ['temperature', 'target'],
        gcode_move: ['speed_factor'],
      };
      if (state.chamberObj) subObjs[state.chamberObj] = ['temperature', 'target'];
      mrWs.send(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'printer.objects.subscribe',
          params: { objects: subObjs },
          id: ++mrRpcId,
        })
      );
      renderAll();
    };

    mrWs.onmessage = function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.method === 'notify_status_update' && Array.isArray(msg.params) && msg.params[0]) {
          applyMoonrakerStatus({ status: msg.params[0] });
        } else if (msg.result && msg.result.status) {
          applyMoonrakerStatus(msg.result);
        }
      } catch (_) {}
    };

    mrWs.onclose = function () {
      state.mrWsConnected = false;
      mrWs = null;
      renderAll();
      clearTimeout(mrWsTimer);
      mrWsTimer = setTimeout(function () {
        if (document.visibilityState !== 'hidden') connectMoonrakerWs();
      }, mrWsRetryMs);
      mrWsRetryMs = Math.min(mrWsRetryMs * 1.6, CONFIG.wsReconnectMaxMs);
    };

    mrWs.onerror = function () {};
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      if (state.mrWsConnected && state.lastUpdated && Date.now() - state.lastUpdated < 15000) return;
      pollMoonrakerOnce();
    }, CONFIG.pollIntervalMs);
  }

  // =========================================================================
  // Toasts & Confirmations
  // =========================================================================
  function showCfsToast(type, text) {
    clearTimeout(cfsToastTimer);
    state.cfsToast = { type: type, text: text };
    renderCfsCard();
    cfsToastTimer = setTimeout(function () {
      state.cfsToast = null;
      renderCfsCard();
    }, 4500);
  }

  function showAiToast(type, text) {
    clearTimeout(aiToastTimer);
    state.aiToast = { type: type, text: text };
    renderAiCard();
    aiToastTimer = setTimeout(function () {
      state.aiToast = null;
      renderAiCard();
    }, 3500);
  }

  function requestConfirm(opts) {
    clearPendingConfirm();
    const timer = setTimeout(function () {
      state.pendingConfirm = null;
      renderCfsCard();
    }, CONFIG.confirmTimeoutMs);
    state.pendingConfirm = Object.assign({ timer: timer }, opts);
    renderCfsCard();
  }

  function clearPendingConfirm() {
    if (state.pendingConfirm && state.pendingConfirm.timer) clearTimeout(state.pendingConfirm.timer);
    state.pendingConfirm = null;
  }

  function requestAiConfirm(opts) {
    clearAiPendingConfirm();
    const timer = setTimeout(function () {
      state.aiPendingConfirm = null;
      renderAiCard();
    }, CONFIG.confirmTimeoutMs);
    state.aiPendingConfirm = Object.assign({ timer: timer }, opts);
    renderAiCard();
  }

  function clearAiPendingConfirm() {
    if (state.aiPendingConfirm && state.aiPendingConfirm.timer) clearTimeout(state.aiPendingConfirm.timer);
    state.aiPendingConfirm = null;
  }

  // =========================================================================
  // Write Actions (Port 9999 & Moonraker)
  // =========================================================================
  function setBoxConfigFlag(key, nextVal) {
    if (isPrintingOrPaused()) {
      showCfsToast('warn', 'CFS settings are locked while printing or paused.');
      return;
    }
    if (!state.c9999Connected) {
      if (key === 'autoRefill') {
        sendGcode('BOX_ENABLE_AUTO_REFILL ENABLE=' + (nextVal ? 1 : 0), 'Auto-Refill ' + (nextVal ? 'ON' : 'OFF'));
      } else {
        showCfsToast('warn', 'Port 9999 WebSocket is offline — cannot update ' + key + '.');
      }
      return;
    }
    const base = Object.assign(
      { autoRefill: 0, cAutoFeed: 0, cSelfTest: 0, cAutoUpdateFilament: 0 },
      state.boxConfig || {}
    );
    base[key] = nextVal ? 1 : 0;
    state.boxConfig = base;
    c9999Send({ method: 'set', params: { boxConfig: base } });
    setTimeout(function () {
      c9999Send({ method: 'get', params: { boxConfig: 1 } });
    }, 350);
    renderCfsCard();
    showCfsToast('success', 'Updated CFS setting.');
  }

  function setAiSetting(key, val, label) {
    if (!state.c9999Connected) {
      showAiToast('warn', 'Port 9999 WebSocket is offline — cannot change ' + label + '.');
      return;
    }
    const numVal = Number(val);
    state.ai[key] = numVal;
    const params = {};
    // Power loss uses powerLossSw for `set`, powerLoss in status dump
    const wireKey = key === 'powerLoss' ? 'powerLossSw' : key;
    params[wireKey] = numVal;
    c9999Send({ method: 'set', params: params });
    renderAiCard();
    showAiToast('success', label + ' sent.');
  }

  function saveSlotEdit(form) {
    if (!state.c9999Connected) {
      showCfsToast('error', 'Port 9999 WebSocket is offline — cannot save filament settings.');
      return;
    }
    const minT = Math.max(0, Math.min(350, Math.round(Number(form.minTemp) || 190)));
    const maxT = Math.max(minT, Math.min(350, Math.round(Number(form.maxTemp) || 240)));
    const paNum = Math.max(0, Math.min(1, Number(form.pressure)));
    const paStr = Number.isFinite(paNum) && paNum > 0 ? Number(paNum.toFixed(4)).toString() : '0.04';

    const payload = {
      boxId: Number(form.boxId),
      id: Number(form.slotIdx),
      rfid: String(form.rfid || '00001').trim(),
      type: String(form.type || 'PLA').trim(),
      vendor: String(form.vendor || 'Generic').trim(),
      name: String(form.name || (form.vendor + ' ' + form.type)).trim(),
      color: toCrealityColor(form.colorHex),
      minTemp: minT,
      maxTemp: maxT,
      pressure: paStr,
    };

    c9999Send({ method: 'set', params: { modifyMaterial: payload } });

    // Optional manual spool weight tracking
    const remG = form.remainG !== '' && form.remainG != null ? Number(form.remainG) : NaN;
    const capG = form.capacityG !== '' && form.capacityG != null ? Number(form.capacityG) : 1000;
    if (Number.isFinite(remG) && remG >= 0) {
      state.spoolWeights[form.slotId] = {
        remainG: Math.round(remG),
        capacityG: Number.isFinite(capG) && capG > 0 ? Math.round(capG) : 1000,
      };
      writePref('spool_weights', state.spoolWeights);
      saveDbItem('spool_weights', state.spoolWeights);
    } else if (state.spoolWeights[form.slotId]) {
      delete state.spoolWeights[form.slotId];
      writePref('spool_weights', state.spoolWeights);
      saveDbItem('spool_weights', state.spoolWeights);
    }

    state.editModal = null;
    renderModal();
    showCfsToast('success', 'Saved filament settings for ' + form.slotId + '.');
    setTimeout(function () {
      c9999Send({ method: 'get', params: { boxsInfo: 1 } });
      pollMoonrakerOnce();
    }, 500);
  }

  function clearSlotEdit(form) {
    if (!state.c9999Connected) {
      showCfsToast('error', 'Port 9999 WebSocket is offline — cannot clear slot.');
      return;
    }
    const payload = {
      boxId: Number(form.boxId),
      id: Number(form.slotIdx),
      rfid: '',
      type: '',
      vendor: '',
      name: '',
      color: '',
      minTemp: 0,
      maxTemp: 0,
      pressure: '0',
      state: 0,
    };
    c9999Send({ method: 'set', params: { modifyMaterial: payload } });
    if (state.spoolWeights[form.slotId]) {
      delete state.spoolWeights[form.slotId];
      writePref('spool_weights', state.spoolWeights);
      saveDbItem('spool_weights', state.spoolWeights);
    }
    state.editModal = null;
    renderModal();
    showCfsToast('info', 'Cleared slot metadata for ' + form.slotId + '.');
    setTimeout(function () {
      c9999Send({ method: 'get', params: { boxsInfo: 1 } });
      pollMoonrakerOnce();
    }, 500);
  }

  function saveCustomPresetFromModal(form) {
    const preset = {
      id: String(form.rfid || '00001').trim(),
      brand: String(form.vendor || 'Generic').trim(),
      type: String(form.type || 'PLA').trim(),
      name: String(form.name || (form.vendor + ' ' + form.type)).trim(),
      colorHex: parseColorHex(form.colorHex) || '#ffffff',
      minTemp: Math.max(0, Math.min(350, Math.round(Number(form.minTemp) || 190))),
      maxTemp: Math.max(0, Math.min(350, Math.round(Number(form.maxTemp) || 240))),
      pressure: Number(form.pressure) > 0 ? Number(Number(form.pressure).toFixed(4)) : 0.04,
    };
    const existingIdx = state.customPresets.findIndex(function (p) {
      return p.name.toLowerCase() === preset.name.toLowerCase() && p.brand.toLowerCase() === preset.brand.toLowerCase();
    });
    if (existingIdx >= 0) state.customPresets[existingIdx] = preset;
    else state.customPresets.unshift(preset);
    writePref('custom_presets', state.customPresets);
    saveDbItem('custom_presets', state.customPresets);
    showCfsToast('success', 'Saved custom preset "' + preset.brand + ' — ' + preset.name + '".');
    renderModal();
  }

  function deleteCustomPreset(idx) {
    if (idx < 0 || idx >= state.customPresets.length) return;
    const removed = state.customPresets.splice(idx, 1)[0];
    writePref('custom_presets', state.customPresets);
    saveDbItem('custom_presets', state.customPresets);
    showCfsToast('info', 'Removed custom preset "' + removed.name + '".');
    renderModal();
  }

  // =========================================================================
  // CFS Print Launcher (G-code File Picker + Visual CFS Spool Selector)
  // =========================================================================
  function toolIndexToVirtualSlot(idx) {
    const n = Math.max(0, Math.floor(Number(idx) || 0));
    const unitNum = Math.floor(n / 4) + 1;
    const letter = SLOT_LETTERS[n % 4] || 'A';
    return 'T' + unitNum + letter;
  }

  function parseNumericList(str) {
    if (!str) return [];
    return String(str)
      .split(/[;,]+/)
      .map(function (part) {
        const m = /-?\d+(?:\.\d+)?/.exec(part.trim());
        return m ? parseFloat(m[0]) : NaN;
      });
  }

  function parseToolIndexList(raw) {
    const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[;,\s]+/) : [];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const m = /^T?(\d+)$/i.exec(String(arr[i] == null ? '' : arr[i]).trim());
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n >= 0 && out.indexOf(n) === -1) out.push(n);
      }
    }
    return out;
  }

  async function fetchGcodeRangeText(url, startByte, endByte, fileSize) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    try {
      const res = await fetch(url, {
        headers: { Range: 'bytes=' + startByte + '-' + endByte },
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) return '';
      if (res.status === 200 && fileSize && fileSize > 512 * 1024) {
        if (ctrl) ctrl.abort();
        return '';
      }
      return await res.text();
    } catch (_) {
      return '';
    }
  }

  function parseGcodeToolUsageText(text, maxTools) {
    const usedSet = {};
    const weightsByIdx = {};
    let parsedTypes = null;
    let parsedColors = null;
    let foundUsageLine = false;
    const lines = String(text || '').split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line[0] !== ';') continue;

      let m = /^;\s*filament used \[g\]\s*[:=]\s*(.+)$/i.exec(line) || /^;\s*filament_used_g\s*[:=]\s*(.+)$/i.exec(line);
      if (m) {
        const nums = parseNumericList(m[1]);
        if (nums.length > 0 && nums.some(function (v) { return Number.isFinite(v) && v > 0.001; })) {
          foundUsageLine = true;
          nums.forEach(function (v, idx) {
            if (Number.isFinite(v) && v > 0.001) {
              usedSet[idx] = true;
              weightsByIdx[idx] = v;
            }
          });
        }
        continue;
      }

      m = /^;\s*filament used \[(?:mm|cm3)\]\s*[:=]\s*(.+)$/i.exec(line);
      if (m) {
        const nums = parseNumericList(m[1]);
        if (nums.length > 0 && nums.some(function (v) { return Number.isFinite(v) && v > 0.001; })) {
          foundUsageLine = true;
          nums.forEach(function (v, idx) {
            if (Number.isFinite(v) && v > 0.001) usedSet[idx] = true;
          });
        }
        continue;
      }

      m = /^;\s*referenced_tools\s*[:=]\s*(.+)$/i.exec(line);
      if (m) {
        const idxs = parseToolIndexList(m[1]);
        if (idxs.length > 0) {
          foundUsageLine = true;
          idxs.forEach(function (idx) { usedSet[idx] = true; });
        }
        continue;
      }

      if (!parsedTypes) {
        m = /^;\s*filament_type\s*[:=]\s*(.+)$/i.exec(line);
        if (m) {
          parsedTypes = m[1].replace(/^["']|["']$/g, '').split(/[;,]/).map(function (s) { return s.trim().replace(/^["']|["']$/g, ''); }).filter(Boolean);
        }
      }
      if (!parsedColors) {
        m = /^;\s*filament_colou?r\s*[:=]\s*(.+)$/i.exec(line);
        if (m) {
          parsedColors = m[1].replace(/^["']|["']$/g, '').split(/[;,]/).map(function (s) { return s.trim().replace(/^["']|["']$/g, ''); }).filter(Boolean);
        }
      }
    }

    // Fallback: inspect non-comment G-code lines in header/start section for explicit tool commands
    if (!foundUsageLine) {
      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i].split(';')[0].trim();
        if (!raw) continue;
        let m = /^T(\d+)\b/.exec(raw) || /\bM620\s+S(\d+)A\b/i.exec(raw) || /\bSTART_PRINT\b.*\b(?:INITIAL_TOOL|EXTRUDER|TOOL|T)=(\d+)\b/i.exec(raw);
        if (m) {
          const idx = parseInt(m[1], 10);
          if (Number.isFinite(idx) && idx >= 0 && (!maxTools || idx < maxTools)) {
            usedSet[idx] = true;
          }
        }
      }
    }

    const usedIndices = Object.keys(usedSet)
      .map(function (k) { return parseInt(k, 10); })
      .filter(function (n) { return Number.isFinite(n) && n >= 0; })
      .sort(function (a, b) { return a - b; });

    return { usedIndices: usedIndices, weightsByIdx: weightsByIdx, parsedTypes: parsedTypes, parsedColors: parsedColors };
  }

  async function scanGcodeForUsedTools(filename, fileSize, maxTools) {
    const encoded = String(filename || '')
      .replace(/^\/+/, '')
      .split('/')
      .map(function (seg) { return encodeURIComponent(seg); })
      .join('/');
    const base = state.apiBase != null ? state.apiBase : '';
    const url = base + '/server/files/gcodes/' + encoded;

    // Creality Print / OrcaSlicer / PrusaSlicer write per-tool filament usage and config blocks
    // at the end of the G-code file — check the last 96 KB first.
    let tailText = '';
    if (fileSize && fileSize > 0) {
      const tailStart = Math.max(0, fileSize - 98304);
      tailText = await fetchGcodeRangeText(url, tailStart, fileSize - 1, fileSize);
      if (tailText) {
        const tailRes = parseGcodeToolUsageText(tailText, maxTools);
        if (tailRes.usedIndices.length > 0) return tailRes;
      }
    }

    // Fallback: inspect the header/start block (up to 192 KB to clear embedded thumbnails)
    const headEnd = fileSize && fileSize > 0 ? Math.min(fileSize - 1, 196607) : 196607;
    const headText = await fetchGcodeRangeText(url, 0, headEnd, fileSize);
    if (!headText && !tailText) return null;
    return parseGcodeToolUsageText(headText + '\n' + tailText, maxTools);
  }

  function autoAssignPrintMappings(tools, occupiedSlots, extSpool) {
    const mappings = {};
    const used = {};
    const singleTool = tools.length === 1;

    tools.forEach(function (t) {
      const wantType = t.type && t.type !== 'Any' ? String(t.type).toUpperCase() : null;
      const matchesType = function (s) {
        return !wantType || (s.type && String(s.type).toUpperCase() === wantType);
      };

      let pick = null;
      // 1. Prefer the currently Loaded CFS slot if it matches material type (and color if specified)
      if (t.colorHex) {
        pick = occupiedSlots.find(function (s) {
          return s.active && !used[s.id] && s.colorHex === t.colorHex && matchesType(s);
        });
      }
      if (!pick) {
        pick = occupiedSlots.find(function (s) {
          return s.active && !used[s.id] && matchesType(s);
        });
      }
      // 2. Any occupied CFS slot matching both color and material type
      if (!pick && t.colorHex) {
        pick = occupiedSlots.find(function (s) {
          return !used[s.id] && s.colorHex === t.colorHex && matchesType(s);
        });
      }
      // 3. Any occupied CFS slot matching material type
      if (!pick && wantType) {
        pick = occupiedSlots.find(function (s) {
          return !used[s.id] && matchesType(s);
        });
      }
      // 4. External spool holder if it matches the requested material type (when no CFS slot matched)
      if (!pick && singleTool && extSpool && extSpool.occupied && wantType && matchesType(extSpool)) {
        mappings[t.tool] = 'EXT';
        return;
      }
      // 5. Fallback: currently active CFS slot, then first unused occupied CFS slot, else EXT
      if (!pick) {
        pick =
          occupiedSlots.find(function (s) { return s.active && !used[s.id]; }) ||
          occupiedSlots.find(function (s) { return !used[s.id]; }) ||
          occupiedSlots[0] ||
          null;
      }
      mappings[t.tool] = pick ? pick.id : 'EXT';
      if (pick) used[pick.id] = true;
    });
    return mappings;
  }

  async function openPrintLauncher() {
    state.editModal = null;
    state.timelapsePreview = null;
    state.printModal = {
      loading: true,
      files: [],
      search: '',
      selectedFile: '',
      fileTools: [],
      allFileTools: [],
      hiddenUnusedCount: 0,
      showAllTools: false,
      activeToolKey: null,
      mappings: {},
      autoLevel: true,
      starting: false,
      metaLoading: false,
      metaError: null,
    };
    renderModal();

    const mock = getMockBridge();
    try {
      let list = [];
      if (mock && typeof mock.listGcodes === 'function') {
        list = await mock.listGcodes();
      } else {
        const base = state.apiBase != null ? state.apiBase : '';
        const res = await fetch(base + '/server/files/list?root=gcodes', { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        list = Array.isArray(data.result) ? data.result : [];
      }
      list = list
        .filter(function (f) { return /\.(gcode|gco|g)$/i.test(f.path || ''); })
        .sort(function (a, b) { return (b.modified || 0) - (a.modified || 0); });
      if (!state.printModal) return;
      state.printModal.files = list;
      state.printModal.loading = false;
      if (list.length > 0) {
        await selectPrintFile(list[0].path);
      } else {
        renderModal();
      }
    } catch (err) {
      if (!state.printModal) return;
      state.printModal.loading = false;
      state.printModal.metaError = 'Could not list G-code files: ' + (err && err.message ? err.message : String(err));
      renderModal();
    }
  }

  async function selectPrintFile(filename) {
    if (!state.printModal) return;
    state.printModal.selectedFile = filename;
    state.printModal.metaError = null;
    state.printModal.metaLoading = true;
    state.printModal.fileTools = [];
    state.printModal.allFileTools = [];
    state.printModal.hiddenUnusedCount = 0;
    state.printModal.showAllTools = false;
    state.printModal.activeToolKey = null;
    state.printModal.fileThumbUrl = null;
    state.printModal.fileMeta = null;
    renderModal();

    const units = buildUnifiedUnits().filter(function (u) { return u.connected; });
    const occupiedSlots = [];
    units.forEach(function (u) {
      u.slots.forEach(function (s) { if (s.occupied) occupiedSlots.push(s); });
    });
    const extSpool = buildExternalSpool();
    const fileEntry = (state.printModal.files || []).find(function (f) { return f.path === filename; });
    const fileSize = fileEntry ? Number(fileEntry.size) || 0 : 0;

    let allTools = [];
    let usedIndices = [];
    const weightsByIdx = {};
    let thumbUrl = null;
    let fileMeta = null;
    const mock = getMockBridge();

    try {
      let meta = null;
      if (mock && typeof mock.getGcodeMeta === 'function') {
        meta = await mock.getGcodeMeta(filename);
      } else {
        const base = state.apiBase != null ? state.apiBase : '';
        const res = await fetch(base + '/server/files/metadata?filename=' + encodeURIComponent(filename), { cache: 'no-store' });
        if (res.ok) {
          const d = await res.json();
          meta = d && d.result ? d.result : null;
        }
      }

      let rawTypes = [];
      let rawColors = [];
      if (meta) {
        thumbUrl = resolveGcodeThumbUrl(filename, meta);
        fileMeta = {
          slicer: meta.slicer || null,
          slicerVersion: meta.slicer_version || null,
          estimatedTime: meta.estimated_time || null,
          layerCount: meta.layer_count || null,
          filamentWeightTotal: Number(meta.filament_weight_total) > 0 ? Number(meta.filament_weight_total) : null,
          firstLayerBedTemp: Number(meta.first_layer_bed_temp) > 0 ? Number(meta.first_layer_bed_temp) : null,
        };
        rawTypes = Array.isArray(meta.filament_type)
          ? meta.filament_type.map(function (s) { return String(s || '').trim().replace(/^["']|["']$/g, ''); }).filter(Boolean)
          : typeof meta.filament_type === 'string'
          ? meta.filament_type.split(/[;,]/).map(function (s) { return s.trim().replace(/^["']|["']$/g, ''); }).filter(Boolean)
          : [];
        rawColors = Array.isArray(meta.filament_colors)
          ? meta.filament_colors.map(function (s) { return String(s || '').trim().replace(/^["']|["']$/g, ''); }).filter(Boolean)
          : typeof meta.filament_colour === 'string'
          ? meta.filament_colour.split(/[;,]/).map(function (s) { return s.trim().replace(/^["']|["']$/g, ''); }).filter(Boolean)
          : [];

        // Check per-tool usage reported directly by Moonraker metadata
        const metaWeights = Array.isArray(meta.filament_weights)
          ? meta.filament_weights
          : typeof meta.filament_weights === 'string'
          ? parseNumericList(meta.filament_weights)
          : Array.isArray(meta.filament_used_g)
          ? meta.filament_used_g
          : typeof meta.filament_used_g === 'string'
          ? parseNumericList(meta.filament_used_g)
          : null;
        if (metaWeights && metaWeights.length > 0) {
          metaWeights.forEach(function (w, idx) {
            const num = Number(w);
            if (Number.isFinite(num) && num > 0.001) {
              weightsByIdx[idx] = num;
              if (usedIndices.indexOf(idx) === -1) usedIndices.push(idx);
            }
          });
        }
        const metaMm = Array.isArray(meta.filament_used_mm)
          ? meta.filament_used_mm
          : typeof meta.filament_used_mm === 'string'
          ? parseNumericList(meta.filament_used_mm)
          : null;
        if (usedIndices.length === 0 && metaMm && metaMm.length > 0) {
          metaMm.forEach(function (mm, idx) {
            if (Number(mm) > 0.001 && usedIndices.indexOf(idx) === -1) usedIndices.push(idx);
          });
        }
        if (usedIndices.length === 0 && meta.referenced_tools) {
          usedIndices = parseToolIndexList(meta.referenced_tools);
        }
      }

      // If Moonraker metadata listed multiple project filaments without identifying which ones are
      // actually used (common with Creality Print / OrcaSlicer), scan just the G-code header/footer.
      const totalListed = Math.max(rawTypes.length, rawColors.length);
      if (!mock && (totalListed > 1 && usedIndices.length === 0 || totalListed === 0)) {
        const scanned = await scanGcodeForUsedTools(filename, fileSize, totalListed || 16);
        if (scanned) {
          if (rawTypes.length === 0 && scanned.parsedTypes) rawTypes = scanned.parsedTypes;
          if (rawColors.length === 0 && scanned.parsedColors) rawColors = scanned.parsedColors;
          if (scanned.usedIndices.length > 0) usedIndices = scanned.usedIndices;
          Object.keys(scanned.weightsByIdx).forEach(function (k) {
            weightsByIdx[Number(k)] = scanned.weightsByIdx[k];
          });
        }
      }

      const maxIdxFromUsed = usedIndices.length > 0 ? usedIndices[usedIndices.length - 1] + 1 : 0;
      const count = Math.max(1, rawTypes.length, rawColors.length, maxIdxFromUsed);
      for (let i = 0; i < count; i++) {
        allTools.push({
          idx: i,
          tool: 'T' + i,
          virtualSlot: toolIndexToVirtualSlot(i),
          type: rawTypes[i] || 'Any',
          colorHex: parseColorHex(rawColors[i]) || null,
          usedG: Number.isFinite(weightsByIdx[i]) ? weightsByIdx[i] : null,
        });
      }
    } catch (_) {}

    if (allTools.length === 0) {
      allTools = [{ idx: 0, tool: 'T0', virtualSlot: 'T1A', type: 'Any', colorHex: null, usedG: null }];
    }

    let usedTools = allTools;
    if (usedIndices.length > 0) {
      const filtered = allTools.filter(function (t) { return usedIndices.indexOf(t.idx) !== -1; });
      if (filtered.length > 0) usedTools = filtered;
    }

    if (usedTools.length === 1 && usedTools[0].usedG == null && fileMeta && fileMeta.filamentWeightTotal) {
      usedTools[0].usedG = fileMeta.filamentWeightTotal;
    }

    if (!state.printModal || state.printModal.selectedFile !== filename) return;
    state.printModal.metaLoading = false;
    state.printModal.allFileTools = allTools;
    state.printModal.fileTools = usedTools;
    state.printModal.hiddenUnusedCount = Math.max(0, allTools.length - usedTools.length);
    state.printModal.activeToolKey = usedTools[0].tool;
    state.printModal.fileThumbUrl = thumbUrl;
    state.printModal.fileMeta = fileMeta;

    // Auto-match used tools first, then fill any remaining unused presets in case "Show all" is clicked
    const mappings = autoAssignPrintMappings(usedTools, occupiedSlots, extSpool);
    const extraTools = allTools.filter(function (t) { return !mappings[t.tool]; });
    if (extraTools.length > 0) {
      const extraMap = autoAssignPrintMappings(extraTools, occupiedSlots, extSpool);
      Object.keys(extraMap).forEach(function (k) { mappings[k] = extraMap[k]; });
    }
    state.printModal.mappings = mappings;
    renderModal();
  }

  async function startMappedPrint() {
    const pm = state.printModal;
    if (!pm || !pm.selectedFile || pm.starting) return;
    if (isPrintingOrPaused()) {
      showCfsToast('warn', 'Printer is busy — cannot start a new print.');
      return;
    }
    pm.starting = true;
    renderModal();

    const activeTools = pm.showAllTools ? pm.allFileTools || [] : pm.fileTools || [];
    const activeMappings = {};
    activeTools.forEach(function (t) {
      activeMappings[t.tool] = (pm.mappings && pm.mappings[t.tool]) || 'EXT';
    });

    const cfsTools = activeTools.filter(function (t) {
      const slot = activeMappings[t.tool];
      return slot && slot !== 'EXT';
    });
    const useCfs = cfsTools.length > 0;

    // K2 Plus Creality box_wrapper registers BOX_MODIFY_TN and BOX_ENABLE_CFS_PRINT
    // without help docstrings, so /printer/gcode/help omits them even when active.
    const hasBoxWrapper = !!(
      state.box &&
      typeof state.box === 'object' &&
      (state.box.map || state.box.T1 || state.box.enable !== undefined)
    );

    const gcodeLines = [];
    if (useCfs) {
      if (hasCommand('BOX_MODIFY_TN') || hasBoxWrapper) {
        const mapParts = cfsTools.map(function (t) { return t.virtualSlot + '=' + activeMappings[t.tool]; });
        gcodeLines.push('BOX_MODIFY_TN ' + mapParts.join(' '));
      } else if (hasCommand('SET_BOX_MAP')) {
        const mapParts = cfsTools.map(function (t) { return t.tool + '=' + activeMappings[t.tool]; });
        gcodeLines.push('SET_BOX_MAP ' + mapParts.join(' '));
      } else if (hasCommand('SET_TNN_MAP') || hasCommand('BOX_SET_TNN_MAP')) {
        const cmd = hasCommand('SET_TNN_MAP') ? 'SET_TNN_MAP' : 'BOX_SET_TNN_MAP';
        const mapParts = cfsTools.map(function (t) { return t.virtualSlot + '=' + activeMappings[t.tool]; });
        gcodeLines.push(cmd + ' ' + mapParts.join(' '));
      } else if (activeTools.length === 1) {
        const chosenSlot = activeMappings[activeTools[0].tool];
        const active = getActiveSlotObj();
        if (!active || active.id !== chosenSlot) {
          gcodeLines.push(buildLoadGcode(chosenSlot, active ? active.id : null));
        }
      }

      if (hasCommand('BOX_ENABLE_CFS_PRINT') || hasBoxWrapper) {
        gcodeLines.push('BOX_ENABLE_CFS_PRINT ENABLE=1');
      } else if (hasCommand('BOX_SET_BOX_MODE')) {
        gcodeLines.push('BOX_SET_BOX_MODE MODE=1');
      }
    } else if (hasCommand('BOX_ENABLE_CFS_PRINT') || hasBoxWrapper) {
      gcodeLines.push('BOX_ENABLE_CFS_PRINT ENABLE=0');
    } else if (hasCommand('BOX_SET_BOX_MODE')) {
      gcodeLines.push('BOX_SET_BOX_MODE MODE=0');
    }

    const meshLines = [];
    if (pm.autoLevel) {
      if (hasCommand('BED_MESH_CALIBRATE_START_PRINT')) {
        const bedTemp = pm.fileMeta && Number(pm.fileMeta.firstLayerBedTemp);
        meshLines.push(
          Number.isFinite(bedTemp) && bedTemp > 0
            ? 'BED_MESH_CALIBRATE_START_PRINT BED_TEMP=' + Math.round(bedTemp)
            : 'BED_MESH_CALIBRATE_START_PRINT'
        );
      } else if (hasCommand('BED_MESH_CALIBRATE')) {
        meshLines.push('G28');
        meshLines.push('BED_MESH_CALIBRATE');
      }
    }

    const mock = getMockBridge();
    try {
      const fname = pm.selectedFile;
      if (mock && typeof mock.startPrint === 'function') {
        await mock.startPrint(fname, activeMappings, gcodeLines.concat(meshLines));
      } else {
        const base = state.apiBase != null ? state.apiBase : '';
        if (gcodeLines.length > 0) {
          const gRes = await fetch(base + '/printer/gcode/script', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ script: gcodeLines.join('\n') }),
          });
          if (!gRes.ok) throw new Error('Pre-print CFS setup failed (HTTP ' + gRes.status + ')');
        }
        if (meshLines.length > 0 && !/["\r\n]/.test(fname)) {
          // Run Bed Mesh + SDCARD_PRINT_FILE as one printer-side script so the print
          // starts automatically after calibration without blocking the modal UI.
          const meshAndPrint = meshLines.concat([
            'SDCARD_PRINT_FILE FILENAME="' + fname.replace(/\\/g, '\\\\') + '"',
          ]).join('\n');
          fetch(base + '/printer/gcode/script', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ script: meshAndPrint }),
          }).then(function (r) {
            if (!r.ok) showCfsToast('error', 'Auto Bed Mesh / print start failed (HTTP ' + r.status + ')');
          }).catch(function (e) {
            showCfsToast('error', 'Auto Bed Mesh error: ' + (e && e.message ? e.message : String(e)));
          });
          state.printModal = null;
          renderModal();
          showCfsToast('success', 'Running Auto Bed Mesh, then starting: ' + fname);
          setTimeout(pollMoonrakerOnce, 1000);
          return;
        }
        if (meshLines.length > 0) {
          const mRes = await fetch(base + '/printer/gcode/script', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ script: meshLines.join('\n') }),
          });
          if (!mRes.ok) throw new Error('Auto Bed Mesh failed (HTTP ' + mRes.status + ')');
        }
        const pRes = await fetch(base + '/printer/print/start?filename=' + encodeURIComponent(fname), {
          method: 'POST',
        });
        if (!pRes.ok) throw new Error('Start print failed (HTTP ' + pRes.status + ')');
      }
      state.printModal = null;
      renderModal();
      showCfsToast('success', 'Started print: ' + fname);
      setTimeout(pollMoonrakerOnce, 800);
    } catch (err) {
      if (state.printModal) {
        state.printModal.starting = false;
        state.printModal.metaError = err && err.message ? err.message : String(err);
        renderModal();
      }
    }
  }

  // =========================================================================
  // Scoped Styles (Shared across both cards + Slot Editor Modal)
  // =========================================================================
  function injectStyles() {
    if (document.getElementById('k2-cfs-card-styles')) return;
    const style = document.createElement('style');
    style.id = 'k2-cfs-card-styles';
    style.textContent = `
      .k2-fluidd-card, #k2-cfs-modal-backdrop {
        --cfs-bg: #28282b;
        --cfs-bg-elev: #313136;
        --cfs-bg-slot: #1f1f22;
        --cfs-bg-empty: rgba(255, 255, 255, 0.025);
        --cfs-border: rgba(255, 255, 255, 0.10);
        --cfs-border-strong: rgba(255, 255, 255, 0.22);
        --cfs-text: rgba(255, 255, 255, 0.92);
        --cfs-text-muted: rgba(255, 255, 255, 0.60);
        --cfs-text-dim: rgba(255, 255, 255, 0.38);
        --cfs-accent: var(--v-primary-base, #2196f3);
        --cfs-ok: #4caf50;
        --cfs-warn: #fb8c00;
        --cfs-err: #ff5252;
        --cfs-shadow: 0 3px 1px -2px rgba(0,0,0,.2), 0 2px 2px 0 rgba(0,0,0,.14), 0 1px 5px 0 rgba(0,0,0,.12);
        font-family: Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: var(--cfs-text);
        font-size: 13px;
        line-height: 1.4;
        box-sizing: border-box;
      }
      .k2-fluidd-card {
        background: var(--cfs-bg);
        border-radius: 4px;
        box-shadow: var(--cfs-shadow);
        margin-bottom: 16px;
        overflow: hidden;
      }
      .k2-fluidd-card.cfs-light, #k2-cfs-modal-backdrop.cfs-light {
        --cfs-bg: #ffffff;
        --cfs-bg-elev: #f3f4f6;
        --cfs-bg-slot: #fafafa;
        --cfs-bg-empty: rgba(0, 0, 0, 0.02);
        --cfs-border: rgba(0, 0, 0, 0.12);
        --cfs-border-strong: rgba(0, 0, 0, 0.24);
        --cfs-text: rgba(0, 0, 0, 0.87);
        --cfs-text-muted: rgba(0, 0, 0, 0.60);
        --cfs-text-dim: rgba(0, 0, 0, 0.38);
      }
      .k2-fluidd-card *, .k2-fluidd-card *::before, .k2-fluidd-card *::after,
      #k2-cfs-modal-backdrop *, #k2-cfs-modal-backdrop *::before, #k2-cfs-modal-backdrop *::after {
        box-sizing: border-box;
      }

      /* Card Header */
      .cfs-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--cfs-border);
        min-height: 48px;
      }
      .k2-fluidd-card.cfs-collapsed .cfs-header { border-bottom: none; }
      .cfs-title-group {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        cursor: pointer;
        user-select: none;
      }
      .cfs-title {
        font-size: 15px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .cfs-status-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
      .cfs-dot-ok { background: var(--cfs-ok); box-shadow: 0 0 6px rgba(76,175,80,0.65); }
      .cfs-dot-warn { background: var(--cfs-warn); }
      .cfs-dot-err { background: var(--cfs-err); }
      .cfs-header-actions { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
      .cfs-icon-btn {
        display: inline-flex; align-items: center; justify-content: center;
        width: 28px; height: 28px; border: none; border-radius: 4px;
        background: transparent; color: var(--cfs-text-muted); cursor: pointer; padding: 0;
        transition: background 0.15s, color 0.15s;
      }
      .cfs-icon-btn:hover:not(:disabled) { background: rgba(128,128,128,0.18); color: var(--cfs-text); }
      .cfs-icon-btn svg { width: 17px; height: 17px; fill: currentColor; }

      .cfs-body { padding: 12px 14px 14px; }
      .k2-fluidd-card.cfs-collapsed .cfs-body { display: none; }

      /* Chips & Summary */
      .cfs-summary-bar {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 8px; margin-bottom: 10px;
      }
      .cfs-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
      .cfs-chip {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 3px 8px; border-radius: 12px; font-size: 11px; font-weight: 500;
        background: var(--cfs-bg-elev); border: 1px solid var(--cfs-border); color: var(--cfs-text-muted);
      }
      .cfs-chip-ok { color: var(--cfs-ok); border-color: rgba(76,175,80,0.38); }
      .cfs-chip-warn { color: var(--cfs-warn); border-color: rgba(251,140,0,0.42); }
      .cfs-chip-err { color: var(--cfs-err); border-color: rgba(255,82,82,0.45); }

      /* Toggle Switch Row (CFS Settings & AI Settings) */
      .cfs-settings-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 7px;
        margin-bottom: 12px;
      }
      .cfs-toggle-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-radius: 5px;
        border: 1px solid var(--cfs-border);
        background: var(--cfs-bg-slot);
        font-size: 12px;
      }
      .cfs-toggle-label {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .cfs-toggle-name {
        font-weight: 500;
        color: var(--cfs-text);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .cfs-toggle-sub {
        font-size: 10.5px;
        color: var(--cfs-text-muted);
      }
      .cfs-switch {
        position: relative;
        width: 34px;
        height: 19px;
        border-radius: 10px;
        border: none;
        background: rgba(128,128,128,0.38);
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.16s;
        padding: 0;
      }
      .cfs-switch::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 15px;
        height: 15px;
        border-radius: 50%;
        background: #fff;
        transition: transform 0.16s;
        box-shadow: 0 1px 2px rgba(0,0,0,0.35);
      }
      .cfs-switch.is-on { background: var(--cfs-accent); }
      .cfs-switch.is-on::after { transform: translateX(15px); }
      .cfs-switch.is-unknown { background: rgba(128,128,128,0.22); border: 1px dashed var(--cfs-border-strong); }
      .cfs-switch:disabled { opacity: 0.42; cursor: not-allowed; }

      /* Segmented Control (AI Sensitivity / Flow Mode) */
      .cfs-seg {
        display: inline-flex;
        border-radius: 4px;
        overflow: hidden;
        border: 1px solid var(--cfs-border-strong);
        flex-shrink: 0;
      }
      .cfs-seg-btn {
        border: none;
        background: var(--cfs-bg-elev);
        color: var(--cfs-text-muted);
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: background 0.15s, color 0.15s;
      }
      .cfs-seg-btn + .cfs-seg-btn { border-left: 1px solid var(--cfs-border); }
      .cfs-seg-btn.is-active { background: var(--cfs-accent); color: #fff; }
      .cfs-seg-btn:disabled { opacity: 0.42; cursor: not-allowed; }

      /* Section Title inside AI Card */
      .cfs-sec-title {
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--cfs-text-muted);
        margin: 10px 0 7px;
      }
      .cfs-sec-title:first-child { margin-top: 0; }

      /* Banners */
      .cfs-banner {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 8px 10px; border-radius: 4px; margin-bottom: 10px; font-size: 12px;
        border: 1px solid var(--cfs-border); background: var(--cfs-bg-elev);
      }
      .cfs-banner-info { border-color: rgba(33,150,243,0.5); background: rgba(33,150,243,0.10); }
      .cfs-banner-success { border-color: rgba(76,175,80,0.5); background: rgba(76,175,80,0.10); color: var(--cfs-ok); }
      .cfs-banner-warn { border-color: rgba(251,140,0,0.5); background: rgba(251,140,0,0.12); color: var(--cfs-warn); }
      .cfs-banner-error { border-color: rgba(255,82,82,0.5); background: rgba(255,82,82,0.12); color: var(--cfs-err); }
      .cfs-banner-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }

      /* Buttons */
      .cfs-btn {
        display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        padding: 4px 10px; border-radius: 4px; border: 1px solid var(--cfs-border-strong);
        background: var(--cfs-bg-elev); color: var(--cfs-text);
        font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.04em;
        cursor: pointer; transition: background 0.15s, border-color 0.15s; white-space: nowrap;
      }
      .cfs-btn:hover:not(:disabled) { border-color: var(--cfs-accent); background: rgba(33,150,243,0.14); }
      .cfs-btn:disabled { opacity: 0.42; cursor: not-allowed; }
      .cfs-btn-primary { background: var(--cfs-accent); border-color: var(--cfs-accent); color: #fff; }
      .cfs-btn-primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--cfs-accent); }
      .cfs-btn-danger { border-color: rgba(255,82,82,0.55); color: var(--cfs-err); }
      .cfs-btn-danger:hover:not(:disabled) { background: rgba(255,82,82,0.16); border-color: var(--cfs-err); }
      .cfs-btn-sm { padding: 3px 7px; font-size: 10.5px; }

      /* CFS Unit & Slots */
      .cfs-unit {
        border: 1px solid var(--cfs-border); border-radius: 6px; padding: 10px;
        background: rgba(128,128,128,0.03);
      }
      .cfs-unit + .cfs-unit { margin-top: 10px; }
      .cfs-unit-header {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 6px; margin-bottom: 10px;
      }
      .cfs-unit-title { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 13px; }
      .cfs-unit-env { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; font-size: 12px; color: var(--cfs-text-muted); }
      .cfs-env-pill {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 2px 7px; border-radius: 4px; background: var(--cfs-bg-elev); font-variant-numeric: tabular-nums;
      }
      .cfs-rh-good { color: var(--cfs-ok); }
      .cfs-rh-warn { color: var(--cfs-warn); }
      .cfs-rh-bad { color: var(--cfs-err); }

      .cfs-slots-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
      @media (max-width: 640px) { .cfs-slots-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

      .cfs-slot {
        display: flex; flex-direction: column; align-items: center; text-align: center;
        padding: 8px 7px; border-radius: 6px; border: 1px solid var(--cfs-border);
        background: var(--cfs-bg-slot); min-width: 0;
      }
      .cfs-slot.cfs-slot-empty { background: var(--cfs-bg-empty); border-style: dashed; opacity: 0.78; }
      .cfs-slot.cfs-slot-active {
        border-color: var(--cfs-accent);
        box-shadow: 0 0 0 1px var(--cfs-accent), 0 0 12px rgba(33,150,243,0.22);
      }
      .cfs-slot-top {
        width: 100%; display: flex; align-items: center; justify-content: space-between;
        gap: 4px; margin-bottom: 6px;
      }
      .cfs-slot-id { font-size: 11px; font-weight: 700; color: var(--cfs-text-muted); }
      .cfs-slot-active .cfs-slot-id { color: var(--cfs-accent); }
      .cfs-badge {
        font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
        padding: 1px 5px; border-radius: 3px; line-height: 1.4;
      }
      .cfs-badge-loaded { background: var(--cfs-accent); color: #fff; }
      .cfs-badge-rfid { background: rgba(76,175,80,0.16); color: var(--cfs-ok); }
      .cfs-badge-manual { background: rgba(128,128,128,0.18); color: var(--cfs-text-muted); }

      .cfs-spool-wrap { width: 38px; height: 38px; margin: 2px 0 6px; display: flex; align-items: center; justify-content: center; }
      .cfs-spool {
        width: 36px; height: 36px; border-radius: 50%;
        display: flex; align-items: center; justify-content: center;
        box-shadow: inset 0 0 0 1px rgba(128,128,128,0.35), 0 1px 3px rgba(0,0,0,0.35);
      }
      .cfs-spool-empty { background: transparent; border: 2px dashed var(--cfs-border-strong); box-shadow: none; }
      .cfs-spool-hub { width: 13px; height: 13px; border-radius: 50%; background: var(--cfs-bg-slot); border: 1.5px solid rgba(128,128,128,0.45); }

      .cfs-slot-mat {
        font-size: 12px; font-weight: 600; color: var(--cfs-text);
        max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .cfs-slot-sub {
        font-size: 10.5px; color: var(--cfs-text-muted); margin-top: 1px;
        max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-height: 15px;
      }
      .cfs-slot-specs {
        font-size: 10px; color: var(--cfs-text-dim); margin-top: 2px;
        font-variant-numeric: tabular-nums; min-height: 14px;
      }
      .cfs-remain-bar { width: 100%; height: 4px; border-radius: 2px; background: var(--cfs-border); margin-top: 5px; overflow: hidden; }
      .cfs-remain-fill { height: 100%; border-radius: 2px; background: var(--cfs-accent); }
      .cfs-slot-actions {
        width: 100%; display: flex; gap: 4px; margin-top: 7px;
      }
      .cfs-slot-actions .cfs-btn { flex: 1; padding: 3px 4px; font-size: 10px; }

      /* External Spool Strip */
      .cfs-ext-strip {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
        gap: 8px; margin-top: 10px; padding: 8px 10px; border-radius: 5px;
        border: 1px solid var(--cfs-border); background: var(--cfs-bg-slot); font-size: 12px;
      }
      .cfs-ext-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .cfs-swatch-sm {
        width: 18px; height: 18px; border-radius: 50%; flex-shrink: 0;
        border: 1.5px solid var(--cfs-border-strong);
      }

      /* Remaps, Details & Debug Log */
      .cfs-remaps {
        display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
        margin-top: 10px; padding: 7px 10px; border-radius: 4px;
        background: var(--cfs-bg-elev); border: 1px solid var(--cfs-border); font-size: 11.5px;
      }
      .cfs-remap-tag {
        padding: 2px 7px; border-radius: 4px; background: rgba(33,150,243,0.14);
        border: 1px solid rgba(33,150,243,0.35); font-weight: 600; font-size: 11px;
      }
      .cfs-meta-grid {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 6px;
        margin-top: 10px; padding: 8px 10px; border-radius: 4px;
        background: var(--cfs-bg-slot); border: 1px solid var(--cfs-border);
        font-size: 11px; color: var(--cfs-text-muted);
      }
      .cfs-meta-grid strong { color: var(--cfs-text); font-weight: 500; }
      .cfs-debug-log {
        margin-top: 10px; padding: 8px; border-radius: 4px;
        background: rgba(0,0,0,0.28); border: 1px solid var(--cfs-border);
        font-family: "Roboto Mono", ui-monospace, Menlo, monospace; font-size: 10.5px;
        color: var(--cfs-text-muted); max-height: 150px; overflow: auto; white-space: pre-wrap; word-break: break-all;
      }
      .cfs-light .cfs-debug-log { background: rgba(0,0,0,0.05); }
      .cfs-empty-state { text-align: center; padding: 16px 10px; color: var(--cfs-text-muted); }

      /* Slot Filament Editor Modal */
      #k2-cfs-modal-backdrop {
        position: fixed; inset: 0; z-index: 99999;
        background: rgba(0, 0, 0, 0.62);
        display: flex; align-items: center; justify-content: center; padding: 16px;
      }
      .cfs-modal {
        width: 100%; max-width: 460px; max-height: 90vh; overflow-y: auto;
        background: var(--cfs-bg); border: 1px solid var(--cfs-border-strong);
        border-radius: 8px; box-shadow: 0 12px 32px rgba(0,0,0,0.55);
      }
      .cfs-modal-hdr {
        display: flex; align-items: center; justify-content: space-between;
        padding: 12px 16px; border-bottom: 1px solid var(--cfs-border);
        font-size: 15px; font-weight: 600;
      }
      .cfs-modal-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 11px; }
      .cfs-modal-ftr {
        display: flex; justify-content: flex-end; gap: 8px;
        padding: 10px 16px; border-top: 1px solid var(--cfs-border);
      }
      .cfs-field { display: flex; flex-direction: column; gap: 4px; }
      .cfs-field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .cfs-field-row-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .cfs-field label { font-size: 11px; font-weight: 600; color: var(--cfs-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
      .cfs-input, .cfs-select {
        width: 100%; padding: 7px 9px; border-radius: 4px;
        border: 1px solid var(--cfs-border-strong); background: var(--cfs-bg-slot);
        color: var(--cfs-text); font-size: 13px; font-family: inherit;
      }
      .cfs-input:focus, .cfs-select:focus { outline: none; border-color: var(--cfs-accent); }
      .cfs-color-row { display: flex; align-items: center; gap: 8px; }
      .cfs-color-picker {
        width: 40px; height: 34px; padding: 2px; border-radius: 4px;
        border: 1px solid var(--cfs-border-strong); background: var(--cfs-bg-slot); cursor: pointer;
      }
      .cfs-swatches { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
      .cfs-swatch-btn {
        width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--cfs-border-strong);
        cursor: pointer; padding: 0;
      }
      .cfs-swatch-btn.is-picked { border-color: var(--cfs-accent); transform: scale(1.12); }

      /* v3.0 Additions: Tabs, Refill Badge, Weight Bar, Tools, Timelapses, Health */
      .cfs-badge-refill {
        display: inline-flex; align-items: center; gap: 2px;
        margin-top: 3px; padding: 1px 5px; border-radius: 3px;
        font-size: 9.5px; font-weight: 600;
        background: rgba(33,150,243,0.16); color: var(--cfs-accent);
        border: 1px solid rgba(33,150,243,0.32);
        max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .cfs-remain-fill-manual { background: linear-gradient(90deg, #26a69a, #66bb6a); }
      .cfs-weight-lbl { font-size: 9.5px; color: var(--cfs-text-muted); margin-top: 2px; font-variant-numeric: tabular-nums; }
      .cfs-tabs {
        display: flex; gap: 4px; border-bottom: 1px solid var(--cfs-border);
        margin: -4px -14px 12px; padding: 0 12px; overflow-x: auto;
      }
      .cfs-tab-btn {
        position: relative; border: none; background: transparent; color: var(--cfs-text-muted);
        padding: 8px 10px; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
        border-bottom: 2px solid transparent; transition: color 0.15s, border-color 0.15s;
      }
      .cfs-tab-btn:hover { color: var(--cfs-text); }
      .cfs-tab-btn.is-active { color: var(--cfs-accent); border-bottom-color: var(--cfs-accent); }
      .cfs-tab-badge {
        display: inline-block; margin-left: 4px; padding: 0 5px; border-radius: 8px;
        font-size: 10px; font-weight: 700; background: var(--cfs-warn); color: #111;
      }
      .cfs-temp-strip {
        display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; margin-bottom: 10px;
      }
      .cfs-temp-box {
        padding: 7px 9px; border-radius: 5px; border: 1px solid var(--cfs-border);
        background: var(--cfs-bg-slot); font-variant-numeric: tabular-nums;
      }
      .cfs-temp-lbl { font-size: 10px; text-transform: uppercase; color: var(--cfs-text-muted); letter-spacing: 0.04em; }
      .cfs-temp-val { font-size: 14px; font-weight: 600; margin-top: 2px; }
      .cfs-preset-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; margin-bottom: 10px; }
      .cfs-preset-btn {
        text-align: left; padding: 8px 10px; border-radius: 5px;
        border: 1px solid var(--cfs-border-strong); background: var(--cfs-bg-slot);
        color: var(--cfs-text); cursor: pointer; transition: border-color 0.15s, background 0.15s;
      }
      .cfs-preset-btn:hover:not(:disabled) { border-color: var(--cfs-accent); background: rgba(33,150,243,0.10); }
      .cfs-preset-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .cfs-preset-title { font-size: 12px; font-weight: 600; }
      .cfs-preset-desc { font-size: 10.5px; color: var(--cfs-text-muted); margin-top: 2px; }
      .cfs-tool-row {
        display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px;
        padding: 8px 10px; border-radius: 5px; border: 1px solid var(--cfs-border); background: var(--cfs-bg-slot);
      }
      .cfs-inline-input {
        width: 68px; padding: 4px 6px; border-radius: 4px; border: 1px solid var(--cfs-border-strong);
        background: var(--cfs-bg); color: var(--cfs-text); font-size: 12px;
      }
      .cfs-bar-track {
        width: 100%; height: 7px; border-radius: 4px; background: var(--cfs-border); overflow: hidden; margin: 5px 0;
      }
      .cfs-bar-fill { height: 100%; border-radius: 4px; background: var(--cfs-accent); transition: width 0.3s; }
      .cfs-bar-fill.warn { background: var(--cfs-warn); }
      .cfs-bar-fill.err { background: var(--cfs-err); }
      .cfs-bar-fill.ok { background: var(--cfs-ok); }
      .cfs-list-item {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 8px 10px; border-radius: 5px; border: 1px solid var(--cfs-border);
        background: var(--cfs-bg-slot); margin-bottom: 6px;
      }
      .cfs-list-meta { min-width: 0; flex: 1; }
      .cfs-list-title { font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .cfs-list-sub { font-size: 10.5px; color: var(--cfs-text-muted); margin-top: 2px; }
      .cfs-err-card {
        padding: 9px 11px; border-radius: 5px; border: 1px solid rgba(255,82,82,0.45);
        background: rgba(255,82,82,0.09); margin-bottom: 10px;
      }
      .cfs-err-code { font-weight: 700; color: var(--cfs-err); font-size: 12.5px; }
      .cfs-err-fix { font-size: 11.5px; color: var(--cfs-text); margin-top: 4px; }
      .cfs-map-row {
        display: grid; grid-template-columns: 1fr auto 1.3fr; align-items: center; gap: 8px;
        padding: 7px 9px; border-radius: 5px; border: 1px solid var(--cfs-border); background: var(--cfs-bg-slot);
      }
      .cfs-modal-lg { max-width: 590px; }
      .cfs-video-player { width: 100%; max-height: 62vh; background: #000; border-radius: 4px; display: block; }
      .cfs-tool-tabs {
        display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px;
      }
      .cfs-tool-tab {
        display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px;
        border-radius: 6px; border: 1px solid var(--cfs-border-strong); background: var(--cfs-bg-slot);
        color: var(--cfs-text); cursor: pointer; font-size: 12px; transition: border-color 0.15s, background 0.15s;
      }
      .cfs-tool-tab:hover { border-color: var(--cfs-accent); }
      .cfs-tool-tab.is-active {
        border-color: var(--cfs-accent); background: rgba(33, 150, 243, 0.16);
        box-shadow: 0 0 0 1px var(--cfs-accent) inset;
      }
      .cfs-picker-unit {
        border: 1px solid var(--cfs-border); border-radius: 6px; padding: 8px 9px;
        background: rgba(128, 128, 128, 0.05); margin-bottom: 8px;
      }
      .cfs-picker-unit-hdr {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin-bottom: 7px; font-size: 12px; font-weight: 600;
      }
      .cfs-picker-grid {
        display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 7px;
      }
      @media (max-width: 520px) {
        .cfs-picker-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      .cfs-pick-slot {
        display: flex; flex-direction: column; align-items: center; text-align: center; gap: 4px;
        padding: 8px 6px; border-radius: 6px; border: 1.5px solid var(--cfs-border-strong);
        background: var(--cfs-bg-slot); color: var(--cfs-text); cursor: pointer;
        transition: border-color 0.15s, background 0.15s, transform 0.1s;
        min-width: 0; font-family: inherit;
      }
      .cfs-pick-slot:hover:not(:disabled) { border-color: var(--cfs-accent); background: rgba(33, 150, 243, 0.08); }
      .cfs-pick-slot.is-selected {
        border-color: var(--cfs-accent); background: rgba(33, 150, 243, 0.16);
        box-shadow: 0 0 0 1px var(--cfs-accent) inset;
      }
      .cfs-pick-slot.is-empty {
        opacity: 0.45; cursor: not-allowed; border-style: dashed; background: var(--cfs-bg-empty);
      }
      .cfs-pick-slot-top {
        width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 3px; font-size: 11px;
      }
      .cfs-pick-spool {
        width: 28px; height: 28px; border-radius: 50%; position: relative;
        box-shadow: inset 0 1px 2px rgba(255,255,255,0.22), 0 1px 3px rgba(0,0,0,0.35);
        flex-shrink: 0;
      }
      .cfs-pick-spool-hub {
        position: absolute; top: 50%; left: 50%; width: 10px; height: 10px;
        transform: translate(-50%, -50%); border-radius: 50%;
        background: var(--cfs-bg-slot); border: 1.5px solid rgba(128,128,128,0.45);
      }
      .cfs-pick-name {
        width: 100%; font-size: 11.5px; font-weight: 600;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .cfs-pick-sub {
        width: 100%; font-size: 10.5px; color: var(--cfs-text-muted);
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .cfs-pick-badge {
        display: inline-block; padding: 1px 5px; border-radius: 9px; font-size: 9.5px;
        font-weight: 700; text-transform: uppercase; letter-spacing: 0.02em;
      }
      .cfs-pick-badge-sel { background: var(--cfs-accent); color: #fff; }
      .cfs-pick-badge-other { background: rgba(128, 128, 128, 0.28); color: var(--cfs-text); }
      .cfs-pick-ext {
        width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 9px 11px; border-radius: 6px; border: 1.5px solid var(--cfs-border-strong);
        background: var(--cfs-bg-slot); color: var(--cfs-text); cursor: pointer; text-align: left;
        transition: border-color 0.15s, background 0.15s; font-family: inherit;
      }
      .cfs-pick-ext:hover { border-color: var(--cfs-accent); background: rgba(33, 150, 243, 0.08); }
      .cfs-pick-ext.is-selected {
        border-color: var(--cfs-accent); background: rgba(33, 150, 243, 0.16);
        box-shadow: 0 0 0 1px var(--cfs-accent) inset;
      }
      .cfs-link-btn {
        background: none; border: none; padding: 0; color: var(--cfs-accent);
        cursor: pointer; font-size: 11px; font-family: inherit; text-decoration: underline;
      }
      .cfs-print-summary {
        font-size: 11.5px; color: var(--cfs-text-muted); padding: 7px 9px;
        border-radius: 5px; background: rgba(128, 128, 128, 0.08);
        border: 1px solid var(--cfs-border); margin-top: 8px;
      }
    `;
    document.head.appendChild(style);
  }

  const ICONS = {
    cfs: '<svg viewBox="0 0 24 24"><path d="M4,3H20A2,2 0 0,1 22,5V19A2,2 0 0,1 20,21H4A2,2 0 0,1 2,19V5A2,2 0 0,1 4,3M4,5V19H7V5H4M9,5V19H11V5H9M13,5V19H15V5H13M17,5V19H20V5H17Z"/></svg>',
    ai: '<svg viewBox="0 0 24 24"><path d="M12,2A2,2 0 0,1 14,4C14,4.74 13.6,5.39 13,5.73V7H14A7,7 0 0,1 21,14H22A1,1 0 0,1 23,15V18A1,1 0 0,1 22,19H21V20A2,2 0 0,1 19,22H5A2,2 0 0,1 3,20V19H2A1,1 0 0,1 1,18V15A1,1 0 0,1 2,14H3A7,7 0 0,1 10,7H11V5.73C10.4,5.39 10,4.74 10,4A2,2 0 0,1 12,2M7.5,13A2.5,2.5 0 0,0 5,15.5A2.5,2.5 0 0,0 7.5,18A2.5,2.5 0 0,0 10,15.5A2.5,2.5 0 0,0 7.5,13M16.5,13A2.5,2.5 0 0,0 14,15.5A2.5,2.5 0 0,0 16.5,18A2.5,2.5 0 0,0 19,15.5A2.5,2.5 0 0,0 16.5,13Z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z"/></svg>',
    layout: '<svg viewBox="0 0 24 24"><path d="M3,3H11V13H3V3M13,3H21V9H13V3M13,11H21V21H13V11M3,15H11V21H3V15Z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><path d="M11,9H13V7H11M12,20C7.59,20 4,16.41 4,12C4,7.59 7.59,4 12,4C16.41,4 20,7.59 20,12C20,16.41 16.41,20 12,20M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M11,17H13V11H11V17Z"/></svg>',
    chevronUp: '<svg viewBox="0 0 24 24"><path d="M7.41,15.41L12,10.83L16.59,15.41L18,14L12,8L6,14L7.41,15.41Z"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24"><path d="M7.41,8.58L12,13.17L16.59,8.58L18,10L12,16L6,10L7.41,8.58Z"/></svg>',
  };

  // =========================================================================
  // Theme Sync
  // =========================================================================
  function isLightTheme() {
    const app = document.querySelector('.v-application') || document.body;
    return !!(app && app.classList.contains('theme--light'));
  }

  function syncThemeWithFluidd() {
    const light = isLightTheme();
    const dark = !light;
    [cfsCardEl, aiCardEl, modalEl].forEach(function (el) {
      if (el) el.classList.toggle('cfs-light', light);
    });
    if (cfsCardEl) cfsCardEl.classList.toggle('cfs-collapsed', !!state.cfsCollapsed);
    if (aiCardEl) aiCardEl.classList.toggle('cfs-collapsed', !!state.aiCollapsed);

    if (lastThemeDark !== dark) {
      lastThemeDark = dark;
      const sample = document.querySelector('.collapsable-card.v-card, .v-main .v-card');
      if (sample && sample !== cfsCardEl && sample !== aiCardEl) {
        const bg = window.getComputedStyle(sample).backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
          [cfsCardEl, aiCardEl, modalEl].forEach(function (el) {
            if (el) el.style.setProperty('--cfs-bg', bg);
          });
        }
      }
    }
  }

  function renderAll() {
    syncThemeWithFluidd();
    renderCfsCard();
    renderAiCard();
  }

  // =========================================================================
  // Render Card 1: CFS Filament System
  // =========================================================================
  function renderSwitchRow(title, sub, val, action, key, disabled) {
    const isNull = val === null || val === undefined;
    const isOn = Number(val) === 1;
    const cls = 'cfs-switch' + (isNull ? ' is-unknown' : isOn ? ' is-on' : '');
    return (
      '<div class="cfs-toggle-row">' +
      '  <div class="cfs-toggle-label">' +
      '    <span class="cfs-toggle-name">' + esc(title) + '</span>' +
      (sub ? '<span class="cfs-toggle-sub">' + esc(sub) + '</span>' : '') +
      '  </div>' +
      '  <button class="' + cls + '" data-action="' + esc(action) + '" data-key="' + esc(key) + '" ' +
      (disabled ? 'disabled ' : '') +
      'aria-pressed="' + (isOn ? 'true' : 'false') + '" title="' + esc(isNull ? 'Not yet reported — click to set' : isOn ? 'ON' : 'OFF') + '"></button>' +
      '</div>'
    );
  }

  function renderCfsCard() {
    if (!cfsCardEl) return;
    const box = state.box;
    const units = buildUnifiedUnits();
    const connectedUnits = units.filter(function (u) { return u.connected; });
    const refillPairs = buildRefillPairs(connectedUnits);
    const activeUnit = connectedUnits.find(function (u) { return !!u.activeSlotId; });
    const activeSlotId = activeUnit ? activeUnit.activeSlotId : null;
    const extSpool = buildExternalSpool();
    const remaps = getActiveRemaps(box);
    const locked = isPrintingOrPaused() || !!state.busyAction;
    const filamentUseup = !!(box && Number(box.filament_useup) === 1);
    const boxConnected =
      (box && String(box.state).toLowerCase() === 'connect') || connectedUnits.length > 0;

    const cfg = state.boxConfig || {};
    const autoRefillVal = cfg.autoRefill !== undefined ? cfg.autoRefill : (box ? box.auto_refill : null);
    const dotClass = state.error && !state.boxsInfo ? 'cfs-dot-err' : boxConnected ? 'cfs-dot-ok' : 'cfs-dot-warn';

    let html = '';
    html += '<div class="cfs-header">';
    html += '  <div class="cfs-title-group" data-action="cfs-collapse" title="Click to expand/collapse">';
    html += '    <span class="cfs-icon-btn" style="pointer-events:none;color:var(--cfs-text-muted)">' + ICONS.cfs + '</span>';
    html += '    <span class="cfs-title">CFS Filament System</span>';
    html += '    <span class="cfs-status-dot ' + dotClass + '"></span>';
    if (activeSlotId) {
      html += '    <span class="cfs-chip cfs-chip-ok" style="padding:1px 7px;">Active: ' + esc(activeSlotId) + '</span>';
    }
    html += '  </div>';
    html += '  <div class="cfs-header-actions">';
    html += '    <button class="cfs-icon-btn" data-action="cfs-refresh" title="Refresh from Moonraker & Port 9999">' + ICONS.refresh + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="cfs-placement" title="Move card (Left / Right / Top)">' + ICONS.layout + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="cfs-details" title="Toggle technical details">' + ICONS.info + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="cfs-collapse" title="' + (state.cfsCollapsed ? 'Expand' : 'Collapse') + '">' + (state.cfsCollapsed ? ICONS.chevronDown : ICONS.chevronUp) + '</button>';
    html += '  </div>';
    html += '</div>';

    html += '<div class="cfs-body">';

    if (filamentUseup) {
      html += '<div class="cfs-banner cfs-banner-error"><span><strong>Filament Runout Detected</strong> — Check active CFS spool.</span></div>';
    }
    if (state.lastK2Error) {
      html += '<div class="cfs-err-card">';
      html += '  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">';
      html += '    <span class="cfs-err-code">&#9888; ' + esc(state.lastK2Error.code) + ' &mdash; ' + esc(state.lastK2Error.title) + '</span>';
      html += '    <div style="display:flex;gap:4px;">';
      html += '      <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="clear-error" ' + (locked ? 'disabled' : '') + '>Clear</button>';
      html += '      <button class="cfs-btn cfs-btn-sm" data-action="dismiss-k2-err">&times;</button>';
      html += '    </div>';
      html += '  </div>';
      html += '  <div class="cfs-err-fix"><strong>Suggested fix:</strong> ' + esc(state.lastK2Error.fix) + '</div>';
      html += '</div>';
    }
    if (state.busyAction) {
      html += '<div class="cfs-banner cfs-banner-info"><span>&#9881; ' + esc(state.busyAction) + ' — waiting for printer...</span></div>';
    }
    if (state.cfsToast) {
      html += '<div class="cfs-banner cfs-banner-' + esc(state.cfsToast.type) + '"><span>' + esc(state.cfsToast.text) + '</span><button class="cfs-btn cfs-btn-sm" data-action="cfs-dismiss-toast">Dismiss</button></div>';
    }
    if (state.pendingConfirm) {
      html += '<div class="cfs-banner cfs-banner-warn">';
      html += '  <div style="min-width:0;flex:1;"><div><strong>' + esc(state.pendingConfirm.label) + '</strong></div>';
      if (state.pendingConfirm.detail) html += '<div style="font-size:11px;opacity:0.9;margin-top:2px;">' + esc(state.pendingConfirm.detail) + '</div>';
      html += '  </div><div class="cfs-banner-actions">';
      html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="confirm-yes">Confirm</button>';
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="confirm-no">Cancel</button>';
      html += '  </div></div>';
    }

    if (state.loading && !box && !state.boxsInfo) {
      html += '<div class="cfs-empty-state">Connecting to Moonraker &amp; K2 Port 9999...</div>';
    } else {
      // Top status & quick action strip
      html += '<div class="cfs-summary-bar">';
      html += '  <div class="cfs-chips">';
      html += '    <span class="cfs-chip ' + (boxConnected ? 'cfs-chip-ok' : 'cfs-chip-err') + '">' + esc(boxConnected ? connectedUnits.length + ' CFS Connected' : 'CFS Disconnected') + '</span>';
      html += '    <span class="cfs-chip ' + (state.c9999Connected ? 'cfs-chip-ok' : 'cfs-chip-warn') + '">' + (state.c9999Connected ? 'WS :9999 Live' : 'WS :9999 Offline') + '</span>';
      if (isPrintingOrPaused()) {
        html += '    <span class="cfs-chip cfs-chip-warn">Locked (' + esc(state.printState) + ')</span>';
      }
      if (state.diskInfo && state.diskInfo.percent >= 80) {
        html += '    <span class="cfs-chip ' + (state.diskInfo.percent >= 90 ? 'cfs-chip-err' : 'cfs-chip-warn') + '" title="UDISK free: ' + esc(fmtBytes(state.diskInfo.free)) + '">Disk ' + esc(state.diskInfo.percent) + '%</span>';
      }
      html += '  </div>';
      html += '  <div class="cfs-chips">';
      html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="open-print-launcher" ' + (locked ? 'disabled' : '') + '>Print w/ CFS Map</button>';
      if (activeSlotId) {
        html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="unload" ' + (locked ? 'disabled' : '') + '>Unload ' + esc(activeSlotId) + '</button>';
      }
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="clear-error" ' + (locked ? 'disabled' : '') + '>Clear Error</button>';
      html += '  </div>';
      html += '</div>';

      // CFS Settings Row (Insertion Detection, Startup Detection, Auto-Refill)
      html += '<div class="cfs-settings-grid">';
      html += renderSwitchRow('Insertion Detection', 'Auto-feed on insert', cfg.cAutoFeed, 'box-cfg-toggle', 'cAutoFeed', locked || !state.c9999Connected);
      html += renderSwitchRow('Startup Detection', 'Power-on slot check', cfg.cSelfTest, 'box-cfg-toggle', 'cSelfTest', locked || !state.c9999Connected);
      html += renderSwitchRow('Auto-Refill', 'Endless spool backup', autoRefillVal, 'box-cfg-toggle', 'autoRefill', locked);
      html += '</div>';

      // Connected CFS Units
      if (connectedUnits.length === 0) {
        html += '<div class="cfs-empty-state">No connected CFS units (T1–T4) reported.</div>';
      } else {
        for (let u = 0; u < connectedUnits.length; u++) {
          html += renderUnit(connectedUnits[u], locked, refillPairs, Number(autoRefillVal) === 1);
        }
      }

      // External Spool Holder (Box 0 from Port 9999)
      if (extSpool) {
        html += '<div class="cfs-ext-strip">';
        html += '  <div class="cfs-ext-left">';
        html += '    <div class="cfs-swatch-sm" style="background:' + esc(extSpool.colorHex || '#777') + ';"></div>';
        html += '    <div style="min-width:0;">';
        html += '      <div><strong>Spool Holder</strong> &middot; ' + esc(extSpool.name) + ' <span style="color:var(--cfs-text-muted);">(' + esc(extSpool.vendor) + ' ' + esc(extSpool.type) + ')</span></div>';
        html += '      <div style="font-size:11px;color:var(--cfs-text-muted);">' + esc(extSpool.minTemp) + '–' + esc(extSpool.maxTemp) + '&deg;C &middot; PA ' + esc(formatPa(extSpool.pressure) || '—') + '</div>';
        html += '    </div>';
        html += '  </div>';
        html += '  <button class="cfs-btn cfs-btn-sm" data-action="edit-slot" data-box="0" data-slot-idx="0" ' + (!extSpool.canEdit || locked ? 'disabled' : '') + '>Edit</button>';
        html += '</div>';
      }

      // Active Tool Remaps
      if (remaps.length > 0) {
        html += '<div class="cfs-remaps"><span style="color:var(--cfs-text-muted);font-weight:500;">Tool Remaps:</span>';
        for (let r = 0; r < remaps.length; r++) {
          html += '<span class="cfs-remap-tag">' + esc(remaps[r].from) + ' &#8594; ' + esc(remaps[r].to) + '</span>';
        }
        html += '</div>';
      }

      // Technical Details
      if (state.cfsShowDetails) {
        html += '<div class="cfs-meta-grid">';
        for (let u = 0; u < connectedUnits.length; u++) {
          const unit = connectedUnits[u];
          html += '<div><strong>' + esc(unit.key) + ' FW:</strong> ' + esc(unit.version || '—') + '</div>';
          html += '<div><strong>' + esc(unit.key) + ' SN:</strong> ' + esc(unit.sn || '—') + '</div>';
          html += '<div><strong>' + esc(unit.key) + ' Wheel:</strong> ' + (unit.measuringWheel != null ? esc(unit.measuringWheel.toFixed(1) + ' mm') : '—') + '</div>';
        }
        html += '<div><strong>Moonraker:</strong> ' + (state.mrWsConnected ? 'WS Live' : 'HTTP Poll') + '</div>';
        html += '<div><strong>Port 9999:</strong> ' + (state.c9999Connected ? 'Connected' : 'Offline') + '</div>';
        html += '<div><strong>Catalog:</strong> ' + esc(state.materialsCatalog.length) + ' filaments</div>';
        html += '</div>';
      }
    }

    html += '</div>';
    if (html === lastCfsHtml) return;
    if (cfsPointerBusy) {
      cfsRenderDeferred = true;
      return;
    }
    lastCfsHtml = html;
    cfsCardEl.innerHTML = html;
  }

  function renderUnit(unit, locked, refillPairs, autoRefillOn) {
    const rhLevel = humidityLevel(unit.humidity);
    const rhClass = rhLevel === 'good' ? 'cfs-rh-good' : rhLevel === 'warn' ? 'cfs-rh-warn' : rhLevel === 'bad' ? 'cfs-rh-bad' : '';

    let html = '<div class="cfs-unit">';
    html += '  <div class="cfs-unit-header">';
    html += '    <div class="cfs-unit-title"><span>' + esc(unit.type) + ' #' + esc(unit.unitNum) + ' (' + esc(unit.key) + ')</span>';
    if (unit.version) html += '<span style="font-size:11px;font-weight:400;color:var(--cfs-text-dim);">v' + esc(unit.version) + '</span>';
    html += '    </div>';
    html += '    <div class="cfs-unit-env">';
    if (unit.temp !== null) html += '<span class="cfs-env-pill">&#127777; ' + esc(unit.temp) + '&deg;C</span>';
    if (unit.humidity !== null) html += '<span class="cfs-env-pill ' + rhClass + '">&#128167; ' + esc(unit.humidity) + '% RH</span>';
    html += '      <button class="cfs-btn cfs-btn-sm" data-action="scan-rfid" data-unit="' + esc(unit.unitNum) + '" ' + (locked ? 'disabled' : '') + '>Scan RFID</button>';
    html += '    </div>';
    html += '  </div>';
    html += '  <div class="cfs-slots-grid">';
    for (let i = 0; i < unit.slots.length; i++) {
      html += renderSlot(unit.slots[i], locked, refillPairs, autoRefillOn);
    }
    html += '  </div>';
    html += '</div>';
    return html;
  }

  function renderSlot(slot, locked, refillPairs, autoRefillOn) {
    const classes = ['cfs-slot'];
    if (!slot.occupied) classes.push('cfs-slot-empty');
    if (slot.active) classes.push('cfs-slot-active');
    const peers = refillPairs && refillPairs[slot.id] ? refillPairs[slot.id] : null;
    const manualWeight = !slot.isRfid && state.spoolWeights[slot.id] ? state.spoolWeights[slot.id] : null;

    const lum = slot.colorHex ? colorLuminance(slot.colorHex) : 0.5;
    const spoolBorder = slot.colorHex
      ? lum > 0.85
        ? '2px solid rgba(128,128,128,0.55)'
        : lum < 0.12
        ? '2px solid rgba(255,255,255,0.38)'
        : '2px solid rgba(255,255,255,0.20)'
      : '';

    let html = '<div class="' + classes.join(' ') + '">';
    html += '  <div class="cfs-slot-top">';
    html += '    <span class="cfs-slot-id">' + esc(slot.id) + '</span>';
    if (slot.active) {
      html += '    <span class="cfs-badge cfs-badge-loaded">Loaded</span>';
    } else if (slot.occupied) {
      html += slot.isRfid
        ? '<span class="cfs-badge cfs-badge-rfid">RFID</span>'
        : '<span class="cfs-badge cfs-badge-manual">Manual</span>';
    }
    html += '  </div>';

    html += '  <div class="cfs-spool-wrap">';
    if (slot.occupied) {
      html += '    <div class="cfs-spool" style="background:' + esc(slot.colorHex || '#777') + ';border:' + spoolBorder + ';" title="' + esc(slot.colorHex ? slot.colorHex.toUpperCase() : '') + '"><div class="cfs-spool-hub"></div></div>';
    } else {
      html += '    <div class="cfs-spool cfs-spool-empty"></div>';
    }
    html += '  </div>';

    if (slot.occupied) {
      const titleLine = slot.name || slot.type || 'Filament';
      const subParts = [];
      if (slot.vendor && titleLine.toLowerCase().indexOf(slot.vendor.toLowerCase()) === -1) subParts.push(slot.vendor);
      if (slot.type && titleLine.toLowerCase().indexOf(slot.type.toLowerCase()) === -1) subParts.push(slot.type);
      if (slot.colorHex) subParts.push(slot.colorHex.toUpperCase());

      const specParts = [];
      if (slot.minTemp && slot.maxTemp) specParts.push(slot.minTemp + '–' + slot.maxTemp + '°C');
      const paStr = formatPa(slot.pressure);
      if (paStr) specParts.push('PA ' + paStr);

      html += '  <div class="cfs-slot-mat" title="' + esc(titleLine) + '">' + esc(titleLine) + '</div>';
      html += '  <div class="cfs-slot-sub" title="' + esc(subParts.join(' · ')) + '">' + esc(subParts.join(' · ') || 'Ready') + '</div>';
      html += '  <div class="cfs-slot-specs">' + esc(specParts.join(' · ') || '\u00a0') + '</div>';

      if (peers && peers.length > 0) {
        html += '  <div class="cfs-badge-refill" title="' + esc((autoRefillOn ? 'Auto-Refill active' : 'Matches for Auto-Refill (enable Auto-Refill above)') + ' with: ' + peers.join(', ')) + '">&#8644; ' + esc(peers.join(', ')) + '</div>';
      }

      if (slot.remainPct !== null) {
        html += '  <div class="cfs-remain-bar" title="RFID Remaining: ' + esc(slot.remainPct) + '%"><div class="cfs-remain-fill" style="width:' + esc(slot.remainPct) + '%;"></div></div>';
      } else if (manualWeight && Number.isFinite(Number(manualWeight.remainG))) {
        const cap = Number(manualWeight.capacityG) || 1000;
        const pct = Math.max(0, Math.min(100, Math.round((Number(manualWeight.remainG) / cap) * 100)));
        html += '  <div class="cfs-remain-bar" title="Estimated remaining: ' + esc(Math.round(manualWeight.remainG)) + 'g / ' + esc(cap) + 'g"><div class="cfs-remain-fill cfs-remain-fill-manual" style="width:' + esc(pct) + '%;"></div></div>';
        html += '  <div class="cfs-weight-lbl">~' + esc(Math.round(manualWeight.remainG)) + 'g</div>';
      }

      html += '  <div class="cfs-slot-actions">';
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="edit-slot" data-box="' + esc(slot.boxId) + '" data-slot-idx="' + esc(slot.slotIdx) + '" ' +
        (!slot.canEdit || locked ? 'disabled ' : '') +
        'title="' + esc(slot.isRfid && slot.editStatus === 0 ? 'Locked by official RFID tag' : state.c9999Connected ? 'Edit filament brand, type, color, temp & PA' : 'Requires Port 9999 connection') + '">Edit</button>';
      if (slot.active) {
        html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="unload" ' + (locked ? 'disabled' : '') + '>Unload</button>';
      } else {
        html += '    <button class="cfs-btn cfs-btn-sm" data-action="load-slot" data-box="' + esc(slot.boxId) + '" data-slot-idx="' + esc(slot.slotIdx) + '" data-slot="' + esc(slot.id) + '" ' + (locked ? 'disabled' : '') + '>Load</button>';
      }
      html += '  </div>';
    } else {
      html += '  <div class="cfs-slot-mat" style="color:var(--cfs-text-dim);font-weight:400;">Empty</div>';
      html += '  <div class="cfs-slot-sub">&nbsp;</div>';
      html += '  <div class="cfs-slot-specs">&nbsp;</div>';
      html += '  <div class="cfs-slot-actions">';
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="edit-slot" data-box="' + esc(slot.boxId) + '" data-slot-idx="' + esc(slot.slotIdx) + '" ' + (!state.c9999Connected || locked ? 'disabled' : '') + '>Set</button>';
      html += '  </div>';
    }

    html += '</div>';
    return html;
  }

  // =========================================================================
  // Render Card 2: K2 Controls, Tools, Timelapses & Health Card
  // =========================================================================
  function buildChamberHeaterGcode(temp) {
    if (!hasChamberHeater()) return null;
    const t = Math.max(0, Math.min(65, Math.round(Number(temp) || 0)));
    if (state.chamberObj && state.chamberObj.indexOf('heater_generic ') === 0) {
      const hName = state.chamberObj.slice('heater_generic '.length);
      return 'SET_HEATER_TEMPERATURE HEATER=' + hName + ' TARGET=' + t;
    }
    if (hasCommand('M141') === true) return 'M141 S' + t;
    return null;
  }

  function startPreheatPreset(presetId) {
    const preset = PREHEAT_PRESETS.find(function (p) { return p.id === presetId; });
    if (!preset) return;
    const chamberEnabled = hasChamberHeater();
    const targetChamber = chamberEnabled ? preset.chamber : 0;
    const lines = ['M140 S' + preset.bed];
    if (preset.nozzle > 0) lines.push('M104 S' + preset.nozzle);
    if (chamberEnabled) {
      const chCmd = buildChamberHeaterGcode(targetChamber);
      if (chCmd) lines.push(chCmd);
    }
    if (preset.soakMin > 0 || targetChamber > 0) {
      state.soakTimer = {
        label: preset.label,
        targetBed: preset.bed,
        targetChamber: targetChamber,
        soakSec: preset.soakMin * 60,
        startedAt: Date.now(),
        reachedAt: null,
        notified: false,
      };
    } else {
      state.soakTimer = null;
    }
    sendGcode(lines.join('\n'), preset.label, { target: 'ai' });
  }

  function renderAiCard() {
    if (!aiCardEl) return;
    const ai = state.ai;
    const offline = !state.c9999Connected;
    const locked = isPrintingOrPaused() || !!state.busyAction;
    const dotClass = state.c9999Connected ? 'cfs-dot-ok' : 'cfs-dot-warn';
    const overdueCount = getOverdueMaintCount();
    const diskWarn = state.diskInfo && state.diskInfo.percent >= 80;
    const healthBadgeCount = overdueCount + (state.lastK2Error ? 1 : 0) + (diskWarn ? 1 : 0);

    let html = '';
    html += '<div class="cfs-header">';
    html += '  <div class="cfs-title-group" data-action="ai-collapse" title="Click to expand/collapse">';
    html += '    <span class="cfs-icon-btn" style="pointer-events:none;color:var(--cfs-text-muted)">' + ICONS.ai + '</span>';
    html += '    <span class="cfs-title">K2 Controls &amp; Tools</span>';
    html += '    <span class="cfs-status-dot ' + dotClass + '"></span>';
    if (overdueCount > 0) {
      html += '    <span class="cfs-chip cfs-chip-warn" style="padding:1px 6px;">' + overdueCount + ' Maint</span>';
    }
    html += '  </div>';
    html += '  <div class="cfs-header-actions">';
    html += '    <button class="cfs-icon-btn" data-action="ai-refresh" title="Refresh controls, disk &amp; timelapses">' + ICONS.refresh + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="ai-placement" title="Move card (Left / Right / Top)">' + ICONS.layout + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="ai-debug" title="Toggle Port 9999 WebSocket debug log">' + ICONS.info + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="ai-collapse" title="' + (state.aiCollapsed ? 'Expand' : 'Collapse') + '">' + (state.aiCollapsed ? ICONS.chevronDown : ICONS.chevronUp) + '</button>';
    html += '  </div>';
    html += '</div>';

    html += '<div class="cfs-body">';

    // Tab Navigation
    const tabs = [
      { id: 'controls', label: 'Controls' },
      { id: 'tools', label: 'Preheat & Tools', badge: state.soakTimer ? 'Soak' : '' },
      { id: 'timelapses', label: 'Timelapses', badge: state.timelapses.length ? String(state.timelapses.length) : '' },
      { id: 'health', label: 'Health & Errors', badge: healthBadgeCount > 0 ? String(healthBadgeCount) : '' },
    ];
    html += '<div class="cfs-tabs">';
    tabs.forEach(function (t) {
      const act = state.aiTab === t.id ? ' is-active' : '';
      html += '<button class="cfs-tab-btn' + act + '" data-action="ai-tab" data-tab="' + t.id + '">' + esc(t.label);
      if (t.badge) html += '<span class="cfs-tab-badge">' + esc(t.badge) + '</span>';
      html += '</button>';
    });
    html += '</div>';

    if (state.aiToast) {
      html += '<div class="cfs-banner cfs-banner-' + esc(state.aiToast.type) + '"><span>' + esc(state.aiToast.text) + '</span><button class="cfs-btn cfs-btn-sm" data-action="ai-dismiss-toast">Dismiss</button></div>';
    }
    if (state.aiPendingConfirm) {
      html += '<div class="cfs-banner cfs-banner-warn">';
      html += '  <div style="min-width:0;flex:1;"><div><strong>' + esc(state.aiPendingConfirm.label) + '</strong></div>';
      if (state.aiPendingConfirm.detail) html += '<div style="font-size:11px;opacity:0.9;margin-top:2px;">' + esc(state.aiPendingConfirm.detail) + '</div>';
      html += '  </div><div class="cfs-banner-actions">';
      html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="ai-confirm-yes">Confirm</button>';
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="ai-confirm-no">Cancel</button>';
      html += '  </div></div>';
    }

    if (state.aiTab === 'controls') {
      html += renderAiControlsTab(ai, offline);
    } else if (state.aiTab === 'tools') {
      html += renderAiToolsTab(locked);
    } else if (state.aiTab === 'timelapses') {
      html += renderAiTimelapsesTab();
    } else {
      html += renderAiHealthTab(locked);
    }

    if (state.aiShowDebug) {
      html += '<div class="cfs-debug-log">' + esc(state.c9999Log.length ? state.c9999Log.join('\n') : 'No Port 9999 messages recorded yet.') + '</div>';
    }

    html += '</div>';
    if (html === lastAiHtml) return;
    if (aiPointerBusy) {
      aiRenderDeferred = true;
      return;
    }
    lastAiHtml = html;
    aiCardEl.innerHTML = html;
  }

  function renderAiControlsTab(ai, offline) {
    let html = '';
    if (offline) {
      html += '<div class="cfs-banner cfs-banner-warn"><span>Creality WebSocket (port 9999) is offline — reconnect to toggle K2 AI &amp; hardware switches.</span></div>';
    }

    html += '<div class="cfs-sec-title">AI Camera Detection</div>';
    html += '<div class="cfs-settings-grid">';
    html += renderSwitchRow('AI Master Switch', 'aiSw', ai.aiSw, 'ai-toggle', 'aiSw', offline);
    html += renderSwitchRow('Spaghetti / Failure', 'aiDetection', ai.aiDetection, 'ai-toggle', 'aiDetection', offline);
    html += renderSwitchRow('Pause on Failure', 'aiPausePrint', ai.aiPausePrint, 'ai-toggle', 'aiPausePrint', offline);
    html += renderSwitchRow('First-Layer Check', 'aiFirstFloor', ai.aiFirstFloor, 'ai-toggle', 'aiFirstFloor', offline);
    html += '</div>';

    html += '<div class="cfs-sec-title">Printer Controls</div>';
    html += '<div class="cfs-settings-grid">';
    html += renderSwitchRow('Chamber Light', 'lightSw', ai.lightSw, 'ai-toggle', 'lightSw', offline);
    html += renderSwitchRow('Power-Loss Recovery', 'powerLoss', ai.powerLoss, 'ai-toggle', 'powerLoss', offline);
    html += renderSwitchRow('Filament Runout', 'materialDetect', ai.materialDetect, 'ai-toggle', 'materialDetect', offline);
    html += renderSwitchRow('Time-Lapse Video', 'videoElapse', ai.videoElapse, 'ai-toggle', 'videoElapse', offline);
    html += '</div>';

    // Print Speed Mode (M220)
    const curPct = Math.round((Number(state.speedFactor) || 1) * 100);
    const modes = [
      { pct: 50, label: 'Silent 50%' },
      { pct: 100, label: 'Std 100%' },
      { pct: 125, label: 'Sport 125%' },
      { pct: 150, label: 'Hyper 150%' },
    ];
    html += '<div class="cfs-sec-title">Print Speed Mode (Current: ' + esc(curPct) + '%)</div>';
    html += '<div class="cfs-tool-row" style="justify-content:space-between;">';
    html += '  <div class="cfs-seg">';
    modes.forEach(function (m) {
      const act = Math.abs(curPct - m.pct) <= 3 ? ' is-active' : '';
      html += '<button class="cfs-seg-btn' + act + '" data-action="set-speed" data-pct="' + m.pct + '">' + esc(m.label) + '</button>';
    });
    html += '  </div>';
    html += '</div>';

    // Browser Notifications & Live Tab Title
    const ac = state.alertsCfg;
    const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    html += '<div class="cfs-sec-title">Browser Alerts &amp; Live Tab Title</div>';
    html += '<div class="cfs-tool-row" style="justify-content:space-between;">';
    html += '  <span style="font-size:11.5px;color:var(--cfs-text-muted);">Desktop Permission: <strong>' + esc(perm) + '</strong></span>';
    html += '  <div style="display:flex;gap:5px;">';
    if (perm === 'default') {
      html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="req-notify-perm">Enable Desktop</button>';
    }
    html += '    <button class="cfs-btn cfs-btn-sm" data-action="test-alert">Test Chime</button>';
    html += '  </div>';
    html += '</div>';
    html += '<div class="cfs-settings-grid">';
    html += renderSwitchRow('Live Tab Title', 'Progress & ETA in tab', ac.tabTitle ? 1 : 0, 'alert-toggle', 'tabTitle', false);
    html += renderSwitchRow('Sound Chimes', 'Web Audio alerts', ac.sound ? 1 : 0, 'alert-toggle', 'sound', false);
    html += renderSwitchRow('Desktop Popups', perm === 'granted' ? 'Browser notifications' : 'Grant permission above', ac.desktop ? 1 : 0, 'alert-toggle', 'desktop', perm === 'denied' || perm === 'unsupported');
    html += renderSwitchRow('Print Done / Pause', 'Finish, pause & errors', ac.onComplete ? 1 : 0, 'alert-toggle', 'onComplete', false);
    html += renderSwitchRow('CFS Humidity Alert', 'Warn >= ' + esc(ac.humidityLimit) + '% RH', ac.onHumidity ? 1 : 0, 'alert-toggle', 'onHumidity', false);
    html += renderSwitchRow('Heat-Soak Alert', 'Notify when ready', ac.onSoakDone ? 1 : 0, 'alert-toggle', 'onSoakDone', false);
    html += '</div>';
    return html;
  }

  function renderAiToolsTab(locked) {
    let html = '';
    const chamberEnabled = hasChamberHeater();
    const showChamber = !!(state.chamberObj || state.chamberTemp != null);
    const maxPurgeTemp = getMaxPurgeTemp();
    const displayPurgeTemp = Math.max(170, Math.min(maxPurgeTemp, Math.round(Number(state.purgeTemp) || 220)));
    const nTxt = state.extruderTemp != null ? Math.round(state.extruderTemp) + (state.extruderTarget > 0 ? ' / ' + Math.round(state.extruderTarget) : '') + '°C' : '—';
    const bTxt = state.bedTemp != null ? Math.round(state.bedTemp) + (state.bedTarget > 0 ? ' / ' + Math.round(state.bedTarget) : '') + '°C' : '—';
    const cTxt = state.chamberTemp != null ? Math.round(state.chamberTemp) + (state.chamberTarget > 0 ? ' / ' + Math.round(state.chamberTarget) : '') + '°C' : '—';

    html += '<div class="cfs-temp-strip"' + (showChamber ? '' : ' style="grid-template-columns:repeat(2,minmax(0,1fr));"') + '>';
    html += '  <div class="cfs-temp-box"><div class="cfs-temp-lbl">Nozzle</div><div class="cfs-temp-val">' + esc(nTxt) + '</div></div>';
    html += '  <div class="cfs-temp-box"><div class="cfs-temp-lbl">Bed</div><div class="cfs-temp-val">' + esc(bTxt) + '</div></div>';
    if (showChamber) {
      html += '  <div class="cfs-temp-box"><div class="cfs-temp-lbl">Chamber</div><div class="cfs-temp-val">' + esc(cTxt) + '</div></div>';
    }
    html += '</div>';

    // Active Heat-Soak Status Banner
    if (state.soakTimer) {
      const s = state.soakTimer;
      let statusLine = '';
      if (!s.reachedAt) {
        const tgtStr = s.targetChamber > 0 ? 'Chamber ' + s.targetChamber + '°C' : 'Bed ' + s.targetBed + '°C';
        statusLine = 'Heating toward ' + tgtStr + (s.soakSec > 0 ? ' (then ' + Math.round(s.soakSec / 60) + 'm soak)' : '') + '...';
      } else if (s.soakSec > 0) {
        const elapsed = Math.floor((Date.now() - s.reachedAt) / 1000);
        const rem = Math.max(0, s.soakSec - elapsed);
        statusLine = rem > 0 ? 'Soaking — ' + fmtDuration(rem) + ' remaining' : 'Heat-soak complete! Ready to print.';
      } else {
        statusLine = 'Target temperature reached!';
      }
      html += '<div class="cfs-banner ' + (s.notified ? 'cfs-banner-success' : 'cfs-banner-info') + '">';
      html += '  <span><strong>' + esc(s.label) + ':</strong> ' + esc(statusLine) + '</span>';
      html += '  <button class="cfs-btn cfs-btn-sm" data-action="cancel-soak">Dismiss</button>';
      html += '</div>';
    }

    html += '<div class="cfs-sec-title">' + (chamberEnabled ? 'Material Preheat &amp; Chamber Heat-Soak' : 'Material Preheat &amp; Bed Heat-Soak') + '</div>';
    html += '<div class="cfs-preset-grid">';
    PREHEAT_PRESETS.forEach(function (p) {
      const presetDesc = (!chamberEnabled && p.chamber > 0)
        ? ('Bed ' + p.bed + '°C · Nozzle ' + p.nozzle + '°C' + (p.soakMin > 0 ? ' · ' + p.soakMin + 'm soak' : ''))
        : p.desc;
      html += '<button class="cfs-preset-btn" data-action="preheat" data-preset="' + esc(p.id) + '" ' + (locked ? 'disabled' : '') + '>';
      html += '  <div class="cfs-preset-title">' + esc(p.label) + '</div>';
      html += '  <div class="cfs-preset-desc">' + esc(presetDesc) + '</div>';
      html += '</button>';
    });
    html += '</div>';
    html += '<div style="margin-bottom:12px;display:flex;gap:6px;flex-wrap:wrap;">';
    html += '  <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="cooldown" ' + (locked ? 'disabled' : '') + '>Cooldown All Heaters</button>';
    html += '</div>';

    // Purge / Flush Filament
    html += '<div class="cfs-sec-title">Purge / Flush Filament (Waste Chute)</div>';
    html += '<div class="cfs-tool-row">';
    html += '  <label style="font-size:11px;color:var(--cfs-text-muted);">Temp °C</label>';
    html += '  <input type="number" min="170" max="' + esc(maxPurgeTemp) + '" step="5" class="cfs-inline-input" data-ai-input="purgeTemp" value="' + esc(displayPurgeTemp) + '" />';
    html += '  <label style="font-size:11px;color:var(--cfs-text-muted);">Length mm</label>';
    html += '  <input type="number" min="10" max="250" step="10" class="cfs-inline-input" data-ai-input="purgeLen" value="' + esc(state.purgeLen) + '" />';
    html += '  <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="tool-purge" ' + (locked ? 'disabled' : '') + '>Purge</button>';
    html += '</div>';

    // K2 Quick Maintenance Macros
    html += '<div class="cfs-sec-title">K2 Quick Maintenance &amp; Calibration</div>';
    html += '<div class="cfs-chips">';
    if (hasCommand('BOX_NOZZLE_CLEAN') || hasCommand('NOZZLE_CLEAR') || !state.gcodeHelp) {
      html += '<button class="cfs-btn cfs-btn-sm" data-action="tool-macro" data-macro="wipe" ' + (locked ? 'disabled' : '') + '>Nozzle Wipe</button>';
    }
    if (hasCommand('BOX_CUT_MATERIAL') || hasCommand('CR_BOX_CUT') || !state.gcodeHelp) {
      html += '<button class="cfs-btn cfs-btn-sm" data-action="tool-macro" data-macro="cut" ' + (locked ? 'disabled' : '') + '>Cut Filament</button>';
    }
    html += '<button class="cfs-btn cfs-btn-sm" data-action="tool-macro" data-macro="park" ' + (locked ? 'disabled' : '') + '>Maintenance Park</button>';
    if (hasCommand('BED_MESH_CALIBRATE') !== false) {
      html += '<button class="cfs-btn cfs-btn-sm" data-action="tool-macro" data-macro="mesh" ' + (locked ? 'disabled' : '') + '>Auto Bed Mesh</button>';
    }
    if (hasCommand('SHAPER_CALIBRATE')) {
      html += '<button class="cfs-btn cfs-btn-sm" data-action="tool-macro" data-macro="shaper" ' + (locked ? 'disabled' : '') + '>Input Shaper</button>';
    }
    html += '</div>';
    return html;
  }

  function renderAiTimelapsesTab() {
    let html = '';
    html += '<div class="cfs-summary-bar">';
    html += '  <span style="font-size:12px;color:var(--cfs-text-muted);">' + esc(state.timelapses.length) + ' recorded video' + (state.timelapses.length === 1 ? '' : 's') + '</span>';
    html += '  <button class="cfs-btn cfs-btn-sm" data-action="refresh-timelapses">Refresh List</button>';
    html += '</div>';

    if (state.timelapseLoading) {
      html += '<div class="cfs-empty-state">Loading timelapses...</div>';
    } else if (state.timelapseError) {
      html += '<div class="cfs-banner cfs-banner-warn"><span>' + esc(state.timelapseError) + '</span></div>';
    } else if (state.timelapses.length === 0) {
      html += '<div class="cfs-empty-state">No timelapse videos found yet. Enable <strong>Time-Lapse Video</strong> in the Controls tab before printing.</div>';
    } else {
      const shown = state.timelapses.slice(0, 25);
      shown.forEach(function (v, idx) {
        const dt = v.modified ? new Date(v.modified * 1000).toLocaleString() : '';
        html += '<div class="cfs-list-item">';
        html += '  <div class="cfs-list-meta">';
        html += '    <div class="cfs-list-title" title="' + esc(v.filename) + '">' + esc(v.filename) + '</div>';
        html += '    <div class="cfs-list-sub">' + esc(fmtBytes(v.size)) + (dt ? ' &middot; ' + esc(dt) : '') + '</div>';
        html += '  </div>';
        html += '  <div style="display:flex;gap:4px;flex-shrink:0;">';
        html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="tl-play" data-idx="' + idx + '">Play</button>';
        html += '    <a class="cfs-btn cfs-btn-sm" href="' + esc(v.url) + '" download="' + esc(v.filename) + '" style="text-decoration:none;">Save</a>';
        html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="tl-delete" data-idx="' + idx + '">Del</button>';
        html += '  </div>';
        html += '</div>';
      });
    }
    return html;
  }

  function renderAiHealthTab(locked) {
    let html = '';

    // 1. Storage Usage
    html += '<div class="cfs-sec-title">Printer Storage (' + esc((state.diskInfo && state.diskInfo.path) || '/mnt/UDISK') + ')</div>';
    if (state.diskInfo) {
      const d = state.diskInfo;
      const barCls = d.percent >= 90 ? 'err' : d.percent >= 80 ? 'warn' : 'ok';
      html += '<div class="cfs-tool-row" style="flex-direction:column;align-items:stretch;gap:4px;">';
      html += '  <div style="display:flex;justify-content:space-between;font-size:12px;">';
      html += '    <span><strong>' + esc(fmtBytes(d.free)) + ' free</strong> of ' + esc(fmtBytes(d.total)) + '</span>';
      html += '    <span>' + esc(d.percent) + '% used</span>';
      html += '  </div>';
      html += '  <div class="cfs-bar-track"><div class="cfs-bar-fill ' + barCls + '" style="width:' + esc(Math.min(100, d.percent)) + '%;"></div></div>';
      if (d.percent >= 80) {
        html += '  <div style="font-size:11px;color:var(--cfs-warn);">Low disk space can cause print/upload failures. Delete old G-codes or timelapses to free space.</div>';
      }
      html += '</div>';
    } else {
      html += '<div class="cfs-tool-row"><span style="font-size:11.5px;color:var(--cfs-text-muted);">Storage metrics unavailable (re-run install.sh to install k2_extras).</span></div>';
    }

    // 1b. G-code Thumbnails (Creality Slicer / Creality Print)
    html += '<div class="cfs-sec-title">G-code Thumbnails (Creality Slicer Fix)</div>';
    html += '<div class="cfs-tool-row" style="justify-content:space-between;">';
    let thumbNote = 'Re-extract missing Creality Print / Slicer thumbnails for Fluidd.';
    if (state.thumbScanBusy && state.thumbScanProgress) {
      const p = state.thumbScanProgress;
      thumbNote = 'Scanning ' + (p.done + 1) + ' of ' + p.total + ' (' + p.updated + ' updated)...';
    } else if (state.thumbScanStatus) {
      const ts = state.thumbScanStatus;
      thumbNote = 'Last scan: ' + (ts.updated || 0) + ' updated (' + (ts.total || 0) + ' total G-code' + ((ts.total || 0) === 1 ? '' : 's') + ').';
    }
    html += '  <span style="font-size:11.5px;color:var(--cfs-text-muted);">' + esc(thumbNote) + '</span>';
    const scanBtnLabel = state.thumbScanBusy
      ? (state.thumbScanProgress ? ('Scanning ' + (state.thumbScanProgress.done + 1) + '/' + state.thumbScanProgress.total + '...') : 'Scanning...')
      : 'Rescan Thumbnails';
    html += '  <button class="cfs-btn cfs-btn-sm" data-action="rescan-thumbs" ' + (state.thumbScanBusy ? 'disabled' : '') + '>' +
      esc(scanBtnLabel) + '</button>';
    html += '</div>';

    // 2. K2 / CFS Error Code Decoder
    html += '<div class="cfs-sec-title">K2 / CFS Error Code Decoder</div>';
    if (state.lastK2Error) {
      html += '<div class="cfs-err-card">';
      html += '  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">';
      html += '    <span class="cfs-err-code">Active: ' + esc(state.lastK2Error.code) + ' &mdash; ' + esc(state.lastK2Error.title) + '</span>';
      html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="ai-clear-err" ' + (locked ? 'disabled' : '') + '>Clear Error</button>';
      html += '  </div>';
      html += '  <div class="cfs-err-fix">' + esc(state.lastK2Error.fix) + '</div>';
      html += '</div>';
    }
    html += '<div class="cfs-tool-row">';
    html += '  <input class="cfs-input" style="flex:1;padding:5px 8px;font-size:12px;" data-ai-input="errorLookupQuery" placeholder="Look up K2 code (e.g. FR2836, CM2784, TC2841)..." value="' + esc(state.errorLookupQuery || '') + '" />';
    html += '</div>';
    const q = (state.errorLookupQuery || '').trim();
    if (q) {
      const dec = decodeK2Error(q, '');
      html += '<div class="cfs-list-item" style="flex-direction:column;align-items:flex-start;">';
      html += '  <div class="cfs-list-title">' + esc(dec.code) + ' &mdash; ' + esc(dec.title) + '</div>';
      html += '  <div class="cfs-list-sub" style="color:var(--cfs-text);margin-top:3px;">' + esc(dec.fix) + '</div>';
      html += '</div>';
    }

    // 3. Printer Totals & Maintenance Schedule
    const totalH = getTotalPrintHours();
    html += '<div class="cfs-sec-title">Print Stats &amp; Maintenance Schedule</div>';
    if (state.historyTotals) {
      const ht = state.historyTotals;
      const filM = ((Number(ht.total_filament_used) || 0) / 1000).toFixed(1);
      html += '<div class="cfs-temp-strip">';
      html += '  <div class="cfs-temp-box"><div class="cfs-temp-lbl">Print Hours</div><div class="cfs-temp-val">' + esc(totalH.toFixed(1)) + ' h</div></div>';
      html += '  <div class="cfs-temp-box"><div class="cfs-temp-lbl">Filament</div><div class="cfs-temp-val">' + esc(filM) + ' m</div></div>';
      html += '  <div class="cfs-temp-box"><div class="cfs-temp-lbl">Jobs</div><div class="cfs-temp-val">' + esc(ht.total_jobs || 0) + '</div></div>';
      html += '</div>';
    }
    DEFAULT_MAINT_ITEMS.forEach(function (item) {
      const lastH = Number(state.maintDone[item.id] || 0);
      const since = Math.max(0, totalH - lastH);
      const pct = Math.min(100, Math.round((since / item.intervalH) * 100));
      const overdue = since >= item.intervalH;
      const barCls = overdue ? 'err' : pct >= 80 ? 'warn' : 'ok';
      html += '<div class="cfs-list-item">';
      html += '  <div class="cfs-list-meta">';
      html += '    <div class="cfs-list-title" title="' + esc(item.tip) + '">' + esc(item.name) + '</div>';
      html += '    <div class="cfs-bar-track"><div class="cfs-bar-fill ' + barCls + '" style="width:' + esc(pct) + '%;"></div></div>';
      html += '    <div class="cfs-list-sub">' + esc(since.toFixed(1)) + 'h / ' + esc(item.intervalH) + 'h' + (overdue ? ' &middot; <strong style="color:var(--cfs-err);">Due now</strong>' : '') + '</div>';
      html += '  </div>';
      html += '  <button class="cfs-btn cfs-btn-sm" data-action="maint-done" data-maint-id="' + esc(item.id) + '" title="' + esc(item.tip) + '">Mark Done</button>';
      html += '</div>';
    });

    return html;
  }

  // =========================================================================
  // Render Modals (Slot Filament Editor, CFS Print Launcher, Timelapse Preview)
  // =========================================================================
  function closeAllModals() {
    state.editModal = null;
    state.printModal = null;
    state.timelapsePreview = null;
    renderModal();
  }

  function renderModal() {
    if (!state.editModal && !state.printModal && !state.timelapsePreview) {
      if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
      modalEl = null;
      return;
    }

    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'k2-cfs-modal-backdrop';
      modalEl.addEventListener('click', handleModalClick);
      modalEl.addEventListener('change', handleModalChange);
      modalEl.addEventListener('input', handleModalInput);
      document.body.appendChild(modalEl);
    }
    modalEl.classList.toggle('cfs-light', isLightTheme());

    if (state.timelapsePreview) {
      const tp = state.timelapsePreview;
      let html = '<div class="cfs-modal cfs-modal-lg">';
      html += '  <div class="cfs-modal-hdr">';
      html += '    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(tp.filename) + '</span>';
      html += '    <button class="cfs-icon-btn" data-modal-action="close" title="Close">&times;</button>';
      html += '  </div>';
      html += '  <div class="cfs-modal-body">';
      html += '    <video class="cfs-video-player" controls autoplay playsinline src="' + esc(tp.url) + '"></video>';
      html += '  </div>';
      html += '  <div class="cfs-modal-ftr">';
      html += '    <a class="cfs-btn" href="' + esc(tp.url) + '" download="' + esc(tp.filename) + '" style="text-decoration:none;">Download MP4</a>';
      html += '    <button class="cfs-btn cfs-btn-primary" data-modal-action="close">Close</button>';
      html += '  </div>';
      html += '</div>';
      modalEl.innerHTML = html;
      return;
    }

    if (state.printModal) {
      renderPrintLauncherModal();
      return;
    }

    const m = state.editModal;
    const brands = Array.from(new Set(state.materialsCatalog.map(function (c) { return c.brand; }))).sort();
    const types = Array.from(new Set(['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PLA-CF', 'PETG-CF', 'PA', 'PA-CF', 'PC'].concat(
      state.materialsCatalog.map(function (c) { return c.type; })
    ))).sort();

    // Collect other occupied slots for "Copy from Slot"
    const copyCandidates = [];
    buildUnifiedUnits().forEach(function (u) {
      if (!u.connected) return;
      u.slots.forEach(function (s) {
        if (s.occupied && s.id !== m.slotId) copyCandidates.push(s);
      });
    });

    let html = '<div class="cfs-modal">';
    html += '  <div class="cfs-modal-hdr">';
    html += '    <span>Edit Filament &mdash; ' + esc(m.slotId) + '</span>';
    html += '    <button class="cfs-icon-btn" data-modal-action="close" title="Close">&times;</button>';
    html += '  </div>';
    html += '  <div class="cfs-modal-body">';

    // Preset picker (Custom Presets + Printer Catalog)
    html += '    <div class="cfs-field">';
    html += '      <label>Quick Preset (Custom &amp; K2 Filament Database)</label>';
    html += '      <select class="cfs-select" data-modal-field="preset">';
    html += '        <option value="">-- Choose a preset to auto-fill --</option>';
    if (state.customPresets.length > 0) {
      html += '        <optgroup label="My Custom Presets">';
      for (let i = 0; i < state.customPresets.length; i++) {
        const cp = state.customPresets[i];
        html += '<option value="custom:' + i + '">&#9733; ' + esc(cp.brand + ' — ' + cp.name + ' (' + cp.type + ', ' + cp.minTemp + '-' + cp.maxTemp + '°C, PA ' + cp.pressure + ')') + '</option>';
      }
      html += '        </optgroup>';
    }
    if (state.materialsCatalog.length > 0) {
      html += '        <optgroup label="K2 Filament Database">';
      for (let i = 0; i < state.materialsCatalog.length; i++) {
        const c = state.materialsCatalog[i];
        const sel = c.id === m.rfid && c.name === m.name ? ' selected' : '';
        html += '<option value="cat:' + i + '"' + sel + '>' + esc(c.brand + ' — ' + c.name + ' (' + c.type + ', ' + c.minTemp + '-' + c.maxTemp + '°C)') + '</option>';
      }
      html += '        </optgroup>';
    }
    html += '      </select>';
    html += '    </div>';

    if (copyCandidates.length > 0) {
      html += '    <div class="cfs-field">';
      html += '      <label>Copy From Another CFS Slot</label>';
      html += '      <select class="cfs-select" data-modal-field="copySlot">';
      html += '        <option value="">-- Copy brand, type, color, temp &amp; PA from slot --</option>';
      copyCandidates.forEach(function (s) {
        html += '<option value="' + esc(s.id) + '">' + esc(s.id + ' — ' + (s.name || s.type || 'Filament') + (s.colorHex ? ' (' + s.colorHex.toUpperCase() + ')' : '')) + '</option>';
      });
      html += '      </select>';
      html += '    </div>';
    }

    html += '    <div class="cfs-field-row">';
    html += '      <div class="cfs-field"><label>Brand</label><input class="cfs-input" list="k2-cfs-brands" data-modal-field="vendor" value="' + esc(m.vendor) + '" /></div>';
    html += '      <div class="cfs-field"><label>Type</label><input class="cfs-input" list="k2-cfs-types" data-modal-field="type" value="' + esc(m.type) + '" /></div>';
    html += '    </div>';

    html += '    <div class="cfs-field-row">';
    html += '      <div class="cfs-field"><label>Filament Name</label><input class="cfs-input" data-modal-field="name" value="' + esc(m.name) + '" /></div>';
    html += '      <div class="cfs-field"><label>Material ID (rfid)</label><input class="cfs-input" data-modal-field="rfid" value="' + esc(m.rfid) + '" /></div>';
    html += '    </div>';

    html += '    <div class="cfs-field">';
    html += '      <label>Color</label>';
    html += '      <div class="cfs-color-row">';
    html += '        <input type="color" class="cfs-color-picker" data-modal-field="colorHex" value="' + esc(m.colorHex || '#ffffff') + '" />';
    html += '        <input type="text" class="cfs-input" data-modal-field="colorHexText" value="' + esc((m.colorHex || '#ffffff').toUpperCase()) + '" maxlength="7" />';
    html += '      </div>';
    html += '      <div class="cfs-swatches">';
    QUICK_COLORS.forEach(function (hex) {
      const picked = (m.colorHex || '').toLowerCase() === hex ? ' is-picked' : '';
      html += '<button type="button" class="cfs-swatch-btn' + picked + '" data-modal-swatch="' + hex + '" style="background:' + hex + ';" title="' + hex.toUpperCase() + '"></button>';
    });
    html += '      </div>';
    html += '    </div>';

    html += '    <div class="cfs-field-row-3">';
    html += '      <div class="cfs-field"><label>Min Temp (&deg;C)</label><input type="number" min="0" max="350" class="cfs-input" data-modal-field="minTemp" value="' + esc(m.minTemp) + '" /></div>';
    html += '      <div class="cfs-field"><label>Max Temp (&deg;C)</label><input type="number" min="0" max="350" class="cfs-input" data-modal-field="maxTemp" value="' + esc(m.maxTemp) + '" /></div>';
    html += '      <div class="cfs-field"><label>PA (Pressure)</label><input type="number" min="0" max="0.5" step="0.002" class="cfs-input" data-modal-field="pressure" value="' + esc(m.pressure) + '" /></div>';
    html += '    </div>';

    // Manual Spool Weight Estimator
    html += '    <div class="cfs-field-row">';
    html += '      <div class="cfs-field"><label>Remaining Weight (g, opt.)</label><input type="number" min="0" max="5000" step="10" placeholder="e.g. 1000" class="cfs-input" data-modal-field="remainG" value="' + esc(m.remainG === '' || m.remainG == null ? '' : m.remainG) + '" /></div>';
    html += '      <div class="cfs-field"><label>Full Spool Size (g)</label><input type="number" min="100" max="5000" step="50" class="cfs-input" data-modal-field="capacityG" value="' + esc(m.capacityG || 1000) + '" /></div>';
    html += '    </div>';

    if (state.customPresets.length > 0) {
      html += '    <div class="cfs-field">';
      html += '      <label>Saved Custom Presets (click &times; to remove)</label>';
      html += '      <div class="cfs-chips">';
      state.customPresets.forEach(function (cp, idx) {
        html += '<span class="cfs-chip"><span class="cfs-swatch-sm" style="width:10px;height:10px;background:' + esc(cp.colorHex || '#888') + ';"></span>' + esc(cp.brand + ' ' + cp.name) +
          ' <button type="button" style="border:none;background:none;color:inherit;cursor:pointer;padding:0 2px;font-weight:700;" data-modal-action="del-preset" data-preset-idx="' + idx + '" title="Delete preset">&times;</button></span>';
      });
      html += '      </div>';
      html += '    </div>';
    }

    html += '    <datalist id="k2-cfs-brands">' + brands.map(function (b) { return '<option value="' + esc(b) + '">'; }).join('') + '</datalist>';
    html += '    <datalist id="k2-cfs-types">' + types.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>';

    html += '  </div>';
    html += '  <div class="cfs-modal-ftr" style="justify-content:space-between;flex-wrap:wrap;">';
    html += '    <div style="display:flex;gap:6px;">';
    html += '      <button class="cfs-btn" data-modal-action="save-preset" title="Save these values as a reusable custom preset">Save Preset</button>';
    if (m.boxId > 0) {
      html += '      <button class="cfs-btn cfs-btn-danger" data-modal-action="clear-slot" title="Clear manual slot metadata">Clear Slot</button>';
    }
    html += '    </div>';
    html += '    <div style="display:flex;gap:8px;">';
    html += '      <button class="cfs-btn" data-modal-action="close">Cancel</button>';
    html += '      <button class="cfs-btn cfs-btn-primary" data-modal-action="save">Save to Printer</button>';
    html += '    </div>';
    html += '  </div>';
    html += '</div>';

    modalEl.innerHTML = html;
  }

  function renderPrintLauncherModal() {
    const pm = state.printModal;
    const units = buildUnifiedUnits().filter(function (u) { return u.connected; });
    const allSlots = [];
    const slotUnitMap = {};
    units.forEach(function (u) {
      u.slots.forEach(function (s) {
        allSlots.push(s);
        slotUnitMap[s.id] = u;
      });
    });
    const extSpool = buildExternalSpool();
    const activeLoadedSlot = getActiveSlotObj();

    const q = (pm.search || '').trim().toLowerCase();
    const filtered = pm.files.filter(function (f) {
      return !q || (f.path || '').toLowerCase().indexOf(q) !== -1;
    }).slice(0, 60);

    const visibleTools = pm.showAllTools ? (pm.allFileTools || []) : (pm.fileTools || []);
    const isMulti = visibleTools.length > 1;
    let activeTool = visibleTools.find(function (t) { return t.tool === pm.activeToolKey; }) || visibleTools[0] || null;
    if (activeTool && pm.activeToolKey !== activeTool.tool) {
      pm.activeToolKey = activeTool.tool;
    }

    const describeAssignedSlot = function (slotId) {
      if (!slotId || slotId === 'EXT') {
        const extLabel = extSpool && extSpool.occupied ? 'External Spool Holder (' + (extSpool.name || extSpool.type || 'Manual') + ')' : 'External Spool Holder';
        return extLabel;
      }
      const s = allSlots.find(function (x) { return x.id === slotId; });
      const u = slotUnitMap[slotId];
      const unitPrefix = u ? u.type + ' #' + u.unitNum + ' (' + u.key + ') · ' : '';
      if (!s) return unitPrefix + slotId;
      return unitPrefix + s.id + ' (' + (s.name || s.type || 'Filament') + (s.active ? ' · Loaded' : '') + ')';
    };

    let html = '<div class="cfs-modal cfs-modal-lg">';
    html += '  <div class="cfs-modal-hdr">';
    html += '    <span>Start Print with CFS</span>';
    html += '    <button class="cfs-icon-btn" data-modal-action="close" title="Close">&times;</button>';
    html += '  </div>';
    html += '  <div class="cfs-modal-body">';

    if (pm.metaError) {
      html += '    <div class="cfs-banner cfs-banner-error"><span>' + esc(pm.metaError) + '</span></div>';
    }
    if (pm.loading) {
      html += '    <div class="cfs-empty-state">Loading G-code files from Moonraker...</div>';
    } else if (pm.files.length === 0) {
      html += '    <div class="cfs-empty-state">No G-code files found on printer. Upload a sliced file first.</div>';
    } else {
      html += '    <div class="cfs-field">';
      html += '      <label>Filter G-code Files</label>';
      html += '      <input class="cfs-input" data-modal-field="printSearch" placeholder="Search filename..." value="' + esc(pm.search || '') + '" />';
      html += '    </div>';
      html += '    <div class="cfs-field">';
      html += '      <label>Select G-code File (' + filtered.length + ' shown)</label>';
      html += '      <select class="cfs-select" data-modal-field="printFile">';
      filtered.forEach(function (f) {
        const sel = f.path === pm.selectedFile ? ' selected' : '';
        html += '<option value="' + esc(f.path) + '"' + sel + '>' + esc(f.path + ' (' + fmtBytes(f.size) + ')') + '</option>';
      });
      html += '      </select>';
      html += '    </div>';

      // File preview & sliced material summary
      if (pm.selectedFile) {
        const fm = pm.fileMeta || {};
        const metaBits = [];
        if (fm.slicer) metaBits.push(fm.slicer + (fm.slicerVersion ? ' ' + fm.slicerVersion : ''));
        if (fm.estimatedTime) metaBits.push('Est. ' + fmtDuration(fm.estimatedTime));
        if (fm.layerCount) metaBits.push(fm.layerCount + ' layers');

        html += '    <div style="display:flex;align-items:center;gap:12px;padding:8px 10px;margin-bottom:10px;border-radius:6px;background:rgba(128,128,128,0.1);border:1px solid rgba(128,128,128,0.18);">';
        if (pm.fileThumbUrl) {
          html += '      <img src="' + esc(pm.fileThumbUrl) + '" alt="G-code preview" style="width:64px;height:64px;object-fit:contain;border-radius:4px;background:rgba(0,0,0,0.25);flex-shrink:0;" onerror="this.style.display=\'none\'" />';
        }
        html += '      <div style="min-width:0;flex:1;">';
        html += '        <div style="font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(pm.selectedFile) + '">' + esc(pm.selectedFile) + '</div>';
        if (metaBits.length > 0) {
          html += '        <div style="font-size:11px;color:var(--cfs-text-muted);margin-top:2px;">' + esc(metaBits.join(' · ')) + '</div>';
        }
        if (pm.metaLoading) {
          html += '        <div style="font-size:11px;color:var(--cfs-text-muted);margin-top:4px;">Inspecting sliced filament requirements...</div>';
        } else if (visibleTools.length > 0) {
          html += '        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:5px;font-size:11.5px;">';
          html += '          <span style="color:var(--cfs-text-muted);">Sliced for:</span>';
          if (!isMulti) {
            const t0 = visibleTools[0];
            if (t0.colorHex) {
              html += '          <span class="cfs-swatch-sm" style="width:12px;height:12px;background:' + esc(t0.colorHex) + ';"></span>';
            }
            html += '          <strong>' + esc(t0.type || 'Filament') + '</strong>';
            if (t0.usedG != null) {
              html += '          <span style="color:var(--cfs-text-muted);">(' + esc(t0.usedG < 10 ? t0.usedG.toFixed(1) : Math.round(t0.usedG)) + 'g)</span>';
            }
          } else {
            html += '          <strong>' + esc(visibleTools.length) + ' filaments</strong>';
          }
          if (pm.hiddenUnusedCount > 0) {
            html += '          <span style="color:var(--cfs-text-dim);">·</span>';
            if (pm.showAllTools) {
              html += '          <button type="button" class="cfs-link-btn" data-modal-action="toggle-all-tools">Show used only (' + esc((pm.fileTools || []).length) + ')</button>';
            } else {
              html += '          <span style="font-size:11px;color:var(--cfs-text-muted);">' + esc(pm.hiddenUnusedCount) + ' unused slicer preset' + (pm.hiddenUnusedCount === 1 ? '' : 's') + ' hidden</span>';
              html += '          <button type="button" class="cfs-link-btn" data-modal-action="toggle-all-tools">Show all (' + esc((pm.allFileTools || []).length) + ')</button>';
            }
          }
          html += '        </div>';
        }
        html += '      </div>';
        html += '    </div>';
      }

      if (!pm.metaLoading && activeTool) {
        // Multi-filament selector tabs (only when the print actually uses 2+ filaments, or user expanded all)
        if (isMulti) {
          html += '    <div class="cfs-field" style="margin-bottom:8px;">';
          html += '      <label>Filaments Used in Print (click one, then pick a spool below)</label>';
          html += '      <div class="cfs-tool-tabs">';
          visibleTools.forEach(function (t, idx) {
            const assigned = (pm.mappings && pm.mappings[t.tool]) || 'EXT';
            const isActiveTab = activeTool && activeTool.tool === t.tool;
            html += '        <button type="button" class="cfs-tool-tab' + (isActiveTab ? ' is-active' : '') + '" data-modal-action="select-print-tool" data-tool="' + esc(t.tool) + '">';
            html += '          <span class="cfs-swatch-sm" style="width:12px;height:12px;background:' + esc(t.colorHex || '#777') + ';"></span>';
            html += '          <span><strong>#' + esc(idx + 1) + '</strong> ' + esc(t.type) + ' <span style="color:var(--cfs-text-muted);font-size:10.5px;">(' + esc(t.tool) + ')</span></span>';
            html += '          <span style="color:var(--cfs-text-muted);">&rarr;</span>';
            html += '          <strong>' + esc(assigned === 'EXT' ? 'External' : assigned) + '</strong>';
            html += '        </button>';
          });
          html += '      </div>';
          html += '    </div>';
        }

        // Visual CFS Filament System Spool Picker
        const chosenId = (pm.mappings && pm.mappings[activeTool.tool]) || 'EXT';
        const activeToolIdx = visibleTools.indexOf(activeTool);

        html += '    <div class="cfs-field">';
        html += '      <label>' + (isMulti
          ? 'Select Spool for Filament #' + esc(activeToolIdx + 1) + ' (' + esc(activeTool.type) + ' · ' + esc(activeTool.tool) + ')'
          : 'Select Filament Spool') + '</label>';

        // Connected CFS Units (matching dashboard CFS Filament System)
        units.forEach(function (u) {
          html += '      <div class="cfs-picker-unit">';
          html += '        <div class="cfs-picker-unit-hdr">';
          html += '          <span>' + esc(u.type) + ' #' + esc(u.unitNum) + ' (' + esc(u.key) + ')</span>';
          html += '          <span style="font-size:11px;font-weight:400;color:var(--cfs-text-muted);">';
          if (u.temp !== null) html += esc(u.temp) + '&deg;C';
          if (u.temp !== null && u.humidity !== null) html += ' &middot; ';
          if (u.humidity !== null) html += esc(u.humidity) + '% RH';
          html += '          </span>';
          html += '        </div>';
          html += '        <div class="cfs-picker-grid">';
          u.slots.forEach(function (s) {
            const isSelected = chosenId === s.id;
            // In multi-color mode, check which filament numbers are assigned to this slot
            const assignedNums = [];
            if (isMulti) {
              visibleTools.forEach(function (vt, vIdx) {
                if ((pm.mappings && pm.mappings[vt.tool]) === s.id) assignedNums.push(vIdx + 1);
              });
            }
            const lum = s.colorHex ? colorLuminance(s.colorHex) : 0.5;
            const spoolBorder = s.colorHex
              ? lum > 0.85
                ? '2px solid rgba(128,128,128,0.55)'
                : lum < 0.12
                ? '2px solid rgba(255,255,255,0.42)'
                : '2px solid rgba(255,255,255,0.22)'
              : '2px solid rgba(128,128,128,0.35)';

            const cls = 'cfs-pick-slot' + (isSelected ? ' is-selected' : '') + (!s.occupied ? ' is-empty' : '');
            html += '          <button type="button" class="' + cls + '" data-modal-action="pick-slot" data-slot="' + esc(s.id) + '" ' + (!s.occupied ? 'disabled ' : '') + 'title="' + esc(s.occupied ? s.id + ' — ' + (s.name || s.type || 'Filament') : s.id + ' is empty') + '">';
            html += '            <div class="cfs-pick-slot-top">';
            html += '              <strong>' + esc(s.id) + '</strong>';
            if (isSelected) {
              html += '              <span class="cfs-pick-badge cfs-pick-badge-sel">&#10003;' + (isMulti ? ' #' + esc(activeToolIdx + 1) : '') + '</span>';
            } else if (assignedNums.length > 0) {
              html += '              <span class="cfs-pick-badge cfs-pick-badge-other">#' + esc(assignedNums.join(',')) + '</span>';
            } else if (s.active) {
              html += '              <span class="cfs-badge cfs-badge-loaded">Loaded</span>';
            } else if (s.occupied) {
              html += s.isRfid
                ? '<span class="cfs-badge cfs-badge-rfid">RFID</span>'
                : '<span class="cfs-badge cfs-badge-manual">Manual</span>';
            }
            html += '            </div>';

            if (s.occupied) {
              html += '            <div class="cfs-pick-spool" style="background:' + esc(s.colorHex || '#777') + ';border:' + spoolBorder + ';"><div class="cfs-pick-spool-hub"></div></div>';
              html += '            <div class="cfs-pick-name">' + esc(s.name || s.type || 'Filament') + '</div>';
              const subLine = (s.type && (s.name || '').toUpperCase().indexOf(s.type.toUpperCase()) === -1 ? s.type + (s.active ? ' · ' : '') : '') + (s.active ? 'Loaded' : (s.type || 'Ready'));
              html += '            <div class="cfs-pick-sub"' + (s.active ? ' style="color:var(--cfs-ok);font-weight:600;"' : '') + '>' + esc(subLine) + '</div>';
            } else {
              html += '            <div class="cfs-pick-spool" style="background:transparent;border:2px dashed rgba(128,128,128,0.4);"></div>';
              html += '            <div class="cfs-pick-name" style="font-weight:400;color:var(--cfs-text-dim);">Empty</div>';
              html += '            <div class="cfs-pick-sub">&nbsp;</div>';
            }
            html += '          </button>';
          });
          html += '        </div>';
          html += '      </div>';
        });

        // External Spool Holder clickable card (always available)
        const extSelected = chosenId === 'EXT';
        const extColor = extSpool && extSpool.colorHex ? extSpool.colorHex : '#777';
        const extTitle = extSpool && extSpool.occupied
          ? (extSpool.name || extSpool.type || 'External Filament') + (extSpool.type && (extSpool.name || '').toUpperCase().indexOf(extSpool.type.toUpperCase()) === -1 ? ' (' + extSpool.type + ')' : '')
          : 'Manual side feed (CFS disabled)';
        html += '      <button type="button" class="cfs-pick-ext' + (extSelected ? ' is-selected' : '') + '" data-modal-action="pick-slot" data-slot="EXT">';
        html += '        <div style="display:flex;align-items:center;gap:9px;min-width:0;">';
        html += '          <div class="cfs-pick-spool" style="width:24px;height:24px;background:' + esc(extColor) + ';border:2px solid rgba(255,255,255,0.22);"><div class="cfs-pick-spool-hub" style="width:8px;height:8px;"></div></div>';
        html += '          <div style="min-width:0;">';
        html += '            <div style="font-size:12.5px;font-weight:600;">External Spool Holder</div>';
        html += '            <div style="font-size:11px;color:var(--cfs-text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(extTitle) + '</div>';
        html += '          </div>';
        html += '        </div>';
        html += '        <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">';
        if (extSpool && extSpool.active) {
          html += '          <span class="cfs-badge cfs-badge-loaded">Loaded</span>';
        }
        if (extSelected) {
          html += '          <span class="cfs-pick-badge cfs-pick-badge-sel">&#10003; Selected</span>';
        }
        html += '        </div>';
        html += '      </button>';

        // Material mismatch warnings across visible tools
        const warnings = [];
        let anyExternal = false;
        visibleTools.forEach(function (t, idx) {
          const cid = (pm.mappings && pm.mappings[t.tool]) || 'EXT';
          if (cid === 'EXT') {
            anyExternal = true;
            if (extSpool && extSpool.occupied && t.type && t.type !== 'Any' && extSpool.type &&
              extSpool.type.toUpperCase() !== t.type.toUpperCase()) {
              warnings.push((isMulti ? 'Filament #' + (idx + 1) + ' (' + t.type + ')' : 'File was sliced for ' + t.type) + ', but External Spool Holder is set to ' + extSpool.type + '.');
            }
          } else {
            const slotObj = allSlots.find(function (s) { return s.id === cid; });
            if (slotObj && t.type && t.type !== 'Any' && slotObj.type &&
              slotObj.type.toUpperCase() !== t.type.toUpperCase()) {
              warnings.push((isMulti ? 'Filament #' + (idx + 1) + ' (' + t.type + ')' : 'File was sliced for ' + t.type) + ', but ' + slotObj.id + ' has ' + slotObj.type + '.');
            }
          }
        });

        warnings.forEach(function (w) {
          html += '      <div class="cfs-banner cfs-banner-warn" style="margin-top:8px;margin-bottom:0;"><span>&#9888; ' + esc(w) + '</span></div>';
        });

        if (anyExternal && activeLoadedSlot) {
          html += '      <div class="cfs-banner cfs-banner-info" style="margin-top:8px;margin-bottom:0;"><span>Note: CFS slot <strong>' + esc(activeLoadedSlot.id) + '</strong> is currently loaded. Unload it first if switching to the External Spool Holder.</span></div>';
        }

        html += '    </div>';

        // Options & clear print summary
        html += '    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:4px;">';
        html += '      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12.5px;text-transform:none;">' +
          '<input type="checkbox" data-modal-field="autoLevel"' + (pm.autoLevel ? ' checked' : '') + ' /> Run Auto Bed Mesh before print</label>';
        html += '    </div>';

        const summaryText = !isMulti
          ? 'Print using: ' + describeAssignedSlot(chosenId) + (pm.autoLevel ? ' · Auto Bed Mesh ON' : '')
          : 'Print mapping: ' + visibleTools.map(function (t, i) {
              const cid = (pm.mappings && pm.mappings[t.tool]) || 'EXT';
              return '#' + (i + 1) + ' → ' + (cid === 'EXT' ? 'External' : cid);
            }).join(', ') + (pm.autoLevel ? ' · Auto Bed Mesh ON' : '');
        html += '    <div class="cfs-print-summary">' + esc(summaryText) + '</div>';
      }
    }

    html += '  </div>';
    html += '  <div class="cfs-modal-ftr">';
    html += '    <button class="cfs-btn" data-modal-action="close">Cancel</button>';
    html += '    <button class="cfs-btn cfs-btn-primary" data-modal-action="start-mapped-print" ' + (!pm.selectedFile || pm.starting || pm.metaLoading || isPrintingOrPaused() ? 'disabled' : '') + '>' +
      (pm.starting ? 'Starting...' : 'Start Print') + '</button>';
    html += '  </div>';
    html += '</div>';
    modalEl.innerHTML = html;
  }

  function openSlotEditor(boxId, slotIdx) {
    let slot = null;
    if (Number(boxId) === 0) {
      slot = buildExternalSpool();
    } else {
      const units = buildUnifiedUnits();
      const unit = units.find(function (u) { return u.unitNum === Number(boxId); });
      if (unit) slot = unit.slots[Number(slotIdx)];
    }
    if (!slot) return;
    state.printModal = null;
    state.timelapsePreview = null;
    const wRec = state.spoolWeights[slot.id] || {};
    state.editModal = {
      boxId: Number(boxId),
      slotIdx: Number(slotIdx),
      slotId: slot.id,
      rfid: slot.rfid || '00001',
      vendor: slot.vendor || 'Generic',
      type: slot.type || 'PLA',
      name: slot.name || 'Generic PLA',
      colorHex: slot.colorHex || '#ffffff',
      minTemp: slot.minTemp || 190,
      maxTemp: slot.maxTemp || 240,
      pressure: formatPa(slot.pressure) || '0.04',
      remainG: wRec.remainG != null ? wRec.remainG : '',
      capacityG: wRec.capacityG || 1000,
    };
    renderModal();
  }

  function handleModalClick(ev) {
    if (ev.target === modalEl) {
      closeAllModals();
      return;
    }
    const swatch = ev.target.closest('[data-modal-swatch]');
    if (swatch && state.editModal) {
      state.editModal.colorHex = swatch.getAttribute('data-modal-swatch');
      renderModal();
      return;
    }
    const act = ev.target.closest('[data-modal-action]');
    if (!act || act.disabled) return;
    const action = act.getAttribute('data-modal-action');
    if (action === 'close') {
      closeAllModals();
    } else if (action === 'save' && state.editModal) {
      saveSlotEdit(state.editModal);
    } else if (action === 'save-preset' && state.editModal) {
      saveCustomPresetFromModal(state.editModal);
    } else if (action === 'clear-slot' && state.editModal) {
      clearSlotEdit(state.editModal);
    } else if (action === 'del-preset') {
      deleteCustomPreset(Number(act.getAttribute('data-preset-idx')));
    } else if (action === 'start-mapped-print') {
      startMappedPrint();
    } else if (action === 'pick-slot' && state.printModal) {
      const slotId = act.getAttribute('data-slot');
      const pm = state.printModal;
      const visibleTools = pm.showAllTools ? (pm.allFileTools || []) : (pm.fileTools || []);
      const targetKey = pm.activeToolKey || (visibleTools[0] && visibleTools[0].tool);
      if (slotId && targetKey) {
        pm.mappings[targetKey] = slotId;
        renderModal();
      }
    } else if (action === 'select-print-tool' && state.printModal) {
      const toolKey = act.getAttribute('data-tool');
      if (toolKey) {
        state.printModal.activeToolKey = toolKey;
        renderModal();
      }
    } else if (action === 'toggle-all-tools' && state.printModal) {
      state.printModal.showAllTools = !state.printModal.showAllTools;
      const nextTools = state.printModal.showAllTools ? (state.printModal.allFileTools || []) : (state.printModal.fileTools || []);
      if (nextTools.length > 0) {
        state.printModal.activeToolKey = nextTools[0].tool;
      }
      renderModal();
    }
  }

  function handleModalChange(ev) {
    const field = ev.target.getAttribute('data-modal-field');
    if (!field) return;

    if (state.printModal) {
      if (field === 'printFile') {
        selectPrintFile(ev.target.value);
      } else if (field === 'autoLevel') {
        state.printModal.autoLevel = !!ev.target.checked;
        renderModal();
      }
      return;
    }

    if (!state.editModal) return;
    if (field === 'preset') {
      const val = String(ev.target.value || '');
      let preset = null;
      if (val.indexOf('custom:') === 0) {
        preset = state.customPresets[Number(val.slice(7))];
      } else if (val.indexOf('cat:') === 0) {
        preset = state.materialsCatalog[Number(val.slice(4))];
      }
      if (preset) {
        state.editModal.rfid = preset.id || '00001';
        state.editModal.vendor = preset.brand;
        state.editModal.type = preset.type;
        state.editModal.name = preset.name;
        if (preset.colorHex) state.editModal.colorHex = preset.colorHex;
        state.editModal.minTemp = preset.minTemp;
        state.editModal.maxTemp = preset.maxTemp;
        state.editModal.pressure = formatPa(preset.pressure) || '0.04';
        renderModal();
      }
    } else if (field === 'copySlot') {
      const srcId = ev.target.value;
      if (!srcId) return;
      let src = null;
      buildUnifiedUnits().forEach(function (u) {
        u.slots.forEach(function (s) { if (s.id === srcId) src = s; });
      });
      if (src) {
        state.editModal.rfid = src.rfid || '00001';
        state.editModal.vendor = src.vendor || 'Generic';
        state.editModal.type = src.type || 'PLA';
        state.editModal.name = src.name || 'Generic PLA';
        if (src.colorHex) state.editModal.colorHex = src.colorHex;
        state.editModal.minTemp = src.minTemp || 190;
        state.editModal.maxTemp = src.maxTemp || 240;
        state.editModal.pressure = formatPa(src.pressure) || '0.04';
        renderModal();
      }
    } else if (field === 'colorHex') {
      state.editModal.colorHex = ev.target.value;
      renderModal();
    }
  }

  function handleModalInput(ev) {
    const field = ev.target.getAttribute('data-modal-field');
    if (!field || field === 'preset' || field === 'copySlot') return;
    if (state.printModal) {
      if (field === 'printSearch') {
        state.printModal.search = ev.target.value;
        renderModal();
        const inp = modalEl && modalEl.querySelector('[data-modal-field="printSearch"]');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      }
      return;
    }
    if (!state.editModal) return;
    if (field === 'colorHexText') {
      const parsed = parseColorHex(ev.target.value);
      if (parsed) {
        state.editModal.colorHex = parsed;
        const picker = modalEl && modalEl.querySelector('[data-modal-field="colorHex"]');
        if (picker) picker.value = parsed;
      }
    } else if (field === 'colorHex') {
      state.editModal.colorHex = ev.target.value;
      const txt = modalEl && modalEl.querySelector('[data-modal-field="colorHexText"]');
      if (txt) txt.value = ev.target.value.toUpperCase();
    } else {
      state.editModal[field] = ev.target.value;
    }
  }

  // =========================================================================
  // Click Handlers for Both Cards
  // =========================================================================
  function beginCfsPointer() {
    cfsPointerBusy = true;
    clearTimeout(cfsPointerTimer);
    cfsPointerTimer = setTimeout(releaseCfsPointer, 1500);
  }
  function scheduleReleaseCfsPointer() {
    if (!cfsPointerBusy) return;
    clearTimeout(cfsPointerTimer);
    cfsPointerTimer = setTimeout(releaseCfsPointer, 60);
  }
  function releaseCfsPointer() {
    clearTimeout(cfsPointerTimer);
    cfsPointerBusy = false;
    if (cfsRenderDeferred) {
      cfsRenderDeferred = false;
      renderCfsCard();
    }
  }

  function beginAiPointer() {
    aiPointerBusy = true;
    clearTimeout(aiPointerTimer);
    aiPointerTimer = setTimeout(releaseAiPointer, 1500);
  }
  function scheduleReleaseAiPointer() {
    if (!aiPointerBusy) return;
    clearTimeout(aiPointerTimer);
    aiPointerTimer = setTimeout(releaseAiPointer, 60);
  }
  function releaseAiPointer() {
    clearTimeout(aiPointerTimer);
    aiPointerBusy = false;
    if (aiRenderDeferred) {
      aiRenderDeferred = false;
      renderAiCard();
    }
  }

  function handleCfsClick(ev) {
    clearTimeout(cfsPointerTimer);
    cfsPointerBusy = false;
    const hadDeferred = cfsRenderDeferred;
    cfsRenderDeferred = false;
    const btn = ev.target.closest('[data-action]');
    if (!btn || btn.disabled) {
      if (hadDeferred) renderCfsCard();
      return;
    }
    const action = btn.getAttribute('data-action');
    const units = buildUnifiedUnits().filter(function (u) { return u.connected; });
    const activeUnit = units.find(function (u) { return !!u.activeSlotId; });
    const activeSlot = activeUnit ? activeUnit.activeSlotId : null;

    switch (action) {
      case 'cfs-collapse':
        state.cfsCollapsed = !state.cfsCollapsed;
        writePref('cfs_collapsed', state.cfsCollapsed);
        renderAll();
        break;
      case 'cfs-details':
        state.cfsShowDetails = !state.cfsShowDetails;
        writePref('cfs_details', state.cfsShowDetails);
        renderCfsCard();
        break;
      case 'cfs-placement': {
        const order = ['left', 'right', 'top'];
        state.cfsPlacement = order[(order.indexOf(state.cfsPlacement) + 1) % order.length];
        writePref('cfs_placement', state.cfsPlacement);
        mountCards(true);
        break;
      }
      case 'cfs-refresh':
        pollMoonrakerOnce();
        if (state.c9999Connected) requestC9999Snapshot();
        showCfsToast('info', 'Refreshed CFS status.');
        break;
      case 'cfs-dismiss-toast':
        state.cfsToast = null;
        renderCfsCard();
        break;
      case 'box-cfg-toggle': {
        const key = btn.getAttribute('data-key');
        const cur = state.boxConfig && state.boxConfig[key] !== undefined
          ? Number(state.boxConfig[key])
          : key === 'autoRefill' && state.box
          ? Number(state.box.auto_refill)
          : 0;
        setBoxConfigFlag(key, cur ? 0 : 1);
        break;
      }
      case 'edit-slot':
        openSlotEditor(btn.getAttribute('data-box'), btn.getAttribute('data-slot-idx'));
        break;
      case 'confirm-no':
        clearPendingConfirm();
        renderCfsCard();
        break;
      case 'confirm-yes': {
        const pending = state.pendingConfirm;
        if (!pending) return;
        clearPendingConfirm();
        if (pending.type === 'ws9999') {
          c9999Send(pending.payload);
          showCfsToast('success', pending.label + ' sent via Port 9999.');
          setTimeout(function () {
            c9999Send({ method: 'get', params: { boxsInfo: 1 } });
            pollMoonrakerOnce();
          }, 1500);
        } else {
          sendGcode(pending.gcode, pending.label);
        }
        break;
      }
      case 'load-slot': {
        const slotId = btn.getAttribute('data-slot');
        const boxId = Number(btn.getAttribute('data-box'));
        const slotIdx = Number(btn.getAttribute('data-slot-idx'));
        if (state.c9999Connected) {
          requestConfirm({
            type: 'ws9999',
            label: 'Load Slot ' + slotId,
            detail: 'Uses native K2 feedInOrOut (box ' + boxId + ', slot ' + slotIdx + '). Ensure build plate is clear.',
            payload: { method: 'set', params: { feedInOrOut: { boxId: boxId, materialId: slotIdx, isFeed: 1 } } },
          });
        } else {
          requestConfirm({
            type: 'gcode',
            label: 'Load Slot ' + slotId,
            detail: (activeSlot ? 'Unloads ' + activeSlot + ', then loads ' : 'Loads ') + slotId + ' and purges at waste chute.',
            gcode: buildLoadGcode(slotId, activeSlot),
          });
        }
        break;
      }
      case 'open-print-launcher':
        openPrintLauncher();
        break;
      case 'dismiss-k2-err':
        state.lastK2Error = null;
        renderAll();
        break;
      case 'unload': {
        const activeObj = getActiveSlotObj();
        const uBoxId = activeObj ? activeObj.boxId : 1;
        const uSlotIdx = activeObj ? activeObj.slotIdx : 0;
        if (state.c9999Connected) {
          requestConfirm({
            type: 'ws9999',
            label: 'Unload Active Filament' + (activeSlot ? ' (' + activeSlot + ')' : ''),
            detail: 'Cuts and retracts filament using native K2 feedInOrOut (box ' + uBoxId + ', slot ' + uSlotIdx + ').',
            payload: { method: 'set', params: { feedInOrOut: { boxId: uBoxId, materialId: uSlotIdx, isFeed: 0 } } },
          });
        } else {
          requestConfirm({
            type: 'gcode',
            label: 'Unload Active Filament' + (activeSlot ? ' (' + activeSlot + ')' : ''),
            detail: 'Runs BOX_QUIT_MATERIAL to cut and retract filament.',
            gcode: buildUnloadGcode(),
          });
        }
        break;
      }
      case 'scan-rfid': {
        const unitNum = btn.getAttribute('data-unit') || '1';
        const gcode = buildRefreshRfidGcode(unitNum);
        requestConfirm({
          type: 'gcode',
          label: 'Scan CFS #' + unitNum + ' RFID Tags',
          detail: 'Runs ' + gcode + ' — briefly nudges spools to re-read presence & RFID.',
          gcode: gcode,
        });
        break;
      }
      case 'clear-error':
        state.lastK2Error = null;
        if (state.c9999Connected) c9999Send({ method: 'set', params: { cleanErr: 1 } });
        sendGcode(CONFIG.macros.clearError || 'BOX_ERROR_CLEAR', 'Clear CFS Error');
        break;
    }
    if (hadDeferred) renderCfsCard();
  }

  function handleAiInput(ev) {
    const key = ev.target && ev.target.getAttribute('data-ai-input');
    if (!key) return;
    if (key === 'purgeTemp') {
      state.purgeTemp = Math.max(170, Math.min(getMaxPurgeTemp(), Number(ev.target.value) || 220));
      writePref('purge_temp', state.purgeTemp);
    } else if (key === 'purgeLen') {
      state.purgeLen = Math.max(10, Math.min(250, Number(ev.target.value) || 50));
      writePref('purge_len', state.purgeLen);
    } else if (key === 'errorLookupQuery') {
      state.errorLookupQuery = ev.target.value;
      renderAiCard();
      const inp = aiCardEl && aiCardEl.querySelector('[data-ai-input="errorLookupQuery"]');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
  }

  function handleAiClick(ev) {
    clearTimeout(aiPointerTimer);
    aiPointerBusy = false;
    const hadDeferred = aiRenderDeferred;
    aiRenderDeferred = false;
    const btn = ev.target.closest('[data-action]');
    if (!btn || btn.disabled) {
      if (hadDeferred) renderAiCard();
      return;
    }
    const action = btn.getAttribute('data-action');

    switch (action) {
      case 'ai-collapse':
        state.aiCollapsed = !state.aiCollapsed;
        writePref('ai_collapsed', state.aiCollapsed);
        renderAll();
        break;
      case 'ai-tab': {
        const tab = btn.getAttribute('data-tab');
        if (tab) {
          state.aiTab = tab;
          writePref('ai_tab', tab);
          if (tab === 'timelapses' && state.timelapses.length === 0 && !state.timelapseLoading) {
            fetchTimelapses();
          } else if (tab === 'health') {
            fetchDiskUsage();
            fetchHistoryTotals();
          }
          renderAiCard();
        }
        break;
      }
      case 'ai-debug':
        state.aiShowDebug = !state.aiShowDebug;
        writePref('ai_debug', state.aiShowDebug);
        renderAiCard();
        break;
      case 'ai-placement': {
        const order = ['left', 'right', 'top'];
        state.aiPlacement = order[(order.indexOf(state.aiPlacement) + 1) % order.length];
        writePref('ai_placement', state.aiPlacement);
        mountCards(true);
        break;
      }
      case 'ai-refresh':
        if (state.c9999Connected) requestC9999Snapshot();
        else connectC9999();
        pollMoonrakerOnce();
        fetchDiskUsage();
        fetchHistoryTotals();
        if (state.aiTab === 'timelapses') fetchTimelapses();
        showAiToast('info', 'Refreshed K2 controls & metrics.');
        break;
      case 'ai-dismiss-toast':
        state.aiToast = null;
        renderAiCard();
        break;
      case 'ai-toggle': {
        const key = btn.getAttribute('data-key');
        const cur = state.ai[key];
        const next = Number(cur) === 1 ? 0 : 1;
        setAiSetting(key, next, key + ' → ' + (next ? 'ON' : 'OFF'));
        break;
      }
      case 'ai-seg': {
        const key = btn.getAttribute('data-key');
        const val = Number(btn.getAttribute('data-val'));
        const lbl = btn.getAttribute('data-label') || key;
        setAiSetting(key, val, lbl);
        break;
      }
      case 'set-speed': {
        const pct = Math.max(25, Math.min(200, Number(btn.getAttribute('data-pct')) || 100));
        sendGcode('M220 S' + pct, 'Speed ' + pct + '%', { allowWhilePrinting: true, target: 'ai' });
        break;
      }
      case 'req-notify-perm':
        if (typeof Notification !== 'undefined') {
          Notification.requestPermission().then(function (p) {
            if (p === 'granted') {
              state.alertsCfg.desktop = true;
              writePref('alerts_cfg', state.alertsCfg);
              showAiToast('success', 'Desktop notifications enabled.');
            } else {
              showAiToast('warn', 'Notification permission: ' + p);
            }
            renderAiCard();
          });
        }
        break;
      case 'test-alert':
        fireAlert('ok', (state.printerModel || 'K2') + ' Fluidd Alerts Active', 'You will be notified on print events and alerts.');
        showAiToast('info', 'Played test chime.');
        break;
      case 'alert-toggle': {
        const key = btn.getAttribute('data-key');
        if (!key) break;
        const next = !state.alertsCfg[key];
        state.alertsCfg[key] = next;
        if (key === 'onComplete') {
          state.alertsCfg.onPause = next;
          state.alertsCfg.onError = next;
        }
        writePref('alerts_cfg', state.alertsCfg);
        updateTabTitle();
        renderAiCard();
        break;
      }
      case 'preheat':
        startPreheatPreset(btn.getAttribute('data-preset'));
        break;
      case 'cancel-soak':
        state.soakTimer = null;
        renderAiCard();
        break;
      case 'cooldown': {
        state.soakTimer = null;
        const chOff = buildChamberHeaterGcode(0);
        const coolScript = chOff ? ('TURN_OFF_HEATERS\n' + chOff) : 'TURN_OFF_HEATERS';
        sendGcode(coolScript, 'Cooldown All Heaters', { target: 'ai' });
        break;
      }
      case 'tool-purge': {
        const t = Math.max(170, Math.min(getMaxPurgeTemp(), Math.round(Number(state.purgeTemp) || 220)));
        const len = Math.max(10, Math.min(250, Math.round(Number(state.purgeLen) || 50)));
        const lines = ['SAVE_GCODE_STATE NAME=k2_purge', 'M109 S' + t];
        if (hasCommand('BOX_GO_TO_EXTRUDE_POS')) lines.push('BOX_GO_TO_EXTRUDE_POS');
        lines.push('M83', 'G1 E' + len + ' F240', 'G1 E-2 F1800');
        if (hasCommand('BOX_NOZZLE_CLEAN')) lines.push('BOX_NOZZLE_CLEAN');
        lines.push('RESTORE_GCODE_STATE NAME=k2_purge');
        requestAiConfirm({
          label: 'Purge ' + len + 'mm at ' + t + '°C',
          detail: 'Heats nozzle to ' + t + '°C and purges ' + len + 'mm into the waste chute.',
          gcode: lines.join('\n'),
        });
        break;
      }
      case 'tool-macro': {
        const m = btn.getAttribute('data-macro');
        if (m === 'wipe') {
          const cmd = hasCommand('BOX_NOZZLE_CLEAN') ? 'BOX_NOZZLE_CLEAN' : 'NOZZLE_CLEAR';
          requestAiConfirm({ label: 'Run Nozzle Wipe', detail: 'Executes ' + cmd + '.', gcode: cmd });
        } else if (m === 'cut') {
          const cmd = hasCommand('BOX_CUT_MATERIAL') ? 'BOX_CUT_MATERIAL' : 'CR_BOX_CUT';
          requestAiConfirm({ label: 'Cut Filament', detail: 'Moves toolhead to cutter block and runs ' + cmd + '.', gcode: cmd });
        } else if (m === 'park') {
          const pk = getMaintenanceParkCoords();
          requestAiConfirm({
            label: 'Park for Maintenance',
            detail: 'Homes if needed, then moves toolhead front-center (X' + pk.x + ' Y' + pk.y + ' Z' + pk.z + ').',
            gcode: 'G28\nG90\nG1 Z' + pk.z + ' F1200\nG1 X' + pk.x + ' Y' + pk.y + ' F6000',
          });
        } else if (m === 'mesh') {
          requestAiConfirm({ label: 'Auto Bed Mesh Calibration', detail: 'Runs G28 + BED_MESH_CALIBRATE.', gcode: 'G28\nBED_MESH_CALIBRATE' });
        } else if (m === 'shaper') {
          requestAiConfirm({ label: 'Input Shaper Calibration', detail: 'Runs G28 + SHAPER_CALIBRATE (takes ~3 min).', gcode: 'G28\nSHAPER_CALIBRATE' });
        }
        break;
      }
      case 'ai-confirm-no':
        clearAiPendingConfirm();
        renderAiCard();
        break;
      case 'ai-confirm-yes': {
        const p = state.aiPendingConfirm;
        if (!p) break;
        clearAiPendingConfirm();
        if (p.fn) p.fn();
        else if (p.gcode) sendGcode(p.gcode, p.label, { target: 'ai' });
        break;
      }
      case 'refresh-timelapses':
        fetchTimelapses();
        break;
      case 'rescan-thumbs':
        rescanGcodeThumbnails();
        break;
      case 'tl-play': {
        const v = state.timelapses[Number(btn.getAttribute('data-idx'))];
        if (v) {
          state.editModal = null;
          state.printModal = null;
          state.timelapsePreview = { filename: v.filename, url: v.url };
          renderModal();
        }
        break;
      }
      case 'tl-delete': {
        const v = state.timelapses[Number(btn.getAttribute('data-idx'))];
        if (v) {
          requestAiConfirm({
            label: 'Delete Timelapse',
            detail: 'Permanently delete ' + v.filename + ' (' + fmtBytes(v.size) + ') from printer storage?',
            fn: function () { deleteTimelapse(v.filename, v.source); },
          });
        }
        break;
      }
      case 'ai-clear-err':
        state.lastK2Error = null;
        if (state.c9999Connected) c9999Send({ method: 'set', params: { cleanErr: 1 } });
        sendGcode(CONFIG.macros.clearError || 'BOX_ERROR_CLEAR', 'Clear K2 Error', { target: 'ai' });
        renderAll();
        break;
      case 'maint-done': {
        const id = btn.getAttribute('data-maint-id');
        if (id) {
          state.maintDone[id] = Number(getTotalPrintHours().toFixed(2));
          writePref('maint_done', state.maintDone);
          saveDbItem('maint_done', state.maintDone);
          showAiToast('success', 'Maintenance item marked complete.');
          renderAiCard();
        }
        break;
      }
    }
    if (hadDeferred) renderAiCard();
  }

  // =========================================================================
  // Fluidd Dashboard Route Detection & Dual-Card Mounting
  // =========================================================================
  function isDashboardRoute() {
    const hash = window.location.hash || '';
    const path = window.location.pathname || '/';
    if (hash) return /^#\/?(\?.*)?$/.test(hash);
    return path === '/' || path.endsWith('/index.html') || path.endsWith('/demo.html');
  }

  function findMountTarget(placement) {
    const main = document.querySelector('.v-main__wrap') || document.querySelector('.v-main');
    if (!main) return null;
    const container = main.querySelector('.container.container--fluid') || main.querySelector('.container') || main;
    const rows = container.querySelectorAll(':scope > .row, .dashboard > .row');
    let dashRow = null;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].querySelectorAll(':scope > [class*="col"]').length >= 1) {
        dashRow = rows[i];
        break;
      }
    }
    if (placement === 'top') {
      return dashRow && dashRow.parentElement
        ? { parent: dashRow.parentElement, before: dashRow }
        : { parent: container, before: container.firstChild };
    }
    if (dashRow) {
      const cols = dashRow.querySelectorAll(':scope > [class*="col"]');
      if (cols.length > 0) {
        const targetCol = placement === 'right' && cols.length > 1 ? cols[cols.length - 1] : cols[0];
        return { parent: targetCol, before: targetCol.firstChild };
      }
    }
    return { parent: container, before: container.firstChild };
  }

  function mountSingleCard(el, placement, force) {
    const target = findMountTarget(placement);
    if (!target || !target.parent) return;
    const already = el.parentNode === target.parent;
    if (!already || force) {
      if (target.before && target.before.parentNode === target.parent && target.before !== el) {
        target.parent.insertBefore(el, target.before);
      } else if (!already) {
        target.parent.insertBefore(el, target.parent.firstChild);
      }
    }
  }

  function ensureCardElements() {
    if (!cfsCardEl) {
      cfsCardEl = document.createElement('div');
      cfsCardEl.id = 'k2-cfs-card';
      cfsCardEl.className = 'k2-fluidd-card';
      cfsCardEl.addEventListener('pointerdown', beginCfsPointer);
      cfsCardEl.addEventListener('mousedown', beginCfsPointer);
      cfsCardEl.addEventListener('click', handleCfsClick);
      lastCfsHtml = '';
    }
    if (!aiCardEl) {
      aiCardEl = document.createElement('div');
      aiCardEl.id = 'k2-ai-card';
      aiCardEl.className = 'k2-fluidd-card';
      aiCardEl.addEventListener('pointerdown', beginAiPointer);
      aiCardEl.addEventListener('mousedown', beginAiPointer);
      aiCardEl.addEventListener('click', handleAiClick);
      aiCardEl.addEventListener('input', handleAiInput);
      lastAiHtml = '';
    }
  }

  function mountCards(force) {
    if (!isDashboardRoute()) {
      [cfsCardEl, aiCardEl].forEach(function (el) {
        if (el && el.parentNode) el.parentNode.removeChild(el);
      });
      return;
    }
    ensureCardElements();
    mountSingleCard(cfsCardEl, state.cfsPlacement, force);
    mountSingleCard(aiCardEl, state.aiPlacement, force);
    renderAll();
  }

  function scheduleMount() {
    clearTimeout(mountDebounceTimer);
    mountDebounceTimer = setTimeout(function () { mountCards(false); }, 120);
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================
  async function init() {
    injectStyles();
    rebuildCatalog();

    window.addEventListener('pointerup', scheduleReleaseCfsPointer);
    window.addEventListener('pointercancel', scheduleReleaseCfsPointer);
    window.addEventListener('mouseup', scheduleReleaseCfsPointer);
    window.addEventListener('pointerup', scheduleReleaseAiPointer);
    window.addEventListener('pointercancel', scheduleReleaseAiPointer);
    window.addEventListener('mouseup', scheduleReleaseAiPointer);

    window.addEventListener('hashchange', scheduleMount);
    window.addEventListener('popstate', scheduleMount);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        pollMoonrakerOnce();
        if (!state.mrWsConnected) connectMoonrakerWs();
        if (!state.c9999Connected) connectC9999();
      }
    });

    const observer = new MutationObserver(function () {
      if (!isDashboardRoute()) {
        [cfsCardEl, aiCardEl].forEach(function (el) {
          if (el && el.parentNode) el.parentNode.removeChild(el);
        });
        return;
      }
      if (!cfsCardEl || !document.body.contains(cfsCardEl) || !aiCardEl || !document.body.contains(aiCardEl)) {
        scheduleMount();
      } else {
        syncThemeWithFluidd();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

    mountCards(false);
    setTimeout(function () { mountCards(false); }, 600);
    setTimeout(function () { mountCards(false); }, 1800);

    await detectMoonrakerBase();
    await fetchPrinterObjectsList();
    fetchPrinterCapabilities().then(function () {
      updateTabTitle();
      renderAiCard();
    });
    loadDbState();
    loadOptionalMaterialsJson();
    fetchGcodeHelp();
    fetchDiskUsage();
    fetchHistoryTotals();
    await pollMoonrakerOnce();
    connectMoonrakerWs();
    connectC9999();
    startPolling();
    setInterval(tickSoakTimer, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

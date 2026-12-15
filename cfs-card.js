/**
 * K2 Plus CFS & AI/Calibration Dashboard Cards for Fluidd (v2.0)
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
  const state = {
    // Moonraker
    apiBase: null,
    box: null,
    printState: 'standby',
    extruderTemp: null,
    extruderTarget: null,
    lastUpdated: null,
    mrWsConnected: false,
    loading: true,
    error: null,
    gcodeHelp: null,

    // Creality Port 9999 WebSocket
    c9999Connected: false,
    c9999LastMsg: null,
    c9999Log: [],
    boxConfig: null,    // { autoRefill, cAutoFeed, cSelfTest, cAutoUpdateFilament }
    boxsInfo: null,     // { materialBoxs: [...], same_material: [...], enable }
    materialsCatalog: [], // Array of { id, brand, type, name, minTemp, maxTemp, pressure }
    materialDb: Object.assign({}, BUILTIN_MATERIALS),

    // AI & Calibration Settings (from Port 9999)
    ai: {
      aiSw: null,             // 0/1 AI master switch
      aiDetection: null,      // 0/1 Spaghetti / print failure detection
      aiPausePrint: null,     // 0/1 Pause on AI detection
      aiFirstFloor: null,     // 0/1 First layer AI check
      aiMode: readPref('last_aiMode', null),                       // 0=Low, 1=Medium, 2=High
      waste_Switch: readPref('last_waste_Switch', null),           // 0/1 Waste chute blockage detection
      flow_Em_Detect: readPref('last_flow_Em_Detect', null),       // 0/1 Auto Pressure Advance
      flowDetect: readPref('last_flowDetect', null),               // 0/1 Flow ratio calibration
      flow_Detect_Mode: readPref('last_flow_Detect_Mode', null),   // 0=Auto, 1=Every print
      hotbedWaitSw: readPref('last_hotbedWaitSw', null),           // 0/1 Heated bed deformation calibration
      smartLightSw: readPref('last_smartLightSw', null),           // 0/1 Smart chamber light
      powerLoss: null,        // 0/1 Power loss recovery
      lightSw: null,          // 0/1 Chamber light
    },
    aiConfirmedKeys: {}, // Tracks which keys were explicitly confirmed by live WS 9999

    // UI State — CFS Card
    cfsCollapsed: readPref('cfs_collapsed', false),
    cfsPlacement: readPref('cfs_placement', 'left'),
    cfsShowDetails: readPref('cfs_details', false),
    cfsShowExternal: readPref('cfs_external', true),
    busyAction: null,
    cfsToast: null,
    pendingConfirm: null,

    // UI State — Slot Editor Modal
    editModal: null, // { boxId, slotIdx, slotId, rfid, vendor, type, name, colorHex, minTemp, maxTemp, pressure, isRfidLocked }

    // UI State — AI & Calibration Card
    aiCollapsed: readPref('ai_collapsed', false),
    aiPlacement: readPref('ai_placement', 'right'),
    aiShowDebug: readPref('ai_debug', false),
    aiToast: null,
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

  function hasCommand(cmdName) {
    if (!state.gcodeHelp) return null;
    return Object.prototype.hasOwnProperty.call(state.gcodeHelp, cmdName.toUpperCase());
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
    // Map both camelCase & snake_case / nested ai_control variants
    const mapPairs = [
      ['aiSw', ['aiSw', 'switch']],
      ['aiDetection', ['aiDetection', 'detection']],
      ['aiPausePrint', ['aiPausePrint', 'pausePrint']],
      ['aiFirstFloor', ['aiFirstFloor', 'firstFloor']],
      ['aiMode', ['aiMode', 'ai_mode']],
      ['waste_Switch', ['waste_Switch', 'wasteSwitch', 'waste_switch']],
      ['flow_Em_Detect', ['flow_Em_Detect', 'flowEmDetect', 'flow_em_detect']],
      ['flowDetect', ['flowDetect', 'flow_detect']],
      ['flow_Detect_Mode', ['flow_Detect_Mode', 'flowDetectMode', 'flow_detect_mode']],
      ['hotbedWaitSw', ['hotbedWaitSw', 'hotbed_wait_sw']],
      ['smartLightSw', ['smartLightSw', 'smart_light_sw']],
      ['powerLoss', ['powerLoss', 'powerLossSw']],
      ['lightSw', ['lightSw', 'light_sw']],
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
            writePref('last_' + targetKey, val);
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

    if (msg.err && Number(msg.err.errcode) > 0 && msg.err.value) {
      showCfsToast('error', 'K2 Error ' + msg.err.key + ': ' + msg.err.value);
    }

    renderAll();
  }

  function requestC9999Snapshot() {
    c9999Send({ method: 'get', params: { boxConfig: 1 } });
    c9999Send({ method: 'get', params: { boxsInfo: 1 } });
    c9999Send({ method: 'get', params: { reqMaterials: 1 } });
    c9999Send({ method: 'get', params: { aiPre: 1 } });
    c9999Send({
      method: 'get',
      params: {
        aiMode: 1,
        flowDetect: 1,
        flow_Detect_Mode: 1,
        flow_Em_Detect: 1,
        waste_Switch: 1,
        hotbedWaitSw: 1,
        smartLightSw: 1,
      },
    });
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
    if (status.print_stats && typeof status.print_stats.state === 'string') {
      if (state.printState !== status.print_stats.state) {
        state.printState = status.print_stats.state;
        changed = true;
      }
    }
    if (changed) renderAll();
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
      const res = await fetch(base + '/printer/objects/query?box&print_stats', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.result) applyMoonrakerStatus(data.result);
    } catch (err) {
      state.error = 'Unable to query Moonraker: ' + (err && err.message ? err.message : String(err));
      state.loading = false;
      renderAll();
    }
  }

  async function sendGcode(script, label) {
    if (state.busyAction) return;
    if (isPrintingOrPaused()) {
      showCfsToast('warn', 'CFS motion controls are locked while printing or paused.');
      return;
    }
    state.busyAction = label || 'Running command...';
    clearPendingConfirm();
    renderAll();

    const mock = getMockBridge();
    if (mock && typeof mock.runGcode === 'function') {
      try {
        await mock.runGcode(script, label);
        showCfsToast('success', label + ' sent');
        await pollMoonrakerOnce();
      } catch (e) {
        showCfsToast('error', (e && e.message) || 'Command failed');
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
      showCfsToast('success', label + ' completed');
      setTimeout(function () {
        pollMoonrakerOnce();
        if (state.c9999Connected) c9999Send({ method: 'get', params: { boxsInfo: 1 } });
      }, 600);
    } catch (err) {
      showCfsToast('error', label + ' failed: ' + (err && err.message ? err.message : String(err)));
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
      mrWs.send(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'printer.objects.subscribe',
          params: { objects: { box: null, print_stats: ['state'] } },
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
    writePref('last_' + key, numVal);
    const params = {};
    // Power loss uses powerLossSw for `set`, powerLoss in status dump
    const wireKey = key === 'powerLoss' ? 'powerLossSw' : key;
    params[wireKey] = numVal;
    c9999Send({ method: 'set', params: params });
    setTimeout(function () {
      c9999Send({ method: 'get', params: { aiPre: 1 } });
    }, 400);
    renderAiCard();
    showAiToast('success', label + ' updated.');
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
    state.editModal = null;
    renderModal();
    showCfsToast('success', 'Saved filament settings for ' + form.slotId + '.');
    setTimeout(function () {
      c9999Send({ method: 'get', params: { boxsInfo: 1 } });
      pollMoonrakerOnce();
    }, 500);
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
      html += '  </div>';
      html += '  <div class="cfs-chips">';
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
          html += renderUnit(connectedUnits[u], locked);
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

  function renderUnit(unit, locked) {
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
      html += renderSlot(unit.slots[i], locked);
    }
    html += '  </div>';
    html += '</div>';
    return html;
  }

  function renderSlot(slot, locked) {
    const classes = ['cfs-slot'];
    if (!slot.occupied) classes.push('cfs-slot-empty');
    if (slot.active) classes.push('cfs-slot-active');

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

      if (slot.remainPct !== null) {
        html += '  <div class="cfs-remain-bar" title="Remaining: ' + esc(slot.remainPct) + '%"><div class="cfs-remain-fill" style="width:' + esc(slot.remainPct) + '%;"></div></div>';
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
  // Render Card 2: Separate K2 AI & Calibration Settings Card
  // =========================================================================
  function renderAiCard() {
    if (!aiCardEl) return;
    const ai = state.ai;
    const offline = !state.c9999Connected;
    const dotClass = state.c9999Connected ? 'cfs-dot-ok' : 'cfs-dot-warn';

    let html = '';
    html += '<div class="cfs-header">';
    html += '  <div class="cfs-title-group" data-action="ai-collapse" title="Click to expand/collapse">';
    html += '    <span class="cfs-icon-btn" style="pointer-events:none;color:var(--cfs-text-muted)">' + ICONS.ai + '</span>';
    html += '    <span class="cfs-title">K2 AI &amp; Calibration</span>';
    html += '    <span class="cfs-status-dot ' + dotClass + '"></span>';
    html += '  </div>';
    html += '  <div class="cfs-header-actions">';
    html += '    <button class="cfs-icon-btn" data-action="ai-refresh" title="Refresh from Port 9999">' + ICONS.refresh + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="ai-placement" title="Move card (Left / Right / Top)">' + ICONS.layout + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="ai-debug" title="Toggle Port 9999 WebSocket debug log">' + ICONS.info + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="ai-collapse" title="' + (state.aiCollapsed ? 'Expand' : 'Collapse') + '">' + (state.aiCollapsed ? ICONS.chevronDown : ICONS.chevronUp) + '</button>';
    html += '  </div>';
    html += '</div>';

    html += '<div class="cfs-body">';

    if (offline) {
      html += '<div class="cfs-banner cfs-banner-warn"><span>Creality WebSocket (port 9999) is offline — reconnect to view/edit K2 AI &amp; calibration settings.</span></div>';
    }
    if (state.aiToast) {
      html += '<div class="cfs-banner cfs-banner-' + esc(state.aiToast.type) + '"><span>' + esc(state.aiToast.text) + '</span><button class="cfs-btn cfs-btn-sm" data-action="ai-dismiss-toast">Dismiss</button></div>';
    }

    // Section 1: AI Camera Detection
    html += '<div class="cfs-sec-title">AI Camera Detection</div>';

    // Sensitivity row (aiMode: 0=Low, 1=Medium, 2=High)
    const sensVal = ai.aiMode;
    html += '<div class="cfs-toggle-row" style="margin-bottom:7px;">';
    html += '  <div class="cfs-toggle-label"><span class="cfs-toggle-name">AI Detection Sensitivity</span><span class="cfs-toggle-sub">aiMode (Low / Medium / High)</span></div>';
    html += '  <div class="cfs-seg">';
    [
      { v: 0, lbl: 'Low' },
      { v: 1, lbl: 'Med' },
      { v: 2, lbl: 'High' },
    ].forEach(function (opt) {
      const active = sensVal !== null && Number(sensVal) === opt.v;
      html += '<button class="cfs-seg-btn' + (active ? ' is-active' : '') + '" data-action="ai-seg" data-key="aiMode" data-val="' + opt.v + '" data-label="AI Sensitivity (' + opt.lbl + ')" ' + (offline ? 'disabled' : '') + '>' + opt.lbl + '</button>';
    });
    html += '  </div>';
    html += '</div>';

    html += '<div class="cfs-settings-grid">';
    html += renderSwitchRow('AI Master Switch', 'aiSw', ai.aiSw, 'ai-toggle', 'aiSw', offline);
    html += renderSwitchRow('Spaghetti / Failure', 'aiDetection', ai.aiDetection, 'ai-toggle', 'aiDetection', offline);
    html += renderSwitchRow('Pause on Failure', 'aiPausePrint', ai.aiPausePrint, 'ai-toggle', 'aiPausePrint', offline);
    html += renderSwitchRow('First-Layer Check', 'aiFirstFloor', ai.aiFirstFloor, 'ai-toggle', 'aiFirstFloor', offline);
    html += renderSwitchRow('Waste Chute Blockage', 'waste_Switch', ai.waste_Switch, 'ai-toggle', 'waste_Switch', offline);
    html += '</div>';

    // Section 2: Calibration & Print Assistance
    html += '<div class="cfs-sec-title">Calibration &amp; Print Settings</div>';
    html += '<div class="cfs-settings-grid">';
    html += renderSwitchRow('Auto Pressure Advance', 'flow_Em_Detect', ai.flow_Em_Detect, 'ai-toggle', 'flow_Em_Detect', offline);
    html += renderSwitchRow('Flow Ratio Calibration', 'flowDetect', ai.flowDetect, 'ai-toggle', 'flowDetect', offline);
    html += renderSwitchRow('Bed Deformation Cal.', 'hotbedWaitSw', ai.hotbedWaitSw, 'ai-toggle', 'hotbedWaitSw', offline);
    html += renderSwitchRow('Smart Chamber Light', 'smartLightSw', ai.smartLightSw, 'ai-toggle', 'smartLightSw', offline);
    html += renderSwitchRow('Power-Loss Recovery', 'powerLoss', ai.powerLoss, 'ai-toggle', 'powerLoss', offline);
    html += '</div>';

    // Flow Detection Mode selector (when flowDetect is used)
    const flowMode = ai.flow_Detect_Mode;
    html += '<div class="cfs-toggle-row">';
    html += '  <div class="cfs-toggle-label"><span class="cfs-toggle-name">Flow Calibration Mode</span><span class="cfs-toggle-sub">flow_Detect_Mode</span></div>';
    html += '  <div class="cfs-seg">';
    [
      { v: 0, lbl: 'Auto' },
      { v: 1, lbl: 'Always' },
    ].forEach(function (opt) {
      const active = flowMode !== null && Number(flowMode) === opt.v;
      html += '<button class="cfs-seg-btn' + (active ? ' is-active' : '') + '" data-action="ai-seg" data-key="flow_Detect_Mode" data-val="' + opt.v + '" data-label="Flow Calibration Mode (' + opt.lbl + ')" ' + (offline ? 'disabled' : '') + '>' + opt.lbl + '</button>';
    });
    html += '  </div>';
    html += '</div>';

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

  // =========================================================================
  // Render Slot Filament Editor Modal
  // =========================================================================
  function renderModal() {
    if (!state.editModal) {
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

    const m = state.editModal;
    const brands = Array.from(new Set(state.materialsCatalog.map(function (c) { return c.brand; }))).sort();
    const types = Array.from(new Set(['PLA', 'PETG', 'ABS', 'ASA', 'TPU', 'PLA-CF', 'PETG-CF', 'PA', 'PA-CF', 'PC'].concat(
      state.materialsCatalog.map(function (c) { return c.type; })
    ))).sort();

    let html = '<div class="cfs-modal">';
    html += '  <div class="cfs-modal-hdr">';
    html += '    <span>Edit Filament &mdash; ' + esc(m.slotId) + '</span>';
    html += '    <button class="cfs-icon-btn" data-modal-action="close" title="Close">&times;</button>';
    html += '  </div>';
    html += '  <div class="cfs-modal-body">';

    // Preset picker from printer catalog
    if (state.materialsCatalog.length > 0) {
      html += '    <div class="cfs-field">';
      html += '      <label>Quick Preset (from K2 Filament Database)</label>';
      html += '      <select class="cfs-select" data-modal-field="preset">';
      html += '        <option value="">-- Choose a preset to auto-fill --</option>';
      for (let i = 0; i < state.materialsCatalog.length; i++) {
        const c = state.materialsCatalog[i];
        const sel = c.id === m.rfid && c.name === m.name ? ' selected' : '';
        html += '<option value="' + i + '"' + sel + '>' + esc(c.brand + ' — ' + c.name + ' (' + c.type + ', ' + c.minTemp + '-' + c.maxTemp + '°C)') + '</option>';
      }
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

    html += '    <datalist id="k2-cfs-brands">' + brands.map(function (b) { return '<option value="' + esc(b) + '">'; }).join('') + '</datalist>';
    html += '    <datalist id="k2-cfs-types">' + types.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>';

    html += '  </div>';
    html += '  <div class="cfs-modal-ftr">';
    html += '    <button class="cfs-btn" data-modal-action="close">Cancel</button>';
    html += '    <button class="cfs-btn cfs-btn-primary" data-modal-action="save">Save to Printer</button>';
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
    };
    renderModal();
  }

  function handleModalClick(ev) {
    if (ev.target === modalEl) {
      state.editModal = null;
      renderModal();
      return;
    }
    const swatch = ev.target.closest('[data-modal-swatch]');
    if (swatch && state.editModal) {
      state.editModal.colorHex = swatch.getAttribute('data-modal-swatch');
      renderModal();
      return;
    }
    const act = ev.target.closest('[data-modal-action]');
    if (!act) return;
    const action = act.getAttribute('data-modal-action');
    if (action === 'close') {
      state.editModal = null;
      renderModal();
    } else if (action === 'save' && state.editModal) {
      saveSlotEdit(state.editModal);
    }
  }

  function handleModalChange(ev) {
    if (!state.editModal) return;
    const field = ev.target.getAttribute('data-modal-field');
    if (!field) return;
    if (field === 'preset') {
      const idx = Number(ev.target.value);
      const preset = state.materialsCatalog[idx];
      if (preset) {
        state.editModal.rfid = preset.id;
        state.editModal.vendor = preset.brand;
        state.editModal.type = preset.type;
        state.editModal.name = preset.name;
        state.editModal.minTemp = preset.minTemp;
        state.editModal.maxTemp = preset.maxTemp;
        state.editModal.pressure = formatPa(preset.pressure) || '0.04';
        renderModal();
      }
    } else if (field === 'colorHex') {
      state.editModal.colorHex = ev.target.value;
      renderModal();
    }
  }

  function handleModalInput(ev) {
    if (!state.editModal) return;
    const field = ev.target.getAttribute('data-modal-field');
    if (!field || field === 'preset') return;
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
      case 'unload':
        if (state.c9999Connected) {
          requestConfirm({
            type: 'ws9999',
            label: 'Unload Active Filament' + (activeSlot ? ' (' + activeSlot + ')' : ''),
            detail: 'Cuts and retracts filament using native K2 feedInOrOut.',
            payload: { method: 'set', params: { feedInOrOut: { boxId: 1, materialId: 0, isFeed: 0 } } },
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
        if (state.c9999Connected) c9999Send({ method: 'set', params: { cleanErr: 1 } });
        sendGcode(CONFIG.macros.clearError || 'BOX_ERROR_CLEAR', 'Clear CFS Error');
        break;
    }
    if (hadDeferred) renderCfsCard();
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
        if (state.c9999Connected) {
          requestC9999Snapshot();
          showAiToast('info', 'Requested latest settings from Port 9999.');
        } else {
          connectC9999();
          showAiToast('info', 'Reconnecting to Port 9999...');
        }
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
    loadOptionalMaterialsJson();
    fetchGcodeHelp();
    await pollMoonrakerOnce();
    connectMoonrakerWs();
    connectC9999();
    startPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

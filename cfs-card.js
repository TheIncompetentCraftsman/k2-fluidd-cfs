/**
 * K2 Plus CFS Dashboard Card for Fluidd
 *
 * Self-contained drop-in script for /usr/share/fluidd/cfs-card.js
 * Displays Creality Filament System (CFS) status from Klipper's `box` object
 * via Moonraker WebSocket (with HTTP polling fallback) and provides safe
 * Load / Unload / Scan RFID / Auto-Refill / Clear Error controls.
 *
 * Zero external dependencies. Matches Fluidd's Vuetify Dark & Light themes.
 */
(function () {
  'use strict';

  if (window.__K2_CFS_CARD_LOADED__) return;
  window.__K2_CFS_CARD_LOADED__ = true;

  // =========================================================================
  // Configuration (can be overridden via window.K2_CFS_CONFIG before script)
  // =========================================================================
  const USER_CFG = window.K2_CFS_CONFIG || {};
  const CONFIG = {
    pollIntervalMs: USER_CFG.pollIntervalMs || 4000,
    wsReconnectBaseMs: 2000,
    wsReconnectMaxMs: 30000,
    confirmTimeoutMs: 6000,
    moonrakerUrl: USER_CFG.moonrakerUrl || null, // null = auto-detect (same-origin first, then :7125)
    storagePrefix: 'k2_cfs_card_',
    materialsJsonUrl: '/cfs-materials.json',
    // Override G-code macros here if you use custom box macros on your K2 Plus:
    macros: Object.assign(
      {
        unload: null,       // null = auto-detect BOX_QUIT_MATERIAL or K2 CR_BOX_* sequence
        load: null,         // null = auto-detect K2 CR_BOX_* sequence (or K1 fallback)
        refreshRfid: null,  // null = BOX_INFO_REFRESH ADDR={addr} NUM=15
        autoRefill: null,   // null = BOX_ENABLE_AUTO_REFILL ENABLE={enable}
        clearError: null,   // null = BOX_ERROR_CLEAR
      },
      USER_CFG.macros || {}
    ),
  };

  // =========================================================================
  // Built-in Creality / Generic CFS Material ID Fallback Table
  // (Supplemented dynamically by box.same_material & /cfs-materials.json)
  // =========================================================================
  const BUILTIN_MATERIALS = {
    '000001': { name: 'PLA', brand: 'Generic', type: 'PLA' },
    '000002': { name: 'PLA-Silk', brand: 'Generic', type: 'PLA-Silk' },
    '000003': { name: 'PETG', brand: 'Generic', type: 'PETG' },
    '000004': { name: 'ABS', brand: 'Generic', type: 'ABS' },
    '000005': { name: 'TPU', brand: 'Generic', type: 'TPU' },
    '000006': { name: 'PLA-CF', brand: 'Generic', type: 'PLA-CF' },
    '000007': { name: 'ASA', brand: 'Generic', type: 'ASA' },
    '000008': { name: 'PA', brand: 'Generic', type: 'PA' },
    '000009': { name: 'PA-CF', brand: 'Generic', type: 'PA-CF' },
    '000010': { name: 'BVOH', brand: 'Generic', type: 'BVOH' },
    '000011': { name: 'PVA', brand: 'Generic', type: 'PVA' },
    '000012': { name: 'HIPS', brand: 'Generic', type: 'HIPS' },
    '000013': { name: 'PET-CF', brand: 'Generic', type: 'PET-CF' },
    '000014': { name: 'PETG-CF', brand: 'Generic', type: 'PETG-CF' },
    '000015': { name: 'PA6-CF', brand: 'Generic', type: 'PA6-CF' },
    '000016': { name: 'PAHT-CF', brand: 'Generic', type: 'PAHT-CF' },
    '000017': { name: 'PPS', brand: 'Generic', type: 'PPS' },
    '000018': { name: 'PPS-CF', brand: 'Generic', type: 'PPS-CF' },
    '000019': { name: 'PP', brand: 'Generic', type: 'PP' },
    '000020': { name: 'PET', brand: 'Generic', type: 'PET' },
    '000021': { name: 'PC', brand: 'Generic', type: 'PC' },
    '000022': { name: 'PA612-CF', brand: 'Generic', type: 'PA612-CF' },
    '000023': { name: 'Support PA', brand: 'Generic', type: 'Support' },
    '000024': { name: 'Support PLA', brand: 'Generic', type: 'Support' },
    '000025': { name: 'PA12-CF', brand: 'Generic', type: 'PA12-CF' },
    '000026': { name: 'TPU 64D', brand: 'Generic', type: 'TPU' },
    // Common Creality RFID material codes
    '01001': { name: 'Hyper PLA', brand: 'Creality', type: 'PLA' },
    '001001': { name: 'Hyper PLA', brand: 'Creality', type: 'PLA' },
    '01002': { name: 'Hyper PLA-CF', brand: 'Creality', type: 'PLA-CF' },
    '001002': { name: 'Hyper PLA-CF', brand: 'Creality', type: 'PLA-CF' },
    '01004': { name: 'Hyper ABS', brand: 'Creality', type: 'ABS' },
    '001004': { name: 'Hyper ABS', brand: 'Creality', type: 'ABS' },
    '02001': { name: 'CR-PLA', brand: 'Creality', type: 'PLA' },
    '002001': { name: 'CR-PLA', brand: 'Creality', type: 'PLA' },
    '03001': { name: 'CR-Silk', brand: 'Creality', type: 'PLA-Silk' },
    '003001': { name: 'CR-Silk', brand: 'Creality', type: 'PLA-Silk' },
    '06002': { name: 'CR-PETG', brand: 'Creality', type: 'PETG' },
    '006002': { name: 'CR-PETG', brand: 'Creality', type: 'PETG' },
    '08001': { name: 'CR-ABS', brand: 'Creality', type: 'ABS' },
    '008001': { name: 'CR-ABS', brand: 'Creality', type: 'ABS' },
    '09001': { name: 'Hyper PETG', brand: 'Creality', type: 'PETG' },
    '009001': { name: 'Hyper PETG', brand: 'Creality', type: 'PETG' },
    '09002': { name: 'Hyper PETG-CF', brand: 'Creality', type: 'PETG-CF' },
    '009002': { name: 'Hyper PETG-CF', brand: 'Creality', type: 'PETG-CF' },
  };

  const SLOT_LETTERS = ['A', 'B', 'C', 'D'];
  const UNIT_KEYS = ['T1', 'T2', 'T3', 'T4'];

  // =========================================================================
  // Persistent UI Preferences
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
    } catch (_) {
      // Ignore private-mode storage errors
    }
  }

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    apiBase: null,         // '' (same origin) or 'http://host:7125'
    box: null,             // Latest `status.box` object
    printState: 'standby', // 'standby' | 'printing' | 'paused' | 'complete' | 'cancelled' | 'error'
    extruderTemp: null,
    extruderTarget: null,
    eventTime: null,
    lastUpdated: null,
    wsConnected: false,
    loading: true,
    error: null,
    busyAction: null,      // String label while a G-code macro is executing
    toast: null,           // { type: 'info'|'success'|'error'|'warn', text, until }
    pendingConfirm: null,  // { id, label, detail, gcode, timer }
    gcodeHelp: null,       // Object map of available Klipper commands from /printer/gcode/help
    materialDb: Object.assign({}, BUILTIN_MATERIALS),
    collapsed: readPref('collapsed', false),
    placement: readPref('placement', 'left'), // 'left' | 'right' | 'top'
    showDetails: readPref('showDetails', false),
    showMacroHelp: false,
  };

  let cardEl = null;
  let ws = null;
  let wsRetryMs = CONFIG.wsReconnectBaseMs;
  let wsReconnectTimer = null;
  let wsRpcId = 100;
  let pollTimer = null;
  let toastTimer = null;
  let mountDebounceTimer = null;
  let lastThemeDark = null;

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

  /**
   * Parse Creality CFS color_value string (e.g. "0000000", "0ffffff", "ffffff", "#ff00aa", "-1").
   * Returns "#RRGGBB" or null if empty/invalid.
   */
  function parseColorHex(raw) {
    if (isNoneVal(raw)) return null;
    let s = String(raw).trim().replace(/^#/, '');
    // Creality encodes color as 7 chars: 1 flag char (usually '0') + 6 hex RGB chars
    if (s.length === 7 && /^[0-9a-fA-F]{7}$/.test(s)) {
      s = s.slice(1);
    }
    if (/^[0-9a-fA-F]{6}$/.test(s)) {
      return '#' + s.toLowerCase();
    }
    return null;
  }

  /**
   * Relative luminance (0..1) for contrast-aware borders & text on filament swatches.
   */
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

  function resolveMaterial(slotId, matCode, sameLookup) {
    if (isNoneVal(matCode)) return null;
    const codeStr = String(matCode).trim();
    const dbEntry =
      state.materialDb[codeStr] ||
      state.materialDb[codeStr.replace(/^0+/, '')] ||
      state.materialDb[codeStr.padStart(6, '0')] ||
      null;

    // Prefer printer's live `same_material` label for type, enriched with DB name/brand when available
    const liveType = sameLookup.bySlot[slotId] || sameLookup.byCode[codeStr] || null;
    if (dbEntry) {
      return {
        label: dbEntry.name || liveType || codeStr,
        type: liveType || dbEntry.type || dbEntry.name,
        brand: dbEntry.brand || null,
        code: codeStr,
      };
    }
    if (liveType) {
      return { label: liveType, type: liveType, brand: null, code: codeStr };
    }
    return { label: 'ID ' + codeStr, type: 'Unknown', brand: null, code: codeStr };
  }

  function parseUnit(unitKey, unitData, sameLookup) {
    const unitNum = Number(unitKey.replace('T', ''));
    const connected = !!(unitData && String(unitData.state).toLowerCase() === 'connect');
    const activeLetter = !isNoneVal(unitData && unitData.filament)
      ? String(unitData.filament).trim().toUpperCase()
      : null;

    const slots = SLOT_LETTERS.map(function (letter, idx) {
      const slotId = unitKey + letter;
      const rawColor = unitData && Array.isArray(unitData.color_value) ? unitData.color_value[idx] : '-1';
      const rawMat = unitData && Array.isArray(unitData.material_type) ? unitData.material_type[idx] : '-1';
      const rawVendor = unitData && Array.isArray(unitData.vender) ? unitData.vender[idx] : 'none';
      const rawRemain = unitData && Array.isArray(unitData.remain_len) ? unitData.remain_len[idx] : '-1';

      const colorHex = parseColorHex(rawColor);
      const material = resolveMaterial(slotId, rawMat, sameLookup);
      const vendorClean = isNoneVal(rawVendor) || String(rawVendor).toLowerCase() === 'none'
        ? null
        : String(rawVendor).trim();
      const isRfid = !!(vendorClean && vendorClean.toLowerCase() !== 'unknown');
      const occupied = !!(colorHex || material || vendorClean);
      const active = connected && activeLetter === letter;

      let remainPct = null;
      const remainNum = Number(rawRemain);
      if (occupied && Number.isFinite(remainNum) && remainNum > 0) {
        // Creality firmware reports remaining % (0..100) for RFID spools (0 when manual/unknown)
        remainPct = Math.max(0, Math.min(100, Math.round(remainNum)));
      }

      return {
        id: slotId,
        unitNum: unitNum,
        letter: letter,
        index: idx,
        occupied: occupied,
        active: active,
        colorHex: colorHex,
        rawColor: rawColor,
        material: material,
        vendor: vendorClean,
        isRfid: isRfid,
        remainPct: remainPct,
      };
    });

    return {
      key: unitKey,
      unitNum: unitNum,
      connected: connected,
      type: !isNoneVal(unitData && unitData.type) ? String(unitData.type) : 'CFS',
      activeLetter: activeLetter,
      activeSlotId: activeLetter ? unitKey + activeLetter : null,
      temp: !isNoneVal(unitData && unitData.temperature) ? String(unitData.temperature) : null,
      humidity: !isNoneVal(unitData && unitData.dry_and_humidity) ? String(unitData.dry_and_humidity) : null,
      version: !isNoneVal(unitData && unitData.version) ? String(unitData.version) : null,
      sn: !isNoneVal(unitData && unitData.sn) ? String(unitData.sn) : null,
      mode: !isNoneVal(unitData && unitData.mode) ? String(unitData.mode) : null,
      measuringWheel:
        unitData && typeof unitData.measuring_wheel === 'number' && Number.isFinite(unitData.measuring_wheel)
          ? unitData.measuring_wheel
          : null,
      slots: slots,
    };
  }

  function getActiveRemaps(box) {
    const map = box && box.map && typeof box.map === 'object' ? box.map : {};
    const remaps = [];
    const keys = Object.keys(map).sort();
    for (let i = 0; i < keys.length; i++) {
      const from = keys[i];
      const to = String(map[from] || '');
      if (to && from !== to) {
        remaps.push({ from: from, to: to });
      }
    }
    return remaps;
  }

  function isPrintingOrPaused() {
    const st = String(state.printState || '').toLowerCase();
    return st === 'printing' || st === 'paused';
  }

  function hasCommand(cmdName) {
    if (!state.gcodeHelp) return null; // unknown yet
    return Object.prototype.hasOwnProperty.call(state.gcodeHelp, cmdName.toUpperCase());
  }

  function getActiveLoadedSlot(units) {
    for (let i = 0; i < units.length; i++) {
      if (units[i].connected && units[i].activeSlotId) {
        return units[i].activeSlotId;
      }
    }
    return null;
  }

  // =========================================================================
  // K2 Plus G-code Command Builders
  // =========================================================================
  function buildUnloadGcode() {
    if (CONFIG.macros.unload) return CONFIG.macros.unload;
    if (hasCommand('BOX_QUIT_MATERIAL')) {
      return 'BOX_QUIT_MATERIAL';
    }
    if (hasCommand('CR_BOX_CUT') && hasCommand('CR_BOX_RETRUDE')) {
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
    // Safe default for stock K2 Plus firmware
    return 'BOX_QUIT_MATERIAL';
  }

  function buildLoadGcode(slotId, currentlyLoadedSlot) {
    if (CONFIG.macros.load) {
      return CONFIG.macros.load.replace(/\{slot\}/g, slotId);
    }
    const lines = [];
    // If another slot is already loaded, cut & retract it first
    if (currentlyLoadedSlot && currentlyLoadedSlot !== slotId) {
      if (hasCommand('BOX_QUIT_MATERIAL')) {
        lines.push('BOX_QUIT_MATERIAL');
      } else if (hasCommand('CR_BOX_CUT') && hasCommand('CR_BOX_RETRUDE')) {
        lines.push('BOX_GO_TO_EXTRUDE_POS');
        lines.push('CR_BOX_PRE_OPT');
        lines.push('CR_BOX_CUT');
        lines.push('CR_BOX_RETRUDE');
      }
    }

    // Prefer K2 Plus CR_BOX_* sequence when available, otherwise K1/generic BOX_LOAD_MATERIAL_WITH_MATERIAL
    if (hasCommand('CR_BOX_EXTRUDE') !== false) {
      lines.push('SAVE_GCODE_STATE NAME=cfs_ui_load');
      lines.push('BOX_GO_TO_EXTRUDE_POS');
      lines.push('CR_BOX_PRE_OPT');
      lines.push('CR_BOX_EXTRUDE TNN=' + slotId);
      lines.push('CR_BOX_WASTE');
      lines.push('CR_BOX_FLUSH TNN=' + slotId);
      lines.push('CR_BOX_END_OPT');
      lines.push('BOX_MOVE_TO_SAFE_POS');
      lines.push('RESTORE_GCODE_STATE NAME=cfs_ui_load');
    } else if (hasCommand('BOX_LOAD_MATERIAL_WITH_MATERIAL')) {
      lines.push('BOX_LOAD_MATERIAL_WITH_MATERIAL TNN=' + slotId);
    } else {
      lines.push('BOX_EXTRUDE_MATERIAL TNN=' + slotId);
    }
    return lines.join('\n');
  }

  function buildRefreshRfidGcode(unitNum) {
    if (CONFIG.macros.refreshRfid) {
      return CONFIG.macros.refreshRfid.replace(/\{addr\}/g, String(unitNum));
    }
    return 'BOX_INFO_REFRESH ADDR=' + unitNum + ' NUM=15';
  }

  function buildAutoRefillGcode(nextEnable) {
    const val = nextEnable ? 1 : 0;
    if (CONFIG.macros.autoRefill) {
      return CONFIG.macros.autoRefill.replace(/\{enable\}/g, String(val));
    }
    return 'BOX_ENABLE_AUTO_REFILL ENABLE=' + val;
  }

  function buildClearErrorGcode() {
    return CONFIG.macros.clearError || 'BOX_ERROR_CLEAR';
  }

  // =========================================================================
  // Moonraker Communication (Mock-compatible + Same-Origin / :7125 fallback)
  // =========================================================================
  function getMockBridge() {
    return window.__K2_CFS_MOCK__ || null;
  }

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
        const res = await fetch(base + '/printer/objects/query?box&print_stats&extruder', {
          method: 'GET',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.result && data.result.status) {
            state.apiBase = base;
            applyStatusPayload(data.result);
            return base;
          }
        }
      } catch (_) {
        // Try next candidate
      }
    }
    state.apiBase = '';
    return '';
  }

  async function loadOptionalMaterialsJson() {
    if (getMockBridge()) return;
    try {
      const res = await fetch(CONFIG.materialsJsonUrl, { cache: 'no-store' });
      if (!res.ok) return;
      const db = await res.json();
      if (db && typeof db === 'object') {
        state.materialDb = Object.assign({}, BUILTIN_MATERIALS, db);
        render();
      }
    } catch (_) {
      // Optional file — built-in table + live box.same_material still work
    }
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
        Object.keys(data.result).forEach(function (k) {
          upper[k.toUpperCase()] = data.result[k];
        });
        state.gcodeHelp = upper;
      }
    } catch (_) {
      // Non-fatal
    }
  }

  function applyStatusPayload(payload) {
    if (!payload) return;
    const status = payload.status || payload;
    if (payload.eventtime != null) state.eventTime = payload.eventtime;

    if (status.box && typeof status.box === 'object') {
      state.box = deepMergeBox(state.box, status.box);
      state.lastUpdated = Date.now();
      state.error = null;
      state.loading = false;
    } else if (state.box === null) {
      state.loading = false;
    }

    if (status.print_stats && typeof status.print_stats.state === 'string') {
      state.printState = status.print_stats.state;
    }
    if (status.extruder) {
      if (typeof status.extruder.temperature === 'number') {
        state.extruderTemp = status.extruder.temperature;
      }
      if (typeof status.extruder.target === 'number') {
        state.extruderTarget = status.extruder.target;
      }
    }
    render();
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

  async function pollOnce() {
    const mock = getMockBridge();
    if (mock && typeof mock.queryBox === 'function') {
      try {
        const res = await mock.queryBox();
        if (res && res.result) applyStatusPayload(res.result);
      } catch (e) {
        state.error = e.message || 'Mock query failed';
        state.loading = false;
        render();
      }
      return;
    }

    try {
      const base = state.apiBase != null ? state.apiBase : '';
      const res = await fetch(base + '/printer/objects/query?box&print_stats&extruder', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.result) {
        applyStatusPayload(data.result);
      }
    } catch (err) {
      state.error = 'Unable to query Moonraker: ' + (err && err.message ? err.message : String(err));
      state.loading = false;
      render();
    }
  }

  async function sendGcode(script, label) {
    if (state.busyAction) return;
    if (isPrintingOrPaused()) {
      showToast('warn', 'CFS motion controls are locked while printing or paused.');
      return;
    }

    state.busyAction = label || 'Running command...';
    clearPendingConfirm();
    render();

    const mock = getMockBridge();
    if (mock && typeof mock.runGcode === 'function') {
      try {
        await mock.runGcode(script, label);
        showToast('success', label + ' sent');
        await pollOnce();
      } catch (e) {
        showToast('error', (e && e.message) || 'Command failed');
      } finally {
        state.busyAction = null;
        render();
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
        const msg =
          (data && data.error && (data.error.message || JSON.stringify(data.error))) ||
          'HTTP ' + res.status;
        throw new Error(msg);
      }
      showToast('success', label + ' completed');
      setTimeout(pollOnce, 600);
    } catch (err) {
      showToast('error', label + ' failed: ' + (err && err.message ? err.message : String(err)));
    } finally {
      state.busyAction = null;
      render();
    }
  }

  function connectWebSocket() {
    if (getMockBridge()) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

    let wsUrl;
    if (state.apiBase) {
      wsUrl = state.apiBase.replace(/^http/, 'ws') + '/websocket';
    } else {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrl = proto + '//' + window.location.host + '/websocket';
    }

    try {
      ws = new WebSocket(wsUrl);
    } catch (_) {
      return;
    }

    ws.onopen = function () {
      state.wsConnected = true;
      wsRetryMs = CONFIG.wsReconnectBaseMs;
      const id = ++wsRpcId;
      ws.send(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'printer.objects.subscribe',
          params: {
            objects: {
              box: null,
              print_stats: ['state'],
              extruder: ['temperature', 'target'],
            },
          },
          id: id,
        })
      );
      render();
    };

    ws.onmessage = function (ev) {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.method === 'notify_status_update' && Array.isArray(msg.params) && msg.params[0]) {
          applyStatusPayload({ status: msg.params[0], eventtime: msg.params[1] });
        } else if (msg.result && msg.result.status) {
          applyStatusPayload(msg.result);
        }
      } catch (_) {
        // Ignore malformed frame
      }
    };

    ws.onclose = function () {
      state.wsConnected = false;
      ws = null;
      render();
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = setTimeout(function () {
        if (document.visibilityState !== 'hidden') {
          connectWebSocket();
        }
      }, wsRetryMs);
      wsRetryMs = Math.min(wsRetryMs * 1.6, CONFIG.wsReconnectMaxMs);
    };

    ws.onerror = function () {
      // Handled by onclose
    };
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      // When WebSocket is healthy, poll less frequently just as a safety net (15s vs 4s)
      if (state.wsConnected && state.lastUpdated && Date.now() - state.lastUpdated < 15000) return;
      pollOnce();
    }, CONFIG.pollIntervalMs);
  }

  // =========================================================================
  // Toast & Inline Confirmation
  // =========================================================================
  function showToast(type, text) {
    clearTimeout(toastTimer);
    state.toast = { type: type, text: text };
    render();
    toastTimer = setTimeout(function () {
      state.toast = null;
      render();
    }, 4500);
  }

  function requestConfirm(id, label, detail, gcode) {
    clearPendingConfirm();
    const timer = setTimeout(function () {
      state.pendingConfirm = null;
      render();
    }, CONFIG.confirmTimeoutMs);
    state.pendingConfirm = { id: id, label: label, detail: detail, gcode: gcode, timer: timer };
    render();
  }

  function clearPendingConfirm() {
    if (state.pendingConfirm && state.pendingConfirm.timer) {
      clearTimeout(state.pendingConfirm.timer);
    }
    state.pendingConfirm = null;
  }

  // =========================================================================
  // Scoped Styles (Fluidd / Vuetify 2 Dark & Light Theme Aware)
  // =========================================================================
  function injectStyles() {
    if (document.getElementById('k2-cfs-card-styles')) return;
    const style = document.createElement('style');
    style.id = 'k2-cfs-card-styles';
    style.textContent = `
      #k2-cfs-card {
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
        background: var(--cfs-bg);
        color: var(--cfs-text);
        border-radius: 4px;
        box-shadow: var(--cfs-shadow);
        margin-bottom: 16px;
        overflow: hidden;
        box-sizing: border-box;
        font-size: 13px;
        line-height: 1.4;
      }
      #k2-cfs-card.cfs-light {
        --cfs-bg: #ffffff;
        --cfs-bg-elev: #f5f5f5;
        --cfs-bg-slot: #fafafa;
        --cfs-bg-empty: rgba(0, 0, 0, 0.02);
        --cfs-border: rgba(0, 0, 0, 0.12);
        --cfs-border-strong: rgba(0, 0, 0, 0.24);
        --cfs-text: rgba(0, 0, 0, 0.87);
        --cfs-text-muted: rgba(0, 0, 0, 0.60);
        --cfs-text-dim: rgba(0, 0, 0, 0.38);
      }
      #k2-cfs-card *, #k2-cfs-card *::before, #k2-cfs-card *::after {
        box-sizing: border-box;
      }

      /* Header (matches Fluidd collapsable-card toolbar) */
      .cfs-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--cfs-border);
        min-height: 48px;
      }
      #k2-cfs-card.cfs-collapsed .cfs-header {
        border-bottom: none;
      }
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
        letter-spacing: 0.01em;
        white-space: nowrap;
      }
      .cfs-status-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex-shrink: 0;
      }
      .cfs-dot-ok { background: var(--cfs-ok); box-shadow: 0 0 6px rgba(76,175,80,0.65); }
      .cfs-dot-warn { background: var(--cfs-warn); }
      .cfs-dot-err { background: var(--cfs-err); }
      .cfs-header-actions {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
      }
      .cfs-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--cfs-text-muted);
        cursor: pointer;
        padding: 0;
        transition: background 0.15s, color 0.15s;
      }
      .cfs-icon-btn:hover:not(:disabled) {
        background: rgba(128, 128, 128, 0.18);
        color: var(--cfs-text);
      }
      .cfs-icon-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
      }
      .cfs-icon-btn svg {
        width: 17px;
        height: 17px;
        fill: currentColor;
      }

      /* Body */
      .cfs-body {
        padding: 12px 14px 14px;
      }
      #k2-cfs-card.cfs-collapsed .cfs-body {
        display: none;
      }

      /* Top summary strip */
      .cfs-summary-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 12px;
      }
      .cfs-chips {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      .cfs-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 8px;
        border-radius: 12px;
        font-size: 11px;
        font-weight: 500;
        background: var(--cfs-bg-elev);
        border: 1px solid var(--cfs-border);
        color: var(--cfs-text-muted);
      }
      .cfs-chip-ok { color: var(--cfs-ok); border-color: rgba(76, 175, 80, 0.35); }
      .cfs-chip-warn { color: var(--cfs-warn); border-color: rgba(251, 140, 0, 0.4); }
      .cfs-chip-err { color: var(--cfs-err); border-color: rgba(255, 82, 82, 0.45); }
      .cfs-chip-btn {
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s;
      }
      .cfs-chip-btn:hover:not(:disabled) {
        border-color: var(--cfs-accent);
        color: var(--cfs-text);
      }
      .cfs-chip-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }

      /* Banners (toast, runout, confirm, busy) */
      .cfs-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 8px 10px;
        border-radius: 4px;
        margin-bottom: 10px;
        font-size: 12px;
        border: 1px solid var(--cfs-border);
        background: var(--cfs-bg-elev);
      }
      .cfs-banner-info { border-color: rgba(33, 150, 243, 0.5); background: rgba(33, 150, 243, 0.10); }
      .cfs-banner-success { border-color: rgba(76, 175, 80, 0.5); background: rgba(76, 175, 80, 0.10); color: var(--cfs-ok); }
      .cfs-banner-warn { border-color: rgba(251, 140, 0, 0.5); background: rgba(251, 140, 0, 0.12); color: var(--cfs-warn); }
      .cfs-banner-error { border-color: rgba(255, 82, 82, 0.5); background: rgba(255, 82, 82, 0.12); color: var(--cfs-err); }
      .cfs-banner-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      /* Buttons */
      .cfs-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 4px;
        border: 1px solid var(--cfs-border-strong);
        background: var(--cfs-bg-elev);
        color: var(--cfs-text);
        font-size: 11px;
        font-weight: 500;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        cursor: pointer;
        transition: background 0.15s, border-color 0.15s, opacity 0.15s;
        white-space: nowrap;
      }
      .cfs-btn:hover:not(:disabled) {
        border-color: var(--cfs-accent);
        background: rgba(33, 150, 243, 0.14);
      }
      .cfs-btn:disabled {
        opacity: 0.42;
        cursor: not-allowed;
      }
      .cfs-btn-primary {
        background: var(--cfs-accent);
        border-color: var(--cfs-accent);
        color: #fff;
      }
      .cfs-btn-primary:hover:not(:disabled) {
        filter: brightness(1.1);
        background: var(--cfs-accent);
      }
      .cfs-btn-danger {
        border-color: rgba(255, 82, 82, 0.55);
        color: var(--cfs-err);
      }
      .cfs-btn-danger:hover:not(:disabled) {
        background: rgba(255, 82, 82, 0.16);
        border-color: var(--cfs-err);
      }
      .cfs-btn-sm {
        padding: 3px 7px;
        font-size: 10.5px;
      }

      /* Unit Block */
      .cfs-unit {
        border: 1px solid var(--cfs-border);
        border-radius: 6px;
        padding: 10px;
        background: rgba(128, 128, 128, 0.03);
      }
      .cfs-unit + .cfs-unit {
        margin-top: 10px;
      }
      .cfs-unit-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 10px;
      }
      .cfs-unit-title {
        display: flex;
        align-items: center;
        gap: 7px;
        font-weight: 600;
        font-size: 13px;
      }
      .cfs-unit-env {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        color: var(--cfs-text-muted);
      }
      .cfs-env-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 7px;
        border-radius: 4px;
        background: var(--cfs-bg-elev);
        font-variant-numeric: tabular-nums;
      }
      .cfs-rh-good { color: var(--cfs-ok); }
      .cfs-rh-warn { color: var(--cfs-warn); }
      .cfs-rh-bad { color: var(--cfs-err); }

      /* 4-Slot Grid */
      .cfs-slots-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
      }
      @media (max-width: 600px) {
        .cfs-slots-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }

      /* Individual Spool Slot */
      .cfs-slot {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        padding: 9px 7px 8px;
        border-radius: 6px;
        border: 1px solid var(--cfs-border);
        background: var(--cfs-bg-slot);
        transition: border-color 0.15s, box-shadow 0.15s, transform 0.12s;
        min-width: 0;
      }
      .cfs-slot.cfs-slot-empty {
        background: var(--cfs-bg-empty);
        border-style: dashed;
        opacity: 0.72;
      }
      .cfs-slot.cfs-slot-active {
        border-color: var(--cfs-accent);
        box-shadow: 0 0 0 1px var(--cfs-accent), 0 0 12px rgba(33, 150, 243, 0.22);
      }
      .cfs-slot-top {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        margin-bottom: 7px;
      }
      .cfs-slot-id {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.04em;
        color: var(--cfs-text-muted);
      }
      .cfs-slot-active .cfs-slot-id {
        color: var(--cfs-accent);
      }
      .cfs-badge {
        font-size: 9.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        padding: 1px 5px;
        border-radius: 3px;
        line-height: 1.4;
      }
      .cfs-badge-loaded {
        background: var(--cfs-accent);
        color: #fff;
      }
      .cfs-badge-rfid {
        background: rgba(76, 175, 80, 0.16);
        color: var(--cfs-ok);
      }
      .cfs-badge-manual {
        background: rgba(128, 128, 128, 0.18);
        color: var(--cfs-text-muted);
      }

      /* Filament Spool Visual */
      .cfs-spool-wrap {
        position: relative;
        width: 40px;
        height: 40px;
        margin: 2px 0 7px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .cfs-spool {
        width: 38px;
        height: 38px;
        border-radius: 50%;
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.35), 0 1px 3px rgba(0, 0, 0, 0.35);
      }
      .cfs-spool-empty {
        background: transparent;
        border: 2px dashed var(--cfs-border-strong);
        box-shadow: none;
      }
      .cfs-spool-hub {
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: var(--cfs-bg-slot);
        border: 1.5px solid rgba(128, 128, 128, 0.45);
      }

      .cfs-slot-mat {
        font-size: 12.5px;
        font-weight: 600;
        color: var(--cfs-text);
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cfs-slot-sub {
        font-size: 10.5px;
        color: var(--cfs-text-muted);
        margin-top: 2px;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-height: 15px;
      }

      /* Remaining bar (shown only when RFID reports > 0) */
      .cfs-remain-bar {
        width: 100%;
        height: 4px;
        border-radius: 2px;
        background: var(--cfs-border);
        margin-top: 6px;
        overflow: hidden;
      }
      .cfs-remain-fill {
        height: 100%;
        border-radius: 2px;
        background: var(--cfs-accent);
      }

      .cfs-slot-action {
        width: 100%;
        margin-top: 8px;
      }
      .cfs-slot-action .cfs-btn {
        width: 100%;
      }

      /* Tool Remaps & Details Footer */
      .cfs-remaps {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-top: 10px;
        padding: 7px 10px;
        border-radius: 4px;
        background: var(--cfs-bg-elev);
        border: 1px solid var(--cfs-border);
        font-size: 11.5px;
      }
      .cfs-remap-tag {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 7px;
        border-radius: 4px;
        background: rgba(33, 150, 243, 0.14);
        border: 1px solid rgba(33, 150, 243, 0.35);
        font-weight: 600;
        font-size: 11px;
        color: var(--cfs-text);
      }

      .cfs-footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 10px;
        padding-top: 9px;
        border-top: 1px solid var(--cfs-border);
      }
      .cfs-footer-left, .cfs-footer-right {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      .cfs-meta-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
        gap: 6px;
        margin-top: 10px;
        padding: 8px 10px;
        border-radius: 4px;
        background: var(--cfs-bg-slot);
        border: 1px solid var(--cfs-border);
        font-size: 11px;
        color: var(--cfs-text-muted);
      }
      .cfs-meta-grid strong {
        color: var(--cfs-text);
        font-weight: 500;
      }
      .cfs-code-preview {
        font-family: "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        background: rgba(0, 0, 0, 0.28);
        padding: 4px 6px;
        border-radius: 3px;
        white-space: pre-wrap;
        word-break: break-all;
        margin-top: 4px;
        color: var(--cfs-text-muted);
      }
      #k2-cfs-card.cfs-light .cfs-code-preview {
        background: rgba(0, 0, 0, 0.06);
      }
      .cfs-empty-state {
        text-align: center;
        padding: 18px 10px;
        color: var(--cfs-text-muted);
      }
      .cfs-spin {
        animation: cfs-rotate 1s linear infinite;
      }
      @keyframes cfs-rotate {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
    `;
    document.head.appendChild(style);
  }

  // =========================================================================
  // Icons (inline Material Design SVGs matching Fluidd's MDI icons)
  // =========================================================================
  const ICONS = {
    cfs: '<svg viewBox="0 0 24 24"><path d="M4,3H20A2,2 0 0,1 22,5V19A2,2 0 0,1 20,21H4A2,2 0 0,1 2,19V5A2,2 0 0,1 4,3M4,5V19H7V5H4M9,5V19H11V5H9M13,5V19H15V5H13M17,5V19H20V5H17Z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M17.65,6.35C16.2,4.9 14.21,4 12,4A8,8 0 0,0 4,12A8,8 0 0,0 12,20C15.73,20 18.84,17.45 19.73,14H17.65C16.83,16.33 14.61,18 12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6C13.66,6 15.14,6.69 16.22,7.78L13,11H20V4L17.65,6.35Z"/></svg>',
    layout: '<svg viewBox="0 0 24 24"><path d="M3,3H11V13H3V3M13,3H21V9H13V3M13,11H21V21H13V11M3,15H11V21H3V15Z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><path d="M11,9H13V7H11M12,20C7.59,20 4,16.41 4,12C4,7.59 7.59,4 12,4C16.41,4 20,7.59 20,12C20,16.41 16.41,20 12,20M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M11,17H13V11H11V17Z"/></svg>',
    chevronUp: '<svg viewBox="0 0 24 24"><path d="M7.41,15.41L12,10.83L16.59,15.41L18,14L12,8L6,14L7.41,15.41Z"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24"><path d="M7.41,8.58L12,13.17L16.59,8.58L18,10L12,16L6,10L7.41,8.58Z"/></svg>',
  };

  // =========================================================================
  // Rendering
  // =========================================================================
  function syncThemeWithFluidd() {
    if (!cardEl) return;
    const app = document.querySelector('.v-application') || document.body;
    const isLight = app && app.classList.contains('theme--light');
    const isDark = !isLight;
    cardEl.classList.toggle('cfs-light', isLight);
    cardEl.classList.toggle('cfs-collapsed', !!state.collapsed);

    // Sample actual Fluidd card surface color when available for seamless theme matching
    if (lastThemeDark !== isDark) {
      lastThemeDark = isDark;
      const sample = document.querySelector('.collapsable-card.v-card, .v-main .v-card');
      if (sample && sample !== cardEl) {
        const bg = window.getComputedStyle(sample).backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
          cardEl.style.setProperty('--cfs-bg', bg);
        }
      }
    }
  }

  function render() {
    if (!cardEl) return;
    syncThemeWithFluidd();

    const box = state.box;
    const boxConnected = !!(box && String(box.state).toLowerCase() === 'connect');
    const sameLookup = buildSameMaterialLookup(box);
    const allUnits = UNIT_KEYS.map(function (k) {
      return parseUnit(k, box ? box[k] : null, sameLookup);
    });
    const connectedUnits = allUnits.filter(function (u) {
      return u.connected;
    });
    const activeSlotId = getActiveLoadedSlot(connectedUnits);
    const remaps = getActiveRemaps(box);
    const locked = isPrintingOrPaused() || !!state.busyAction;
    const autoRefillOn = !!(box && Number(box.auto_refill) === 1);
    const cfsEnabled = !!(box && Number(box.enable) === 1);
    const filamentUseup = !!(box && Number(box.filament_useup) === 1);

    const dotClass = state.error
      ? 'cfs-dot-err'
      : boxConnected && connectedUnits.length > 0
      ? 'cfs-dot-ok'
      : 'cfs-dot-warn';

    const placementTitle =
      state.placement === 'left'
        ? 'Position: Left column (click to move Right)'
        : state.placement === 'right'
        ? 'Position: Right column (click to move Top full-width)'
        : 'Position: Top full-width (click to move Left)';

    let html = '';

    // --- Header ---
    html += '<div class="cfs-header">';
    html += '  <div class="cfs-title-group" data-action="toggle-collapse" title="Click to expand/collapse">';
    html += '    <span class="cfs-icon-btn" style="pointer-events:none;color:var(--cfs-text-muted)">' + ICONS.cfs + '</span>';
    html += '    <span class="cfs-title">CFS Filament System</span>';
    html += '    <span class="cfs-status-dot ' + dotClass + '" title="' + esc(boxConnected ? 'CFS Connected' : 'CFS Disconnected') + '"></span>';
    if (activeSlotId) {
      html += '    <span class="cfs-chip cfs-chip-ok" style="padding:1px 7px;">Active: ' + esc(activeSlotId) + '</span>';
    }
    html += '  </div>';
    html += '  <div class="cfs-header-actions">';
    html += '    <button class="cfs-icon-btn" data-action="poll-now" title="Refresh status from Moonraker">' + ICONS.refresh + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="cycle-placement" title="' + esc(placementTitle) + '">' + ICONS.layout + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="toggle-details" title="Toggle technical details">' + ICONS.info + '</button>';
    html += '    <button class="cfs-icon-btn" data-action="toggle-collapse" title="' + (state.collapsed ? 'Expand' : 'Collapse') + '">' + (state.collapsed ? ICONS.chevronDown : ICONS.chevronUp) + '</button>';
    html += '  </div>';
    html += '</div>';

    // --- Body ---
    html += '<div class="cfs-body">';

    // Runout warning banner
    if (filamentUseup) {
      html += '<div class="cfs-banner cfs-banner-error">';
      html += '  <span><strong>Filament Runout Detected</strong> — Check active CFS spool.</span>';
      html += '</div>';
    }

    // Busy indicator
    if (state.busyAction) {
      html += '<div class="cfs-banner cfs-banner-info">';
      html += '  <span>&#9881; ' + esc(state.busyAction) + ' — waiting for Klipper...</span>';
      html += '</div>';
    }

    // Toast notification
    if (state.toast) {
      html += '<div class="cfs-banner cfs-banner-' + esc(state.toast.type) + '">';
      html += '  <span>' + esc(state.toast.text) + '</span>';
      html += '  <button class="cfs-btn cfs-btn-sm" data-action="dismiss-toast">Dismiss</button>';
      html += '</div>';
    }

    // Inline confirmation bar (zero accidental motor moves)
    if (state.pendingConfirm) {
      html += '<div class="cfs-banner cfs-banner-warn">';
      html += '  <div style="min-width:0;flex:1;">';
      html += '    <div><strong>' + esc(state.pendingConfirm.label) + '</strong></div>';
      if (state.pendingConfirm.detail) {
        html += '    <div style="font-size:11px;opacity:0.9;margin-top:2px;">' + esc(state.pendingConfirm.detail) + '</div>';
      }
      html += '  </div>';
      html += '  <div class="cfs-banner-actions">';
      html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-primary" data-action="confirm-yes">Confirm</button>';
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="confirm-no">Cancel</button>';
      html += '  </div>';
      html += '</div>';
    }

    // Loading / Error / Empty states
    if (state.loading && !box) {
      html += '<div class="cfs-empty-state">Connecting to Moonraker &amp; querying CFS <code>box</code> status...</div>';
    } else if (state.error && !box) {
      html += '<div class="cfs-empty-state">';
      html += '  <div style="color:var(--cfs-err);margin-bottom:8px;">' + esc(state.error) + '</div>';
      html += '  <button class="cfs-btn" data-action="poll-now">Retry</button>';
      html += '</div>';
    } else if (!box) {
      html += '<div class="cfs-empty-state">No Klipper <code>box</code> object detected on this printer.</div>';
    } else {
      // Summary strip
      html += '<div class="cfs-summary-bar">';
      html += '  <div class="cfs-chips">';
      html += '    <span class="cfs-chip ' + (boxConnected ? 'cfs-chip-ok' : 'cfs-chip-err') + '">';
      html += esc(boxConnected ? connectedUnits.length + ' CFS Connected' : 'CFS Disconnected');
      html += '    </span>';
      html += '    <span class="cfs-chip ' + (cfsEnabled ? '' : 'cfs-chip-warn') + '">';
      html += 'CFS ' + (cfsEnabled ? 'Enabled' : 'Disabled');
      html += '    </span>';
      html += '    <button class="cfs-chip cfs-chip-btn ' + (autoRefillOn ? 'cfs-chip-ok' : '') + '" data-action="toggle-refill" ' + (locked ? 'disabled' : '') + ' title="Toggle CFS Auto-Refill (Endless Spool)">';
      html += 'Auto-Refill: ' + (autoRefillOn ? 'ON' : 'OFF');
      html += '    </button>';
      if (isPrintingOrPaused()) {
        html += '    <span class="cfs-chip cfs-chip-warn">Controls locked (' + esc(state.printState) + ')</span>';
      }
      html += '  </div>';
      html += '  <div class="cfs-chips">';
      if (activeSlotId) {
        html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="unload" ' + (locked ? 'disabled' : '') + ' title="Cut & retract active filament (' + esc(activeSlotId) + ')">Unload ' + esc(activeSlotId) + '</button>';
      }
      html += '    <button class="cfs-btn cfs-btn-sm" data-action="clear-error" ' + (locked ? 'disabled' : '') + ' title="Run BOX_ERROR_CLEAR">Clear Error</button>';
      html += '  </div>';
      html += '</div>';

      // Connected CFS Units
      if (connectedUnits.length === 0) {
        html += '<div class="cfs-empty-state">CFS box object found, but no CFS units (T1–T4) report connected.</div>';
      } else {
        for (let u = 0; u < connectedUnits.length; u++) {
          html += renderUnit(connectedUnits[u], locked);
        }
      }

      // Active Tool Remaps (only non-identity mappings, e.g. T2A -> T1B)
      if (remaps.length > 0) {
        html += '<div class="cfs-remaps">';
        html += '  <span style="color:var(--cfs-text-muted);font-weight:500;">Tool Remaps:</span>';
        for (let r = 0; r < remaps.length; r++) {
          html += '  <span class="cfs-remap-tag">' + esc(remaps[r].from) + ' &#8594; ' + esc(remaps[r].to) + '</span>';
        }
        html += '</div>';
      }

      // Expandable technical details
      if (state.showDetails) {
        html += '<div class="cfs-meta-grid">';
        for (let u = 0; u < connectedUnits.length; u++) {
          const unit = connectedUnits[u];
          html += '<div><strong>' + esc(unit.key) + ' Firmware:</strong> ' + esc(unit.version || '—') + '</div>';
          html += '<div><strong>' + esc(unit.key) + ' Serial:</strong> ' + esc(unit.sn || '—') + '</div>';
          html += '<div><strong>' + esc(unit.key) + ' Mode:</strong> ' + esc(unit.mode || '—') + '</div>';
          html += '<div><strong>Wheel:</strong> ' + (unit.measuringWheel != null ? esc(unit.measuringWheel.toFixed(1) + ' mm') : '—') + '</div>';
        }
        html += '<div><strong>Link:</strong> ' + (state.wsConnected ? 'WebSocket Live' : 'HTTP Poll') + '</div>';
        html += '<div><strong>Print State:</strong> ' + esc(state.printState || '—') + '</div>';
        if (state.extruderTemp != null) {
          html += '<div><strong>Nozzle:</strong> ' + esc(state.extruderTemp.toFixed(1)) + '&deg;C / ' + esc((state.extruderTarget || 0).toFixed(0)) + '&deg;C</div>';
        }
        html += '<div><strong>Updated:</strong> ' + (state.lastUpdated ? esc(new Date(state.lastUpdated).toLocaleTimeString()) : '—') + '</div>';
        html += '</div>';
      }
    }

    html += '</div>'; // .cfs-body

    cardEl.innerHTML = html;
  }

  function renderUnit(unit, locked) {
    const rhLevel = humidityLevel(unit.humidity);
    const rhClass =
      rhLevel === 'good' ? 'cfs-rh-good' : rhLevel === 'warn' ? 'cfs-rh-warn' : rhLevel === 'bad' ? 'cfs-rh-bad' : '';

    let html = '<div class="cfs-unit">';
    html += '  <div class="cfs-unit-header">';
    html += '    <div class="cfs-unit-title">';
    html += '      <span>' + esc(unit.type) + ' #' + esc(unit.unitNum) + ' (' + esc(unit.key) + ')</span>';
    if (unit.version) {
      html += '      <span style="font-size:11px;font-weight:400;color:var(--cfs-text-dim);">v' + esc(unit.version) + '</span>';
    }
    html += '    </div>';
    html += '    <div class="cfs-unit-env">';
    if (unit.temp !== null) {
      html += '      <span class="cfs-env-pill" title="CFS internal temperature">&#127777; ' + esc(unit.temp) + '&deg;C</span>';
    }
    if (unit.humidity !== null) {
      html += '      <span class="cfs-env-pill ' + rhClass + '" title="CFS relative humidity">&#128167; ' + esc(unit.humidity) + '% RH</span>';
    }
    html += '      <button class="cfs-btn cfs-btn-sm" data-action="scan-rfid" data-unit="' + esc(unit.unitNum) + '" ' + (locked ? 'disabled' : '') + ' title="Trigger CFS slot & RFID scan (nudges spools)">Scan RFID</button>';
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
        ? '2px solid rgba(255,255,255,0.35)'
        : '2px solid rgba(255,255,255,0.18)'
      : '';

    let html = '<div class="' + classes.join(' ') + '">';
    html += '  <div class="cfs-slot-top">';
    html += '    <span class="cfs-slot-id">' + esc(slot.id) + '</span>';
    if (slot.active) {
      html += '    <span class="cfs-badge cfs-badge-loaded">Loaded</span>';
    } else if (slot.occupied) {
      if (slot.isRfid) {
        html += '    <span class="cfs-badge cfs-badge-rfid" title="RFID tag detected">RFID</span>';
      } else {
        html += '    <span class="cfs-badge cfs-badge-manual" title="No RFID tag — manually configured">Manual</span>';
      }
    }
    html += '  </div>';

    // Spool swatch
    html += '  <div class="cfs-spool-wrap">';
    if (slot.occupied) {
      const bg = slot.colorHex || '#777777';
      html += '    <div class="cfs-spool" style="background:' + esc(bg) + ';border:' + spoolBorder + ';" title="' + esc(slot.colorHex ? slot.colorHex.toUpperCase() : 'Unknown color') + '">';
      html += '      <div class="cfs-spool-hub"></div>';
      html += '    </div>';
    } else {
      html += '    <div class="cfs-spool cfs-spool-empty" title="Empty slot"></div>';
    }
    html += '  </div>';

    // Material & subtext
    if (slot.occupied) {
      const matLabel = slot.material ? slot.material.label : 'Filament';
      const subParts = [];
      if (slot.colorHex) subParts.push(slot.colorHex.toUpperCase());
      if (slot.isRfid && slot.vendor) subParts.push(slot.vendor);
      if (slot.remainPct !== null) subParts.push(slot.remainPct + '%');

      html += '  <div class="cfs-slot-mat" title="' + esc(matLabel + (slot.material ? ' (code ' + slot.material.code + ')' : '')) + '">' + esc(matLabel) + '</div>';
      html += '  <div class="cfs-slot-sub" title="' + esc(subParts.join(' · ')) + '">' + esc(subParts.join(' · ') || 'Ready') + '</div>';

      if (slot.remainPct !== null) {
        html += '  <div class="cfs-remain-bar" title="Estimated remaining: ' + esc(slot.remainPct) + '%">';
        html += '    <div class="cfs-remain-fill" style="width:' + esc(slot.remainPct) + '%;"></div>';
        html += '  </div>';
      }

      // Action button
      html += '  <div class="cfs-slot-action">';
      if (slot.active) {
        html += '    <button class="cfs-btn cfs-btn-sm cfs-btn-danger" data-action="unload" ' + (locked ? 'disabled' : '') + '>Unload</button>';
      } else {
        html += '    <button class="cfs-btn cfs-btn-sm" data-action="load-slot" data-slot="' + esc(slot.id) + '" ' + (locked ? 'disabled' : '') + '>Load</button>';
      }
      html += '  </div>';
    } else {
      html += '  <div class="cfs-slot-mat" style="color:var(--cfs-text-dim);font-weight:400;">Empty</div>';
      html += '  <div class="cfs-slot-sub">&nbsp;</div>';
      html += '  <div class="cfs-slot-action">';
      html += '    <button class="cfs-btn cfs-btn-sm" disabled>Empty</button>';
      html += '  </div>';
    }

    html += '</div>';
    return html;
  }

  // =========================================================================
  // Event Handling
  // =========================================================================
  function handleClick(ev) {
    const btn = ev.target.closest('[data-action]');
    if (!btn || !cardEl || !cardEl.contains(btn)) return;
    if (btn.disabled) return;

    const action = btn.getAttribute('data-action');
    const box = state.box;
    const sameLookup = buildSameMaterialLookup(box);
    const connectedUnits = UNIT_KEYS.map(function (k) {
      return parseUnit(k, box ? box[k] : null, sameLookup);
    }).filter(function (u) {
      return u.connected;
    });
    const activeSlot = getActiveLoadedSlot(connectedUnits);

    switch (action) {
      case 'toggle-collapse':
        state.collapsed = !state.collapsed;
        writePref('collapsed', state.collapsed);
        render();
        break;

      case 'toggle-details':
        state.showDetails = !state.showDetails;
        writePref('showDetails', state.showDetails);
        render();
        break;

      case 'cycle-placement': {
        const order = ['left', 'right', 'top'];
        const next = order[(order.indexOf(state.placement) + 1) % order.length];
        state.placement = next;
        writePref('placement', next);
        mountCard(true);
        render();
        break;
      }

      case 'poll-now':
        pollOnce();
        showToast('info', 'Refreshed CFS status from Moonraker.');
        break;

      case 'dismiss-toast':
        state.toast = null;
        render();
        break;

      case 'confirm-no':
        clearPendingConfirm();
        render();
        break;

      case 'confirm-yes':
        if (state.pendingConfirm) {
          const pending = state.pendingConfirm;
          sendGcode(pending.gcode, pending.label);
        }
        break;

      case 'load-slot': {
        const slotId = btn.getAttribute('data-slot');
        if (!slotId) return;
        const gcode = buildLoadGcode(slotId, activeSlot);
        const detail =
          (activeSlot ? 'Will cut & unload ' + activeSlot + ', then ' : 'Will ') +
          'park at waste chute, load ' +
          slotId +
          ', and purge. Make sure the build plate is clear.';
        requestConfirm('load-' + slotId, 'Load Slot ' + slotId, detail, gcode);
        break;
      }

      case 'unload': {
        const gcode = buildUnloadGcode();
        requestConfirm(
          'unload',
          'Unload Active Filament' + (activeSlot ? ' (' + activeSlot + ')' : ''),
          'Will cut filament and retract it back into the CFS.',
          gcode
        );
        break;
      }

      case 'scan-rfid': {
        const unitNum = btn.getAttribute('data-unit') || '1';
        const gcode = buildRefreshRfidGcode(unitNum);
        requestConfirm(
          'scan-' + unitNum,
          'Scan CFS #' + unitNum + ' RFID Tags',
          'Runs ' + gcode + ' — briefly nudges spools in CFS #' + unitNum + ' to re-read presence & RFID.',
          gcode
        );
        break;
      }

      case 'toggle-refill': {
        const curOn = !!(box && Number(box.auto_refill) === 1);
        const nextOn = !curOn;
        const gcode = buildAutoRefillGcode(nextOn);
        sendGcode(gcode, 'Auto-Refill ' + (nextOn ? 'ON' : 'OFF'));
        break;
      }

      case 'clear-error': {
        const gcode = buildClearErrorGcode();
        sendGcode(gcode, 'Clear CFS Error');
        break;
      }
    }
  }

  // =========================================================================
  // Fluidd Dashboard Route Detection & DOM Mounting
  // =========================================================================
  function isDashboardRoute() {
    const hash = window.location.hash || '';
    const path = window.location.pathname || '/';
    // Hash mode (Fluidd default): '', '#', '#/', '#/?...'
    if (hash) {
      return /^#\/?(\?.*)?$/.test(hash);
    }
    // History mode or local demo.html
    return path === '/' || path.endsWith('/index.html') || path.endsWith('/demo.html');
  }

  function findDashboardMountTarget() {
    // Look for Fluidd's dashboard layout grid inside v-main
    const main = document.querySelector('.v-main__wrap') || document.querySelector('.v-main') || document.querySelector('#cfs-demo-mount');
    if (!main) return null;

    // Fluidd dashboard renders a .container with a .row containing .col columns with cards
    const container =
      main.querySelector('.container.container--fluid') ||
      main.querySelector('.container') ||
      main;

    // Find direct dashboard columns (elements with col-* class that contain cards or are inside the primary row)
    const rows = container.querySelectorAll(':scope > .row, .dashboard > .row');
    let dashRow = null;
    for (let i = 0; i < rows.length; i++) {
      const cols = rows[i].querySelectorAll(':scope > [class*="col"]');
      if (cols.length >= 1) {
        dashRow = rows[i];
        break;
      }
    }

    if (state.placement === 'top') {
      if (dashRow && dashRow.parentElement) {
        return { parent: dashRow.parentElement, before: dashRow };
      }
      return { parent: container, before: container.firstChild };
    }

    if (dashRow) {
      const cols = dashRow.querySelectorAll(':scope > [class*="col"]');
      if (cols.length > 0) {
        const targetCol = state.placement === 'right' && cols.length > 1 ? cols[cols.length - 1] : cols[0];
        return { parent: targetCol, before: targetCol.firstChild };
      }
    }

    // Fallback: insert at top of container
    return { parent: container, before: container.firstChild };
  }

  function ensureCardElement() {
    if (!cardEl) {
      cardEl = document.createElement('div');
      cardEl.id = 'k2-cfs-card';
      cardEl.addEventListener('click', handleClick);
    }
    return cardEl;
  }

  function mountCard(forceReposition) {
    if (!isDashboardRoute()) {
      if (cardEl && cardEl.parentNode) {
        cardEl.parentNode.removeChild(cardEl);
      }
      return;
    }

    const target = findDashboardMountTarget();
    if (!target || !target.parent) return;

    const el = ensureCardElement();
    const alreadyInTarget = el.parentNode === target.parent;
    if (!alreadyInTarget || forceReposition) {
      if (target.before && target.before.parentNode === target.parent && target.before !== el) {
        target.parent.insertBefore(el, target.before);
      } else if (!alreadyInTarget) {
        target.parent.insertBefore(el, target.parent.firstChild);
      }
      render();
    }
  }

  function scheduleMount() {
    clearTimeout(mountDebounceTimer);
    mountDebounceTimer = setTimeout(function () {
      mountCard(false);
    }, 120);
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================
  async function init() {
    injectStyles();

    // Watch SPA navigation & Vue re-renders
    window.addEventListener('hashchange', scheduleMount);
    window.addEventListener('popstate', scheduleMount);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        pollOnce();
        if (!state.wsConnected) connectWebSocket();
      }
    });

    const observer = new MutationObserver(function () {
      if (!isDashboardRoute()) {
        if (cardEl && cardEl.parentNode) cardEl.parentNode.removeChild(cardEl);
        return;
      }
      if (!cardEl || !document.body.contains(cardEl)) {
        scheduleMount();
      } else {
        syncThemeWithFluidd();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

    // Initial mount attempt + retry for slow Vue hydration on Allwinner T113
    mountCard(false);
    setTimeout(function () { mountCard(false); }, 600);
    setTimeout(function () { mountCard(false); }, 1800);

    // Connect to Moonraker
    await detectMoonrakerBase();
    loadOptionalMaterialsJson();
    fetchGcodeHelp();
    await pollOnce();
    connectWebSocket();
    startPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

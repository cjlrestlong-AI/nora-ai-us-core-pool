/* Nora-AI 美股核心交易池篩選器 — 前端主程式 */
(() => {
  'use strict';

  // =========================================================================
  // 1. 方案預設值
  // =========================================================================
  const HARD_EXCL_DEFAULTS = {
    exclNonMain: true,      // 排除非主板交易所
    exclOtc: true,          // 排除 OTC 場外代號
    exclSpecial: true,      // 排除權證／Unit／Rights／特別股／債券
    exclSpac: true,         // 排除 SPAC 殼股
    exclPtp: true,          // 排除 PTP 合夥企業（10% 稅）
    exclLevEtf: true,       // 排除槓桿／反向／VIX ETF 與 ETN
    exclVirtualAsset: true, // 排除虛擬資產個股與 ETF
    exclRsplit: true,       // 排除近 24 月／即將反向拆股
    exclCompliance: true,   // 排除破產／退市預警／財報重編
  };

  const PRESETS = {
    growth: {
      name: 'Nora-AI 成長版',
      minMcapB: 25,          // 個股市值 ≥ 25 億美元
      stockDvM: 15,          // 個股 30 日均成交額 ≥ 1,500 萬美元
      stockSvW: 0,           // 0 = 不限制股數（避免誤殺高價股）
      minPrice: 5,           // 收盤價 ≥ 5 美元
      etfAumB: 5,            // ETF AUM ≥ 5 億美元
      etfDvM: 10,            // ETF 30 日均成交額 ≥ 1,000 萬美元
      minMonths: 1,          // 上市滿 1 個月（放行正規新 IPO）
      warnBandPct: 5,        // 5% 預警帶
      hotRescue: true,       // 啟用熱門豁免（不錯殺年輕人熱門股）
      hotDvM: 300,           // 日均成交額 ≥ 3 億美元自動視為熱門（搭配三大動態熱度榜）
      allowHyEtf: true,      // 允許高收益債 ETF
      dedupe: true,          // 同公司多類別股自動去重
      strictWarn: false,     // 預警帶視為不通過
      ...HARD_EXCL_DEFAULTS,
    },
    conservative: {
      name: '藍籌保守版',
      minMcapB: 150,
      stockDvM: 50,
      stockSvW: 50,
      minPrice: 10,
      etfAumB: 20,
      etfDvM: 30,
      minMonths: 12,
      warnBandPct: 5,
      hotRescue: true,
      hotDvM: 500,
      allowHyEtf: false,
      dedupe: true,
      strictWarn: false,
      ...HARD_EXCL_DEFAULTS,
    },
  };

  // 硬性排除規則用的關鍵字
  const RE_ETF_BLOCKED = /(\b2X\b|\b3X\b|\b-1X\b|\b-2X\b|\b-3X\b|1\.5X|1\.75X|2\.0X|ULTRA|ULTRAPRO|INVERSE|\bSHORT\b|\bBEAR\b|LEVERAGED|\bVIX\b|VOLATILITY|\bETN\b|DAILY\s+\d+X|TARGET\s+2X)/i;
  const RE_ETF_HY = /(HIGH YIELD|JUNK BOND|FALLING ANGEL|HYG|JNK)/i;
  const RE_PTP = /(\bL\.P\.|\bLP\b|LIMITED PARTNERSHIP|MASTER LIMITED|\bMLP\b|PARTNERS L\.P\.|PARTNERS LP|ROYALTY TRUST|COMMODITY INDEX FUND|UNITED STATES OIL FUND|UNITED STATES NATURAL GAS|PROSHARES.*FUTURES|INVESCO DB )/i;
  const RE_SPAC = /(ACQUISITION CORP|ACQUISITION CO\b|BLANK CHECK|\bSPAC\b|MERGER CORP|HOLDINGS ACQUISITION)/i;
  const RE_OTC_SYM = /^[A-Z]{4}[FYQ]$/;
  const STOCK_EXCHANGES = new Set(['NYSE', 'NASDAQ']);
  const ETF_EXCHANGES = new Set(['NYSE', 'NASDAQ', 'NYSE Arca', 'Cboe BZX']);

  // 虛擬資產（加密貨幣／區塊鏈個股與 ETF）識別規則
  const RE_VA_ETF = /(\bBITCOIN\b|\bETHEREUM\b|\bETHER\b|\bCRYPTO\w*|\bBLOCKCHAIN\b|\bDIGITAL ASSET\w*|\bSOLANA\b|\bXRP\b|\bRIPPLE\b|\bDOGECOIN\b|\bLITECOIN\b|\bCARDANO\b|\bSTABLECOIN\w*|\bCOINBASE\b|\bBTC\b|\bETH\b|\bBITWISE\b|\bGRAYSCALE\b|\b21SHARES\b|\bCOINSHARES\b|\bVALKYRIE\b|\bHASHGLOBAL\b|\bHASHKEY\b|\bCOINDESK\b|\bDEFI\b|\bWEB3\b|\bHYPERLIQUID\b|\bSUI\b|\bHEDERA\b|\bAVALANCHE\b|\bCHAINLINK\b|\bPOLKADOT\b|\bMSTR\b|STRATEGY\s+OPTION|COIN\s+OPTION|MARA\s+OPTION)/i;
  const RE_VA_STOCK = /(\bBITCOIN\b|\bETHEREUM\b|\bCRYPTO\w*|\bBLOCKCHAIN\b|\bDIGITAL ASSET\w*|\bSOLANA\b|\bSTABLECOIN\w*|\bCOINBASE\b|\bCOINSHARES\b|\bBITMINE\b|\bBITDEER\b|\bBIT DIGITAL\b|\bTERAWULF\b|\bCLEANSPARK\b|\bCIPHER DIGITAL\b|\bCIPHER MINING\b|\bGALAXY DIGITAL\b|\bNAKAMOTO\b|\bDEFI DEVELOPMENT\b|\bBTC DIGITAL\b|\bBTC DEVELOPMENT\b)/i;
  const VA_STOCK_SYMS = new Set([
    'COIN', 'MSTR', 'STRC', 'STRF', 'STRD', 'STRK',
    'MARA', 'RIOT', 'CLSK', 'CIFR', 'IREN', 'WULF', 'HUT', 'CORZ', 'BTDR',
    'BTBT', 'BITF', 'HIVE', 'CAN', 'BTCM', 'SOS', 'EBON', 'GREE', 'ARBK', 'SDIG', 'MIGI', 'SLNH', 'DGHI', 'CANG', 'BTOG',
    'CRCL', 'BMNR', 'SBET', 'GLXY', 'XXI', 'BKKT', 'DFDV', 'UPXI', 'NAKA', 'EXOD', 'ABTC', 'BLSH', 'GEMI', 'CSHR', 'USDE', 'SDEV', 'HSDT', 'BGIN', 'BTCT',
  ]);
  const VA_ETF_SYMS = new Set([
    'IBIT', 'FBTC', 'ETHA', 'BITB', 'ARKB', 'GBTC', 'BTC', 'ETHE', 'ETH', 'BITO', 'BTCO', 'HODL', 'BRRR', 'BTCW',
    'EZBC', 'EZET', 'ETHW', 'ETHV', 'QETH', 'BLOK', 'BITQ', 'DAPP', 'BKCH', 'CRPT', 'WGMI', 'FDIG', 'ARKF',
    'CONY', 'MSTY', 'BITX', 'BITU', 'SBIT', 'BITI',
  ]);
  function isVirtualAssetItem(it) {
    const hay = `${it.n || ''} ${it.fn || ''} ${it.cat || ''}`;
    if (it.t === 'etf') return VA_ETF_SYMS.has(it.s) || RE_VA_ETF.test(hay);
    return VA_STOCK_SYMS.has(it.s) || RE_VA_STOCK.test(hay);
  }

  // 中概股識別規則（Nasdaq 註冊地為中國大陸／香港／澳門，並補齊註冊在美但主體為中概股的代表標的）
  const CN_COUNTRIES = new Set(['China', 'Hong Kong', 'Macau']);
  const CN_STOCK_EXTRA = new Set([
    'NIO', 'YUMC', 'TME', 'PONY', 'WRD', 'CHA', 'ZK', 'ZKH', 'TUYA', 'LU', 'FINV',
    'YRD', 'MOMO', 'YY', 'HUYA', 'DOYU', 'DIDIY', 'LKNCY', 'BABA', 'PDD', 'JD', 'BIDU',
    'XPEV', 'LI', 'FUTU', 'BILI', 'TCOM', 'BEKE', 'ZTO', 'TAL', 'EDU', 'QFIN', 'TIGR',
    'BZ', 'HTHT', 'MNSO', 'YMM', 'ATAT', 'VNET', 'GDS', 'KC', 'WB', 'IQ', 'VIPS', 'NTES',
  ]);
  const CN_STOCK_EXCLUDE = new Set(['CPRI']);
  function isChinaConceptStock(it) {
    if (it.t !== 'stock' || CN_STOCK_EXCLUDE.has(it.s)) return false;
    return CN_COUNTRIES.has(it.ctry || '') || CN_STOCK_EXTRA.has(it.s);
  }

  // 狀態
  const state = {
    nav: 'list',
    meta: null,
    items: [],
    barsCache: null,
    barsPromise: null,
    barShards: {},
    barShardPromises: {},
    preset: 'growth',
    params: { ...PRESETS.growth },
    customSchemes: [],
    evalCache: new Map(),
    draftParams: null,
    recalcBusy: false,
    evals: [],
    filtered: [],
    filters: { q: '', asset: 'all', status: 'pool', hotOnly: false, mineOnly: false, cnOnly: false, manualOnly: false, sort: 'dv', sortDir: 'desc', page: 1, pageSize: 50 },
    hotFiltered: [],
    hotFilters: { q: '', asset: 'all', status: 'all', sort: 'dv', sortDir: 'desc', page: 1, pageSize: 50 },
    vaFiltered: [],
    vaFilters: { q: '', asset: 'all', sort: 'dv', sortDir: 'desc', page: 1, pageSize: 50 },
    ixicFiltered: [],
    ixicFilters: { q: '', status: 'excl', reason: 'all', sort: 'dv', page: 1, pageSize: 50 },
    catalogFiltered: [],
    catalogFilters: { q: '', ex: 'all', cls: 'all', sub: 'all', sector: 'all', ind: 'all', status: 'all', sort: 'dv', page: 1, pageSize: 100 },
    specFiltered: [],
    specFilters: { type: 'all', ex: 'all', q: '', page: 1, pageSize: 50 },
    exclDrill: { asset: 'stock', label: '', mode: 'sole', q: '', page: 1, pageSize: 50, filtered: [] },
    holdings: new Set(),
    notes: {},
    manualAdmits: {},
    liveQuotes: {},
    autoLive: true,
    liveTimer: null,
    liveDebounce: null,
    liveBusy: false,
    drawerSym: null,
    charts: {},
  };

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const normQ = (s) => (window.normZh ? window.normZh(s) : String(s || '').toLowerCase());
  const cnNorm = (it) => {
    if (it._cnN === undefined) it._cnN = normQ(it.cn || '');
    return it._cnN;
  };

  function paramsEqual(a, b) {
    const keys = Object.keys(PRESETS.growth).filter((k) => k !== 'name');
    return keys.every((k) => a?.[k] === b?.[k]);
  }
  function getSchemeById(id) {
    if (PRESETS[id]) return { id, name: PRESETS[id].name, params: { ...PRESETS[id] }, isCustom: false };
    const found = state.customSchemes.find((s) => s.id === id);
    return found ? { ...found, isCustom: true } : null;
  }
  function nextAutoSchemeName() {
    const used = new Set(state.customSchemes.map((s) => s.name));
    let i = 1;
    while (used.has(`自訂方案 ${i}`)) i++;
    return `自訂方案 ${i}`;
  }

  // =========================================================================
  // 2. 本機持久化（收藏星號、備註、自訂方案與門檻）
  // =========================================================================
  function loadLocal() {
    try {
      const h = JSON.parse(localStorage.getItem('nora_holdings') || '[]');
      if (Array.isArray(h)) state.holdings = new Set(h);
      const n = JSON.parse(localStorage.getItem('nora_notes') || '{}');
      if (n && typeof n === 'object') state.notes = n;
      const ma = JSON.parse(localStorage.getItem('nora_manual_admits') || '{}');
      if (ma && typeof ma === 'object') state.manualAdmits = ma;
      const savedSchemes = JSON.parse(localStorage.getItem('nora_custom_schemes') || '[]');
      if (Array.isArray(savedSchemes)) {
        state.customSchemes = savedSchemes
          .filter((s) => s && s.id && s.name && s.params)
          .map((s) => ({ id: String(s.id), name: String(s.name), params: { ...PRESETS.growth, ...s.params } }));
      }
      const savedPreset = localStorage.getItem('nora_preset') || 'growth';
      const savedParams = JSON.parse(localStorage.getItem('nora_params') || 'null');
      const matched = getSchemeById(savedPreset);
      if (matched) {
        if (!matched.isCustom && savedParams && !paramsEqual(PRESETS[savedPreset], { ...PRESETS[savedPreset], ...savedParams })) {
          // 自動遷移舊版未命名的自訂調整為「自訂方案 1」，避免流失
          const migrated = { id: `custom_${Date.now()}`, name: nextAutoSchemeName(), params: { ...PRESETS[savedPreset], ...savedParams } };
          state.customSchemes.push(migrated);
          state.preset = migrated.id;
          state.params = { ...migrated.params };
        } else {
          state.preset = matched.id;
          state.params = { ...matched.params };
        }
      } else {
        state.preset = 'growth';
        state.params = { ...PRESETS.growth };
      }
    } catch {}
  }
  function saveLocal() {
    try {
      localStorage.setItem('nora_holdings', JSON.stringify([...state.holdings]));
      localStorage.setItem('nora_notes', JSON.stringify(state.notes));
      localStorage.setItem('nora_preset', state.preset);
      localStorage.setItem('nora_params', JSON.stringify(state.params));
      localStorage.setItem('nora_custom_schemes', JSON.stringify(state.customSchemes));
      localStorage.setItem('nora_manual_admits', JSON.stringify(state.manualAdmits));
    } catch {}
  }

  function overrideTagHtml(e) {
    if (!e?.manualOverride) return '';
    const isRej = e.manualOverride.autoDecision === 'reject';
    const lbl = isRej ? '人工豁免納入' : '人工覆核納入';
    const origTxt = isRej ? '已剔除' : '待覆核';
    const tip = `原系統判定：${origTxt}${e.manualOverride.autoSummary ? `（${e.manualOverride.autoSummary}）` : ''}，已由人工覆核放行納入`;
    return `<span class="tag tag-override" title="${esc(tip)}">✓ ${lbl}</span>`;
  }

  // =========================================================================
  // 3. 格式化工具
  // =========================================================================
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HOT_ICO = '<img src="assets/img/icon-hot.svg" alt="" class="w-3 h-3 inline-block align-[-1px] mr-0.5 shrink-0" />';
  const VA_ICO = '<img src="assets/img/icon-va.svg" alt="" class="w-3 h-3 inline-block align-[-1px] mr-0.5 shrink-0" />';

  function fmtSize(usd) {
    if (usd == null || !isFinite(usd) || usd <= 0) return '—';
    const yi = usd / 1e8;
    if (yi >= 10000) return `$${(yi / 10000).toFixed(2)}萬億`;
    if (yi >= 100) return `$${Math.round(yi).toLocaleString()}億`;
    if (yi >= 1) return `$${yi.toFixed(1)}億`;
    const wan = usd / 1e4;
    if (wan >= 1) return `$${Math.round(wan).toLocaleString()}萬`;
    return `$${Math.round(usd).toLocaleString()}`;
  }
  function fmtDv(usd) {
    if (usd == null || !isFinite(usd) || usd <= 0) return '—';
    const yi = usd / 1e8;
    if (yi >= 10000) return `$${(yi / 10000).toFixed(2)}萬億`;
    if (yi >= 100) return `$${yi.toFixed(1)}億`;
    if (yi >= 1) return `$${yi.toFixed(2)}億`;
    const wan = usd / 1e4;
    if (wan >= 1) return `$${Math.round(wan).toLocaleString()}萬`;
    return `$${Math.round(usd).toLocaleString()}`;
  }
  function fmtDvM(m) {
    if (m == null || !isFinite(m)) return '—';
    if (m >= 100) return `$${Number((m / 100).toFixed(2))}億`;
    return `$${Math.round(m * 100).toLocaleString()}萬`;
  }
  function fmtPrice(p) {
    if (p == null || !isFinite(p)) return '—';
    return p >= 1000 ? `$${p.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : `$${p.toFixed(2)}`;
  }
  function fmtChg(c) {
    if (c == null || !isFinite(c)) return '';
    return `${c >= 0 ? '+' : ''}${c.toFixed(2)}%`;
  }
  function monthsBetween(iso, refIso) {
    if (!iso || !refIso) return null;
    const a = iso.split('-').map(Number);
    const b = refIso.split('-').map(Number);
    if (a.length !== 3 || b.length !== 3 || a.some(isNaN)) return null;
    return (b[0] - a[0]) * 12 + (b[1] - a[1]) + (b[2] >= a[2] ? 0 : -1);
  }
  function calcTrend30(cl) {
    if (!cl || cl.length < 2 || !cl[0]) return null;
    return ((cl[cl.length - 1] / cl[0]) - 1) * 100;
  }

  function toast(msg, kind = '') {
    const box = $('#toast-box');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 260); }, 2800);
  }

  // =========================================================================
  // 4. 三層規則引擎
  // =========================================================================
  function evalOne(it, p, asOf) {
    const isEtf = it.t === 'etf';
    const nameAll = `${it.n || ''} ${it.fn || ''}`;
    const rules = [];
    const hardFails = [];
    const softFails = [];
    const warns = [];
    const tags = []; // {label, cls}
    const px = it.px;
    const dvM = it.dv != null ? it.dv / 1e6 : null;
    const svW = it.sv != null ? it.sv / 1e4 : null;
    const sizeYi = isEtf ? (it.aum != null ? it.aum / 1e8 : null) : (it.mc != null ? it.mc / 1e8 : null);
    const held = state.holdings.has(it.s);

    // 判斷是否為熱門標的（軟門檻豁免對象）
    const isHighVolHot = dvM != null && dvM >= p.hotDvM;
    const isHot = Boolean(it.hotList || isHighVolHot);

    // ---------- 第一層：硬性規則（可在「調整門檻」切換，預設全部開啟） ----------
    // 1. 交易所
    const exOk = isEtf ? ETF_EXCHANGES.has(it.ex) : STOCK_EXCHANGES.has(it.ex);
    if (!exOk) {
      if (p.exclNonMain) {
        hardFails.push({ id: 'exchange', label: '非主板交易所', detail: `掛牌於 ${it.ex || '未知'}` });
        rules.push({ id: 'exchange', name: '掛牌交易所', status: 'fail', hard: true, detail: `${it.ex || '未知'}（要求 ${isEtf ? 'NYSE / NASDAQ / Arca / Cboe' : 'NYSE / NASDAQ'}）` });
      } else {
        rules.push({ id: 'exchange', name: '掛牌交易所', status: 'info', detail: `${it.ex || '未知'}（已手動關閉非主板排除）` });
      }
    } else {
      rules.push({ id: 'exchange', name: '掛牌交易所', status: 'pass', detail: it.ex });
    }

    // 2. OTC / 場外代號
    if (RE_OTC_SYM.test(it.s)) {
      tags.push({ label: 'OTC', cls: 'tag-bad' });
      if (p.exclOtc) {
        hardFails.push({ id: 'otc', label: 'OTC 場外代號', detail: `${it.s} 屬場外 F/Y/Q 結尾代碼` });
        rules.push({ id: 'otc', name: 'OTC／粉單排雷', status: 'fail', hard: true, detail: '場外代號，強制排除' });
      } else {
        rules.push({ id: 'otc', name: 'OTC／粉單排雷', status: 'info', detail: '場外代號（已手動關閉排除）' });
      }
    }

    // 3. 特殊證券（Warrant / Unit / Right / Preferred / Notes / SPAC / PTP）
    const badSecMap = { warrant: 'Warrant 權證', unit: 'Unit 單位股', right: 'Rights 供股權', preferred: 'Preferred 特別股', notes: '債券/票據' };
    if (badSecMap[it.st]) {
      tags.push({ label: badSecMap[it.st], cls: 'tag-bad' });
      if (p.exclSpecial) {
        hardFails.push({ id: 'special', label: badSecMap[it.st], detail: '複雜證券結構，禁止入池' });
        rules.push({ id: 'special', name: '證券結構檢查', status: 'fail', hard: true, detail: badSecMap[it.st] });
      } else {
        rules.push({ id: 'special', name: '證券結構檢查', status: 'info', detail: `${badSecMap[it.st]}（已手動關閉排除）` });
      }
    } else if (!isEtf && (it.sic === '6770' || RE_SPAC.test(nameAll))) {
      tags.push({ label: 'SPAC', cls: 'tag-bad' });
      if (p.exclSpac) {
        hardFails.push({ id: 'spac', label: 'SPAC 殼股', detail: it.sic === '6770' ? 'SEC SIC 6770 Blank Checks' : '名稱命中 SPAC 關鍵字' });
        rules.push({ id: 'spac', name: 'SPAC 排雷', status: 'fail', hard: true, detail: 'SPAC 殼股，強制排除' });
      } else {
        rules.push({ id: 'spac', name: 'SPAC 排雷', status: 'info', detail: 'SPAC 殼股（已手動關閉排除）' });
      }
    } else if (RE_PTP.test(nameAll)) {
      tags.push({ label: 'PTP 10%稅', cls: 'tag-bad' });
      if (p.exclPtp) {
        hardFails.push({ id: 'ptp', label: 'PTP (10%稅)', detail: '合夥企業／商品期貨基金，涉 IRS 1446(f) 10% 賣出預扣稅' });
        rules.push({ id: 'ptp', name: 'PTP 稅務排雷', status: 'fail', hard: true, detail: '涉 IRS 1446(f) 10% 預扣稅，強制排除' });
      } else {
        rules.push({ id: 'ptp', name: 'PTP 稅務排雷', status: 'info', detail: 'PTP 10% 稅（已手動關閉排除）' });
      }
    } else {
      rules.push({ id: 'struct', name: '結構與稅務排雷', status: 'pass', detail: '非 SPAC / PTP / 權證 / 特別股' });
    }

    // 4. ETF 槓桿 / 反向 / ETN
    if (isEtf) {
      const hay = `${it.s} ${nameAll} ${it.cat || ''}`;
      if (RE_ETF_BLOCKED.test(hay)) {
        tags.push({ label: '槓桿/反向', cls: 'tag-bad' });
        if (p.exclLevEtf) {
          hardFails.push({ id: 'etfLev', label: '槓桿／反向 ETF', detail: '頻繁反向拆股與損耗，強制排除' });
          rules.push({ id: 'etfLev', name: 'ETF 類型檢查', status: 'fail', hard: true, detail: '槓桿／反向／波動率 ETF 或 ETN' });
        } else {
          rules.push({ id: 'etfLev', name: 'ETF 類型檢查', status: 'info', detail: '槓桿／反向／波動率 ETF 或 ETN（已手動關閉排除）' });
        }
      } else if (RE_ETF_HY.test(hay) && !p.allowHyEtf) {
        softFails.push({ id: 'etfHy', label: '高收益債 ETF', detail: '目前方案關閉高收益債 ETF' });
        rules.push({ id: 'etfHy', name: 'ETF 類型檢查', status: 'fail', detail: '高收益債 ETF（可在門檻開啟）' });
      } else {
        rules.push({ id: 'etfLev', name: 'ETF 類型檢查', status: 'pass', detail: it.cat || '一般 ETF' });
      }
    }

    // 4.5 虛擬資產個股與虛擬資產 ETF（核心池硬性排除，獨立歸類於「₿ 虛擬資產」專區）
    const isVa = isVirtualAssetItem(it);
    if (isVa) {
      const vaLabel = isEtf ? '虛擬資產 ETF' : '虛擬資產個股';
      tags.unshift({ label: '₿ 虛擬資產', cls: 'tag-va' });
      if (p.exclVirtualAsset) {
        hardFails.push({
          id: 'virtualAsset',
          label: vaLabel,
          detail: isEtf
            ? '加密貨幣／區塊鏈相關 ETF，核心交易池硬性排除（已歸入「₿ 虛擬資產」專區）'
            : '加密貨幣交易所／礦企／幣本位儲備等虛擬資產個股，核心交易池硬性排除（已歸入「₿ 虛擬資產」專區）',
        });
        rules.push({
          id: 'virtualAsset',
          name: '虛擬資產排雷',
          status: 'fail',
          hard: true,
          detail: `${vaLabel}，核心交易池硬性排除（已歸入「₿ 虛擬資產」專區）`,
        });
      } else {
        rules.push({
          id: 'virtualAsset',
          name: '虛擬資產排雷',
          status: 'info',
          detail: `${vaLabel}（已手動關閉核心池排除）`,
        });
      }
    }

    // 5. 反向拆股（24 個月內，或即將生效）
    if (it.rs) {
      tags.push({ label: '反向拆股', cls: 'tag-bad' });
      if (p.exclRsplit) {
        hardFails.push({ id: 'rsplit', label: '近 24 月反向拆股', detail: `${it.rs.date}（${it.rs.ratio || 'Reverse'}，來源：${it.rs.src}）` });
        rules.push({ id: 'rsplit', name: '24 個月反向拆股', status: 'fail', hard: true, detail: `${it.rs.date} 發生反向拆股 ${it.rs.ratio || ''}` });
      } else {
        rules.push({ id: 'rsplit', name: '24 個月反向拆股', status: 'info', detail: `${it.rs.date} 發生反向拆股（已手動關閉排除）` });
      }
    } else if (it.rsUpcoming) {
      tags.push({ label: '將反向拆股', cls: 'tag-bad' });
      if (p.exclRsplit) {
        hardFails.push({ id: 'rsplit', label: '即將反向拆股', detail: `預計 ${it.rsUpcoming.date}（${it.rsUpcoming.ratio}）` });
        rules.push({ id: 'rsplit', name: '24 個月反向拆股', status: 'fail', hard: true, detail: `已公告將於 ${it.rsUpcoming.date} 反向拆股` });
      } else {
        rules.push({ id: 'rsplit', name: '24 個月反向拆股', status: 'info', detail: `預計 ${it.rsUpcoming.date} 反向拆股（已手動關閉排除）` });
      }
    } else {
      rules.push({ id: 'rsplit', name: '24 個月反向拆股', status: it.rsChk ? 'pass' : 'info', detail: it.rsChk ? '無記錄' : '未查到拆股記錄' });
    }

    // 6. 合規／退市／破產（1.03 破產、3.01 退市預警、Nasdaq 財務異常為硬性剔除；4.02 財報重編進待覆核）
    const k8 = it.k8 || {};
    const badComp = [];
    if (it.fs) badComp.push(`Nasdaq 財務異常：${it.fs}`);
    if (k8.bk) badComp.push(`SEC 8-K 1.03 破產申請（${k8.bk}）`);
    if (k8.dl) badComp.push(`SEC 8-K 3.01 退市預警（${k8.dl}）`);
    if (badComp.length) {
      tags.push({ label: '合規紅線', cls: 'tag-bad' });
      if (p.exclCompliance) {
        hardFails.push({ id: 'compliance', label: '破產／退市／財務異常', detail: badComp.join('；') });
        rules.push({ id: 'compliance', name: 'SEC / 交易所合規', status: 'fail', hard: true, detail: badComp.join('；') });
      } else {
        rules.push({ id: 'compliance', name: 'SEC / 交易所合規', status: 'info', detail: `${badComp.join('；')}（已手動關閉排除）` });
      }
    } else if (k8.rst) {
      tags.push({ label: '財報重編', cls: 'tag-muted' });
      warns.push({ id: 'restatement', label: '8-K 4.02 財報重編', detail: `SEC 8-K 4.02（${k8.rst}），需人工確認是否為技術性重分類` });
      rules.push({ id: 'compliance', name: 'SEC / 交易所合規', status: 'warn', detail: `近 12 月曾發 SEC 8-K 4.02 財報重編（${k8.rst}），降為待覆核由人工確認` });
    } else if (k8.aud) {
      rules.push({ id: 'compliance', name: 'SEC / 交易所合規', status: 'pass', detail: `近 12 月曾更換會計師（SEC 8-K 4.01，${k8.aud}），屬常規揭露、允許准入` });
    } else {
      rules.push({ id: 'compliance', name: 'SEC / 交易所合規', status: it.secChk || isEtf ? 'pass' : 'info', detail: it.secChk ? '近 12 月無 8-K 重大異常' : (isEtf ? 'ETF 不適用 8-K' : '尚未掃描 SEC 8-K') });
    }

    // ---------- 第二層：量化門檻 ----------
    function checkThreshold(id, name, val, minVal, unit, fmtV, isSoft, fmtMin) {
      const minTxt = fmtMin ? fmtMin(minVal) : `${minVal}${unit}`;
      if (minVal <= 0) {
        rules.push({ id, name, status: 'pass', detail: `${val != null ? fmtV(val) : '—'}（不限制）` });
        return;
      }
      if (val == null || !isFinite(val)) {
        warns.push({ id, label: `${name}缺失`, detail: `要求 ≥ ${minTxt}（資料待補）`, missing: true });
        rules.push({ id, name, status: 'warn', detail: `數據缺失（要求 ≥ ${minTxt}，列為資料待補）` });
        return;
      }
      if (val >= minVal) {
        rules.push({ id, name, status: 'pass', detail: `${fmtV(val)} ≥ ${minTxt}` });
        return;
      }
      const floor = minVal * (1 - p.warnBandPct / 100);
      if (p.warnBandPct > 0 && val >= floor) {
        const diffPct = (((minVal - val) / minVal) * 100).toFixed(1);
        warns.push({ id, label: `${name}略低(${diffPct}%)`, detail: `${fmtV(val)} 低於門檻 ${minTxt}（差 ${diffPct}%，在 ${p.warnBandPct}% 緩衝帶內）`, missing: false });
        rules.push({ id, name, status: 'warn', detail: `${fmtV(val)} 低於門檻 ${minTxt}（差 ${diffPct}%，在 ${p.warnBandPct}% 緩衝帶內，進待覆核）` });
        return;
      }
      const diffPct = minVal > 0 ? (((minVal - val) / minVal) * 100).toFixed(1) : null;
      const beyondNote = (p.warnBandPct > 0 && diffPct != null) ? `（差 ${diffPct}%，已超 ${p.warnBandPct}% 緩衝帶）` : '';
      const obj = { id, label: `${name}不足`, detail: `${fmtV(val)} < 門檻 ${minTxt}${beyondNote}`, soft: isSoft };
      softFails.push(obj);
      rules.push({ id, name, status: 'fail', soft: isSoft, detail: `${fmtV(val)} < 門檻 ${minTxt}${beyondNote}` });
    }

    // 市值 / AUM（軟）
    const sizeRaw = isEtf ? it.aum : it.mc;
    if (isEtf) {
      checkThreshold('aum', 'ETF 資產規模', sizeYi, p.etfAumB, '億', () => fmtSize(sizeRaw), true, (m) => `$${m}億`);
    } else {
      checkThreshold('mcap', '個股市值', sizeYi, p.minMcapB, '億', () => fmtSize(sizeRaw), true, (m) => `$${m}億`);
    }

    // 30 日均成交額（核心流動性：若連 500 萬美元都不到不豁免）
    const dvMin = isEtf ? p.etfDvM : p.stockDvM;
    checkThreshold('dv', '30 日均成交額', dvM, dvMin, '', () => fmtDv(it.dv), false, fmtDvM);

    // 30 日均量（軟）
    if (!isEtf) {
      checkThreshold('sv', '30 日均成交量', svW, p.stockSvW, '萬股', (v) => `${v.toFixed(0)}萬股`, true);
    }

    // 收盤價（軟）
    checkThreshold('price', '收盤價', px, p.minPrice, '美元', (v) => `$${v.toFixed(2)}`, true);

    // 上市滿月數（軟）
    const mos = monthsBetween(it.ld, asOf);
    const isApproxYear = it.ld && it.ld.endsWith('-01-01') && (it.lsrc || '').includes('年份');
    if (p.minMonths <= 0) {
      rules.push({ id: 'listing', name: '上市滿月數', status: 'pass', detail: it.ld ? `${it.ld}（不限制）` : '不限制' });
    } else if (mos == null) {
      warns.push({ id: 'listing', label: '上市日缺失', detail: `要求 ≥ ${p.minMonths} 個月（資料待補）`, missing: true });
      rules.push({ id: 'listing', name: '上市滿月數', status: 'warn', detail: '上市日期缺失（資料待補）' });
    } else if (mos < p.minMonths) {
      softFails.push({ id: 'listing', label: '上市未滿', detail: `上市約 ${mos} 個月（${it.ld}）< ${p.minMonths} 個月`, soft: true });
      rules.push({ id: 'listing', name: '上市滿月數', status: 'fail', soft: true, detail: `僅上市 ${mos} 個月（${it.ld}）< ${p.minMonths} 個月` });
    } else if (isApproxYear) {
      const worst = monthsBetween(`${it.ld.slice(0, 4)}-12-31`, asOf);
      if (worst != null && worst >= p.minMonths) {
        rules.push({ id: 'listing', name: '上市滿月數', status: 'pass', detail: `${it.ld.slice(0, 4)} 年上市（遠超 ${p.minMonths} 個月）` });
      } else {
        warns.push({ id: 'listing', label: '上市年份推定', detail: `僅知 ${it.ld.slice(0, 4)} 年上市，建議確認精準日期`, missing: true });
        rules.push({ id: 'listing', name: '上市滿月數', status: 'warn', detail: `僅知 ${it.ld.slice(0, 4)} 年上市，待確認精準日` });
      }
    } else {
      rules.push({ id: 'listing', name: '上市滿月數', status: 'pass', detail: `已上市 ${mos} 個月（${it.ld}）` });
      if (mos <= 12) tags.push({ label: '新股', cls: 'tag-new' });
    }

    // 數據品質提示（若僅有單日成交量）
    if (it.nd === 1 && dvM != null && dvM >= dvMin) {
      warns.push({ id: 'nd1', label: '僅單日成交', detail: '尚未取得完整 30 日日線，以單日成交額估算', missing: true });
    }

    // ---------- 准出規則（僅對已持倉標的產生 TTL） ----------
    const exitReasons = [];
    if (isVa && p.exclVirtualAsset) exitReasons.push(isEtf ? '虛擬資產 ETF' : '虛擬資產個股');
    if (badComp.length && p.exclCompliance) exitReasons.push(badComp[0]);
    if ((it.rs || it.rsUpcoming) && p.exclRsplit) exitReasons.push('反向拆股');
    if (isEtf && dvM != null && dvM < p.etfDvM * 0.6) exitReasons.push(`ETF 均額跌破准出線（${fmtDvM(p.etfDvM * 0.6)}）`);
    if (px != null && px < p.minPrice * 0.8) exitReasons.push(`股價跌破 $${(p.minPrice * 0.8).toFixed(1)}`);

    // ---------- 第三層：熱門豁免 & 最終判定 ----------
    let decision = 'admit';
    let rescued = false;
    const allSoftRescuable = softFails.length > 0 && softFails.every((f) => f.soft);

    if (held && exitReasons.length > 0) {
      decision = 'exit';
    } else if (hardFails.length > 0) {
      decision = 'reject';
    } else if (softFails.length > 0) {
      if (p.hotRescue && isHot && allSoftRescuable && (dvM == null || dvM >= 5)) {
        decision = 'review';
        rescued = true;
        const hotOrigin = it.hotSrc?.length
          ? it.hotSrc.join('、')
          : (it.hotList ? '焦點觀察名單' : `30 日均額 ${fmtDv(it.dv)} ≥ ${fmtDvM(p.hotDvM)}`);
        rules.push({
          id: 'hotRescue', name: '熱門股', status: 'hot',
          detail: `${hotOrigin}，軟門檻（${softFails.map((x) => x.label).join('、')}）降為待覆核，不錯殺`
        });
      } else {
        decision = 'reject';
      }
    } else if (warns.length > 0) {
      decision = p.strictWarn ? 'reject' : 'review';
    }

    const hasMissingWarn = warns.some((w) => w.missing);
    if (decision === 'review' && !rescued && hasMissingWarn) {
      tags.push({ label: '資料待補', cls: 'tag-muted' });
    }

    // 摘要原因（單行顯示用）
    let summary = '';
    if (decision === 'exit') summary = `收藏准出：${exitReasons[0]}`;
    else if (rescued) summary = `熱門股（${softFails.map((x) => x.label).join('、')}）`;
    else if (decision === 'reject') summary = (hardFails[0] || softFails[0] || warns[0])?.label || '未達標';
    else if (decision === 'review') {
      const w0 = warns[0];
      summary = w0 ? (w0.missing ? `資料待補：${w0.label}` : w0.label) : '待覆核';
    }

    // 人工覆核放行／豁免納入覆寫（保留原始判定與原因供標記顯示）
    const autoDecision = decision;
    const autoSummary = summary;
    let manualOverride = null;
    const ma = state.manualAdmits[it.s];
    if (ma && autoDecision !== 'admit' && autoDecision !== 'exit') {
      manualOverride = { ...ma, autoDecision, autoSummary };
      decision = 'admit';
      summary = autoDecision === 'reject'
        ? `原已剔除（${autoSummary || '見詳情'}），已人工豁免納入`
        : `原待覆核（${autoSummary || '見詳情'}），已人工覆核納入`;
    }

    // 給「只差一條」統計用的全部失敗條目
    const allFails = [...hardFails, ...softFails];

    const isCn = isChinaConceptStock(it);

    // 30 日年化波動率（依收盤價對數收益率計算，至少需 5 個交易日）
    let vol30d = null;
    if (Array.isArray(it.cl) && it.cl.length >= 5) {
      const rets = [];
      for (let i = 1; i < it.cl.length; i++) {
        const a = it.cl[i - 1], b = it.cl[i];
        if (a > 0 && b > 0) rets.push(Math.log(b / a));
      }
      if (rets.length >= 4) {
        const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
        const varSum = rets.reduce((s, r) => s + (r - mean) * (r - mean), 0);
        const std = Math.sqrt(varSum / (rets.length - 1));
        vol30d = std * Math.sqrt(252) * 100;
      }
    }

    return {
      it, rules, hardFails, softFails, allFails, warns, tags,
      decision, autoDecision, autoSummary, manualOverride, rescued, isHot, isVa, isCn, held, summary, exitReasons,
      hasMissingWarn, vol30d,
      sizeUsd: isEtf ? (it.aum ?? null) : (it.mc ?? null),
      trend30: calcTrend30(it.cl),
      deduped: false,
    };
  }

  function evaluateAll() {
    const asOf = state.meta?.asOf || new Date().toISOString().slice(0, 10);
    const list = state.items.map((it) => evalOne(it, state.params, asOf));

    // 多類別股去重：同一 CIK（普通股）保留 30 日均成交額最高者
    if (state.params.dedupe) {
      const byCik = new Map();
      for (const ev of list) {
        if (ev.it.t !== 'stock' || !ev.it.cik) continue;
        if (ev.it.st !== 'common' && ev.it.st !== 'adr') continue;
        const arr = byCik.get(ev.it.cik) || [];
        arr.push(ev);
        byCik.set(ev.it.cik, arr);
      }
      for (const arr of byCik.values()) {
        if (arr.length <= 1) continue;
        arr.sort((a, b) => (b.it.dv || 0) - (a.it.dv || 0));
        for (let i = 1; i < arr.length; i++) {
          const sec = arr[i];
          sec.isSecondaryClass = true;
          sec.dedupedInto = arr[0].it.s;
          sec.dedupedPrimaryDv = arr[0].it.dv || 0;
          const ma = state.manualAdmits[sec.it.s];
          if (ma) {
            sec.deduped = false;
            sec.manualOverride = { ...ma, autoDecision: 'dedupe', autoSummary: `多類別去重剔除（主力股種 ${arr[0].it.s}）` };
            sec.decision = 'admit';
            sec.summary = `原多類別去重剔除（主力 ${arr[0].it.s}），已人工覆核納入`;
          } else {
            sec.deduped = true;
          }
        }
      }
    }
    state.evals = list;
    state.evalCache.set(state.preset, list);
  }

  function renderPresetBar() {
    const box = $('#preset-seg');
    if (!box) return;
    const builtIn = [
      { id: 'growth', name: PRESETS.growth.name, isCustom: false },
      { id: 'conservative', name: PRESETS.conservative.name, isCustom: false },
    ];
    const all = [...builtIn, ...state.customSchemes.map((s) => ({ ...s, isCustom: true }))];
    box.innerHTML = all.map((s) => {
      const act = s.id === state.preset ? 'active' : '';
      if (!s.isCustom) {
        return `<button type="button" data-preset="${esc(s.id)}" class="seg-btn ${act}">${esc(s.name)}</button>`;
      }
      return `<button type="button" data-preset="${esc(s.id)}" class="seg-btn ${act} inline-flex items-center gap-1.5 pr-1.5 max-w-[180px]" title="${esc(s.name)}">
        <span class="truncate">${esc(s.name)}</span>
        <span data-del-scheme="${esc(s.id)}" class="w-4 h-4 rounded-full inline-grid place-items-center text-[10px] opacity-55 hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/15 shrink-0" title="刪除此自訂方案" aria-label="刪除 ${esc(s.name)}">✕</span>
      </button>`;
    }).join('');
  }

  function switchScheme(id) {
    const scheme = getSchemeById(id);
    if (!scheme) return;
    state.preset = scheme.id;
    state.params = { ...scheme.params };
    saveLocal();
    // 已計算過的方案直接從記憶體快取瞬間切換，完全免重算
    if (state.evalCache.has(scheme.id)) {
      state.evals = state.evalCache.get(scheme.id);
    } else {
      evaluateAll();
    }
    state.filters.page = 1;
    applyFilters();
    renderPresetBar();
    renderList();
    syncDynamicParamTexts();
    renderRulesAndSources();
    if (state.nav === 'hot') renderHotStocks();
    if (state.nav === 'va') renderVirtualAssets();
    if (state.nav === 'ixic') renderIxicView();
    if (state.nav === 'catalog') renderCatalogView();
    if (state.nav === 'excl') renderExclusions();
    if (state.drawerSym) openDrawer(state.drawerSym);
    toast(`已切換至「${scheme.name}」`);
  }

  let pendingDeleteSchemeId = null;
  function closeConfirmModal() {
    pendingDeleteSchemeId = null;
    const m = $('#confirm-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  }
  function openDeleteSchemeConfirm(id) {
    const scheme = state.customSchemes.find((s) => s.id === id);
    if (!scheme) return;
    pendingDeleteSchemeId = id;
    const msg = $('#confirm-msg');
    if (msg) msg.innerHTML = `即將刪除自訂方案 <strong class="text-[#121317] dark:text-white">「${esc(scheme.name)}」</strong>，刪除後該方案的門檻設定無法復原。`;
    const m = $('#confirm-modal');
    if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
  }

  function deleteCustomScheme(id) {
    const idx = state.customSchemes.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const removed = state.customSchemes[idx];
    state.customSchemes.splice(idx, 1);
    state.evalCache.delete(id);
    if (state.preset === id) {
      const fallback = state.customSchemes[idx - 1]?.id || state.customSchemes[0]?.id || 'growth';
      switchScheme(fallback);
    } else {
      saveLocal();
      renderPresetBar();
    }
    toast(`已刪除自訂方案「${removed.name}」`);
  }

  // =========================================================================
  // 5. 篩選、排序與 KPI
  // =========================================================================
  const DECISION_RANK = { admit: 1, review: 2, exit: 3, reject: 4 };

  function sortEvaluations(list, sortKey, sortDir = 'desc') {
    const dir = sortDir === 'asc' ? 1 : -1;
    const numVal = (e) => {
      if (sortKey === 'dv') return e.it.dv;
      if (sortKey === 'size') return e.sizeUsd;
      if (sortKey === 'price') return (state.liveQuotes[e.it.s]?.px ?? e.it.px);
      if (sortKey === 'chg') return (state.liveQuotes[e.it.s]?.chg ?? e.it.chg);
      if (sortKey === 'trend') return e.trend30;
      if (sortKey === 'decision') return DECISION_RANK[e.decision] ?? 9;
      return null;
    };
    return list.slice().sort((a, b) => {
      if (sortKey === 'symbol') return a.it.s.localeCompare(b.it.s) * dir;
      if (sortKey === 'listing') {
        const av = a.it.ld || '', bv = b.it.ld || '';
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;
        return av.localeCompare(bv) * dir;
      }
      const av = numVal(a), bv = numVal(b);
      const aMiss = av == null || !isFinite(av);
      const bMiss = bv == null || !isFinite(bv);
      if (aMiss && bMiss) return a.it.s.localeCompare(b.it.s);
      if (aMiss) return 1;
      if (bMiss) return -1;
      if (av !== bv) return (av - bv) * dir;
      return (b.it.dv || -1) - (a.it.dv || -1);
    });
  }

  function syncSortHeaders(selector, attr, sortKey, sortDir, selectEl) {
    $$(selector).forEach((th) => {
      const active = th.dataset[attr] === sortKey;
      th.classList.toggle('active', active);
      const arrow = th.querySelector('.sort-arrow');
      if (arrow) arrow.textContent = active ? (sortDir === 'asc' ? '↑' : '↓') : '↕';
    });
    if (selectEl && selectEl.value !== sortKey) selectEl.value = sortKey;
  }

  function applyFilters() {
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    const active = state.evals.filter((e) => !e.deduped);

    // KPI（反映目前資產切頁前的全市場）
    const admit = active.filter((e) => e.decision === 'admit');
    const review = active.filter((e) => e.decision === 'review');
    const reject = active.filter((e) => e.decision === 'reject' || e.decision === 'exit');
    const hotIn = active.filter((e) => e.isHot && (e.decision === 'admit' || e.decision === 'review'));
    const rescuedCnt = review.filter((e) => e.rescued).length;

    const fmtKpiSub = (list) => {
      const st = list.filter((e) => e.it.t === 'stock').length;
      const etf = list.length - st;
      const hot = list.filter((e) => e.isHot).length;
      const cn = list.filter((e) => e.isCn).length;
      return `股票 ${st.toLocaleString()} ／ ETF ${etf.toLocaleString()} · 含熱門 ${hot.toLocaleString()} · 中概 ${cn.toLocaleString()}`;
    };

    $('#kpi-admit').textContent = admit.length.toLocaleString();
    $('#kpi-admit-sub').textContent = fmtKpiSub(admit);
    $('#kpi-review').textContent = review.length.toLocaleString();
    $('#kpi-review-sub').textContent = fmtKpiSub(review);
    $('#kpi-reject').textContent = reject.length.toLocaleString();
    $('#kpi-reject-sub').textContent = fmtKpiSub(reject);
    const dedupedList = state.evals.filter((e) => e.deduped);
    if ($('#kpi-dedupe')) {
      $('#kpi-dedupe').textContent = dedupedList.length.toLocaleString();
      $('#kpi-dedupe-sub').textContent = state.params.dedupe
        ? `同公司次要股種 · 點擊查清單`
        : '去重已關閉 · 全量計入';
    }

    let out = active;
    if (f.asset !== 'all') out = out.filter((e) => e.it.t === f.asset);
    if (f.status === 'pool') out = out.filter((e) => e.decision === 'admit' || e.decision === 'review' || e.decision === 'exit');
    else if (f.status === 'admit') out = out.filter((e) => e.decision === 'admit');
    else if (f.status === 'review') out = out.filter((e) => e.decision === 'review');
    else if (f.status === 'reject') out = out.filter((e) => e.decision === 'reject' || e.decision === 'exit');
    if (f.hotOnly) out = out.filter((e) => e.isHot);
    if (f.mineOnly) out = out.filter((e) => e.held);
    if (f.cnOnly) out = out.filter((e) => e.isCn);
    if (f.manualOnly) out = out.filter((e) => Boolean(e.manualOverride));
    const manualTotal = active.filter((e) => Boolean(e.manualOverride)).length;
    if ($('#chip-manual')) {
      $('#chip-manual').textContent = manualTotal ? `✓ 人工覆核納入 (${manualTotal})` : '✓ 人工覆核納入';
    }
    if (q) {
      const qn = normQ(q);
      const secTypeTxt = { warrant: 'warrant 权证', preferred: 'preferred 特别股 优先股', unit: 'unit 单位股', notes: 'notes 债券 票据', right: 'rights 供股权' };
      out = out.filter((e) =>
        e.it.s.toLowerCase().includes(qn) ||
        cnNorm(e.it).includes(qn) ||
        (e.it.n || '').toLowerCase().includes(qn) ||
        (e.it.fn || '').toLowerCase().includes(qn) ||
        (secTypeTxt[e.it.st] || '').includes(qn) ||
        (e.it.sec || '').toLowerCase().includes(qn) ||
        (e.it.ind || '').toLowerCase().includes(qn) ||
        (e.it.cat || '').toLowerCase().includes(qn)
      );
    }

    out = sortEvaluations(out, f.sort, f.sortDir);
    state.filtered = out;
    const maxPage = Math.max(1, Math.ceil(out.length / f.pageSize));
    if (f.page > maxPage) f.page = 1;
  }

  // =========================================================================
  // 6. 渲染：主清單 + 迷你走勢圖
  // =========================================================================
  function sparklineSvg(cl) {
    if (!cl || cl.length < 2) return '<span class="text-xs text-slate-300 dark:text-slate-700">—</span>';
    const w = 88, h = 28, pad = 2;
    const min = Math.min(...cl), max = Math.max(...cl), span = max - min || 1;
    const pts = cl.map((v, i) => `${(pad + (i / (cl.length - 1)) * (w - pad * 2)).toFixed(1)},${(h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1)}`).join(' ');
    const up = cl[cl.length - 1] >= cl[0];
    const color = up ? '#10b981' : '#f43f5e';
    const pct = ((cl[cl.length - 1] / cl[0]) - 1) * 100;
    return `<div class="inline-flex items-center gap-1.5"><svg width="${w}" height="${h}" class="overflow-visible"><polyline fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/></svg><span class="text-[11px] font-medium tabular-nums ${up ? 'up' : 'down'}">${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%</span></div>`;
  }

  function badgeHtml(decision) {
    const m = {
      admit: ['符合准入', 'badge-admit'],
      review: ['待覆核', 'badge-review'],
      reject: ['已剔除', 'badge-reject'],
      exit: ['no buy、可賣出', 'badge-exit'],
    }[decision] || [decision, 'badge-reject'];
    return `<span class="badge ${m[1]}">${m[0]}</span>`;
  }

  function starBtnHtml(sym, held) {
    return `<button data-star="${esc(sym)}" class="p-1.5 rounded-full hover:bg-slate-200/70 dark:hover:bg-slate-700 ${held ? 'text-amber-500' : 'text-slate-300 dark:text-slate-600'}" title="${held ? '取消持倉標記' : '標記為我的持倉'}"><svg viewBox="0 0 24 24" class="w-4 h-4" fill="${held ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z"/></svg></button>`;
  }

  function renderList() {
    const f = state.filters;
    const total = state.filtered.length;
    const maxPage = Math.max(1, Math.ceil(total / f.pageSize));
    const start = (f.page - 1) * f.pageSize;
    const slice = state.filtered.slice(start, start + f.pageSize);

    const cnCnt = state.filtered.filter((e) => e.isCn).length;
    $('#result-count').innerHTML = `顯示 <strong>${total.toLocaleString()}</strong> 檔標的${cnCnt ? ` <span class="text-xs text-slate-500 dark:text-slate-400">（含中概股 ${cnCnt.toLocaleString()} 檔）</span>` : ''}`;
    $('#page-info').textContent = `第 ${f.page} / ${maxPage} 頁（每頁 ${f.pageSize} 筆）`;
    $('#pg-prev').disabled = f.page <= 1;
    $('#pg-next').disabled = f.page >= maxPage;
    $('#empty').classList.toggle('hidden', total > 0);

    // 同步篩選按鈕樣式
    $$('[data-preset]').forEach((b) => b.classList.toggle('active', b.dataset.preset === state.preset));
    $$('[data-asset]').forEach((b) => b.classList.toggle('active', b.dataset.asset === f.asset));
    $$('[data-status]').forEach((b) => b.classList.toggle('active', b.dataset.status === f.status));
    $('#chip-hot').classList.toggle('active', f.hotOnly);
    $('#chip-mine').classList.toggle('active', f.mineOnly);
    $('#chip-cn').classList.toggle('active', f.cnOnly);
    $('#chip-manual')?.classList.toggle('active', f.manualOnly);
    $$('[data-kpi]').forEach((b) => {
      const k = b.dataset.kpi;
      const on = (k === 'hot' && f.hotOnly && f.status === 'pool') || (!f.hotOnly && k === f.status);
      b.classList.toggle('active', on);
    });
    const isCustom = Boolean(getSchemeById(state.preset)?.isCustom);
    $('#custom-dot').classList.toggle('hidden', !isCustom);
    syncSortHeaders('[data-sort-col]', 'sortCol', f.sort, f.sortDir, $('#sort'));

    // 桌面表格
    $('#tbody').innerHTML = slice.map((e) => {
      const it = e.it;
      const q = state.liveQuotes[it.s];
      const px = q ? q.px : it.px;
      const chg = q ? q.chg : it.chg;
      const inlineTags = [
        overrideTagHtml(e),
        it.t === 'etf' ? '<span class="tag tag-etf">ETF</span>' : (it.st === 'adr' ? '<span class="tag tag-adr">ADR</span>' : ''),
        e.isCn ? '<span class="tag tag-cn">中概股</span>' : '',
        e.isHot ? `<span class="tag tag-hot">${HOT_ICO}熱門</span>` : '',
        ...e.tags.slice(0, 2).map((t) => `<span class="tag ${t.cls}">${t.cls === 'tag-va' ? `${VA_ICO}虛擬資產` : esc(t.label)}</span>`),
      ].filter(Boolean).join(' ');
      const ldTxt = it.ld ? ((it.lsrc || '').includes('年份') ? `${it.ld.slice(0, 4)}年` : it.ld) : '—';

      return `<tr class="row" data-open="${esc(it.s)}">
        <td class="td pr-0">${starBtnHtml(it.s, e.held)}</td>
        <td class="td">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-bold text-slate-900 dark:text-white">${esc(it.s)}</span>
            ${it.cn ? `<span class="text-xs font-medium text-slate-700 dark:text-slate-200">${esc(it.cn)}</span>` : ''}
            ${inlineTags}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">${esc(it.n)} <span class="text-slate-400">· ${esc(it.ex || '—')}</span></div>
        </td>
        <td class="td text-right">
          <div class="px-box" data-px-box="${esc(it.s)}">
            <div class="font-semibold" data-px-val="${esc(it.s)}">${fmtPrice(px)}</div>
            <div class="text-xs ${(chg ?? 0) >= 0 ? 'up' : 'down'}" data-chg-val="${esc(it.s)}">${fmtChg(chg)}${q ? ' <span class="text-[10px] text-emerald-500">●</span>' : ''}</div>
          </div>
        </td>
        <td class="td text-center">${sparklineSvg(it.cl)}</td>
        <td class="td text-right font-medium">${fmtSize(e.sizeUsd)}</td>
        <td class="td text-right">
          <div class="font-medium">${fmtDv(it.dv)}</div>
          ${it.nd === 1 ? '<div class="text-[10px] text-amber-500">單日估算</div>' : ''}
        </td>
        <td class="td text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">${esc(ldTxt)}</td>
        <td class="td">
          ${badgeHtml(e.decision)}
          ${e.summary ? `<div class="reason mt-0.5" title="${esc(e.summary)}">${esc(e.summary)}</div>` : ''}
        </td>
      </tr>`;
    }).join('');

    // 手機卡片
    $('#mobile-list').innerHTML = slice.map((e) => {
      const it = e.it;
      const q = state.liveQuotes[it.s];
      const px = q ? q.px : it.px;
      const chg = q ? q.chg : it.chg;
      return `<div class="p-4 row" data-open="${esc(it.s)}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-base">${esc(it.s)}</span>
              ${it.cn ? `<span class="text-xs font-medium text-slate-700 dark:text-slate-200">${esc(it.cn)}</span>` : ''}
              ${it.t === 'etf' ? '<span class="tag tag-etf">ETF</span>' : ''}
              ${e.isCn ? '<span class="tag tag-cn">中概股</span>' : ''}
              ${overrideTagHtml(e)}
              ${e.isVa ? `<span class="tag tag-va">${VA_ICO}虛擬資產</span>` : ''}
              ${e.isHot ? `<span class="tag tag-hot">${HOT_ICO}</span>` : ''}
              ${badgeHtml(e.decision)}
            </div>
            <div class="text-xs text-slate-500 truncate mt-0.5">${esc(it.n)}</div>
          </div>
          <div class="text-right shrink-0 px-box" data-px-box="${esc(it.s)}">
            <div class="font-semibold" data-px-val="${esc(it.s)}">${fmtPrice(px)}</div>
            <div class="text-xs ${(chg ?? 0) >= 0 ? 'up' : 'down'}" data-chg-val="${esc(it.s)}">${fmtChg(chg)}${q ? ' <span class="text-[10px] text-emerald-500">●</span>' : ''}</div>
          </div>
        </div>
        <div class="flex items-center justify-between text-xs text-slate-500 mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span>${it.t === 'etf' ? 'AUM' : '市值'} <strong class="text-slate-700 dark:text-slate-200">${fmtSize(e.sizeUsd)}</strong></span>
          <span>30日均額 <strong class="text-slate-700 dark:text-slate-200">${fmtDv(it.dv)}</strong></span>
          <span>${e.summary ? esc(e.summary) : (it.ld || '—')}</span>
        </div>
      </div>`;
    }).join('');
    scheduleLiveSync();
  }

  // =========================================================================
  // 6.4 渲染：熱門股票區 Tab
  // =========================================================================
  function renderHotStocks() {
    const f = state.hotFilters;
    const q = f.q.trim().toLowerCase();
    const allHot = state.evals.filter((e) => !e.deduped && e.isHot);
    const admitCnt = allHot.filter((e) => e.decision === 'admit').length;
    const reviewCnt = allHot.filter((e) => e.decision === 'review').length;
    const rejectCnt = allHot.filter((e) => e.decision === 'reject' || e.decision === 'exit').length;

    $('#hot-cnt-all').textContent = allHot.length.toLocaleString();
    $('#hot-cnt-admit').textContent = admitCnt.toLocaleString();
    $('#hot-cnt-review').textContent = reviewCnt.toLocaleString();
    if ($('#hot-cnt-reject')) $('#hot-cnt-reject').textContent = rejectCnt.toLocaleString();

    let out = allHot;
    if (f.asset === 'stock' || f.asset === 'etf') out = out.filter((e) => e.it.t === f.asset);
    else if (f.asset === 'watchlist') out = out.filter((e) => e.it.hotList);
    if (f.status === 'admit') out = out.filter((e) => e.decision === 'admit');
    else if (f.status === 'review') out = out.filter((e) => e.decision === 'review');
    else if (f.status === 'reject') out = out.filter((e) => e.decision === 'reject' || e.decision === 'exit');
    if (q) {
      const qn = normQ(q);
      out = out.filter((e) =>
        e.it.s.toLowerCase().includes(qn) ||
        cnNorm(e.it).includes(qn) ||
        (e.it.n || '').toLowerCase().includes(qn) ||
        (e.it.fn || '').toLowerCase().includes(qn) ||
        (e.it.sec || '').toLowerCase().includes(qn) ||
        (e.it.cat || '').toLowerCase().includes(qn)
      );
    }

    out = sortEvaluations(out, f.sort, f.sortDir);
    state.hotFiltered = out;

    const total = out.length;
    const cnCnt = out.filter((e) => e.isCn).length;
    const maxPage = Math.max(1, Math.ceil(total / f.pageSize));
    if (f.page > maxPage) f.page = 1;
    const start = (f.page - 1) * f.pageSize;
    const slice = out.slice(start, start + f.pageSize);

    $('#hot-result-count').innerHTML = `顯示 <strong>${total.toLocaleString()}</strong> 檔熱門標的${cnCnt ? ` <span class="text-xs text-slate-400">（含中概股 ${cnCnt}）</span>` : ''}`;
    $('#hot-page-info').textContent = `第 ${f.page} / ${maxPage} 頁（每頁 ${f.pageSize} 筆）`;
    $('#hot-pg-prev').disabled = f.page <= 1;
    $('#hot-pg-next').disabled = f.page >= maxPage;
    $('#hot-empty').classList.toggle('hidden', total > 0);
    $$('[data-hot-asset]').forEach((b) => b.classList.toggle('active', b.dataset.hotAsset === f.asset));
    $$('[data-hot-status]').forEach((b) => b.classList.toggle('active', b.dataset.hotStatus === f.status));
    syncSortHeaders('[data-hot-sort-col]', 'hotSortCol', f.sort, f.sortDir, $('#hot-sort'));

    $('#hot-tbody').innerHTML = slice.map((e) => {
      const it = e.it;
      const qLive = state.liveQuotes[it.s];
      const px = qLive ? qLive.px : it.px;
      const chg = qLive ? qLive.chg : it.chg;
      const hotTip = it.hotSrc?.length ? `熱度來源：${it.hotSrc.join(' · ')}` : (it.hotList ? '焦點觀察名單' : '30 日均額達高成交熱門線');
      const inlineTags = [
        overrideTagHtml(e),
        `<span class="tag tag-hot" title="${esc(hotTip)}">${HOT_ICO}熱門</span>`,
        ...(it.hotSrc?.length ? [`<span class="tag tag-muted">${esc(it.hotSrc[0])}</span>`] : []),
        it.t === 'etf' ? '<span class="tag tag-etf">ETF</span>' : (it.st === 'adr' ? '<span class="tag tag-adr">ADR</span>' : '<span class="tag tag-muted">個股</span>'),
        e.isCn ? '<span class="tag tag-cn">中概股</span>' : '',
        e.isVa ? `<span class="tag tag-va">${VA_ICO}虛擬資產</span>` : '',
      ].filter(Boolean).join(' ');
      const ldTxt = it.ld ? ((it.lsrc || '').includes('年份') ? `${it.ld.slice(0, 4)}年` : it.ld) : '—';

      return `<tr class="row" data-open="${esc(it.s)}">
        <td class="td pr-0">${starBtnHtml(it.s, e.held)}</td>
        <td class="td">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-bold text-slate-900 dark:text-white">${esc(it.s)}</span>
            ${it.cn ? `<span class="text-xs font-medium text-slate-700 dark:text-slate-200">${esc(it.cn)}</span>` : ''}
            ${inlineTags}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[280px]">${esc(it.n)} <span class="text-slate-400">· ${esc(it.ex || '—')}</span></div>
        </td>
        <td class="td text-right">
          <div class="px-box" data-px-box="${esc(it.s)}">
            <div class="font-semibold" data-px-val="${esc(it.s)}">${fmtPrice(px)}</div>
            <div class="text-xs ${(chg ?? 0) >= 0 ? 'up' : 'down'}" data-chg-val="${esc(it.s)}">${fmtChg(chg)}${qLive ? ' <span class="text-[10px] text-emerald-500">●</span>' : ''}</div>
          </div>
        </td>
        <td class="td text-center">${sparklineSvg(it.cl)}</td>
        <td class="td text-right font-medium">${fmtSize(e.sizeUsd)}</td>
        <td class="td text-right">
          <div class="font-medium">${fmtDv(it.dv)}</div>
          ${it.nd === 1 ? '<div class="text-[10px] text-amber-500">單日估算</div>' : ''}
        </td>
        <td class="td text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">${esc(ldTxt)}</td>
        <td class="td">
          ${badgeHtml(e.decision)}
          ${e.summary ? `<div class="reason mt-0.5">${esc(e.summary)}</div>` : ''}
        </td>
      </tr>`;
    }).join('');

    $('#hot-mobile-list').innerHTML = slice.map((e) => {
      const it = e.it;
      const qLive = state.liveQuotes[it.s];
      const px = qLive ? qLive.px : it.px;
      const chg = qLive ? qLive.chg : it.chg;
      return `<div class="p-4 row" data-open="${esc(it.s)}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-base">${esc(it.s)}</span>
              ${it.cn ? `<span class="text-xs font-medium text-slate-700 dark:text-slate-200">${esc(it.cn)}</span>` : ''}
              <span class="tag tag-hot">${HOT_ICO}熱門</span>
              ${e.isCn ? '<span class="tag tag-cn">中概股</span>' : ''}
              ${badgeHtml(e.decision)}
            </div>
            <div class="text-xs text-slate-500 truncate mt-0.5">${esc(it.n)}</div>
          </div>
          <div class="text-right shrink-0 px-box" data-px-box="${esc(it.s)}">
            <div class="font-semibold" data-px-val="${esc(it.s)}">${fmtPrice(px)}</div>
            <div class="text-xs ${(chg ?? 0) >= 0 ? 'up' : 'down'}" data-chg-val="${esc(it.s)}">${fmtChg(chg)}${qLive ? ' <span class="text-[10px] text-emerald-500">●</span>' : ''}</div>
          </div>
        </div>
        <div class="flex items-center justify-between text-xs text-slate-500 mt-2.5 pt-2 border-t border-slate-100 dark:border-white/10">
          <span>${it.t === 'etf' ? 'AUM' : '市值'} <strong class="text-slate-700 dark:text-slate-200">${fmtSize(e.sizeUsd)}</strong></span>
          <span>30日均額 <strong class="text-slate-700 dark:text-slate-200">${fmtDv(it.dv)}</strong></span>
          <span>${it.ld || '—'}</span>
        </div>
      </div>`;
    }).join('');
    scheduleLiveSync();
  }

  // =========================================================================
  // 6.5 渲染：虛擬資產專區 Tab
  // =========================================================================
  function renderVirtualAssets() {
    const f = state.vaFilters;
    const q = f.q.trim().toLowerCase();
    const allVa = state.evals.filter((e) => !e.deduped && e.isVa);
    const stockCnt = allVa.filter((e) => e.it.t === 'stock').length;
    const etfCnt = allVa.filter((e) => e.it.t === 'etf').length;

    $('#va-cnt-all').textContent = allVa.length.toLocaleString();
    $('#va-cnt-stock').textContent = stockCnt.toLocaleString();
    $('#va-cnt-etf').textContent = etfCnt.toLocaleString();

    let out = allVa;
    if (f.asset !== 'all') out = out.filter((e) => e.it.t === f.asset);
    if (q) {
      const qn = normQ(q);
      out = out.filter((e) =>
        e.it.s.toLowerCase().includes(qn) ||
        cnNorm(e.it).includes(qn) ||
        (e.it.n || '').toLowerCase().includes(qn) ||
        (e.it.fn || '').toLowerCase().includes(qn) ||
        (e.it.cat || '').toLowerCase().includes(qn)
      );
    }

    out = sortEvaluations(out, f.sort, f.sortDir);
    state.vaFiltered = out;

    const total = out.length;
    const maxPage = Math.max(1, Math.ceil(total / f.pageSize));
    if (f.page > maxPage) f.page = 1;
    const start = (f.page - 1) * f.pageSize;
    const slice = out.slice(start, start + f.pageSize);

    $('#va-result-count').innerHTML = `顯示 <strong>${total.toLocaleString()}</strong> 檔虛擬資產標的`;
    $('#va-page-info').textContent = `第 ${f.page} / ${maxPage} 頁（每頁 ${f.pageSize} 筆）`;
    $('#va-pg-prev').disabled = f.page <= 1;
    $('#va-pg-next').disabled = f.page >= maxPage;
    $('#va-empty').classList.toggle('hidden', total > 0);
    $$('[data-va-asset]').forEach((b) => b.classList.toggle('active', b.dataset.vaAsset === f.asset));
    syncSortHeaders('[data-va-sort-col]', 'vaSortCol', f.sort, f.sortDir, $('#va-sort'));

    $('#va-tbody').innerHTML = slice.map((e) => {
      const it = e.it;
      const qLive = state.liveQuotes[it.s];
      const px = qLive ? qLive.px : it.px;
      const chg = qLive ? qLive.chg : it.chg;
      const otherTags = e.tags.filter((t) => t.cls !== 'tag-va').slice(0, 2);
      const inlineTags = [
        `<span class="tag tag-va">${VA_ICO}虛擬資產</span>`,
        it.t === 'etf' ? '<span class="tag tag-etf">ETF</span>' : (it.st === 'adr' ? '<span class="tag tag-adr">ADR</span>' : '<span class="tag tag-muted">個股</span>'),
        e.isHot ? `<span class="tag tag-hot">${HOT_ICO}熱門</span>` : '',
        ...otherTags.map((t) => `<span class="tag ${t.cls}">${esc(t.label)}</span>`),
      ].filter(Boolean).join(' ');
      const ldTxt = it.ld ? ((it.lsrc || '').includes('年份') ? `${it.ld.slice(0, 4)}年` : it.ld) : '—';

      return `<tr class="row" data-open="${esc(it.s)}">
        <td class="td pr-0">${starBtnHtml(it.s, e.held)}</td>
        <td class="td">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-bold text-slate-900 dark:text-white">${esc(it.s)}</span>
            ${it.cn ? `<span class="text-xs font-medium text-slate-700 dark:text-slate-200">${esc(it.cn)}</span>` : ''}
            ${inlineTags}
          </div>
          <div class="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[280px]">${esc(it.n)} <span class="text-slate-400">· ${esc(it.ex || '—')}</span></div>
        </td>
        <td class="td text-right">
          <div class="px-box" data-px-box="${esc(it.s)}">
            <div class="font-semibold" data-px-val="${esc(it.s)}">${fmtPrice(px)}</div>
            <div class="text-xs ${(chg ?? 0) >= 0 ? 'up' : 'down'}" data-chg-val="${esc(it.s)}">${fmtChg(chg)}${qLive ? ' <span class="text-[10px] text-emerald-500">●</span>' : ''}</div>
          </div>
        </td>
        <td class="td text-center">${sparklineSvg(it.cl)}</td>
        <td class="td text-right font-medium">${fmtSize(e.sizeUsd)}</td>
        <td class="td text-right">
          <div class="font-medium">${fmtDv(it.dv)}</div>
          ${it.nd === 1 ? '<div class="text-[10px] text-amber-500">單日估算</div>' : ''}
        </td>
        <td class="td text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">${esc(ldTxt)}</td>
        <td class="td">
          ${badgeHtml(e.decision)}
          <div class="reason mt-0.5">${it.t === 'etf' ? '虛擬資產 ETF（硬性排除）' : '虛擬資產個股（硬性排除）'}</div>
        </td>
      </tr>`;
    }).join('');

    $('#va-mobile-list').innerHTML = slice.map((e) => {
      const it = e.it;
      const qLive = state.liveQuotes[it.s];
      const px = qLive ? qLive.px : it.px;
      const chg = qLive ? qLive.chg : it.chg;
      return `<div class="p-4 row" data-open="${esc(it.s)}">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-base">${esc(it.s)}</span>
              ${it.cn ? `<span class="text-xs font-medium text-slate-700 dark:text-slate-200">${esc(it.cn)}</span>` : ''}
              <span class="tag tag-va">${VA_ICO}虛擬資產</span>
              ${it.t === 'etf' ? '<span class="tag tag-etf">ETF</span>' : '<span class="tag tag-muted">個股</span>'}
              ${badgeHtml(e.decision)}
            </div>
            <div class="text-xs text-slate-500 truncate mt-0.5">${esc(it.n)}</div>
          </div>
          <div class="text-right shrink-0 px-box" data-px-box="${esc(it.s)}">
            <div class="font-semibold" data-px-val="${esc(it.s)}">${fmtPrice(px)}</div>
            <div class="text-xs ${(chg ?? 0) >= 0 ? 'up' : 'down'}" data-chg-val="${esc(it.s)}">${fmtChg(chg)}${qLive ? ' <span class="text-[10px] text-emerald-500">●</span>' : ''}</div>
          </div>
        </div>
        <div class="flex items-center justify-between text-xs text-slate-500 mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <span>${it.t === 'etf' ? 'AUM' : '市值'} <strong class="text-slate-700 dark:text-slate-200">${fmtSize(e.sizeUsd)}</strong></span>
          <span>30日均額 <strong class="text-slate-700 dark:text-slate-200">${fmtDv(it.dv)}</strong></span>
          <span>${it.ld || '—'}</span>
        </div>
      </div>`;
    }).join('');
    scheduleLiveSync();
  }

  // =========================================================================
  // 6.6 渲染：納斯達克綜合指數 (^IXIC) 成分股對照專區
  // =========================================================================
  function renderIxicAnalytics(allIxic) {
    const excl = allIxic
      .filter((e) => e.deduped || e.decision === 'reject' || e.decision === 'exit')
      .sort((a, b) => (b.it.dv || 0) - (a.it.dv || 0));
    const totalExcl = excl.length;
    if ($('#ixic-excl-summary')) {
      const pct = allIxic.length ? ((totalExcl / allIxic.length) * 100).toFixed(1) : '0.0';
      $('#ixic-excl-summary').textContent = `共排除 ${totalExcl.toLocaleString()} / ${allIxic.length.toLocaleString()} 檔（${pct}%）`;
    }

    // 1. 互斥大類分佈（供餅圖）
    const catDedupe = excl.filter((e) => e.deduped).length;
    const catHard = excl.filter((e) => !e.deduped && e.hardFails.length > 0).length;
    const catSoft = excl.filter((e) => !e.deduped && !e.hardFails.length).length;

    // 2. 各條具體原因統計（供柱狀圖＋表格）
    const stat = new Map();
    for (const e of excl) {
      if (e.deduped) {
        const lbl = '多類別去重剔除';
        const cur = stat.get(lbl) || { label: lbl, hits: 0, sole: 0, soleSamples: [], hitSamples: [] };
        cur.hits++;
        cur.sole++;
        if (cur.soleSamples.length < 4) cur.soleSamples.push(e.it.s);
        if (cur.hitSamples.length < 3) cur.hitSamples.push(e.it.s);
        stat.set(lbl, cur);
        continue;
      }
      const seen = new Set();
      const isSole = e.allFails.length === 1;
      for (const f of e.allFails) {
        if (seen.has(f.label)) continue;
        seen.add(f.label);
        const cur = stat.get(f.label) || { label: f.label, hits: 0, sole: 0, soleSamples: [], hitSamples: [] };
        cur.hits++;
        if (isSole) {
          cur.sole++;
          if (cur.soleSamples.length < 4) cur.soleSamples.push(e.it.s);
        }
        if (cur.hitSamples.length < 3) cur.hitSamples.push(e.it.s);
        stat.set(f.label, cur);
      }
    }
    const rows = [...stat.values()].sort((a, b) => b.hits - a.hits).slice(0, 10);
    const wb = state.params.warnBandPct || 0;
    const soleHdr = wb > 0
      ? `只差這條<span class="block text-[10px] font-normal text-slate-400">超${wb}%緩衝帶</span>`
      : '只差這條';
    const soleLegend = wb > 0 ? `只差這條（超 ${wb}% 緩衝帶）` : '只差這條';

    const tblEl = $('#ixic-excl-table');
    if (tblEl) {
      const renderSample = (r) => {
        if (r.soleSamples.length) {
          return r.soleSamples.map((s) => `<button type="button" data-open="${esc(s)}" class="text-amber-700 dark:text-amber-400 font-medium hover:underline mr-1.5">${esc(s)}</button>`).join('');
        }
        const hl = r.hitSamples.map((s) => `<button type="button" data-open="${esc(s)}" class="text-slate-500 dark:text-slate-400 hover:text-brand hover:underline mr-1">${esc(s)}</button>`).join('');
        return `<span class="text-slate-400">無</span>${hl ? `<span class="text-[11px] text-slate-400 ml-1">（命中例：${hl}）</span>` : ''}`;
      };
      tblEl.innerHTML = rows.length
        ? `<table class="w-full text-xs"><thead><tr class="border-b border-slate-200 dark:border-slate-800 text-slate-500"><th class="py-2 text-left">排除原因</th><th class="py-2 text-right">命中檔數</th><th class="py-2 text-right">佔被排除比</th><th class="py-2 text-right leading-tight">${soleHdr}</th><th class="py-2 pl-3 text-left">只差這條代表</th></tr></thead><tbody class="divide-y divide-slate-100 dark:divide-slate-800">${rows.map((r) => {
            const share = totalExcl ? ((r.hits / totalExcl) * 100).toFixed(1) : '0.0';
            return `<tr><td class="py-2 font-medium">${esc(r.label)}</td><td class="py-2 text-right tabular-nums">${r.hits.toLocaleString()}</td><td class="py-2 text-right tabular-nums text-slate-500">${share}%</td><td class="py-2 text-right font-semibold tabular-nums ${r.sole > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-300 dark:text-slate-700 font-normal'}">${r.sole.toLocaleString()}</td><td class="py-2 pl-3">${renderSample(r)}</td></tr>`;
          }).join('')}</tbody></table>`
        : '<div class="py-6 text-center text-xs text-slate-400">目前沒有被排除的納指成分股</div>';
    }

    if (typeof Chart !== 'undefined') {
      const dark = document.documentElement.classList.contains('dark');
      const txtColor = dark ? '#cbd5e1' : '#334155';
      const gridColor = dark ? 'rgba(148,163,184,0.1)' : 'rgba(15,23,42,0.06)';

      // 餅圖（Doughnut）
      if (state.charts['#chart-ixic-pie']) state.charts['#chart-ixic-pie'].destroy();
      const pieCanvas = $('#chart-ixic-pie');
      if (pieCanvas) {
        const pieData = [catSoft, catHard, catDedupe];
        const pieLabels = [
          `僅量化門檻未達 (${catSoft.toLocaleString()})`,
          `觸發硬性紅線 (${catHard.toLocaleString()})`,
          `多類別去重剔除 (${catDedupe.toLocaleString()})`,
        ];
        state.charts['#chart-ixic-pie'] = new Chart(pieCanvas, {
          type: 'doughnut',
          data: {
            labels: pieLabels,
            datasets: [{
              data: pieData,
              backgroundColor: ['#3b82f6', '#f43f5e', '#6366f1'],
              borderColor: dark ? '#11131a' : '#ffffff',
              borderWidth: 2,
            }],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '58%',
            plugins: {
              legend: {
                position: 'right',
                labels: { color: txtColor, font: { size: 11 }, boxWidth: 12, padding: 12 },
              },
              tooltip: {
                callbacks: {
                  label: (ctx) => {
                    const v = ctx.raw || 0;
                    const p = totalExcl ? ((v / totalExcl) * 100).toFixed(1) : '0.0';
                    return ` ${v.toLocaleString()} 檔（${p}%）`;
                  },
                },
              },
            },
          },
        });
      }

      // 柱狀圖（Horizontal Bar）
      if (state.charts['#chart-ixic-bar']) state.charts['#chart-ixic-bar'].destroy();
      const barCanvas = $('#chart-ixic-bar');
      if (barCanvas) {
        const top8 = rows.slice(0, 8);
        state.charts['#chart-ixic-bar'] = new Chart(barCanvas, {
          type: 'bar',
          data: {
            labels: top8.map((r) => r.label),
            datasets: [
              { label: '命中總數', data: top8.map((r) => r.hits), backgroundColor: '#0284c7', borderRadius: 6 },
              { label: soleLegend, data: top8.map((r) => r.sole), backgroundColor: '#f59e0b', borderRadius: 6 },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: txtColor, font: { size: 11 } } } },
            scales: {
              x: { ticks: { color: dark ? '#94a3b8' : '#64748b' }, grid: { color: gridColor } },
              y: { ticks: { color: txtColor, font: { size: 11 } }, grid: { display: false } },
            },
          },
        });
      }
    }
  }

  function renderIxicView() {
    const tbody = $('#ixic-tbody');
    if (!tbody) return;
    const f = state.ixicFilters;
    const allIxic = state.evals.filter((e) =>
      e.it.t === 'stock' && e.it.ex === 'NASDAQ' && (e.it.st === 'common' || e.it.st === 'adr')
    );
    renderIxicAnalytics(allIxic);
    const admitCnt = allIxic.filter((e) => !e.deduped && e.decision === 'admit').length;
    const reviewCnt = allIxic.filter((e) => !e.deduped && e.decision === 'review').length;
    const exclCnt = allIxic.filter((e) => e.deduped || e.decision === 'reject' || e.decision === 'exit').length;
    const manualCnt = allIxic.filter((e) => Boolean(e.manualOverride)).length;

    $('#ixic-cnt-all').textContent = allIxic.length.toLocaleString();
    $('#ixic-cnt-admit').textContent = admitCnt.toLocaleString();
    $('#ixic-cnt-review').textContent = reviewCnt.toLocaleString();
    $('#ixic-cnt-excl').textContent = exclCnt.toLocaleString();

    $$('[data-ixic-status]').forEach((b) => {
      const st = b.dataset.ixicStatus;
      b.classList.toggle('active', st === f.status);
      if (st === 'manual') b.textContent = manualCnt ? `✓ 已人工納入 (${manualCnt})` : '✓ 已人工納入';
    });

    let out = allIxic;
    if (f.status === 'excl') out = out.filter((e) => e.deduped || e.decision === 'reject' || e.decision === 'exit');
    else if (f.status === 'review') out = out.filter((e) => !e.deduped && e.decision === 'review');
    else if (f.status === 'admit') out = out.filter((e) => !e.deduped && e.decision === 'admit');
    else if (f.status === 'manual') out = out.filter((e) => Boolean(e.manualOverride));

    if (f.reason === 'soft') out = out.filter((e) => !e.deduped && !e.hardFails.length && e.softFails.length > 0);
    else if (f.reason === 'hard') out = out.filter((e) => !e.deduped && e.hardFails.length > 0);
    else if (f.reason === 'dedupe') out = out.filter((e) => e.deduped);

    const q = normQ((f.q || '').trim());
    if (q) {
      out = out.filter((e) =>
        e.it.s.toLowerCase().includes(q) ||
        cnNorm(e.it).includes(q) ||
        (e.it.n || '').toLowerCase().includes(q) ||
        (e.it.fn || '').toLowerCase().includes(q) ||
        (e.it.sec || '').toLowerCase().includes(q) ||
        (e.it.ind || '').toLowerCase().includes(q)
      );
    }

    if (f.sort === 'mc') out = [...out].sort((a, b) => (b.it.mc || 0) - (a.it.mc || 0));
    else if (f.sort === 'symbol') out = [...out].sort((a, b) => a.it.s.localeCompare(b.it.s));
    else out = [...out].sort((a, b) => (b.it.dv || 0) - (a.it.dv || 0));

    state.ixicFiltered = out;
    const total = out.length;
    const maxPage = Math.max(1, Math.ceil(total / f.pageSize));
    if (f.page > maxPage) f.page = 1;
    const start = (f.page - 1) * f.pageSize;
    const slice = out.slice(start, start + f.pageSize);

    $('#ixic-result-count').textContent = `符合 ${total.toLocaleString()} 檔`;
    $('#ixic-page-info').textContent = total
      ? `第 ${f.page} / ${maxPage} 頁（每頁 ${f.pageSize} 筆，共 ${total.toLocaleString()} 檔）`
      : '無符合標的';
    $('#ixic-prev').disabled = f.page <= 1;
    $('#ixic-next').disabled = f.page >= maxPage;

    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="py-10 text-center text-slate-400">查無符合條件的納指成分股</td></tr>';
      return;
    }

    tbody.innerHTML = slice.map((e) => {
      const it = e.it;
      const tags = [
        e.isHot ? `<span class="tag tag-hot">${HOT_ICO}熱門</span>` : '',
        it.st === 'adr' ? '<span class="tag tag-adr">ADR</span>' : '',
        e.isCn ? '<span class="tag tag-cn">中概股</span>' : '',
        e.isVa ? `<span class="tag tag-va">${VA_ICO}虛擬資產</span>` : '',
        overrideTagHtml(e),
      ].filter(Boolean).join(' ');

      let statusHtml = '';
      if (e.deduped) {
        statusHtml = `<span class="badge bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60">多類別去重</span> <span class="text-slate-500 dark:text-slate-400 ml-1">主力 ${esc(e.dedupedInto || '')}</span>`;
      } else if (e.decision === 'admit') {
        statusHtml = `${badgeHtml('admit')}${e.manualOverride ? ` <span class="text-slate-500 dark:text-slate-400 ml-1">${esc(e.summary)}</span>` : ''}`;
      } else {
        const reasonTxt = e.allFails.length
          ? e.allFails.map((x) => x.label).join(' · ')
          : (e.summary || '待覆核');
        statusHtml = `${badgeHtml(e.decision)} <span class="text-slate-500 dark:text-slate-400 ml-1">${esc(reasonTxt)}</span>`;
      }

      let actBtn = '';
      if (e.manualOverride) {
        actBtn = `<button type="button" data-manual-revoke="${esc(it.s)}" class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 transition-colors" title="點擊撤銷人工納入">✓ 已納入 · 撤銷</button>`;
      } else if (!e.deduped && e.decision === 'admit') {
        actBtn = '<span class="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">✓ 已自然納入</span>';
      } else {
        actBtn = `<button type="button" data-manual-admit="${esc(it.s)}" class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#121317] text-white hover:bg-slate-800 dark:bg-white dark:text-[#121317] dark:hover:bg-slate-200 transition-colors">人工覆核納入</button>`;
      }

      return `<tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
        <td class="py-2.5 px-3 font-semibold tabular-nums">
          <button type="button" data-open="${esc(it.s)}" class="text-brand hover:underline">${esc(it.s)}</button>
        </td>
        <td class="py-2.5 px-3">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button type="button" data-open="${esc(it.s)}" class="text-left text-slate-800 dark:text-slate-100 hover:text-brand truncate max-w-[200px]" title="${esc(it.n || it.s)}">${esc(it.cn || it.n || it.s)}</button>
            ${tags}
          </div>
          ${it.cn ? `<div class="text-[11px] text-slate-400 truncate max-w-[240px]">${esc(it.n || '')}</div>` : ''}
        </td>
        <td class="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${fmtSize(it.mc)}</td>
        <td class="py-2.5 px-3 text-right tabular-nums font-medium text-slate-800 dark:text-slate-100">${fmtDv(it.dv)}</td>
        <td class="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${it.px ? fmtPrice(it.px) : '—'}</td>
        <td class="py-2.5 px-3">${statusHtml}</td>
        <td class="py-2.5 px-3 text-right whitespace-nowrap">${actBtn}</td>
      </tr>`;
    }).join('');
  }

  // =========================================================================
  // 6.6 全市場分類總覽（全部 13,000+ 檔：按交易所／市場大類／細分領域 + Excel 匯出）
  // =========================================================================
  const SECTOR_ZH = {
    Technology: '科技 (Technology)',
    Finance: '金融 (Finance)',
    'Health Care': '醫療保健 (Health Care)',
    'Consumer Discretionary': '非必需消費 (Consumer Discretionary)',
    Industrials: '工業 (Industrials)',
    'Real Estate': '房地產 (Real Estate)',
    Energy: '能源 (Energy)',
    Utilities: '公用事業 (Utilities)',
    'Basic Materials': '基礎材料 (Basic Materials)',
    'Consumer Staples': '必需消費 (Consumer Staples)',
    Telecommunications: '電訊 (Telecommunications)',
    Miscellaneous: '其他綜合 (Miscellaneous)',
  };
  const RE_ETF_BOND = /\b(bond|treasury|treasuries|municipal|muni|fixed income|corporate bond|high yield|aggregate bond|short[- ]term|long[- ]term|tips|t-bill|tbill|credit|income fund|floating rate|mortgage|mbs|clo|debt)\b/i;
  const RE_ETF_COMM = /\b(gold|silver|oil|crude|natural gas|commodity|commodities|copper|platinum|palladium|uranium|agriculture|corn|wheat|soybean|metal|metals|bullion)\b/i;
  const RE_ETF_DIV = /\b(dividend|covered call|option income|buywrite|yieldmax|income shares|premium income|high income|monthly income)\b/i;

  function classifyCatalog(e) {
    if (e._cat) return e._cat;
    const it = e.it;
    const nameAll = `${it.n || ''} ${it.fn || ''}`;
    const isEtf = it.t === 'etf';
    const isOtc = RE_OTC_SYM.test(it.s);
    const isSpac = !isEtf && (it.sic === '6770' || RE_SPAC.test(nameAll));
    const isLevEtf = isEtf && RE_ETF_BLOCKED.test(`${it.s} ${nameAll} ${it.cat || ''}`);
    const isSpecial = !isEtf && ['preferred', 'warrant', 'unit', 'notes', 'right'].includes(it.st);

    const exLabel = it.ex === 'F' ? '其他交易所 (F)' : (it.ex || '未標記／場外');

    // 市場大類：股票正股 / ETF / 特殊證券 / OTC 場外（互斥 100%）
    let marketClass = '股票正股';
    if (isOtc) marketClass = 'OTC 場外';
    else if (isEtf) marketClass = 'ETF';
    else if (isSpecial) marketClass = '特殊證券';

    // 細分分類：普通股、ETF（一般/槓桿反向/虛擬資產）、ADR、SPAC、特別股、權證、單位股、債券票據、供股權、OTC 場外代號
    let subClass = '普通股';
    if (isOtc) subClass = 'OTC 場外代號';
    else if (isEtf) {
      if (e.isVa) subClass = 'ETF（虛擬資產）';
      else if (isLevEtf) subClass = 'ETF（槓桿／反向／ETN）';
      else subClass = 'ETF（一般）';
    } else if (it.st === 'preferred') subClass = 'Preferred 特別股';
    else if (it.st === 'warrant') subClass = 'Warrant 權證';
    else if (it.st === 'unit') subClass = 'Unit 單位股';
    else if (it.st === 'notes') subClass = '債券／票據';
    else if (it.st === 'right') subClass = 'Rights 供股權';
    else if (it.st === 'adr') subClass = 'ADR（存託憑證）';
    else if (isSpac) subClass = 'SPAC 殼股';

    let sectorLabel = '';
    if (isEtf) {
      if (e.isVa) sectorLabel = 'ETF — 虛擬資產／加密';
      else if (isLevEtf) sectorLabel = 'ETF — 槓桿／反向／波動率';
      else if (RE_ETF_BOND.test(nameAll)) sectorLabel = 'ETF — 債券／固定收益';
      else if (RE_ETF_COMM.test(nameAll)) sectorLabel = 'ETF — 商品／貴金屬／能源';
      else if (RE_ETF_DIV.test(nameAll)) sectorLabel = 'ETF — 股息／期權收益';
      else sectorLabel = 'ETF — 股票／指數與主題';
    } else if (it.sec) {
      sectorLabel = SECTOR_ZH[it.sec] || it.sec;
    } else if (isSpac) {
      sectorLabel = 'SPAC 空白支票';
    } else {
      sectorLabel = '未分類個股（特殊證券／新股）';
    }

    const indLabel = it.ind || (isEtf ? sectorLabel.replace(/^ETF — /, '') : '未分類');
    e._cat = { exLabel, marketClass, subClass, sectorLabel, indLabel };
    return e._cat;
  }

  function buildCatalogStats(all) {
    const agg = (keyFn) => {
      const m = new Map();
      for (const e of all) {
        const k = keyFn(e);
        let row = m.get(k);
        if (!row) {
          row = { key: k, total: 0, stocks: 0, etfs: 0, admit: 0, review: 0, reject: 0, dedupe: 0 };
          m.set(k, row);
        }
        row.total++;
        if (e.it.t === 'etf') row.etfs++;
        else row.stocks++;
        if (e.deduped) row.dedupe++;
        else if (e.decision === 'admit') row.admit++;
        else if (e.decision === 'review') row.review++;
        else row.reject++;
      }
      return [...m.values()].sort((a, b) => b.total - a.total);
    };
    return {
      byEx: agg((e) => classifyCatalog(e).exLabel),
      byClass: agg((e) => classifyCatalog(e).marketClass),
      bySub: agg((e) => classifyCatalog(e).subClass),
      bySector: agg((e) => classifyCatalog(e).sectorLabel),
    };
  }

  function renderCatalogBreakdown(containerId, rows, totalAll, activeKey, dataAttr, barColor) {
    const el = $(containerId);
    if (!el) return;
    el.innerHTML = rows.map((r) => {
      const pct = totalAll ? (r.total / totalAll) * 100 : 0;
      const isAct = activeKey === r.key;
      const actCls = isAct
        ? 'bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-400 dark:border-indigo-500 ring-1 ring-indigo-300/60 dark:ring-indigo-700/60'
        : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50';
      return `<button type="button" data-${dataAttr}="${esc(r.key)}" class="w-full text-left px-2.5 py-1.5 rounded-xl border transition-colors ${actCls}">
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="font-medium truncate text-slate-800 dark:text-slate-100">${esc(r.key)}</span>
          <span class="tabular-nums shrink-0 text-slate-600 dark:text-slate-300 font-semibold">${r.total.toLocaleString()} <span class="font-normal text-[11px] text-slate-400">(${pct.toFixed(1)}%)</span></span>
        </div>
        <div class="mt-1 flex items-center gap-2">
          <div class="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div class="h-full rounded-full ${barColor}" style="width:${Math.max(1.5, Math.min(100, pct)).toFixed(1)}%"></div>
          </div>
          <span class="text-[10px] text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">准入 ${r.admit.toLocaleString()}</span>
        </div>
      </button>`;
    }).join('');
  }

  function renderCatalogView() {
    const tbody = $('#cat-tbody');
    if (!tbody) return;
    const all = state.evals; // 全市場全部 13,000+ 檔（含去重、特殊證券、OTC）
    const totalAll = all.length;
    const f = state.catalogFilters;

    const badgeEl = $('#cat-total-badge');
    if (badgeEl) badgeEl.textContent = `全量 ${totalAll.toLocaleString()} 檔`;
    const expCntEl = $('#cat-export-cnt');
    if (expCntEl) expCntEl.textContent = totalAll.toLocaleString();

    const stats = buildCatalogStats(all);
    if ($('#cat-ex-cnt')) $('#cat-ex-cnt').textContent = `${stats.byEx.length} 類`;
    if ($('#cat-class-cnt')) $('#cat-class-cnt').textContent = `${stats.byClass.length} 類`;
    if ($('#cat-sub-cnt')) $('#cat-sub-cnt').textContent = `${stats.bySub.length} 類`;
    if ($('#cat-sector-cnt')) $('#cat-sector-cnt').textContent = `${stats.bySector.length} 類`;

    renderCatalogBreakdown('#cat-by-ex', stats.byEx, totalAll, f.ex, 'cat-ex', 'bg-sky-500');
    renderCatalogBreakdown('#cat-by-class', stats.byClass, totalAll, f.cls, 'cat-class', 'bg-indigo-500');
    renderCatalogBreakdown('#cat-by-sub', stats.bySub, totalAll, f.sub, 'cat-sub', 'bg-violet-500');
    renderCatalogBreakdown('#cat-by-sector', stats.bySector, totalAll, f.sector, 'cat-sector', 'bg-emerald-500');

    // 同步下拉選單選項（保留目前選取）
    const fillSelect = (selId, allLabel, rows, curVal) => {
      const sel = $(selId);
      if (!sel) return;
      sel.innerHTML = `<option value="all">${allLabel}</option>` + rows.map((r) =>
        `<option value="${esc(r.key)}"${curVal === r.key ? ' selected' : ''}>${esc(r.key)} (${r.total.toLocaleString()})</option>`
      ).join('');
      sel.value = curVal;
    };
    fillSelect('#cat-f-ex', '全部交易所', stats.byEx, f.ex);
    fillSelect('#cat-f-class', '全部市場大類', stats.byClass, f.cls);
    fillSelect('#cat-f-sub', '全部細分分類', stats.bySub, f.sub);
    fillSelect('#cat-f-sector', '全部產業領域', stats.bySector, f.sector);

    // 細分行業下拉（依目前所選產業領域聯動）
    const indMap = new Map();
    for (const e of all) {
      const c = classifyCatalog(e);
      if (f.sector !== 'all' && c.sectorLabel !== f.sector) continue;
      indMap.set(c.indLabel, (indMap.get(c.indLabel) || 0) + 1);
    }
    const indRows = [...indMap.entries()].map(([key, total]) => ({ key, total })).sort((a, b) => b.total - a.total);
    if (f.ind !== 'all' && !indMap.has(f.ind)) f.ind = 'all';
    fillSelect('#cat-f-ind', '全部細分行業', indRows, f.ind);

    if ($('#cat-f-status')) $('#cat-f-status').value = f.status;
    if ($('#cat-sort')) $('#cat-sort').value = f.sort;

    // 篩選全量標的
    const q = normQ(f.q.trim());
    let list = all.filter((e) => {
      const c = classifyCatalog(e);
      if (f.ex !== 'all' && c.exLabel !== f.ex) return false;
      if (f.cls !== 'all' && c.marketClass !== f.cls) return false;
      if (f.sub !== 'all' && c.subClass !== f.sub) return false;
      if (f.sector !== 'all' && c.sectorLabel !== f.sector) return false;
      if (f.ind !== 'all' && c.indLabel !== f.ind) return false;
      if (f.status === 'dedupe' && !e.deduped) return false;
      if (f.status !== 'all' && f.status !== 'dedupe') {
        if (e.deduped) return false;
        if (f.status === 'reject' && e.decision !== 'reject' && e.decision !== 'exit') return false;
        if (f.status !== 'reject' && e.decision !== f.status) return false;
      }
      if (q) {
        const it = e.it;
        const hit = it.s.toLowerCase().includes(q)
          || (it.n || '').toLowerCase().includes(q)
          || cnNorm(it).includes(q)
          || c.exLabel.toLowerCase().includes(q)
          || c.marketClass.toLowerCase().includes(q)
          || c.subClass.toLowerCase().includes(q)
          || c.sectorLabel.toLowerCase().includes(q)
          || c.indLabel.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    if (f.sort === 'size') list.sort((a, b) => (b.sizeUsd || 0) - (a.sizeUsd || 0));
    else if (f.sort === 'symbol') list.sort((a, b) => a.it.s.localeCompare(b.it.s));
    else if (f.sort === 'chg') list.sort((a, b) => (b.it.chg ?? -999) - (a.it.chg ?? -999));
    else list.sort((a, b) => (b.it.dv || 0) - (a.it.dv || 0));

    state.catalogFiltered = list;

    // 顯示目前啟用的篩選標籤
    const pills = [];
    if (f.ex !== 'all') pills.push(`<span class="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">交易所：${esc(f.ex)}</span>`);
    if (f.cls !== 'all') pills.push(`<span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">市場大類：${esc(f.cls)}</span>`);
    if (f.sub !== 'all') pills.push(`<span class="px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300">細分分類：${esc(f.sub)}</span>`);
    if (f.sector !== 'all') pills.push(`<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">產業領域：${esc(f.sector)}</span>`);
    if (f.ind !== 'all') pills.push(`<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">行業：${esc(f.ind)}</span>`);
    if ($('#cat-active-pills')) {
      $('#cat-active-pills').innerHTML = pills.length ? pills.join('') : '<span>目前顯示全市場全部標的（點擊上方任一分類卡片可即時交叉篩選）</span>';
    }
    if ($('#cat-result-count')) {
      $('#cat-result-count').textContent = `符合條件 ${list.length.toLocaleString()} / ${totalAll.toLocaleString()} 檔`;
    }

    const maxPage = Math.max(1, Math.ceil(list.length / f.pageSize));
    if (f.page > maxPage) f.page = maxPage;
    const start = (f.page - 1) * f.pageSize;
    const slice = list.slice(start, start + f.pageSize);

    $('#cat-page-info').textContent = `第 ${f.page} / ${maxPage} 頁（每頁 ${f.pageSize} 檔，共 ${list.length.toLocaleString()} 檔）`;
    $('#cat-prev').disabled = f.page <= 1;
    $('#cat-next').disabled = f.page >= maxPage;

    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="10" class="py-10 text-center text-slate-400">查無符合條件的全市場標的</td></tr>';
      return;
    }

    tbody.innerHTML = slice.map((e) => {
      const it = e.it;
      const c = classifyCatalog(e);
      const tags = [
        e.isHot ? `<span class="tag tag-hot">${HOT_ICO}熱門</span>` : '',
        e.isCn ? '<span class="tag tag-cn">中概股</span>' : '',
        e.isVa ? `<span class="tag tag-va">${VA_ICO}虛擬資產</span>` : '',
        overrideTagHtml(e),
      ].filter(Boolean).join(' ');

      let statusHtml = '';
      if (e.deduped) {
        statusHtml = '<span class="badge bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60">多類別去重</span>';
      } else {
        statusHtml = badgeHtml(e.decision);
      }

      return `<tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
        <td class="py-2 px-3 font-semibold tabular-nums">
          <button type="button" data-open="${esc(it.s)}" class="text-brand hover:underline">${esc(it.s)}</button>
        </td>
        <td class="py-2 px-3">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button type="button" data-open="${esc(it.s)}" class="text-left text-slate-800 dark:text-slate-100 hover:text-brand truncate max-w-[190px]" title="${esc(it.n || it.s)}">${esc(it.cn || it.n || it.s)}</button>
            ${tags}
          </div>
          ${it.cn ? `<div class="text-[11px] text-slate-400 truncate max-w-[220px]">${esc(it.n || '')}</div>` : ''}
        </td>
        <td class="py-2 px-3 whitespace-nowrap font-medium text-slate-800 dark:text-slate-100">${esc(c.marketClass)}</td>
        <td class="py-2 px-3 whitespace-nowrap text-slate-600 dark:text-slate-300">${esc(c.subClass)}</td>
        <td class="py-2 px-3 whitespace-nowrap text-slate-600 dark:text-slate-300">${esc(c.exLabel)}</td>
        <td class="py-2 px-3">
          <div class="text-slate-700 dark:text-slate-200 truncate max-w-[200px]" title="${esc(c.sectorLabel)}">${esc(c.sectorLabel)}</div>
          ${c.indLabel && c.indLabel !== '未分類' ? `<div class="text-[11px] text-slate-400 truncate max-w-[200px]" title="${esc(c.indLabel)}">${esc(c.indLabel)}</div>` : ''}
        </td>
        <td class="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${fmtSize(e.sizeUsd)}</td>
        <td class="py-2 px-3 text-right tabular-nums font-medium text-slate-800 dark:text-slate-100">${fmtDv(it.dv)}</td>
        <td class="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${it.px != null ? fmtPrice(it.px) : '—'}</td>
        <td class="py-2 px-3 whitespace-nowrap">${statusHtml}</td>
      </tr>`;
    }).join('');
  }

  function exportCatalogExcel(onlyFiltered = false) {
    if (typeof XLSX === 'undefined') return toast('Excel 套件尚未載入完成，請稍候再試', 'warn');
    const source = onlyFiltered ? state.catalogFiltered : state.evals;
    if (!source.length) return toast('目前沒有可匯出的資料', 'warn');

    const decLabel = (e) => e.deduped ? '多類別去重' : ({ admit: '符合准入', review: '待覆核', reject: '已剔除', exit: 'no buy、可賣出' }[e.decision] || '');
    const toRow = (e) => {
      const it = e.it;
      const c = classifyCatalog(e);
      return {
        '代碼': it.s,
        '中文名稱': it.cn || '',
        '英文名稱': it.n || '',
        '市場大類': c.marketClass,
        '細分分類': c.subClass,
        '交易所': c.exLabel,
        '產業／主題領域': c.sectorLabel,
        '細分行業': c.indLabel === '未分類' ? '' : c.indLabel,
        '國家/地區': it.ctry || '',
        '收盤價(USD)': it.px ?? '',
        '當日漲跌(%)': it.chg ?? '',
        '市值/AUM(億美元)': e.sizeUsd != null ? Number((e.sizeUsd / 1e8).toFixed(2)) : '',
        '30日均成交額(萬美元)': it.dv != null ? Math.round(it.dv / 1e4) : '',
        '30日年化波動率(%)': e.vol30d != null ? Number(e.vol30d.toFixed(1)) : '',
        '上市/成立日': it.ld || '',
        '目前判定': decLabel(e),
        '原因說明': e.deduped ? `主力 ${e.dedupedInto || ''}` : (e.summary || ''),
        '熱門標的': e.isHot ? '是' : '',
        '中概股': e.isCn ? '是' : '',
        '虛擬資產': e.isVa ? '是' : '',
      };
    };

    const wb = XLSX.utils.book_new();
    const sheetName = onlyFiltered ? '篩選結果明細' : '全市場明細';
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(source.map(toRow)), sheetName);

    if (!onlyFiltered) {
      const totalAll = source.length;
      const stats = buildCatalogStats(source);
      const statRow = (labelKey) => (r) => ({
        [labelKey]: r.key,
        '總檔數': r.total,
        '佔比(%)': Number(((r.total / totalAll) * 100).toFixed(2)),
        '股票/非ETF': r.stocks,
        'ETF': r.etfs,
        '符合准入': r.admit,
        '待覆核': r.review,
        '已剔除': r.reject,
        '多類別去重': r.dedupe,
      });
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stats.byEx.map(statRow('交易所'))), '按交易所統計');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stats.byClass.map(statRow('市場大類'))), '按市場大類統計');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stats.bySub.map(statRow('細分分類'))), '按細分分類統計');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stats.bySector.map(statRow('產業／主題領域'))), '按產業領域統計');
    }

    const asOf = state.meta?.asOf || 'export';
    const fname = onlyFiltered
      ? `Nora-AI全市場分類_篩選_${source.length}檔_${asOf}.xlsx`
      : `Nora-AI全市場分類清單_${source.length}檔_${asOf}.xlsx`;
    XLSX.writeFile(wb, fname);
    toast(onlyFiltered ? `已匯出篩選結果 Excel（${source.length.toLocaleString()} 檔）` : `已匯出全市場 Excel（${source.length.toLocaleString()} 檔，共 5 張工作表）`, 'ok');
  }

  // =========================================================================
  // 7. 標的詳情抽屜 + 真實 K 線
  // =========================================================================
  function barShardKey(sym) {
    const ch = String(sym || '').charAt(0).toUpperCase();
    return /^[A-Z]$/.test(ch) ? ch : 'OTHER';
  }

  function getCachedBars(sym) {
    if (!sym) return null;
    const shard = barShardKey(sym);
    if (state.barShards[shard] && sym in state.barShards[shard]) return state.barShards[shard][sym];
    if (state.barsCache && sym in state.barsCache) return state.barsCache[sym];
    return null;
  }

  async function loadBarsLegacy() {
    if (state.barsCache) return state.barsCache;
    if (!state.barsPromise) {
      state.barsPromise = fetch('data/bars.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : { bars: {} }))
        .then((j) => {
          state.barsCache = j.bars || {};
          return state.barsCache;
        })
        .catch(() => ({}));
    }
    return state.barsPromise;
  }

  async function loadBarsFor(sym) {
    const shard = barShardKey(sym);
    if (state.barShards[shard]) return state.barShards[shard][sym] || null;
    if (!state.barShardPromises[shard]) {
      state.barShardPromises[shard] = fetch(`data/bars/${shard}.json`, { cache: 'no-cache' })
        .then((r) => {
          if (!r.ok) throw new Error('shard_missing');
          return r.json();
        })
        .then((j) => {
          state.barShards[shard] = j.bars || {};
          return state.barShards[shard];
        })
        .catch(() => loadBarsLegacy());
    }
    const map = await state.barShardPromises[shard];
    return (map && map[sym]) || null;
  }

  function buildAiReviewGuide(e) {
    const it = e.it;
    const k8 = it.k8 || {};
    const asOf = state.meta?.asOf || new Date().toISOString().slice(0, 10);
    const hasHardComp = Boolean(it.fs || k8.bk || k8.dl);
    const hasRst = Boolean(k8.rst);
    if (!hasHardComp && !hasRst && e.decision !== 'review') return null;

    let stance = 'caution'; // 'admit' | 'caution' | 'reject'
    let stanceLabel = 'AI 初步建議：先人工核對再決策';
    const reasons = [];
    const glossary = [];
    const steps = [];

    if (hasHardComp) {
      stance = 'reject';
      stanceLabel = 'AI 初步建議：不建議納入（維持硬性剔除）';
      if (k8.bk) glossary.push(`<strong>SEC 8-K 1.03 破產申請（${esc(k8.bk)}）</strong>：公司已向法院聲請破產保護或進入接管，普通股清償順位墊底、極大機率歸零。`);
      if (k8.dl) glossary.push(`<strong>SEC 8-K 3.01 退市預警（${esc(k8.dl)}）</strong>：交易所已發紅牌警告未達掛牌標準，逾期未改善將強制下市轉粉單。`);
      if (it.fs) glossary.push(`<strong>Nasdaq 財務異常（${esc(it.fs)}）</strong>：交易所官方名冊已標記為缺口、破產或延遲申報。`);
      reasons.push('觸及真退市／歸零紅線，即使流動性高也不建議放行入池。');
      steps.push('若你目前持有此標的，請依「no buy、可賣出」原則評估減倉，切勿加倉。');
      steps.push('若要確認是否已解除警告，可點下方「SEC EDGAR ↗」查閱最新 8-K 是否已公告恢復合規（Regained Compliance）。');
    } else if (hasRst) {
      const mosAgo = monthsBetween(k8.rst, asOf);
      const mcYi = it.mc != null ? it.mc / 1e8 : 0;
      const dvM = it.dv != null ? it.dv / 1e6 : 0;
      const t30 = e.trend30;
      glossary.push(`<strong>SEC 8-K 4.02 財報重編（${esc(k8.rst)}）</strong>：公司公告先前財報有重大更正（Big R 重編），提醒暫勿參考舊報表；<strong>不等於財務造假</strong>，也可能是無關現金流的技術性會計調整（如稅務／權證重分類）。`);

      const isLargeLiquid = mcYi >= 50 && dvM >= 50;
      const isSettled = mosAgo != null && mosAgo >= 4;
      const isCrashing = t30 != null && t30 <= -20;

      if (isLargeLiquid && isSettled && !isCrashing) {
        stance = 'admit';
        stanceLabel = 'AI 初步建議：傾向納入（快速核對補件即可放行）';
        reasons.push(`大型高流動性標的（市值 ${fmtSize(it.mc)}、30 日均額 ${fmtDv(it.dv)}），機構覆蓋度高。`);
        reasons.push(`距離 4.02 公告（${k8.rst}）已過約 ${mosAgo} 個月，且無伴隨退市預警或 Nasdaq 財務異常。`);
        if (t30 != null) reasons.push(`近 30 日走勢 ${fmtChg(t30)}，未出現恐慌性崩跌。`);
      } else if (mcYi < 15 || isCrashing) {
        stance = 'reject';
        stanceLabel = 'AI 初步建議：傾向不納入（小盤或重挫，須防內控風險）';
        if (mcYi < 15) reasons.push(`市值偏小（${fmtSize(it.mc)}），小盤股發生 Big R 重編的內控與訴訟風險明顯較高。`);
        if (isCrashing) reasons.push(`近 30 日下跌 ${fmtChg(t30)}，市場尚未消化負面不確定性。`);
      } else {
        stance = 'caution';
        stanceLabel = 'AI 初步建議：先人工核對 8-K 原文再決策';
        reasons.push(mosAgo != null && mosAgo < 4 ? `距離 4.02 公告（${k8.rst}）僅約 ${mosAgo} 個月，屬於近期事件，須確認是否已補交修正財報。` : `屬於中大型股（市值 ${fmtSize(it.mc)}），需確認重編是否涉及核心營收。`);
      }

      steps.push(`點下方「SEC EDGAR ↗」打開 ${k8.rst} 前後的 8-K（Item 4.02），確認是否僅為非現金／稅務／分類調整，而非營收灌水。`);
      steps.push('確認 EDGAR 後續是否已補交修正版 10-K/A 或 10-Q/A 並恢復正常申報。');
      steps.push('確認近 30 日無伴隨高管集體離職、SEC 調查或集體訴訟，再將你的最終決定寫入下方備註。');
    } else if (e.decision === 'review') {
      const warnIds = new Set(e.warns.map((w) => w.id));
      if (e.rescued) {
        stance = 'admit';
        stanceLabel = 'AI 初步建議：傾向納入（無硬傷的熱門高流動性標的）';
        reasons.push(`無任何硬性合規／拆股／結構風險，僅軟門檻（${e.softFails.map((x) => x.label).join('、')}）未達標。`);
        reasons.push(`市場關注度與流動性高（30 日均額 ${fmtDv(it.dv)}），符合不錯殺原則。`);
        steps.push('點下方「Yahoo Finance ↗」確認近期無突發利空或大幅增發稀釋。');
        steps.push('若公司基本面與流動性符合你的風格，即可決策放行納入。');
      } else if (warnIds.has('nd1')) {
        stance = 'caution';
        stanceLabel = 'AI 初步建議：先核對近月均量再決定是否納入';
        reasons.push('目前僅有單日成交額估算，尚未累積完整 30 日歷史日線，須防單日消息面爆量。');
        steps.push('點下方「Yahoo Finance ↗」或「Nasdaq ↗」確認近 1 個月每日成交額是否穩定達標。');
      } else if (warnIds.has('aum') || warnIds.has('mcap') || warnIds.has('dv') || warnIds.has('price') || warnIds.has('sv')) {
        const hasMissing = e.warns.some((w) => w.label.includes('缺失'));
        stance = hasMissing ? 'caution' : 'admit';
        stanceLabel = hasMissing ? 'AI 初步建議：先補查缺失指標再決策' : 'AI 初步建議：傾向納入（僅略低於門檻 5% 緩衝帶內）';
        reasons.push(hasMissing ? `有部分量化指標缺漏（${e.warns.map((w) => w.label).join('、')}），需外部核對。` : `所有硬性規則均通過，僅 ${e.warns.map((w) => w.label).join('、')} 略低於門檻 5% 以內。`);
        steps.push('點下方「StockAnalysis ↗」或「Nasdaq ↗」核對最新市值／AUM 與近 30 日成交額後決定是否放行。');
      } else {
        stance = 'caution';
        stanceLabel = 'AI 初步建議：人工確認後決策';
        reasons.push(`待覆核項目：${e.warns.map((w) => w.label).join('、')}。`);
        steps.push('點擊下方外部連結快速核對後，將決策記錄於備註欄。');
      }
    }

    const badgeStyle = {
      admit: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
      caution: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
      reject: 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
    }[stance];

    const geminiFlatIco = `<svg viewBox="0 0 24 24" class="w-4 h-4 shrink-0" fill="none" aria-hidden="true"><defs><linearGradient id="gem-flat" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4285F4"/><stop offset="55%" stop-color="#9B72CB"/><stop offset="100%" stop-color="#D96570"/></linearGradient></defs><path d="M12 2C12.6 7.4 16.6 11.4 22 12C16.6 12.6 12.6 16.6 12 22C11.4 16.6 7.4 12.6 2 12C7.4 11.4 11.4 7.4 12 2Z" fill="url(#gem-flat)"/></svg>`;
    const html = `
      <div class="rounded-2xl border border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/25 p-4 space-y-3 text-xs leading-relaxed">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="inline-flex items-center gap-1.5 font-bold text-indigo-950 dark:text-indigo-100">${geminiFlatIco}<span>覆核決策建議</span><span class="font-normal text-[11px] text-slate-500 dark:text-slate-400">· 基於 Gemini 4 Neon 模型規則</span></span>
          <span class="px-2.5 py-0.5 rounded-full font-semibold ${badgeStyle}">${esc(stanceLabel)}</span>
        </div>
        ${glossary.length ? `<div class="space-y-1 text-slate-700 dark:text-slate-300 bg-white/75 dark:bg-slate-900/60 rounded-xl p-2.5 border border-slate-200/70 dark:border-slate-800">${glossary.map((g) => `<div>${g}</div>`).join('')}</div>` : ''}
        ${reasons.length ? `<div><div class="font-semibold text-slate-700 dark:text-slate-200 mb-1">AI 判斷依據</div><ul class="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">${reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
        ${steps.length ? `<div><div class="font-semibold text-slate-700 dark:text-slate-200 mb-1">後續人工審核方式（SOP）</div><ol class="list-decimal pl-4 space-y-0.5 text-slate-600 dark:text-slate-300">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>` : ''}
      </div>`;

    const decisionTxt = stance === 'admit' ? '建議放行納入' : (stance === 'reject' ? '建議維持剔除' : '待核對原文後決策');
    const noteTemplate = `[${asOf} 覆核] ${it.s}｜觸發：${hasRst ? `SEC 8-K 4.02 財報重編(${k8.rst})` : (e.summary || '待覆核')}｜AI 建議：${decisionTxt}｜人工核對結果：`;
    return { html, noteTemplate };
  }

  function openDrawer(sym) {
    const e = state.evals.find((x) => x.it.s === sym);
    if (!e) return;
    state.drawerSym = sym;
    const it = e.it;
    const q = state.liveQuotes[sym];

    $('#d-symbol').textContent = sym;
    const dTags = [
      e.deduped
        ? `<span class="badge bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60">多類別去重剔除 · 主力 ${esc(e.dedupedInto || '')}</span>`
        : badgeHtml(e.decision),
      overrideTagHtml(e),
      it.t === 'etf' ? '<span class="tag tag-etf">ETF</span>' : (it.st === 'adr' ? '<span class="tag tag-adr">ADR</span>' : '<span class="tag tag-muted">個股</span>'),
      e.isHot ? `<span class="tag tag-hot" title="${esc(it.hotSrc?.length ? `熱度來源：${it.hotSrc.join(' · ')}` : '熱門標的')}">${HOT_ICO}熱門</span>` : '',
      ...(it.hotSrc?.length ? it.hotSrc.map((src) => `<span class="tag tag-muted">${esc(src)}</span>`) : []),
      e.isCn ? '<span class="tag tag-cn">中概股</span>' : '',
      e.isVa ? `<span class="tag tag-va">${VA_ICO}虛擬資產</span>` : '',
      e.held ? '<span class="tag tag-mine">★ 我的收藏</span>' : '',
      ...e.tags.filter((t) => t.cls !== 'tag-va').map((t) => `<span class="tag ${t.cls}">${esc(t.label)}</span>`),
    ].filter(Boolean);
    const badgeEl = $('#d-badge');
    badgeEl.className = 'inline-flex items-center gap-1.5 flex-wrap';
    badgeEl.innerHTML = dTags.join('');
    $('#d-name').textContent = `${it.cn ? `${it.cn} · ` : ''}${it.n} · ${it.ex || '—'}${it.sec ? ` · ${it.sec}` : ''}${it.cat ? ` · ${it.cat}` : ''}`;
    $('#d-price').textContent = fmtPrice(q ? q.px : it.px);
    const chg = q ? q.chg : it.chg;
    $('#d-chg').textContent = fmtChg(chg);
    $('#d-chg').className = `text-sm font-semibold tabular-nums ${(chg ?? 0) >= 0 ? 'up' : 'down'}`;
    const sess = getUsMarketSession();
    $('#d-asof').textContent = q
      ? (sess.code === 'closed' ? '美股已收市 · 最新收盤價' : (sess.code === 'ext' ? `${sess.label.replace('即時自動更新 · ', '')}報價` : '盤中即時價'))
      : `收盤 ${it.asof || state.meta?.asOf || ''}`;
    $('#d-star').innerHTML = `<svg viewBox="0 0 24 24" class="w-5 h-5 ${e.held ? 'text-amber-500' : ''}" fill="${e.held ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1z"/></svg>`;

    // 結論條 + 人工覆核放行／撤銷操作
    if (e.deduped) {
      const decLbl = { admit: '符合准入', review: '待覆核', reject: '已剔除', exit: 'no buy、可賣出' }[e.decision] || e.decision;
      $('#d-verdict').innerHTML = `
        <div class="rounded-2xl px-4 py-3 text-sm leading-relaxed bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 border border-indigo-200/70 dark:border-indigo-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <strong>多類別去重剔除（未納入核心交易池）</strong>
            <div class="text-xs opacity-90 mt-1">此標的為獨立代碼，單獨評分結果為「${esc(decLbl)}」；因與同公司主力股種 <button type="button" data-open="${esc(e.dedupedInto || '')}" class="font-semibold underline underline-offset-2 hover:text-brand">${esc(e.dedupedInto || '')}</button> 屬同一 SEC CIK 且成交額較低，已由多類別去重排除。</div>
          </div>
          <button type="button" data-manual-admit="${esc(sym)}" class="btn-primary text-xs shrink-0">人工覆核納入</button>
        </div>`;
    } else if (e.manualOverride) {
      const isRej = e.manualOverride.autoDecision === 'reject';
      const origLbl = e.manualOverride.autoDecision === 'dedupe' ? '多類別去重' : (isRej ? '已剔除' : '待覆核');
      const origDet = e.manualOverride.autoSummary ? `（${e.manualOverride.autoSummary}）` : '';
      $('#d-verdict').innerHTML = `
        <div class="rounded-2xl px-4 py-3 text-sm leading-relaxed bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 border border-indigo-200/70 dark:border-indigo-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div><strong>✓ 已由人工${isRej ? '豁免' : '覆核'}納入核心交易池</strong><div class="text-xs opacity-85 mt-0.5">原系統判定：${esc(origLbl)}${esc(origDet)}${e.manualOverride.at ? ` · 放行日期 ${esc(e.manualOverride.at)}` : ''}</div></div>
          <button type="button" data-manual-revoke="${esc(sym)}" class="btn-ghost text-xs shrink-0">撤銷人工放行</button>
        </div>`;
    } else {
      const verdictMap = {
        admit: ['bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200', '全部門檻通過，可直接納入核心交易池。'],
        review: ['bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200', e.rescued ? `熱門股待覆核：${e.summary}。無硬性風險，建議人工確認後決定是否放行。` : `待覆核原因：${e.warns.map((w) => w.label).join('、') || '請檢視下方規則'}。`],
        reject: ['bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200', `未通過原因：${e.allFails.map((x) => `${x.label}（${x.detail}）`).join('；')}`],
        exit: ['bg-red-600 text-white', `你已收藏此標的，目前已觸發准出（${e.exitReasons.join('、')}）—— 建議只賣不買（no buy、可賣出）。`],
      };
      const [vCls, vTxt] = verdictMap[e.decision] || verdictMap.reject;
      const actionBtn = e.decision === 'review'
        ? `<button type="button" data-manual-admit="${esc(sym)}" class="btn-primary text-xs shrink-0">✓ 覆核通過並納入</button>`
        : (e.decision === 'reject'
          ? `<button type="button" data-manual-admit="${esc(sym)}" class="btn-ghost text-xs shrink-0">人工豁免納入</button>`
          : '');
      $('#d-verdict').innerHTML = `<div class="rounded-2xl px-4 py-3 text-sm leading-relaxed ${vCls} flex flex-col sm:flex-row sm:items-center justify-between gap-3"><span>${esc(vTxt)}</span>${actionBtn}</div>`;
    }

    // AI 覆核輔助方案（針對待覆核標的與重大合規事件提供白話解釋＋初步建議＋人工審核 SOP）
    const aiGuide = buildAiReviewGuide(e);
    const aiBox = $('#d-ai-guide');
    const fillBtn = $('#d-fill-note');
    if (aiGuide) {
      aiBox.innerHTML = aiGuide.html;
      aiBox.classList.remove('hidden');
      if (aiGuide.noteTemplate) {
        fillBtn.classList.remove('hidden');
        fillBtn.onclick = () => {
          $('#d-note').value = aiGuide.noteTemplate;
          state.notes[sym] = aiGuide.noteTemplate;
          saveLocal();
          toast('已填入 AI 覆核決策範本', 'ok');
        };
      } else {
        fillBtn.classList.add('hidden');
      }
    } else {
      aiBox.innerHTML = '';
      aiBox.classList.add('hidden');
      fillBtn.classList.add('hidden');
    }

    // 核心指標
    const volTxt = e.vol30d != null
      ? `${e.vol30d.toFixed(1)}%（${e.vol30d < 25 ? '低波' : (e.vol30d <= 55 ? '中波' : '高波')}）`
      : '—';
    $('#d-metrics').innerHTML = [
      [it.t === 'etf' ? '資產規模 (AUM)' : '總市值', fmtSize(e.sizeUsd)],
      ['30 日均成交額', fmtDv(it.dv) + (it.nd === 1 ? ' (單日)' : '')],
      ['30 日均成交量', it.sv != null ? `${(it.sv / 1e4).toFixed(0)}萬股` : '—'],
      ['30 日年化波動率', volTxt],
      ['上市／成立日', it.ld ? `${it.ld}` : '未知'],
      ['30 日漲跌幅', e.trend30 != null ? fmtChg(e.trend30) : '—'],
    ].map(([k, v]) => `<div class="metric"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('');

    // 逐條規則
    const icoMap = { pass: ['✓', 'ico-pass'], fail: ['✕', 'ico-fail'], warn: ['!', 'ico-warn'], info: ['i', 'ico-info'], hot: [HOT_ICO, 'ico-hot'] };
    $('#d-rules').innerHTML = e.rules.map((r) => {
      const [symIco, cls] = icoMap[r.status] || icoMap.info;
      return `<div class="rule-row"><span class="rule-ico ${cls}">${symIco}</span><div class="min-w-0 flex-1"><div class="font-semibold">${esc(r.name)}${r.hard ? ' <span class="text-[10px] text-rose-500 font-normal">硬性</span>' : ''}</div><div class="text-xs text-slate-600 dark:text-slate-400 mt-0.5">${esc(r.detail)}</div></div></div>`;
    }).join('');

    // 外部連結
    const ySym = sym.replace(/\./g, '-');
    const links = [
      [`https://finance.yahoo.com/quote/${encodeURIComponent(ySym)}`, 'Yahoo Finance ↗'],
      [`https://www.nasdaq.com/market-activity/${it.t === 'etf' ? 'funds-and-etfs' : 'stocks'}/${encodeURIComponent(sym.toLowerCase())}`, 'Nasdaq ↗'],
      it.cik ? [`https://www.sec.gov/edgar/browse/?CIK=${it.cik}`, 'SEC EDGAR ↗'] : null,
      [`https://stockanalysis.com/${it.t === 'etf' ? 'etf' : 'stocks'}/${encodeURIComponent(sym.toLowerCase())}/`, 'StockAnalysis ↗'],
    ].filter(Boolean);
    $('#d-links').innerHTML = links.map(([u, t]) => `<a href="${u}" target="_blank" rel="noopener" class="btn-ghost text-xs">${t}</a>`).join('');

    $('#d-note').value = state.notes[sym] || '';

    // 打開抽屜
    $('#drawer-backdrop').classList.remove('hidden');
    $('#drawer').classList.remove('translate-x-full');

    // 載入真實 30 日 K 線與每日成交額
    $('#d-chart').innerHTML = '<div class="h-full grid place-items-center text-xs text-slate-400">載入真實 K 線中…</div>';
    $('#d-readout').textContent = '';
    const dailyBox = $('#d-daily-dv');
    dailyBox.classList.add('hidden');
    dailyBox.innerHTML = '';
    loadBarsFor(sym).then((bars) => {
      if (state.drawerSym !== sym) return;
      if (!bars || bars.length < 2) {
        $('#d-chart').innerHTML = '<div class="h-full grid place-items-center text-xs text-slate-400">此標的暫無 30 日真實日線資料（如權證／優先股或剛掛牌標的）</div>';
        return;
      }
      renderCandleChart(bars);
    });
  }

  function closeDrawer() {
    state.drawerSym = null;
    $('#drawer-backdrop').classList.add('hidden');
    $('#drawer').classList.add('translate-x-full');
  }

  function renderCandleChart(bars) {
    const wrap = $('#d-chart');
    wrap.innerHTML = '<canvas class="w-full h-full block"></canvas>';
    const canvas = wrap.firstChild;
    const readout = $('#d-readout');
    const dailyBox = $('#d-daily-dv');

    const dvs = bars.map((b) => b[4] * b[5]);
    const maxDv = Math.max(...dvs) || 1;
    const minDv = Math.min(...dvs);
    const avgDv = dvs.reduce((a, b) => a + b, 0) / dvs.length;

    const draw = (hi = -1) => {
      const dpr = devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      const W = rect.width, H = rect.height;
      const dark = document.documentElement.classList.contains('dark');
      const padL = 8, padR = 64, padT = 10, padB = 18;
      const chartH = (H - padT - padB) * 0.64;
      const volTop = padT + chartH + 14;
      const volH = H - padB - volTop;
      const plotW = W - padL - padR;

      const lo = Math.min(...bars.map((b) => b[3]));
      const hiP = Math.max(...bars.map((b) => b[2]));
      const span = hiP - lo || 1;
      const yOf = (v) => padT + ((hiP - v) / span) * chartH;

      // 價格格線（白天原色／夜間曜石黑）
      ctx.strokeStyle = dark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.06)';
      ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'left';
      for (let i = 0; i <= 3; i++) {
        const y = padT + (chartH * i) / 3;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
        const val = hiP - (span * i) / 3;
        ctx.fillText(val >= 100 ? val.toFixed(0) : val.toFixed(2), W - padR + 4, y + 3);
      }

      // 成交額區分隔線與刻度標籤
      ctx.strokeStyle = dark ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.08)';
      ctx.beginPath(); ctx.moveTo(padL, volTop); ctx.lineTo(W - padR, volTop); ctx.stroke();
      ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
      ctx.textAlign = 'left';
      ctx.fillText(fmtDv(maxDv), W - padR + 4, volTop + 6);
      ctx.fillText('成交額', padL, volTop - 3);

      const step = plotW / bars.length;
      const bw = Math.max(3, Math.min(12, step * 0.62));
      bars.forEach((b, i) => {
        const [d, o, h, l, c] = b;
        const dv = dvs[i];
        const cx = padL + step * (i + 0.5);
        const up = c >= o;
        const col = up ? '#10b981' : '#f43f5e';
        if (i === hi) {
          ctx.fillStyle = dark ? 'rgba(148,163,184,0.16)' : 'rgba(26,115,232,0.08)';
          ctx.fillRect(cx - step / 2, padT, step, H - padT - padB);
        }
        // 影線
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(cx, yOf(h)); ctx.lineTo(cx, yOf(l)); ctx.stroke();
        // 實體
        const y1 = yOf(Math.max(o, c)), y2 = yOf(Math.min(o, c));
        ctx.fillStyle = col;
        ctx.fillRect(cx - bw / 2, y1, bw, Math.max(1.5, y2 - y1));
        // 每日成交額柱狀圖
        const vh = (dv / maxDv) * volH;
        ctx.fillStyle = i === hi
          ? (up ? 'rgba(16,185,129,0.88)' : 'rgba(244,63,94,0.88)')
          : (up ? 'rgba(16,185,129,0.45)' : 'rgba(244,63,94,0.45)');
        ctx.fillRect(cx - bw / 2, volTop + volH - vh, bw, Math.max(1, vh));
        // X 軸日期
        if (i === 0 || i === Math.floor(bars.length / 2) || i === bars.length - 1) {
          ctx.fillStyle = dark ? '#94a3b8' : '#64748b';
          ctx.textAlign = i === 0 ? 'left' : (i === bars.length - 1 ? 'right' : 'center');
          ctx.fillText(d, cx, H - 3);
        }
      });

      // 30 日均成交額虛線
      const avgY = volTop + volH - (avgDv / maxDv) * volH;
      ctx.save();
      ctx.strokeStyle = dark ? 'rgba(251,191,36,0.75)' : 'rgba(217,119,6,0.65)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, avgY); ctx.lineTo(W - padR, avgY); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = dark ? '#fbbf24' : '#b45309';
      ctx.textAlign = 'left';
      ctx.fillText(`均${fmtDv(avgDv)}`, W - padR + 4, Math.min(H - padB - 2, Math.max(volTop + 15, avgY + 3)));

      const showIdx = hi >= 0 ? hi : bars.length - 1;
      const show = bars[showIdx];
      const showDv = dvs[showIdx];
      readout.textContent = `${show[0]}  O:${show[1]} H:${show[2]} L:${show[3]} C:${show[4]}  成交額:${fmtDv(showDv)}  量:${(show[5] / 1e4).toFixed(0)}萬`;
    };
    draw(-1);
    const onMove = (x) => {
      const r = canvas.getBoundingClientRect();
      const idx = Math.floor(((x - r.left - 8) / (r.width - 72)) * bars.length);
      draw(idx >= 0 && idx < bars.length ? idx : -1);
    };
    canvas.onmousemove = (ev) => onMove(ev.clientX);
    canvas.ontouchmove = (ev) => ev.touches[0] && onMove(ev.touches[0].clientX);
    canvas.onmouseleave = () => draw(-1);

    // 每日成交額明細表（最新日期在前，滑過列連動高亮 K 線）
    const rowsHtml = bars.map((b, i) => ({ b, i, dv: dvs[i] })).reverse().map(({ b, i, dv }) => {
      const [d, o, , , c, v] = b;
      const prevC = i > 0 ? bars[i - 1][4] : o;
      const pct = prevC ? ((c / prevC) - 1) * 100 : null;
      const pctCls = (pct ?? 0) >= 0 ? 'up' : 'down';
      const wPct = Math.max(2, Math.round((dv / maxDv) * 100));
      const barCls = c >= o ? 'bg-emerald-500/80' : 'bg-rose-500/80';
      return `<tr data-bar-idx="${i}" class="hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
        <td class="py-1.5 pr-2 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">${esc(d)}</td>
        <td class="py-1.5 px-2 text-right font-medium text-slate-900 dark:text-white tabular-nums">${fmtPrice(c)}</td>
        <td class="py-1.5 px-2 text-right tabular-nums ${pctCls}">${pct != null ? fmtChg(pct) : '—'}</td>
        <td class="py-1.5 px-2 text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">${(v / 1e4).toFixed(0)}萬</td>
        <td class="py-1.5 pl-2 text-right font-semibold text-slate-800 dark:text-slate-100 tabular-nums whitespace-nowrap">
          <div class="inline-flex items-center justify-end gap-2 w-full">
            <span class="hidden sm:inline-block w-14 h-1.5 rounded-full bg-slate-100 dark:bg-white/10 overflow-hidden"><span class="block h-full rounded-full ${barCls}" style="width:${wPct}%"></span></span>
            <span>${fmtDv(dv)}</span>
          </div>
        </td>
      </tr>`;
    }).join('');

    dailyBox.innerHTML = `
      <div class="flex items-center justify-between gap-2 flex-wrap mb-2">
        <span class="text-xs font-semibold text-slate-800 dark:text-white">每日成交額明細（${bars.length} 個交易日）</span>
        <span class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">均額 <strong class="text-slate-700 dark:text-slate-100">${fmtDv(avgDv)}</strong> · 最高 ${fmtDv(maxDv)} · 最低 ${fmtDv(minDv)}</span>
      </div>
      <div class="max-h-56 overflow-y-auto">
        <table class="w-full text-xs">
          <thead class="sticky top-0 bg-white dark:bg-[#0b0d14] text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-white/10">
            <tr>
              <th class="py-1.5 pr-2 text-left font-medium">日期</th>
              <th class="py-1.5 px-2 text-right font-medium">收盤價</th>
              <th class="py-1.5 px-2 text-right font-medium">漲跌幅</th>
              <th class="py-1.5 px-2 text-right font-medium">成交量</th>
              <th class="py-1.5 pl-2 text-right font-medium">當日成交額</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-white/10">${rowsHtml}</tbody>
        </table>
      </div>`;
    dailyBox.classList.remove('hidden');

    dailyBox.onmousemove = (ev) => {
      const tr = ev.target.closest('tr[data-bar-idx]');
      if (tr) draw(Number(tr.dataset.barIdx));
    };
    dailyBox.onmouseleave = () => draw(-1);
  }

  // =========================================================================
  // 8. 調整門檻側欄
  // =========================================================================
  const PARAM_SPEC = [
    { group: '① 硬性剔除規則（預設全部開啟）', items: [
      { k: 'exclNonMain', label: '排除非主板交易所', type: 'bool', hint: '股票限 NYSE／NASDAQ；ETF 另含 NYSE Arca、Cboe BZX。' },
      { k: 'exclOtc', label: '排除 OTC 場外代號', type: 'bool', hint: '排除 F／Y／Q 結尾之場外或破產代碼。' },
      { k: 'exclSpecial', label: '排除特殊證券結構', type: 'bool', hint: '排除權證 (Warrant)、Unit、Rights、特別股與債券／票據。' },
      { k: 'exclSpac', label: '排除 SPAC 殼股', type: 'bool', hint: '依 SEC SIC 6770 與名稱關鍵字識別空白支票公司。' },
      { k: 'exclPtp', label: '排除 PTP 合夥企業（10% 預扣稅）', type: 'bool', hint: '避開 IRS 1446(f) 賣出 10% 預扣稅標的。' },
      { k: 'exclLevEtf', label: '排除槓桿／反向／VIX ETF 與 ETN', type: 'bool', hint: '排除 2x／3x、反向、波動率 ETF 與 ETN。' },
      { k: 'exclVirtualAsset', label: '排除虛擬資產個股與 ETF', type: 'bool', hint: '關閉後虛擬資產標的將重新參與核心池評分（仍保留於專區）。' },
      { k: 'exclRsplit', label: '排除反向拆股（近 24 月／即將生效）', type: 'bool', hint: '排除近期或已公告即將反向拆股的標的。' },
      { k: 'exclCompliance', label: '排除破產／退市／財務異常', type: 'bool', hint: '排除 Nasdaq 財務異常、SEC 8-K 1.03 破產與 3.01 退市預警（4.02 財報重編改入待覆核）。' },
    ]},
    { group: '② 股票量化門檻', items: [
      { k: 'minMcapB', label: '市值下限', unit: '億美元', min: 0, max: 5000, step: 5 },
      { k: 'stockDvM', label: '30 日均成交額', unit: '百萬美元', min: 0, max: 500, step: 5 },
      { k: 'minPrice', label: '收盤價下限', unit: '美元', min: 0, max: 100, step: 1 },
      { k: 'stockSvW', label: '30 日均成交量', unit: '萬股（0=不限）', min: 0, max: 500, step: 10 },
    ]},
    { group: '② ETF 量化門檻', items: [
      { k: 'etfAumB', label: 'ETF 資產規模 (AUM)', unit: '億美元', min: 0, max: 500, step: 1 },
      { k: 'etfDvM', label: 'ETF 30 日均成交額', unit: '百萬美元', min: 0, max: 200, step: 5 },
    ]},
    { group: '③ 熱門股與共用規則', items: [
      { k: 'hotRescue', label: '啟用熱門股保護（不錯殺熱門股）', type: 'bool', hint: '熱門股只差市值／股價／上市月數時，降為待覆核而非剔除。' },
      { k: 'hotDvM', label: '高成交自動視為熱門', unit: '百萬美元/日', min: 20, max: 1000, step: 10 },
      { k: 'minMonths', label: '上市滿月數', unit: '個月', min: 0, max: 36, step: 1 },
      { k: 'warnBandPct', label: '低於門檻緩衝預警帶（僅少於門檻此比例內進待覆核）', unit: '%', min: 0, max: 20, step: 1 },
      { k: 'allowHyEtf', label: '允許高收益債 ETF', type: 'bool' },
      { k: 'dedupe', label: '同公司多類別股自動去重', type: 'bool', hint: '例如 GOOGL / GOOG、BRK.B / BRK.A 只保留成交額較高者。' },
      { k: 'strictWarn', label: '嚴格模式（緩衝預警帶直接剔除）', type: 'bool' },
    ]},
  ];

  function renderParamForm() {
    const src = state.draftParams || state.params;
    const curScheme = getSchemeById(state.preset);
    const isCustom = Boolean(curScheme?.isCustom);
    const nextName = nextAutoSchemeName();
    const schemeBlock = `
      <div class="rounded-2xl p-3.5 bg-[#f8f9fa] dark:bg-[#161922] border border-slate-200/70 dark:border-white/10 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <label for="param-scheme-name" class="text-xs font-semibold text-[#121317] dark:text-white">儲存為自訂方案名稱</label>
          <span class="text-[11px] text-slate-400">${isCustom ? '目前為自訂方案' : `基準：${esc(curScheme?.name || 'Nora-AI 成長版')}`}</span>
        </div>
        <input id="param-scheme-name" type="text" maxlength="20" value="${isCustom ? esc(curScheme.name) : ''}" placeholder="例如：高流動科技池（留空自動命名為「${esc(nextName)}」）" class="input py-1.5 text-xs" />
        <p class="text-[11px] text-[#5f6368] dark:text-slate-400 leading-relaxed">${isCustom ? '點「套用並重新計算」會更新此方案；或點「另存新方案」保留原版並建立新版本。切換方案時免重算。' : '調整參數並套用後會自動另存為獨立自訂方案，原本的內建方案不受影響，日後可隨時免重算來回切換。'}</p>
      </div>`;
    $('#param-form').innerHTML = schemeBlock + PARAM_SPEC.map((g) => `
      <div class="space-y-3">
        <div class="text-xs font-bold uppercase tracking-wider text-slate-400">${g.group}</div>
        ${g.items.map((it) => it.type === 'bool' ? `
          <div class="flex items-start justify-between gap-3">
            <div><div class="font-medium">${it.label}</div>${it.hint ? `<div class="text-xs text-slate-500 mt-0.5">${it.hint}</div>` : ''}</div>
            <button type="button" data-toggle="${it.k}" class="switch ${src[it.k] ? 'on' : ''}" role="switch" aria-checked="${Boolean(src[it.k])}"></button>
          </div>` : `
          <div class="field">
            <label for="p-${it.k}"><span>${it.label}</span><span class="text-xs text-slate-500">${it.unit}</span></label>
            <input id="p-${it.k}" data-param="${it.k}" type="number" min="${it.min}" max="${it.max}" step="${it.step}" value="${src[it.k]}" class="input py-1.5" />
          </div>`).join('')}
      </div>`).join('');
  }

  function openSheet(focusKey) {
    const key = typeof focusKey === 'string' ? focusKey : null;
    state.draftParams = { ...state.params };
    renderParamForm();
    const isCustom = Boolean(getSchemeById(state.preset)?.isCustom);
    $('#btn-save-as-scheme')?.classList.toggle('hidden', !isCustom);
    $('#sheet-backdrop').classList.remove('hidden');
    $('#sheet').classList.remove('translate-x-full');
    if (key) {
      requestAnimationFrame(() => {
        const target = $(`#p-${key}`) || $(`#param-form [data-toggle="${key}"]`);
        if (!target) return;
        const row = target.closest('.field') || target.parentElement;
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          row.classList.remove('param-focus-ring');
          void row.offsetWidth;
          row.classList.add('param-focus-ring');
        }
        setTimeout(() => { try { target.focus({ preventScroll: true }); } catch {} }, 220);
      });
    }
  }
  function closeSheet() {
    state.draftParams = null;
    $('#sheet-backdrop').classList.add('hidden');
    $('#sheet').classList.add('translate-x-full');
  }

  function syncDynamicParamTexts() {
    const p = state.params;
    const map = {
      hotDvM: fmtDvM(p.hotDvM),
      stockDvM: fmtDvM(p.stockDvM),
      etfDvM: fmtDvM(p.etfDvM),
      minMcapB: p.minMcapB > 0 ? `$${p.minMcapB}億` : '不限',
      etfAumB: p.etfAumB > 0 ? `$${p.etfAumB}億` : '不限',
      minPrice: p.minPrice > 0 ? `$${p.minPrice}` : '不限',
      minMonths: p.minMonths > 0 ? `${p.minMonths} 個月` : '不限',
      stockSvW: p.stockSvW > 0 ? `≥ ${p.stockSvW} 萬股` : '不限',
      warnBandPct: `${p.warnBandPct}%`,
      hotRescue: p.hotRescue ? '已開啟' : '已關閉',
      exclVirtualAsset: p.exclVirtualAsset ? '硬性排除（開啟）' : '參與主池評分（已關閉排除）',
    };
    $$('[data-dyn-param]').forEach((el) => {
      const k = el.dataset.dynParam;
      if (k in map) el.textContent = map[k];
    });
    const vaBadge = $('#va-excl-badge');
    if (vaBadge) {
      vaBadge.textContent = p.exclVirtualAsset ? '核心交易池硬性排除' : '已開放參與主池評分';
      vaBadge.className = p.exclVirtualAsset ? 'badge badge-reject' : 'badge badge-admit';
    }
  }

  function getPoolCounts() {
    const active = state.evals.filter((e) => !e.deduped);
    return {
      admit: active.filter((e) => e.decision === 'admit').length,
      review: active.filter((e) => e.decision === 'review').length,
      hot: active.filter((e) => e.isHot && (e.decision === 'admit' || e.decision === 'review')).length,
      reject: active.filter((e) => e.decision === 'reject' || e.decision === 'exit').length,
    };
  }

  function closeRecalcModal() {
    if (state.recalcBusy) return;
    const modal = $('#recalc-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  function runRecalcWithAnimation(nextParams, opts = {}) {
    if (state.recalcBusy) return;
    const prevParams = { ...state.params };
    const before = getPoolCounts();
    const totalItems = state.items.length || 13204;

    // 整理本次修改的參數明細
    const allSpecItems = PARAM_SPEC.flatMap((g) => g.items);
    const diffs = [];
    for (const sp of allSpecItems) {
      if (prevParams[sp.k] !== nextParams[sp.k]) {
        const fmtVal = (v) => sp.type === 'bool' ? (v ? '開啟' : '關閉') : `${v}${sp.unit ? ` ${sp.unit}` : ''}`;
        diffs.push(`${sp.label}：${fmtVal(prevParams[sp.k])} → ${fmtVal(nextParams[sp.k])}`);
      }
    }

    closeSheet();
    state.recalcBusy = true;

    const modal = $('#recalc-modal');
    const runBox = $('#recalc-running');
    const doneBox = $('#recalc-done');
    const pctEl = $('#recalc-pct');
    const barEl = $('#recalc-bar');
    const scanEl = $('#recalc-scan');
    const stageEl = $('#recalc-stage-title');
    const stepsEl = $('#recalc-steps');

    const STAGES = [
      { at: 0,  end: 18, title: '同步全市場標的快照與主板名冊…', label: `同步全市場 ${totalItems.toLocaleString()} 檔標的與交易所名冊` },
      { at: 18, end: 46, title: '執行第一層 9 項硬性風控排雷…', label: '執行 9 項硬性排雷（SPAC / PTP / 反向拆股 / SEC 8-K / 虛擬資產）' },
      { at: 46, end: 74, title: '核對 30 日真實日線與量化門檻…', label: '核對市值／AUM、30 日均成交額、均量與上市滿月數' },
      { at: 74, end: 92, title: '套用緩衝預警帶與熱門股規則…', label: `套用 ${nextParams.warnBandPct}% 緩衝預警帶與熱門股保護` },
      { at: 92, end: 100, title: '多類別股去重並生成結算報告…', label: '執行同公司多類別股去重並彙整最新核心交易池' },
    ];

    runBox.classList.remove('hidden');
    doneBox.classList.add('hidden');
    pctEl.textContent = '0%';
    barEl.style.width = '0%';
    scanEl.textContent = `已掃描 0 / ${totalItems.toLocaleString()} 檔標的`;
    stepsEl.innerHTML = STAGES.map((s, i) => `<div class="recalc-step" data-rstep="${i}"><span class="recalc-step-ico">✓</span><span>${esc(s.label)}</span></div>`).join('');

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    // 依本次調整的參數數量動態調節重算節奏：1 項約 3 秒，每多 1 項 +1.5 秒，6 項以上上限 10 秒
    const TOTAL_MS = Math.min(10000, Math.max(2500, 1500 + diffs.length * 1500));
    const startTs = performance.now();
    let computed = false;
    let after = before;
    let savedSchemeName = getSchemeById(state.preset)?.name || '自訂方案';

    // 分段擬真進度曲線：前期快、風控與量化重算段穩健推進、95%~100% 略微停頓結算
    const curve = (t) => {
      if (t <= 0) return 0;
      if (t >= 1) return 100;
      if (t < 0.16) return (t / 0.16) * 18;
      if (t < 0.44) return 18 + ((t - 0.16) / 0.28) * 28;
      if (t < 0.72) return 46 + ((t - 0.44) / 0.28) * 28;
      if (t < 0.89) return 74 + ((t - 0.72) / 0.17) * 18;
      const tail = (t - 0.89) / 0.11;
      return 92 + (1 - Math.pow(1 - tail, 2.2)) * 8;
    };

    const tick = (now) => {
      const elapsed = now - startTs;
      const t = Math.min(1, elapsed / TOTAL_MS);
      const pct = curve(t);
      const pctInt = Math.min(100, Math.floor(pct));

      pctEl.textContent = `${pctInt}%`;
      barEl.style.width = `${pct.toFixed(1)}%`;
      const scanned = Math.min(totalItems, Math.round((pct / 100) * totalItems));
      scanEl.textContent = `已掃描 ${scanned.toLocaleString()} / ${totalItems.toLocaleString()} 檔標的`;

      let activeIdx = STAGES.length - 1;
      for (let i = 0; i < STAGES.length; i++) {
        if (pct < STAGES[i].end) { activeIdx = i; break; }
      }
      stageEl.textContent = STAGES[activeIdx].title;
      stepsEl.querySelectorAll('.recalc-step').forEach((el, i) => {
        const isDone = pct >= STAGES[i].end || t >= 1;
        const isAct = !isDone && i === activeIdx;
        el.classList.toggle('done', isDone);
        el.classList.toggle('active', isAct);
        const ico = el.querySelector('.recalc-step-ico');
        if (ico) ico.textContent = isDone ? '✓' : (isAct ? '•' : '');
      });

      if (!computed && pct >= 95) {
        computed = true;
        const curScheme = getSchemeById(state.preset);
        const cleanName = (opts.schemeName || '').trim();
        const shouldCreateNew = Boolean(opts.saveAsNew) || (!curScheme?.isCustom && (diffs.length > 0 || cleanName));
        if (shouldCreateNew) {
          const newId = `custom_${Date.now()}`;
          const newName = cleanName || nextAutoSchemeName();
          state.customSchemes.push({ id: newId, name: newName, params: { ...nextParams } });
          state.preset = newId;
          savedSchemeName = newName;
        } else if (curScheme?.isCustom) {
          const target = state.customSchemes.find((s) => s.id === curScheme.id);
          if (target) {
            if (cleanName) target.name = cleanName;
            target.params = { ...nextParams };
            savedSchemeName = target.name;
          }
          state.evalCache.delete(curScheme.id);
        }
        state.params = { ...nextParams };
        saveLocal();
        recompute();
        renderPresetBar();
        after = getPoolCounts();
      }

      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        pctEl.textContent = '100%';
        barEl.style.width = '100%';
        scanEl.textContent = `已完成全部 ${totalItems.toLocaleString()} 檔標的評分`;
        setTimeout(() => {
          state.recalcBusy = false;
          const sec = (TOTAL_MS / 1000).toFixed(1);
          $('#recalc-elapsed').textContent = `方案「${savedSchemeName}」已儲存並生效（日後切換免重算）`;
          const deltaBadge = (d, invert = false) => {
            if (!d) return '<span class="text-[11px] text-slate-400">無變動</span>';
            const pos = d > 0;
            const cls = (invert ? !pos : pos)
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-rose-600 dark:text-rose-400';
            return `<span class="text-xs font-medium tabular-nums ${cls}">${pos ? '+' : ''}${d.toLocaleString()}</span>`;
          };
          const cells = [
            ['符合准入', 'bg-emerald-500', after.admit, after.admit - before.admit, false],
            ['待覆核', 'bg-amber-500', after.review, after.review - before.review, false],
            ['熱門股入池', 'bg-orange-500', after.hot, after.hot - before.hot, false],
            ['已剔除', 'bg-rose-500', after.reject, after.reject - before.reject, true],
          ];
          $('#recalc-summary').innerHTML = cells.map(([lbl, dot, val, diff, inv]) => `
            <div class="p-3.5">
              <div class="flex items-center gap-1.5 text-xs text-[#5f6368] dark:text-slate-400"><span class="dot ${dot}"></span>${lbl}</div>
              <div class="flex items-baseline justify-between gap-2 mt-1.5">
                <span class="text-xl font-semibold tabular-nums">${val.toLocaleString()}</span>
                ${deltaBadge(diff, inv)}
              </div>
            </div>`).join('');
          $('#recalc-changes').innerHTML = diffs.length
            ? `<div class="text-[11px] font-medium text-[#5f6368] dark:text-slate-400">本次生效的門檻異動（${diffs.length} 項）</div><div class="flex flex-wrap gap-1.5">${diffs.map((d) => `<span class="px-2.5 py-1 rounded-full bg-[#f4f5f7] dark:bg-[#1a1d26] text-[11px] text-[#121317] dark:text-slate-200">${esc(d)}</span>`).join('')}</div>`
            : `<div class="text-xs text-[#5f6368] dark:text-slate-400">門檻設定未異動，已重新核對全市場交易池結果。</div>`;

          runBox.classList.add('hidden');
          doneBox.classList.remove('hidden');
          doneBox.classList.remove('view-enter');
          void doneBox.offsetWidth;
          doneBox.classList.add('view-enter');
        }, 380);
      }
    };
    requestAnimationFrame(tick);
  }

  // =========================================================================
  // 9. 排除分析、規則表、數據來源頁
  // =========================================================================
  const SPECIAL_SEC_META = [
    { key: 'preferred', label: '特別股 Preferred', short: '特別股', cls: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/60' },
    { key: 'warrant', label: '權證 Warrant', short: '權證', cls: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60' },
    { key: 'unit', label: '單位股 Unit', short: 'Unit 單位股', cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60' },
    { key: 'notes', label: '債券／票據 Notes', short: '債券／票據', cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60' },
    { key: 'right', label: '供股權 Rights', short: 'Rights 供股權', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60' },
  ];
  const SPECIAL_SEC_MAP = Object.fromEntries(SPECIAL_SEC_META.map((m) => [m.key, m]));

  function renderExclusions() {
    const active = state.evals.filter((e) => !e.deduped);
    const build = (asset, chartId, tableId, totalId) => {
      const rej = active
        .filter((e) => e.it.t === asset && (e.decision === 'reject' || e.decision === 'exit'))
        .sort((a, b) => (b.it.dv || 0) - (a.it.dv || 0));
      const rejCn = asset === 'stock' ? rej.filter((e) => e.isCn).length : 0;
      $(totalId).textContent = `共 ${rej.length.toLocaleString()} 檔被剔除${rejCn ? `（含中概股 ${rejCn}）` : ''}`;
      const stat = new Map();
      for (const e of rej) {
        const seen = new Set();
        const isSole = e.allFails.length === 1;
        for (const f of e.allFails) {
          if (seen.has(f.label)) continue;
          seen.add(f.label);
          const cur = stat.get(f.label) || { label: f.label, hits: 0, sole: 0, soleSamples: [], hitSamples: [] };
          cur.hits++;
          if (isSole) {
            cur.sole++;
            if (cur.soleSamples.length < 4) cur.soleSamples.push(e.it.s);
          }
          if (cur.hitSamples.length < 3) cur.hitSamples.push(e.it.s);
          stat.set(f.label, cur);
        }
      }
      const rows = [...stat.values()].sort((a, b) => b.hits - a.hits).slice(0, 8);
      const renderSampleCell = (r) => {
        if (r.soleSamples.length) {
          return r.soleSamples
            .map((s) => `<button data-open="${esc(s)}" title="僅差「${esc(r.label)}」即通過所有門檻" class="text-amber-700 dark:text-amber-400 font-medium hover:underline mr-1.5">${esc(s)}</button>`)
            .join('');
        }
        const hitLinks = r.hitSamples
          .map((s) => `<button data-open="${esc(s)}" title="同時命中多條剔除規則（含「${esc(r.label)}」）" class="text-slate-500 dark:text-slate-400 hover:text-brand hover:underline mr-1">${esc(s)}</button>`)
          .join('');
        return `<span class="text-slate-400">無</span>${hitLinks ? `<span class="text-[11px] text-slate-400 ml-1">（命中例：${hitLinks}）</span>` : ''}`;
      };
      const wb = state.params.warnBandPct || 0;
      const soleHdr = wb > 0
        ? `只差這條<span class="block text-[10px] font-normal text-slate-400">超${wb}%緩衝帶</span>`
        : '只差這條';
      const soleLegend = wb > 0 ? `只差這條（超 ${wb}% 緩衝帶）` : '只差這條';
      $(tableId).innerHTML = `<table class="w-full text-xs"><thead><tr class="border-b border-slate-200 dark:border-slate-800 text-slate-500"><th class="py-2 text-left">排除原因</th><th class="py-2 text-right">命中</th><th class="py-2 text-right leading-tight">${soleHdr}</th><th class="py-2 pl-3 text-left">只差這條代表</th></tr></thead><tbody class="divide-y divide-slate-100 dark:divide-slate-800">${rows.map((r) => `<tr><td class="py-2 font-medium">${esc(r.label)}</td><td class="py-2 text-right tabular-nums"><button type="button" data-excl-drill="1" data-drill-asset="${asset}" data-drill-label="${esc(r.label)}" data-drill-mode="hits" title="點擊查看全部 ${r.hits.toLocaleString()} 檔命中標的" class="hover:text-brand underline decoration-dotted underline-offset-2 transition-colors">${r.hits.toLocaleString()}</button></td><td class="py-2 text-right font-semibold tabular-nums">${r.sole > 0 ? `<button type="button" data-excl-drill="1" data-drill-asset="${asset}" data-drill-label="${esc(r.label)}" data-drill-mode="sole" title="點擊查看全部 ${r.sole.toLocaleString()} 檔${soleLegend}的標的" class="text-amber-600 dark:text-amber-400 hover:underline underline-offset-2">${r.sole.toLocaleString()}</button>` : '<span class="text-slate-300 dark:text-slate-700 font-normal">0</span>'}</td><td class="py-2 pl-3">${renderSampleCell(r)}</td></tr>`).join('')}</tbody></table>`;

      if (typeof Chart !== 'undefined') {
        if (state.charts[chartId]) state.charts[chartId].destroy();
        const dark = document.documentElement.classList.contains('dark');
        state.charts[chartId] = new Chart($(chartId), {
          type: 'bar',
          data: {
            labels: rows.map((r) => r.label),
            datasets: [
              { label: '命中總數', data: rows.map((r) => r.hits), backgroundColor: asset === 'stock' ? '#1a73e8' : '#7c4dff', borderRadius: 6 },
              { label: soleLegend, data: rows.map((r) => r.sole), backgroundColor: '#f59e0b', borderRadius: 6 },
            ],
          },
          options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false,
            plugins: { legend: { labels: { color: dark ? '#cbd5e1' : '#334155', font: { size: 11 } } } },
            scales: {
              x: { ticks: { color: dark ? '#94a3b8' : '#64748b' }, grid: { color: dark ? 'rgba(148,163,184,0.1)' : 'rgba(15,23,42,0.06)' } },
              y: { ticks: { color: dark ? '#cbd5e1' : '#334155', font: { size: 11 } }, grid: { display: false } },
            },
          },
        });
      }
    };
    build('stock', '#chart-excl-stock', '#excl-stock-table', '#excl-stock-total');
    build('etf', '#chart-excl-etf', '#excl-etf-table', '#excl-etf-total');

    renderSpecialSecPanel();
  }

  function openExclDrill(asset, label, mode) {
    state.exclDrill = { ...state.exclDrill, asset, label, mode, q: '', page: 1 };
    const input = $('#drill-search');
    if (input) input.value = '';
    const modal = $('#excl-drill-modal');
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
    renderExclDrill();
  }

  function closeExclDrill() {
    const modal = $('#excl-drill-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  function renderExclDrill() {
    const d = state.exclDrill;
    const active = state.evals.filter((e) => !e.deduped && e.it.t === d.asset && (e.decision === 'reject' || e.decision === 'exit'));
    const allHits = active
      .filter((e) => e.allFails.some((f) => f.label === d.label))
      .sort((a, b) => (b.it.dv || 0) - (a.it.dv || 0));
    const allSole = allHits.filter((e) => e.allFails.length === 1);
    const wb = state.params.warnBandPct || 0;
    const soleLabel = wb > 0 ? `只差這條（超 ${wb}% 緩衝帶）` : '只差這條';

    $('#drill-title').textContent = `${d.asset === 'etf' ? 'ETF' : '股票'} · ${d.label}`;
    $('#drill-badge').textContent = d.mode === 'sole' ? `${soleLabel} · ${allSole.length.toLocaleString()} 檔` : `全部命中 · ${allHits.length.toLocaleString()} 檔`;
    $('#drill-sole-cnt').textContent = `(${allSole.length.toLocaleString()})`;
    $('#drill-hits-cnt').textContent = `(${allHits.length.toLocaleString()})`;
    $('#drill-size-hdr').textContent = d.asset === 'etf' ? 'AUM 規模' : '市值';
    $$('[data-drill-mode]').forEach((b) => b.classList.toggle('active', b.dataset.drillMode === d.mode));

    let list = d.mode === 'sole' ? allSole : allHits;
    const q = normQ((d.q || '').trim());
    if (q) {
      list = list.filter((e) =>
        e.it.s.toLowerCase().includes(q) ||
        (e.it.n || '').toLowerCase().includes(q) ||
        cnNorm(e.it).includes(q)
      );
    }
    d.filtered = list;

    const total = list.length;
    const maxPage = Math.max(1, Math.ceil(total / d.pageSize));
    if (d.page > maxPage) d.page = 1;
    const start = (d.page - 1) * d.pageSize;
    const slice = list.slice(start, start + d.pageSize);

    $('#drill-page-info').textContent = total
      ? `第 ${d.page} / ${maxPage} 頁（每頁 ${d.pageSize} 筆，共 ${total.toLocaleString()} 檔，依 30 日均成交額排序）`
      : '無符合標的';
    $('#drill-prev').disabled = d.page <= 1;
    $('#drill-next').disabled = d.page >= maxPage;

    const tbody = $('#drill-tbody');
    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="py-10 text-center text-slate-400">此條件下無符合標的</td></tr>';
      return;
    }
    tbody.innerHTML = slice.map((e) => {
      const it = e.it;
      const hitFail = e.allFails.find((f) => f.label === d.label);
      const detailTxt = d.mode === 'sole'
        ? (hitFail?.detail || hitFail?.label || d.label)
        : e.allFails.map((f) => f.label).join(' · ');
      return `<tr data-open="${esc(it.s)}" class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors">
        <td class="py-2 px-3 font-semibold text-brand tabular-nums">${esc(it.s)}</td>
        <td class="py-2 px-3 text-slate-700 dark:text-slate-200">
          <div class="truncate max-w-[200px]" title="${esc(it.n || it.s)}">${esc(it.n || it.s)}</div>
          ${it.cn ? `<div class="text-[11px] text-slate-400 truncate max-w-[200px]">${esc(it.cn)}</div>` : ''}
        </td>
        <td class="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${fmtSize(e.sizeUsd)}</td>
        <td class="py-2 px-3 text-right tabular-nums font-medium text-slate-800 dark:text-slate-100">${fmtDv(it.dv)}</td>
        <td class="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${it.px ? fmtPrice(it.px) : '—'}</td>
        <td class="py-2 px-3 text-slate-500 dark:text-slate-400">${esc(detailTxt)}</td>
      </tr>`;
    }).join('');
  }

  let dedupeFilteredCache = [];
  function openDedupeModal() {
    const input = $('#dedupe-search');
    if (input) input.value = '';
    const modal = $('#dedupe-modal');
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
    renderDedupeModal('');
  }

  function closeDedupeModal() {
    const modal = $('#dedupe-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  function renderDedupeModal(qRaw = '') {
    const all = state.evals
      .filter((e) => e.isSecondaryClass)
      .sort((a, b) => (b.dedupedPrimaryDv || 0) - (a.dedupedPrimaryDv || 0));
    const q = normQ((qRaw || '').trim());
    const list = q
      ? all.filter((e) =>
          e.it.s.toLowerCase().includes(q) ||
          (e.dedupedInto || '').toLowerCase().includes(q) ||
          (e.it.n || '').toLowerCase().includes(q) ||
          cnNorm(e.it).includes(q)
        )
      : all;
    dedupeFilteredCache = list;
    const foldedCnt = all.filter((e) => e.deduped).length;
    const manualCnt = all.length - foldedCnt;

    if ($('#dedupe-badge')) {
      $('#dedupe-badge').textContent = state.params.dedupe
        ? `已去重剔除 ${foldedCnt} 檔${manualCnt ? ` · 已人工納入 ${manualCnt} 檔` : ''}（共 ${all.length} 檔）`
        : '目前已關閉自動去重（0 檔）';
    }
    const tbody = $('#dedupe-tbody');
    if (!tbody) return;
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="py-10 text-center text-slate-400">${state.params.dedupe ? '查無符合條件的去重標的' : '目前方案已關閉「同公司多類別股自動去重」，無去重剔除標的'}</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map((e) => {
      const it = e.it;
      const admitted = !e.deduped;
      const actBtn = admitted
        ? `<button type="button" data-manual-revoke="${esc(it.s)}" class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 transition-colors" title="點擊撤銷，恢復去重剔除">✓ 已納入 · 撤銷</button>`
        : `<button type="button" data-manual-admit="${esc(it.s)}" class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#121317] text-white hover:bg-slate-800 dark:bg-white dark:text-[#121317] dark:hover:bg-slate-200 transition-colors">人工覆核納入</button>`;
      return `<tr class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
        <td class="py-2 px-3 font-semibold tabular-nums">
          <button type="button" data-open="${esc(it.s)}" class="text-indigo-700 dark:text-indigo-400 hover:underline">${esc(it.s)}</button>
        </td>
        <td class="py-2 px-3 text-slate-700 dark:text-slate-200">
          <div class="truncate max-w-[210px]" title="${esc(it.fn || it.n || it.s)}">${esc(it.n || it.s)}</div>
          ${it.cn ? `<div class="text-[11px] text-slate-400 truncate max-w-[210px]">${esc(it.cn)}</div>` : ''}
        </td>
        <td class="py-2 px-3 text-right tabular-nums text-slate-500 dark:text-slate-400">${fmtDv(it.dv)}</td>
        <td class="py-2 px-3 font-semibold tabular-nums">
          <button type="button" data-open="${esc(e.dedupedInto || '')}" class="text-emerald-700 dark:text-emerald-400 hover:underline">${esc(e.dedupedInto || '—')}</button>
        </td>
        <td class="py-2 px-3 text-right tabular-nums font-medium text-slate-800 dark:text-slate-100">${fmtDv(e.dedupedPrimaryDv)}</td>
        <td class="py-2 px-3 text-right whitespace-nowrap">${actBtn}</td>
      </tr>`;
    }).join('');
  }

  function renderSpecialSecPanel() {
    const tbody = $('#spec-tbody');
    if (!tbody) return;
    const allSpec = state.evals.filter((e) => !e.deduped && SPECIAL_SEC_MAP[e.it.st]);
    const counts = { all: allSpec.length };
    for (const m of SPECIAL_SEC_META) counts[m.key] = 0;
    for (const e of allSpec) counts[e.it.st]++;

    const sf = state.specFilters;
    const tabsEl = $('#spec-tabs');
    if (tabsEl) {
      const tabDefs = [{ key: 'all', label: '全部特殊結構' }, ...SPECIAL_SEC_META.map((m) => ({ key: m.key, label: m.label }))];
      tabsEl.innerHTML = tabDefs.map((t) => {
        const on = sf.type === t.key;
        return `<button type="button" data-spec-type="${t.key}" class="chip ${on ? 'active' : ''}">${esc(t.label)} <span class="ml-1 opacity-70 tabular-nums">${(counts[t.key] || 0).toLocaleString()}</span></button>`;
      }).join('');
    }
    $$('[data-spec-ex]').forEach((b) => b.classList.toggle('active', b.dataset.specEx === sf.ex));

    let list = allSpec;
    if (sf.type !== 'all') list = list.filter((e) => e.it.st === sf.type);
    if (sf.ex !== 'all') list = list.filter((e) => (e.it.ex || '').toUpperCase().includes(sf.ex));
    const q = normQ((sf.q || '').trim());
    if (q) {
      list = list.filter((e) => {
        const m = SPECIAL_SEC_MAP[e.it.st];
        return (
          e.it.s.toLowerCase().includes(q) ||
          (e.it.fn || '').toLowerCase().includes(q) ||
          (e.it.n || '').toLowerCase().includes(q) ||
          cnNorm(e.it).includes(q) ||
          normQ(m?.label || '').includes(q)
        );
      });
    }
    list = [...list].sort((a, b) => a.it.s.localeCompare(b.it.s));
    state.specFiltered = list;

    const total = list.length;
    const maxPage = Math.max(1, Math.ceil(total / sf.pageSize));
    if (sf.page > maxPage) sf.page = 1;
    const start = (sf.page - 1) * sf.pageSize;
    const slice = list.slice(start, start + sf.pageSize);

    $('#spec-count').textContent = `符合 ${total.toLocaleString()} 檔`;
    $('#spec-page-info').textContent = total ? `第 ${sf.page} / ${maxPage} 頁（每頁 ${sf.pageSize} 筆，共 ${total.toLocaleString()} 檔）` : '無符合標的';
    $('#spec-prev').disabled = sf.page <= 1;
    $('#spec-next').disabled = sf.page >= maxPage;

    if (!slice.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-slate-400">查無符合條件的特殊證券結構標的</td></tr>';
      return;
    }
    tbody.innerHTML = slice.map((e) => {
      const it = e.it;
      const m = SPECIAL_SEC_MAP[it.st];
      const fullName = it.fn || it.n || it.s;
      return `<tr data-open="${esc(it.s)}" class="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors">
        <td class="py-2 px-3 font-semibold text-brand tabular-nums">${esc(it.s)}</td>
        <td class="py-2 px-3 text-slate-700 dark:text-slate-200">
          <div class="truncate max-w-md" title="${esc(fullName)}">${esc(fullName)}</div>
          ${it.cn ? `<div class="text-[11px] text-slate-400 truncate max-w-md">${esc(it.cn)}</div>` : ''}
        </td>
        <td class="py-2 px-3"><span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${m.cls}">${esc(m.short)}</span></td>
        <td class="py-2 px-3 text-slate-500 dark:text-slate-400">${esc(it.ex || '—')}</td>
        <td class="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">${it.px ? fmtPrice(it.px) : '—'}</td>
      </tr>`;
    }).join('');
  }

  function renderRulesAndSources() {
    const g = PRESETS.growth, c = PRESETS.conservative, cur = state.params;
    const pLink = (k, txt, cls = '') => `<button type="button" data-jump-param="${k}" class="param-link ${cls}" title="點擊跳轉調整此參數">${txt}</button>`;
    const rows = [
      ['個股市值', `≥ $${g.minMcapB}億`, `≥ $${c.minMcapB}億`, pLink('minMcapB', cur.minMcapB > 0 ? `≥ $${cur.minMcapB}億` : '不限制')],
      ['個股 30 日均成交額', `≥ ${fmtDvM(g.stockDvM)}`, `≥ ${fmtDvM(c.stockDvM)}`, pLink('stockDvM', cur.stockDvM > 0 ? `≥ ${fmtDvM(cur.stockDvM)}` : '不限制')],
      ['個股 30 日均成交量', '不限制', `≥ ${c.stockSvW} 萬股`, pLink('stockSvW', cur.stockSvW > 0 ? `≥ ${cur.stockSvW} 萬股` : '不限制')],
      ['收盤價', `≥ $${g.minPrice}`, `≥ $${c.minPrice}`, pLink('minPrice', cur.minPrice > 0 ? `≥ $${cur.minPrice}` : '不限制')],
      ['上市滿月數', `≥ ${g.minMonths} 個月`, `≥ ${c.minMonths} 個月`, pLink('minMonths', cur.minMonths > 0 ? `≥ ${cur.minMonths} 個月` : '不限制')],
      ['ETF 資產規模 / 均額', `≥ $${g.etfAumB}億 / ≥ ${fmtDvM(g.etfDvM)}`, `≥ $${c.etfAumB}億 / ≥ ${fmtDvM(c.etfDvM)}`, `${pLink('etfAumB', cur.etfAumB > 0 ? `≥ $${cur.etfAumB}億` : '不限制')} / ${pLink('etfDvM', cur.etfDvM > 0 ? `≥ ${fmtDvM(cur.etfDvM)}` : '不限制')}`],
      ['高成交熱門線', `≥ ${fmtDvM(g.hotDvM)} / 日`, `≥ ${fmtDvM(c.hotDvM)} / 日`, pLink('hotDvM', `≥ ${fmtDvM(cur.hotDvM)} / 日`, 'param-link-hot')],
      ['低於門檻緩衝預警帶', `${g.warnBandPct}%`, `${c.warnBandPct}%`, pLink('warnBandPct', `${cur.warnBandPct}%`, 'param-link-amber')],
      ['高收益債 ETF', '允許', '排除', pLink('allowHyEtf', cur.allowHyEtf ? '允許' : '排除')],
    ];
    $('#preset-table').innerHTML = `<thead><tr class="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left"><th class="py-2">項目</th><th class="py-2 text-emerald-700 dark:text-emerald-400">Nora-AI 成長版（預設）</th><th class="py-2">藍籌保守版</th><th class="py-2 text-blue-600 dark:text-blue-400">目前生效（點擊調整）</th></tr></thead><tbody class="divide-y divide-slate-100 dark:divide-slate-800">${rows.map((r) => `<tr><td class="py-2.5 font-medium">${r[0]}</td><td class="py-2.5 text-emerald-700 dark:text-emerald-400">${r[1]}</td><td class="py-2.5">${r[2]}</td><td class="py-2.5">${r[3]}</td></tr>`).join('')}</tbody>`;

    const m = state.meta;
    if (!m) return;
    $('#src-stamp').innerHTML = `<div class="font-semibold">美股收盤基準日：${esc(m.asOf)} <span class="text-xs font-normal text-slate-500">（美東時間，行情與 30 日 K 線以此日為準）</span></div><div class="text-xs text-slate-400 mt-0.5">腳本最近抓取：${new Date(m.generatedAt).toLocaleString('zh-Hant')}（本機時區）</div>`;
    $('#src-counts').innerHTML = [
      ['全市場名冊', m.counts.total.toLocaleString()],
      ['股票', m.counts.stocks.toLocaleString()],
      ['ETF', m.counts.etfs.toLocaleString()],
      ['含 30 日真實行情', m.counts.withBars.toLocaleString()],
      ['已掃描 SEC 8-K', m.counts.secChecked.toLocaleString()],
    ].map(([k, v]) => `<div class="metric"><div class="k">${k}</div><div class="v text-lg">${v}</div></div>`).join('');
    const extraSources = [
      { name: 'StockAnalysis ETF Screener API', use: '批次抓取全量 ETF 資產規模 (AUM)、分類、資產類別與成立日（免 Key）', url: 'https://stockanalysis.com/etf/screener/' },
      { name: 'Nasdaq ETF Summary API（備援）', use: '針對 StockAnalysis 未收錄或缺失 AUM 的 ETF／ETV，補抓官方 TotalAssets 資產規模', url: 'https://www.nasdaq.com/market-activity/funds-and-etfs' },
      { name: '騰訊財經美股行情與中文名 API (JSONP)', use: '自動每 8 秒刷新本頁即時股價與漲跌幅，並批次補齊美股／ETF 中文名稱（免 Key）', url: 'https://gu.qq.com/' },
    ];
    const allSources = [...(m.sources || [])];
    for (const es of extraSources) {
      if (!allSources.some((s) => s.name === es.name)) allSources.push(es);
    }
    $('#src-table').innerHTML = `<thead><tr class="border-b border-slate-200 dark:border-slate-800 text-slate-500 text-left"><th class="py-2">來源</th><th class="py-2">提供欄位</th></tr></thead><tbody class="divide-y divide-slate-100 dark:divide-slate-800">${allSources.map((s) => `<tr><td class="py-2.5 font-medium"><a href="${esc(s.url)}" target="_blank" rel="noopener" class="text-brand hover:underline">${esc(s.name)} ↗</a></td><td class="py-2.5 text-slate-600 dark:text-slate-400">${esc(s.use)}</td></tr>`).join('')}</tbody>`;
  }

  // =========================================================================
  // 10. 盤中即時報價（騰訊免費 JSONP，免 Key，只覆蓋目前頁面顯示價）
  // =========================================================================
  function fetchTencentQuotes(symbols) {
    return new Promise((resolve) => {
      const codes = symbols.map((s) => 'us' + s.replace(/\./g, '.'));
      const sc = document.createElement('script');
      sc.charset = 'gbk';
      sc.async = true;
      const timer = setTimeout(() => { sc.remove(); resolve({}); }, 6000);
      sc.onload = () => {
        clearTimeout(timer);
        const out = {};
        symbols.forEach((sym, i) => {
          const vn = 'v_' + codes[i];
          const raw = window[vn];
          if (typeof raw === 'string' && raw.includes('~')) {
            const f = raw.split('~');
            const px = Number(f[3]), chg = Number(f[32]);
            const rawCn = (f[1] || '').trim();
            const cn = /[\u4e00-\u9fff]/.test(rawCn) ? rawCn : null;
            if (px > 0) out[sym] = { px, chg: isFinite(chg) ? chg : null, cn };
          }
          try { delete window[vn]; } catch { window[vn] = undefined; }
        });
        sc.remove();
        resolve(out);
      };
      sc.onerror = () => { clearTimeout(timer); sc.remove(); resolve({}); };
      sc.src = `https://qt.gtimg.cn/q=${encodeURIComponent(codes.join(','))}&_=${Date.now()}`;
      document.head.appendChild(sc);
    });
  }

  function triggerRowTick(el, cls) {
    if (!el) return;
    el.classList.remove('row-tick-up', 'row-tick-down');
    void el.offsetWidth;
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove('row-tick-up', 'row-tick-down'), { once: true });
  }

  function getUsMarketSession() {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
      }).formatToParts(new Date());
      const get = (t) => parts.find((p) => p.type === t)?.value || '';
      const wd = get('weekday');
      if (wd === 'Sat' || wd === 'Sun') return { code: 'closed', label: '美股已收市（休市）' };
      const mins = Number(get('hour')) * 60 + Number(get('minute'));
      if (mins >= 570 && mins < 960) return { code: 'open', label: '即時自動更新 · 盤中' };
      if (mins >= 240 && mins < 570) return { code: 'ext', label: '即時自動更新 · 盤前' };
      if (mins >= 960 && mins < 1200) return { code: 'ext', label: '即時自動更新 · 盤後' };
      return { code: 'closed', label: '美股已收市（最新收盤價）' };
    } catch {
      return { code: 'open', label: '即時自動更新' };
    }
  }

  function animatePriceWheel(el, oldTxt, newTxt, dir = 1) {
    if (!el) return;
    if (el._flapTimer) { clearTimeout(el._flapTimer); el._flapTimer = null; }
    if (!oldTxt || oldTxt === newTxt || oldTxt === '—') {
      el.textContent = newTxt;
      return;
    }
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      el.textContent = newTxt;
      return;
    }

    // 右對齊比對：上漲往上輪動（0 → -N），下跌往下輪動（-N → 0），完整滾過所有中間數字
    const maxLen = Math.max(oldTxt.length, newTxt.length);
    const padOld = oldTxt.padStart(maxLen, ' ');
    const padNew = newTxt.padStart(maxLen, ' ');
    const goingDown = dir < 0;
    let maxDur = 550;
    let wheelIdx = 0;

    const wrap = document.createElement('span');
    wrap.className = 'flap-wrap';

    for (let i = 0; i < maxLen; i++) {
      const chNew = padNew[i];
      if (chNew === ' ') continue;
      const chOld = padOld[i];
      const isDigitNew = chNew >= '0' && chNew <= '9';
      const isDigitOld = chOld >= '0' && chOld <= '9';

      if (isDigitNew && isDigitOld && chOld !== chNew) {
        const d0 = Number(chOld), d1 = Number(chNew);
        const seq = [d0];
        let cur = d0;
        while (cur !== d1) {
          cur = goingDown ? (cur + 9) % 10 : (cur + 1) % 10;
          seq.push(cur);
        }

        const steps = seq.length - 1;
        const dur = 480 + steps * 115; // 慢速水錶輪滑：1→9 約 1.4 秒
        const delay = wheelIdx * 70;
        wheelIdx++;
        if (dur + delay > maxDur) maxDur = dur + delay;

        const domSeq = goingDown ? seq.slice().reverse() : seq;
        const startY = goingDown ? -steps * 1.4 : 0;
        const targetY = goingDown ? 0 : -steps * 1.4;

        const wheel = document.createElement('span');
        wheel.className = 'flap-wheel';
        const strip = document.createElement('span');
        strip.className = 'flap-strip';
        strip.style.transform = `translateY(${startY}em)`;
        strip.style.transition = `transform ${dur}ms cubic-bezier(.25, .85, .35, 1) ${delay}ms`;
        strip.innerHTML = domSeq.map((n) => `<span>${n}</span>`).join('');
        wheel.appendChild(strip);
        wrap.appendChild(wheel);
        strip.dataset.targetY = String(targetY);
      } else {
        const sp = document.createElement('span');
        sp.className = 'flap-static';
        sp.textContent = chNew;
        wrap.appendChild(sp);
      }
    }

    el.innerHTML = '';
    el.appendChild(wrap);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        wrap.querySelectorAll('.flap-strip').forEach((st) => {
          st.style.transform = `translateY(${st.dataset.targetY}em)`;
        });
      });
    });

    el._flapTimer = setTimeout(() => {
      el.textContent = newTxt;
      el._flapTimer = null;
    }, maxDur + 500);
  }

  function applyLiveQuotePatch(qMap, orderedSyms) {
    const list = orderedSyms && orderedSyms.length ? orderedSyms : Object.keys(qMap);
    const sess = getUsMarketSession();
    let cascadeIdx = 0;

    list.forEach((sym) => {
      const next = qMap[sym];
      if (!next) return;
      const prev = state.liveQuotes[sym];
      const baseItem = state.items.find((x) => x.s === sym);
      if (next.cn && baseItem && !baseItem.cn) baseItem.cn = next.cn;

      const oldPx = prev ? prev.px : baseItem?.px;
      const oldTxt = fmtPrice(oldPx);
      const newTxt = fmtPrice(next.px);
      state.liveQuotes[sym] = next;

      const changed = oldPx == null || next.px !== oldPx;
      const firstTick = !prev;
      if (!changed && !firstTick) return;

      const dir = oldPx != null && next.px !== oldPx
        ? (next.px > oldPx ? 1 : -1)
        : ((next.chg ?? 0) >= 0 ? 1 : -1);
      const tickCls = dir >= 0 ? 'row-tick-up' : 'row-tick-down';
      const delayMs = cascadeIdx * 50; // 由上而下每列 50ms 瀑布依序刷過
      cascadeIdx++;

      setTimeout(() => {
        const sel = CSS.escape ? CSS.escape(sym) : sym.replace(/"/g, '\\"');
        document.querySelectorAll(`[data-px-val="${sel}"]`).forEach((el) => {
          animatePriceWheel(el, oldTxt, newTxt, dir);
        });
        document.querySelectorAll(`[data-chg-val="${sel}"]`).forEach((el) => {
          el.className = `text-xs ${(next.chg ?? 0) >= 0 ? 'up' : 'down'}`;
          el.innerHTML = `${fmtChg(next.chg)} <span class="text-[10px] text-emerald-500">●</span>`;
        });
        document.querySelectorAll(`.row[data-open="${sel}"]`).forEach((row) => triggerRowTick(row, tickCls));

        if (state.drawerSym === sym) {
          const dp = $('#d-price');
          const dc = $('#d-chg');
          animatePriceWheel(dp, oldTxt, newTxt, dir);
          dc.textContent = fmtChg(next.chg);
          dc.className = `text-sm font-semibold tabular-nums ${(next.chg ?? 0) >= 0 ? 'up' : 'down'}`;
          $('#d-asof').textContent = sess.code === 'closed'
            ? '美股已收市 · 最新收盤價'
            : `盤中即時 ${new Date().toLocaleTimeString('zh-Hant', { hour12: false })}`;
        }
      }, delayMs);
    });
  }

  function getVisibleLiveSymbols() {
    const set = new Set();
    if (state.nav === 'list') {
      const start = (state.filters.page - 1) * state.filters.pageSize;
      state.filtered.slice(start, start + state.filters.pageSize).forEach((e) => set.add(e.it.s));
    } else if (state.nav === 'hot') {
      const start = (state.hotFilters.page - 1) * state.hotFilters.pageSize;
      state.hotFiltered.slice(start, start + state.hotFilters.pageSize).forEach((e) => set.add(e.it.s));
    } else if (state.nav === 'va') {
      const start = (state.vaFilters.page - 1) * state.vaFilters.pageSize;
      state.vaFiltered.slice(start, start + state.vaFilters.pageSize).forEach((e) => set.add(e.it.s));
    }
    if (state.drawerSym) set.add(state.drawerSym);
    return [...set];
  }

  function updateLiveButtonUi() {
    const dot = $('#live-dot');
    const lbl = $('#live-label');
    const pill = $('#announce-pill');
    const sess = getUsMarketSession();
    if (dot) {
      dot.classList.remove('paused', 'ext', 'closed');
      if (!state.autoLive) dot.classList.add('paused');
      else if (sess.code === 'ext') dot.classList.add('ext');
      else if (sess.code === 'closed') dot.classList.add('closed');
    }
    if (lbl) lbl.textContent = state.autoLive ? sess.label : '自動更新已暫停';
    if (pill) {
      const tag = sess.code === 'open' ? 'LIVE' : (sess.code === 'ext' ? (sess.label.includes('盤前') ? '盤前' : '盤後') : '已收市');
      pill.innerHTML = `<svg viewBox="0 0 24 24" class="w-2.5 h-2.5" fill="currentColor"><path d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10z"/></svg>${tag}`;
    }
  }

  async function refreshLivePage(silent = true) {
    updateLiveButtonUi();
    if (state.liveBusy || document.hidden) return;
    const syms = getVisibleLiveSymbols();
    if (!syms.length) return;
    state.liveBusy = true;
    try {
      const q = await fetchTencentQuotes(syms);
      const n = Object.keys(q).length;
      if (n) {
        applyLiveQuotePatch(q, syms);
        if (!silent) toast(`已刷新 ${n} 檔盤中即時價`, 'ok');
      } else if (!silent) {
        toast('盤中介面暫時無回應，保留收盤價', 'warn');
      }
    } finally {
      state.liveBusy = false;
    }
  }

  function scheduleLiveSync() {
    if (!state.autoLive) return;
    clearTimeout(state.liveDebounce);
    state.liveDebounce = setTimeout(() => refreshLivePage(true), 350);
  }

  function startAutoLive() {
    stopAutoLive();
    state.autoLive = true;
    updateLiveButtonUi();
    refreshLivePage(true);
    state.liveTimer = setInterval(() => {
      if (state.autoLive && !document.hidden) refreshLivePage(true);
    }, 8000);
  }

  function stopAutoLive() {
    if (state.liveTimer) { clearInterval(state.liveTimer); state.liveTimer = null; }
    clearTimeout(state.liveDebounce);
  }

  function toggleAutoLive() {
    if (state.autoLive) {
      state.autoLive = false;
      stopAutoLive();
      updateLiveButtonUi();
      toast('已暫停自動即時報價');
    } else {
      startAutoLive();
      toast('已開啟自動即時報價（每 8 秒更新）', 'ok');
    }
  }

  // =========================================================================
  // 11. 匯出 Excel & 複製代號
  // =========================================================================
  function exportExcel() {
    if (typeof XLSX === 'undefined') return toast('Excel 套件尚未載入完成，請稍候再試', 'warn');
    const active = state.evals.filter((e) => !e.deduped);
    const toRow = (e) => ({
      '代號': e.it.s,
      '中文名稱': e.it.cn || '',
      '英文名稱': e.it.n,
      '類型': e.it.t === 'etf' ? 'ETF' : (e.it.st === 'adr' ? 'ADR' : '普通股'),
      '交易所': e.it.ex || '',
      '收盤價(USD)': e.it.px ?? '',
      '當日漲跌(%)': e.it.chg ?? '',
      '市值/AUM(億美元)': e.sizeUsd != null ? Number((e.sizeUsd / 1e8).toFixed(2)) : '',
      '30日均成交額(萬美元)': e.it.dv != null ? Math.round(e.it.dv / 1e4) : '',
      '上市/成立日': e.it.ld || '',
      '上市日來源': e.it.lsrc || '',
      '熱門標的': e.isHot ? '是' : '',
      '中概股': e.isCn ? '是' : '',
      '虛擬資產': e.isVa ? '是' : '',
      '判定': { admit: '符合准入', review: '待覆核', reject: '已剔除', exit: 'no buy、可賣出' }[e.decision],
      '人工覆核狀態': e.manualOverride ? (e.manualOverride.autoDecision === 'reject' ? '人工豁免納入' : '人工覆核納入') : '',
      '原因說明': e.summary || '',
      '我的收藏': e.held ? '是' : '',
      '我的備註': state.notes[e.it.s] || '',
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(active.filter((e) => e.decision === 'admit' && e.it.t === 'stock').map(toRow)), '符合准入_股票');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(active.filter((e) => e.decision === 'admit' && e.it.t === 'etf').map(toRow)), '符合准入_ETF');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(active.filter((e) => e.decision === 'review').map(toRow)), '待覆核');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(active.filter((e) => e.isVa).map(toRow)), '虛擬資產專區');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(active.filter((e) => e.decision === 'reject' || e.decision === 'exit').map(toRow)), '已剔除與准出');
    XLSX.writeFile(wb, `Nora-AI美股核心交易池_${state.meta?.asOf || 'export'}.xlsx`);
    toast('已匯出 Excel（5 張工作表）', 'ok');
  }

  function copySymbols() {
    const txt = state.filtered.map((e) => e.it.s).join(', ');
    if (!txt) return toast('目前清單為空', 'warn');
    navigator.clipboard.writeText(txt).then(
      () => toast(`已複製 ${state.filtered.length} 個代號`, 'ok'),
      () => toast('無法存取剪貼簿', 'err')
    );
  }

  function copyHotSymbols() {
    const txt = state.hotFiltered.map((e) => e.it.s).join(', ');
    if (!txt) return toast('熱門股票清單為空', 'warn');
    navigator.clipboard.writeText(txt).then(
      () => toast(`已複製 ${state.hotFiltered.length} 個熱門代號`, 'ok'),
      () => toast('無法存取剪貼簿', 'err')
    );
  }

  function copyVaSymbols() {
    const txt = state.vaFiltered.map((e) => e.it.s).join(', ');
    if (!txt) return toast('虛擬資產清單為空', 'warn');
    navigator.clipboard.writeText(txt).then(
      () => toast(`已複製 ${state.vaFiltered.length} 個虛擬資產代號`, 'ok'),
      () => toast('無法存取剪貼簿', 'err')
    );
  }

  // =========================================================================
  // 11.5 美股／港股／A 股官方交易月曆（過去 3 年 ～ 未來 3 年）
  // =========================================================================
  const calState = {
    data: null,
    promise: null,
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    market: 'all',
  };
  const CAL_MARKETS = [
    { k: 'us', short: '美', name: '美股', ex: 'NYSE / NASDAQ' },
    { k: 'hk', short: '港', name: '港股', ex: 'HKEX' },
    { k: 'cn', short: 'A',  name: 'A股',  ex: 'SSE / SZSE' },
  ];

  async function loadCalendar() {
    if (calState.data) return calState.data;
    if (!calState.promise) {
      calState.promise = fetch('data/calendar.json', { cache: 'no-cache' })
        .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then((j) => { calState.data = j; return j; });
    }
    return calState.promise;
  }

  function getCalDayStatus(cal, mkt, iso, year, dow) {
    // dow: 0=Mon .. 4=Fri, 5=Sat, 6=Sun
    if (dow >= 5) return { s: 'wknd', l: '週末休市' };
    const maxY = cal.meta?.officialMaxYear?.[mkt] ?? 9999;
    if (year > maxY) return { s: 'tbd', l: '待交易所官方公佈' };
    const ev = cal[mkt]?.[iso];
    if (ev) return ev; // { s: 'closed' | 'half', l: '...' }
    return { s: 'open', l: '正常開市' };
  }

  async function renderCalendar() {
    const grid = $('#cal-grid');
    if (!grid) return;
    if (!calState.data) {
      grid.innerHTML = '<div class="col-span-7 py-16 text-center text-xs text-slate-400 bg-white dark:bg-[#11131a]">正在載入三大交易所官方交易月曆…</div>';
      try {
        await loadCalendar();
      } catch (err) {
        grid.innerHTML = `<div class="col-span-7 py-16 text-center text-xs text-rose-500 bg-white dark:bg-[#11131a]">交易月曆載入失敗（${esc(err.message)}）</div>`;
        return;
      }
    }
    const cal = calState.data;
    const minY = cal.meta.startYear, maxY = cal.meta.endYear;
    if (calState.year < minY) calState.year = minY;
    if (calState.year > maxY) calState.year = maxY;

    // 填充年份／月份下拉選單（僅初始化一次）
    const ySel = $('#cal-year'), mSel = $('#cal-month');
    if (ySel && !ySel.options.length) {
      for (let y = minY; y <= maxY; y++) {
        const opt = document.createElement('option');
        opt.value = String(y);
        opt.textContent = `${y} 年`;
        ySel.appendChild(opt);
      }
    }
    if (mSel && !mSel.options.length) {
      for (let m = 1; m <= 12; m++) {
        const opt = document.createElement('option');
        opt.value = String(m);
        opt.textContent = `${m} 月`;
        mSel.appendChild(opt);
      }
    }
    if (ySel) ySel.value = String(calState.year);
    if (mSel) mSel.value = String(calState.month);
    if ($('#cal-range-badge')) $('#cal-range-badge').textContent = `${minY} – ${maxY} · 過去 3 年 ～ 未來 3 年 · 自動更新`;
    $$('[data-cal-mkt]').forEach((b) => b.classList.toggle('active', b.dataset.calMkt === calState.market));

    // 今日三地開休市狀態卡
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const todayDow = (now.getDay() + 6) % 7; // Mon=0..Sun=6
    const strip = $('#cal-today-strip');
    if (strip) {
      strip.innerHTML = CAL_MARKETS.map((m) => {
        const st = getCalDayStatus(cal, m.k, todayIso, now.getFullYear(), todayDow);
        const pillCls = st.s === 'open' ? 'cal-pill-open' : (st.s === 'half' ? 'cal-pill-half' : (st.s === 'tbd' ? 'cal-pill-tbd' : 'cal-pill-closed'));
        const txt = st.s === 'open' ? '今日開市' : (st.s === 'half' ? '半日／提早' : (st.s === 'wknd' ? '週末休市' : (st.s === 'tbd' ? '待公佈' : '今日休市')));
        return `<div class="metric text-center min-w-[84px]" title="${esc(st.l)}"><div class="k">${m.name}</div><div class="mt-1"><span class="cal-pill ${pillCls}">${txt}</span></div></div>`;
      }).join('');
    }

    // 建構本月 Mon–Sun 日曆格
    const Y = calState.year, M = calState.month;
    const first = new Date(Y, M - 1, 1);
    const startOffset = (first.getDay() + 6) % 7; // Mon=0..Sun=6
    const daysInMonth = new Date(Y, M, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
    const activeMkts = calState.market === 'all' ? CAL_MARKETS : CAL_MARKETS.filter((m) => m.k === calState.market);

    const monthEvents = [];
    const cells = [];
    for (let i = 0; i < totalCells; i++) {
      const dObj = new Date(Y, M - 1, 1 - startOffset + i);
      const cy = dObj.getFullYear(), cm = dObj.getMonth() + 1, cd = dObj.getDate();
      const inMonth = cm === M && cy === Y;
      const dow = i % 7;
      const isWknd = dow >= 5;
      const iso = `${cy}-${String(cm).padStart(2, '0')}-${String(cd).padStart(2, '0')}`;
      const isToday = iso === todayIso;

      let pillsHtml = '';
      if (!isWknd && inMonth) {
        pillsHtml = activeMkts.map((m) => {
          const st = getCalDayStatus(cal, m.k, iso, cy, dow);
          if (st.s === 'closed' || st.s === 'half') {
            monthEvents.push({ iso, day: cd, dow, market: m, status: st });
          }
          if (st.s === 'open') {
            return `<span class="cal-pill cal-pill-open" title="${m.name}：正常開市">${m.short} 開</span>`;
          }
          if (st.s === 'half') {
            return `<span class="cal-pill cal-pill-half" title="${m.name}：${esc(st.l)}">${m.short} 半日</span>`;
          }
          if (st.s === 'tbd') {
            return `<span class="cal-pill cal-pill-tbd" title="${m.name}：${cy} 年交易所尚未公佈">${m.short} 待公佈</span>`;
          }
          return `<span class="cal-pill cal-pill-closed" title="${m.name}：${esc(st.l)}">${m.short} 休</span>`;
        }).join('');
      } else if (isWknd && inMonth) {
        pillsHtml = '<span class="text-[10px] text-slate-400">休市</span>';
      }

      cells.push(`<div class="cal-cell ${isWknd ? 'cal-wknd' : ''} ${!inMonth ? 'cal-out' : ''} ${isToday ? 'cal-today' : ''}">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium tabular-nums ${isToday ? 'px-1.5 py-0.5 rounded-full bg-[#121317] text-white dark:bg-white dark:text-[#121317] text-[11px]' : (isWknd ? 'text-slate-400' : 'text-[#121317] dark:text-slate-200')}">${cd}</span>
          ${isToday ? '<span class="text-[10px] font-medium text-blue-600 dark:text-blue-400">今天</span>' : ''}
        </div>
        <div class="mt-1.5 flex flex-wrap gap-1">${pillsHtml}</div>
      </div>`);
    }
    grid.innerHTML = cells.join('');

    // 右側：本月休市與半日市明細
    const wkNames = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
    $('#cal-events-title').textContent = `${Y} 年 ${M} 月 休市與半日市明細`;
    $('#cal-events-cnt').textContent = monthEvents.length ? `共 ${monthEvents.length} 筆` : '全月無特別休市';
    const evBox = $('#cal-month-events');
    if (monthEvents.length) {
      evBox.innerHTML = monthEvents.map((ev) => {
        const pillCls = ev.status.s === 'half' ? 'cal-pill-half' : 'cal-pill-closed';
        const stTxt = ev.status.s === 'half' ? '半日／提早' : '全天休市';
        return `<div class="flex items-start justify-between gap-2.5 py-2 border-b border-slate-100 dark:border-white/10 last:border-0">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-mono font-semibold text-[#121317] dark:text-white">${ev.iso}</span>
              <span class="text-[11px] text-slate-400">${wkNames[ev.dow]}</span>
              <span class="cal-pill ${pillCls}">${ev.market.name} · ${stTxt}</span>
            </div>
            <div class="text-[#5f6368] dark:text-slate-400 mt-0.5">${esc(ev.status.l)}</div>
          </div>
        </div>`;
      }).join('');
    } else {
      const cnMax = cal.meta?.officialMaxYear?.cn ?? 2026;
      const tbdNote = (Y > cnMax && (calState.market === 'all' || calState.market === 'cn'))
        ? `<div class="text-[11px] text-slate-400 mt-1">註：A 股 ${Y} 年官方節假日尚未公佈，交易所發佈後將由排程自動同步。</div>`
        : '';
      evBox.innerHTML = `<div class="py-6 text-center text-slate-400">本月平日皆為正常交易日${tbdNote}</div>`;
    }

    // 官方來源卡
    const srcBox = $('#cal-sources');
    if (srcBox && cal.meta?.sources) {
      const maxM = cal.meta.officialMaxYear || {};
      srcBox.innerHTML = cal.meta.sources.map((s, idx) => {
        const mk = idx === 0 ? 'us' : (idx === 1 ? 'hk' : 'cn');
        const cov = `${minY}–${maxM[mk] || maxY}`;
        return `<div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="font-medium text-[#121317] dark:text-slate-200">${esc(s.market)}</div>
            <a href="${esc(s.url)}" target="_blank" rel="noopener" class="text-[11px] text-brand hover:underline break-all">${esc(s.name)} ↗</a>
          </div>
          <span class="px-2 py-0.5 rounded-full bg-[#f4f5f7] dark:bg-[#1a1d26] text-[10px] font-medium shrink-0">官方已覆蓋 ${cov}</span>
        </div>`;
      }).join('');
    }
  }

  // =========================================================================
  // 12. 導覽與事件綁定
  // =========================================================================
  function switchNav(nav) {
    state.nav = nav;
    $$('.row-tick-up, .row-tick-down').forEach((el) => el.classList.remove('row-tick-up', 'row-tick-down'));
    ['list', 'hot', 'va', 'ixic', 'catalog', 'cal', 'excl', 'rules', 'sources'].forEach((v) => $(`#view-${v}`).classList.toggle('hidden', v !== nav));
    const target = $(`#view-${nav}`);
    if (target) {
      target.classList.remove('view-enter');
      void target.offsetWidth;
      target.classList.add('view-enter');
    }
    $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === nav));
    if (nav === 'hot') renderHotStocks();
    if (nav === 'va') renderVirtualAssets();
    if (nav === 'ixic') renderIxicView();
    if (nav === 'catalog') renderCatalogView();
    if (nav === 'cal') renderCalendar();
    if (nav === 'excl') renderExclusions();
  }

  function recompute() {
    evaluateAll();
    applyFilters();
    renderList();
    syncDynamicParamTexts();
    renderRulesAndSources();
    if (state.nav === 'hot') renderHotStocks();
    if (state.nav === 'va') renderVirtualAssets();
    if (state.nav === 'ixic') renderIxicView();
    if (state.nav === 'catalog') renderCatalogView();
    if (state.nav === 'excl') renderExclusions();
    if (state.drawerSym) openDrawer(state.drawerSym);
  }

  function bindEvents() {
    $$('.nav-btn').forEach((b) => b.addEventListener('click', () => switchNav(b.dataset.nav)));
    $('#announce-link')?.addEventListener('click', () => switchNav('sources'));
    $('#announce-close')?.addEventListener('click', () => $('#top-announce')?.classList.add('hidden'));
    $('#hero-btn-hot')?.addEventListener('click', () => switchNav('hot'));
    $('#hero-btn-params')?.addEventListener('click', openSheet);
    $('#btn-theme').addEventListener('click', () => {
      const dark = document.documentElement.classList.toggle('dark');
      try { localStorage.setItem('nora_theme', dark ? 'dark' : 'light'); } catch {}
      if (state.nav === 'excl') renderExclusions();
      if (state.nav === 'ixic') renderIxicView();
      const cachedBars = getCachedBars(state.drawerSym);
      if (cachedBars && cachedBars.length >= 2) {
        renderCandleChart(cachedBars);
      }
    });
    $('#btn-export').addEventListener('click', exportExcel);
    $('#btn-copy').addEventListener('click', copySymbols);
    $('#btn-live').addEventListener('click', toggleAutoLive);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.autoLive) refreshLivePage(true);
    });
    $('#hot-copy')?.addEventListener('click', copyHotSymbols);
    $('#va-copy').addEventListener('click', copyVaSymbols);

    // 全市場分類總覽專區事件
    let catSearchTimer;
    $('#cat-search')?.addEventListener('input', (e) => {
      clearTimeout(catSearchTimer);
      catSearchTimer = setTimeout(() => { state.catalogFilters.q = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); }, 120);
    });
    $('#cat-f-ex')?.addEventListener('change', (e) => { state.catalogFilters.ex = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-f-class')?.addEventListener('change', (e) => { state.catalogFilters.cls = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-f-sub')?.addEventListener('change', (e) => { state.catalogFilters.sub = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-f-sector')?.addEventListener('change', (e) => { state.catalogFilters.sector = e.target.value; state.catalogFilters.ind = 'all'; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-f-ind')?.addEventListener('change', (e) => { state.catalogFilters.ind = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-f-status')?.addEventListener('change', (e) => { state.catalogFilters.status = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-sort')?.addEventListener('change', (e) => { state.catalogFilters.sort = e.target.value; state.catalogFilters.page = 1; renderCatalogView(); });
    $('#cat-reset')?.addEventListener('click', () => {
      Object.assign(state.catalogFilters, { q: '', ex: 'all', cls: 'all', sub: 'all', sector: 'all', ind: 'all', status: 'all', sort: 'dv', page: 1 });
      if ($('#cat-search')) $('#cat-search').value = '';
      renderCatalogView();
    });
    $('#cat-by-ex')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-cat-ex]');
      if (!btn) return;
      const val = btn.dataset.catEx;
      state.catalogFilters.ex = state.catalogFilters.ex === val ? 'all' : val;
      state.catalogFilters.page = 1;
      renderCatalogView();
    });
    $('#cat-by-class')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-cat-class]');
      if (!btn) return;
      const val = btn.dataset.catClass;
      state.catalogFilters.cls = state.catalogFilters.cls === val ? 'all' : val;
      state.catalogFilters.page = 1;
      renderCatalogView();
    });
    $('#cat-by-sub')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-cat-sub]');
      if (!btn) return;
      const val = btn.dataset.catSub;
      state.catalogFilters.sub = state.catalogFilters.sub === val ? 'all' : val;
      state.catalogFilters.page = 1;
      renderCatalogView();
    });
    $('#cat-by-sector')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-cat-sector]');
      if (!btn) return;
      const val = btn.dataset.catSector;
      state.catalogFilters.sector = state.catalogFilters.sector === val ? 'all' : val;
      state.catalogFilters.ind = 'all';
      state.catalogFilters.page = 1;
      renderCatalogView();
    });
    $('#cat-prev')?.addEventListener('click', () => {
      if (state.catalogFilters.page > 1) { state.catalogFilters.page--; renderCatalogView(); }
    });
    $('#cat-next')?.addEventListener('click', () => {
      state.catalogFilters.page++; renderCatalogView();
    });
    $('#cat-export-all')?.addEventListener('click', () => exportCatalogExcel(false));
    $('#cat-export-filtered')?.addEventListener('click', () => exportCatalogExcel(true));

    // 納指成分股對照專區 (^IXIC) 事件
    let ixicSearchTimer;
    $('#ixic-search')?.addEventListener('input', (e) => {
      clearTimeout(ixicSearchTimer);
      ixicSearchTimer = setTimeout(() => { state.ixicFilters.q = e.target.value; state.ixicFilters.page = 1; renderIxicView(); }, 120);
    });
    $('#ixic-reason')?.addEventListener('change', (e) => {
      state.ixicFilters.reason = e.target.value; state.ixicFilters.page = 1; renderIxicView();
    });
    $('#ixic-sort')?.addEventListener('change', (e) => {
      state.ixicFilters.sort = e.target.value; state.ixicFilters.page = 1; renderIxicView();
    });
    $$('[data-ixic-status]').forEach((b) => b.addEventListener('click', () => {
      state.ixicFilters.status = b.dataset.ixicStatus; state.ixicFilters.page = 1; renderIxicView();
    }));
    $('#ixic-prev')?.addEventListener('click', () => {
      if (state.ixicFilters.page > 1) { state.ixicFilters.page--; renderIxicView(); }
    });
    $('#ixic-next')?.addEventListener('click', () => {
      state.ixicFilters.page++; renderIxicView();
    });
    $('#ixic-copy')?.addEventListener('click', () => {
      const syms = state.ixicFiltered.map((e) => e.it.s).join('\n');
      if (!syms) return toast('沒有可複製的代號');
      navigator.clipboard?.writeText(syms).then(() => toast(`已複製 ${state.ixicFiltered.length} 檔納指成分股代號`));
    });

    // 排除分析頁：特殊證券結構歸類與檢索事件
    $('#spec-tabs')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-spec-type]');
      if (!btn) return;
      state.specFilters.type = btn.dataset.specType;
      state.specFilters.page = 1;
      renderSpecialSecPanel();
    });
    let specSearchTimer;
    $('#spec-search')?.addEventListener('input', (e) => {
      clearTimeout(specSearchTimer);
      specSearchTimer = setTimeout(() => {
        state.specFilters.q = e.target.value;
        state.specFilters.page = 1;
        renderSpecialSecPanel();
      }, 120);
    });
    $$('[data-spec-ex]').forEach((b) => b.addEventListener('click', () => {
      state.specFilters.ex = b.dataset.specEx;
      state.specFilters.page = 1;
      renderSpecialSecPanel();
    }));
    $('#spec-prev')?.addEventListener('click', () => {
      if (state.specFilters.page > 1) { state.specFilters.page--; renderSpecialSecPanel(); }
    });
    $('#spec-next')?.addEventListener('click', () => {
      state.specFilters.page++;
      renderSpecialSecPanel();
    });
    $('#spec-copy')?.addEventListener('click', () => {
      const syms = state.specFiltered.map((e) => e.it.s).join('\n');
      if (!syms) return toast('沒有可複製的代碼');
      navigator.clipboard?.writeText(syms).then(() => toast(`已複製 ${state.specFiltered.length} 檔特殊結構代碼`));
    });

    // 排除分析頁：點擊「命中 / 只差這條」數字展開完整標的明細彈窗
    $('#view-excl')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-excl-drill]');
      if (!btn) return;
      openExclDrill(btn.dataset.drillAsset, btn.dataset.drillLabel, btn.dataset.drillMode);
    });
    $('#btn-close-drill')?.addEventListener('click', closeExclDrill);
    $('#excl-drill-modal')?.addEventListener('click', (ev) => {
      if (ev.target === $('#excl-drill-modal')) closeExclDrill();
    });
    $$('[data-drill-mode]').forEach((b) => b.addEventListener('click', () => {
      state.exclDrill.mode = b.dataset.drillMode;
      state.exclDrill.page = 1;
      renderExclDrill();
    }));
    let drillSearchTimer;
    $('#drill-search')?.addEventListener('input', (e) => {
      clearTimeout(drillSearchTimer);
      drillSearchTimer = setTimeout(() => {
        state.exclDrill.q = e.target.value;
        state.exclDrill.page = 1;
        renderExclDrill();
      }, 120);
    });
    $('#drill-prev')?.addEventListener('click', () => {
      if (state.exclDrill.page > 1) { state.exclDrill.page--; renderExclDrill(); }
    });
    $('#drill-next')?.addEventListener('click', () => {
      state.exclDrill.page++;
      renderExclDrill();
    });
    $('#drill-copy')?.addEventListener('click', () => {
      const syms = (state.exclDrill.filtered || []).map((e) => e.it.s).join('\n');
      if (!syms) return toast('沒有可複製的代碼');
      navigator.clipboard?.writeText(syms).then(() => toast(`已複製 ${state.exclDrill.filtered.length} 檔代碼`));
    });

    let hotSearchTimer;
    $('#hot-search')?.addEventListener('input', (e) => {
      clearTimeout(hotSearchTimer);
      hotSearchTimer = setTimeout(() => { state.hotFilters.q = e.target.value; state.hotFilters.page = 1; renderHotStocks(); }, 120);
    });
    $('#hot-sort')?.addEventListener('change', (e) => {
      const k = e.target.value;
      state.hotFilters.sort = k;
      state.hotFilters.sortDir = (k === 'symbol' || k === 'decision') ? 'asc' : 'desc';
      state.hotFilters.page = 1;
      renderHotStocks();
    });
    $$('[data-hot-sort-col]').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.hotSortCol;
      if (state.hotFilters.sort === k) state.hotFilters.sortDir = state.hotFilters.sortDir === 'desc' ? 'asc' : 'desc';
      else { state.hotFilters.sort = k; state.hotFilters.sortDir = (k === 'symbol' || k === 'decision') ? 'asc' : 'desc'; }
      state.hotFilters.page = 1;
      renderHotStocks();
    }));
    $$('[data-hot-asset]').forEach((b) => b.addEventListener('click', () => {
      state.hotFilters.asset = b.dataset.hotAsset; state.hotFilters.page = 1; renderHotStocks();
    }));
    $$('[data-hot-status]').forEach((b) => b.addEventListener('click', () => {
      state.hotFilters.status = b.dataset.hotStatus; state.hotFilters.page = 1; renderHotStocks();
    }));
    $('#btn-hot-empty-reset')?.addEventListener('click', () => {
      state.hotFilters = { ...state.hotFilters, q: '', asset: 'all', status: 'all', page: 1 };
      if ($('#hot-search')) $('#hot-search').value = '';
      renderHotStocks();
    });
    $('#hot-pg-prev')?.addEventListener('click', () => { if (state.hotFilters.page > 1) { state.hotFilters.page--; renderHotStocks(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
    $('#hot-pg-next')?.addEventListener('click', () => { state.hotFilters.page++; renderHotStocks(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

    let searchTimer;
    $('#search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.filters.q = e.target.value; state.filters.page = 1; applyFilters(); renderList(); }, 120);
    });
    $('#sort').addEventListener('change', (e) => {
      const k = e.target.value;
      state.filters.sort = k;
      state.filters.sortDir = (k === 'symbol' || k === 'decision') ? 'asc' : 'desc';
      state.filters.page = 1;
      applyFilters(); renderList();
    });
    $$('[data-sort-col]').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.sortCol;
      if (state.filters.sort === k) state.filters.sortDir = state.filters.sortDir === 'desc' ? 'asc' : 'desc';
      else { state.filters.sort = k; state.filters.sortDir = (k === 'symbol' || k === 'decision') ? 'asc' : 'desc'; }
      state.filters.page = 1;
      applyFilters(); renderList();
    }));

    let vaSearchTimer;
    $('#va-search').addEventListener('input', (e) => {
      clearTimeout(vaSearchTimer);
      vaSearchTimer = setTimeout(() => { state.vaFilters.q = e.target.value; state.vaFilters.page = 1; renderVirtualAssets(); }, 120);
    });
    $('#va-sort').addEventListener('change', (e) => {
      const k = e.target.value;
      state.vaFilters.sort = k;
      state.vaFilters.sortDir = (k === 'symbol' || k === 'decision') ? 'asc' : 'desc';
      state.vaFilters.page = 1;
      renderVirtualAssets();
    });
    $$('[data-va-sort-col]').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.vaSortCol;
      if (state.vaFilters.sort === k) state.vaFilters.sortDir = state.vaFilters.sortDir === 'desc' ? 'asc' : 'desc';
      else { state.vaFilters.sort = k; state.vaFilters.sortDir = (k === 'symbol' || k === 'decision') ? 'asc' : 'desc'; }
      state.vaFilters.page = 1;
      renderVirtualAssets();
    }));
    $$('[data-va-asset]').forEach((b) => b.addEventListener('click', () => {
      state.vaFilters.asset = b.dataset.vaAsset; state.vaFilters.page = 1; renderVirtualAssets();
    }));
    $('#btn-va-empty-reset').addEventListener('click', () => {
      state.vaFilters = { ...state.vaFilters, q: '', asset: 'all', page: 1 };
      $('#va-search').value = '';
      renderVirtualAssets();
    });
    $('#va-pg-prev').addEventListener('click', () => { if (state.vaFilters.page > 1) { state.vaFilters.page--; renderVirtualAssets(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
    $('#va-pg-next').addEventListener('click', () => { state.vaFilters.page++; renderVirtualAssets(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

    $('#preset-seg')?.addEventListener('click', (ev) => {
      const del = ev.target.closest('[data-del-scheme]');
      if (del) {
        ev.stopPropagation();
        openDeleteSchemeConfirm(del.dataset.delScheme);
        return;
      }
      const btn = ev.target.closest('[data-preset]');
      if (btn) switchScheme(btn.dataset.preset);
    });
    $$('[data-asset]').forEach((b) => b.addEventListener('click', () => {
      state.filters.asset = b.dataset.asset; state.filters.page = 1; applyFilters(); renderList();
    }));
    $$('[data-status]').forEach((b) => b.addEventListener('click', () => {
      state.filters.status = b.dataset.status; state.filters.hotOnly = false; state.filters.page = 1; applyFilters(); renderList();
    }));
    $('#chip-hot').addEventListener('click', () => {
      state.filters.hotOnly = !state.filters.hotOnly; state.filters.page = 1; applyFilters(); renderList();
    });
    $('#chip-mine').addEventListener('click', () => {
      state.filters.mineOnly = !state.filters.mineOnly; state.filters.page = 1; applyFilters(); renderList();
    });
    $('#chip-cn').addEventListener('click', () => {
      state.filters.cnOnly = !state.filters.cnOnly; state.filters.page = 1; applyFilters(); renderList();
    });
    $('#chip-manual')?.addEventListener('click', () => {
      state.filters.manualOnly = !state.filters.manualOnly;
      if (state.filters.manualOnly && (state.filters.status === 'review' || state.filters.status === 'reject')) {
        state.filters.status = 'pool';
      }
      state.filters.page = 1; applyFilters(); renderList();
    });
    $$('[data-kpi]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.kpi;
      if (k === 'dedupe') { openDedupeModal(); return; }
      if (k === 'hot') { state.filters.status = 'pool'; state.filters.hotOnly = true; }
      else { state.filters.status = k; state.filters.hotOnly = false; }
      state.filters.page = 1; applyFilters(); renderList();
    }));
    $('#btn-close-dedupe')?.addEventListener('click', closeDedupeModal);
    $('#dedupe-modal')?.addEventListener('click', (ev) => {
      if (ev.target === $('#dedupe-modal')) closeDedupeModal();
    });
    let dedupeSearchTimer;
    $('#dedupe-search')?.addEventListener('input', (e) => {
      clearTimeout(dedupeSearchTimer);
      dedupeSearchTimer = setTimeout(() => renderDedupeModal(e.target.value), 120);
    });
    $('#dedupe-copy')?.addEventListener('click', () => {
      const syms = dedupeFilteredCache.map((e) => e.it.s).join('\n');
      if (!syms) return toast('沒有可複製的代碼');
      navigator.clipboard?.writeText(syms).then(() => toast(`已複製 ${dedupeFilteredCache.length} 檔去重次要股種代碼`));
    });
    $('#btn-empty-reset').addEventListener('click', () => {
      state.filters = { ...state.filters, q: '', asset: 'all', status: 'pool', hotOnly: false, mineOnly: false, cnOnly: false, manualOnly: false, page: 1 };
      $('#search').value = '';
      applyFilters(); renderList();
    });

    $('#pg-prev').addEventListener('click', () => { if (state.filters.page > 1) { state.filters.page--; renderList(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
    $('#pg-next').addEventListener('click', () => { state.filters.page++; renderList(); window.scrollTo({ top: 0, behavior: 'smooth' }); });

    // 點擊表格列 / 星號 / 排除頁代表標的 / 動態參數超連結 / 人工覆核放行
    document.addEventListener('click', (ev) => {
      const ma = ev.target.closest('[data-manual-admit]');
      if (ma) {
        ev.preventDefault();
        ev.stopPropagation();
        setManualAdmit(ma.dataset.manualAdmit, true);
        return;
      }
      const mr = ev.target.closest('[data-manual-revoke]');
      if (mr) {
        ev.preventDefault();
        ev.stopPropagation();
        setManualAdmit(mr.dataset.manualRevoke, false);
        return;
      }
      const jump = ev.target.closest('[data-jump-param]');
      if (jump) {
        ev.preventDefault();
        ev.stopPropagation();
        openSheet(jump.dataset.jumpParam);
        return;
      }
      const star = ev.target.closest('[data-star]');
      if (star) {
        ev.stopPropagation();
        toggleHolding(star.dataset.star);
        return;
      }
      const open = ev.target.closest('[data-open]');
      if (open) openDrawer(open.dataset.open);
    });

    // 抽屜
    $('#drawer-backdrop').addEventListener('click', closeDrawer);
    $$('[data-close-drawer]').forEach((b) => b.addEventListener('click', closeDrawer));
    $('#d-star').addEventListener('click', () => state.drawerSym && toggleHolding(state.drawerSym));
    $('#d-note').addEventListener('input', (e) => {
      if (!state.drawerSym) return;
      const v = e.target.value.trim();
      if (v) state.notes[state.drawerSym] = v; else delete state.notes[state.drawerSym];
      saveLocal();
    });

    // 調整門檻側欄（輸入時只寫入草稿，不即時重算；點「套用並重新計算」才啟動重算動畫）
    $('#btn-params').addEventListener('click', openSheet);
    $('#sheet-backdrop').addEventListener('click', closeSheet);
    $$('[data-close-sheet]').forEach((b) => b.addEventListener('click', closeSheet));
    $('#btn-reset-params').addEventListener('click', () => {
      const base = PRESETS[state.preset] || PRESETS.growth;
      state.draftParams = { ...base };
      renderParamForm();
      toast('已恢復方案預設值，點下方「套用並重新計算」生效');
    });
    $('#param-form').addEventListener('input', (e) => {
      const k = e.target.dataset.param;
      if (!k) return;
      if (!state.draftParams) state.draftParams = { ...state.params };
      const v = Number(e.target.value);
      if (e.target.value !== '' && !isNaN(v) && v >= 0) { state.draftParams[k] = v; }
    });
    $('#param-form').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-toggle]');
      if (!btn) return;
      if (!state.draftParams) state.draftParams = { ...state.params };
      const k = btn.dataset.toggle;
      state.draftParams[k] = !state.draftParams[k];
      btn.classList.toggle('on', state.draftParams[k]);
      btn.setAttribute('aria-checked', String(state.draftParams[k]));
    });
    const collectDraftParams = () => {
      const next = { ...(state.draftParams || state.params) };
      $$('#param-form input[data-param]').forEach((inp) => {
        const v = Number(inp.value);
        if (inp.value !== '' && !isNaN(v) && v >= 0) next[inp.dataset.param] = v;
      });
      return next;
    };
    $('#btn-apply-params')?.addEventListener('click', () => {
      const next = collectDraftParams();
      const schemeName = ($('#param-scheme-name')?.value || '').trim();
      runRecalcWithAnimation(next, { schemeName, saveAsNew: false });
    });
    $('#btn-save-as-scheme')?.addEventListener('click', () => {
      const next = collectDraftParams();
      const curName = getSchemeById(state.preset)?.name || '';
      let schemeName = ($('#param-scheme-name')?.value || '').trim();
      if (!schemeName || schemeName === curName) schemeName = nextAutoSchemeName();
      runRecalcWithAnimation(next, { schemeName, saveAsNew: true });
    });
    $('#btn-recalc-ack')?.addEventListener('click', closeRecalcModal);
    $('#btn-changelog')?.addEventListener('click', openChangelog);
    $('#btn-close-changelog')?.addEventListener('click', closeChangelog);
    $('#changelog-modal')?.addEventListener('click', (ev) => {
      if (ev.target.id === 'changelog-modal') closeChangelog();
    });

    // 交易月曆控制項
    const stepCalMonth = (delta) => {
      let y = calState.year, m = calState.month + delta;
      if (m < 1) { m = 12; y--; }
      if (m > 12) { m = 1; y++; }
      const minY = calState.data?.meta?.startYear ?? 2023;
      const maxY = calState.data?.meta?.endYear ?? 2029;
      if (y < minY || y > maxY) return;
      calState.year = y; calState.month = m;
      renderCalendar();
    };
    $('#cal-prev')?.addEventListener('click', () => stepCalMonth(-1));
    $('#cal-next')?.addEventListener('click', () => stepCalMonth(1));
    $('#cal-today')?.addEventListener('click', () => {
      const n = new Date();
      calState.year = n.getFullYear(); calState.month = n.getMonth() + 1;
      renderCalendar();
    });
    $('#cal-year')?.addEventListener('change', (e) => { calState.year = Number(e.target.value); renderCalendar(); });
    $('#cal-month')?.addEventListener('change', (e) => { calState.month = Number(e.target.value); renderCalendar(); });
    $$('[data-cal-mkt]').forEach((b) => b.addEventListener('click', () => {
      calState.market = b.dataset.calMkt;
      renderCalendar();
    }));

    $('#btn-confirm-cancel')?.addEventListener('click', closeConfirmModal);
    $('#btn-confirm-ok')?.addEventListener('click', () => {
      const id = pendingDeleteSchemeId;
      closeConfirmModal();
      if (id) deleteCustomScheme(id);
    });
    $('#confirm-modal')?.addEventListener('click', (ev) => {
      if (ev.target.id === 'confirm-modal') closeConfirmModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeDrawer(); closeSheet(); closeRecalcModal(); closeChangelog(); closeConfirmModal(); }
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
        e.preventDefault(); $('#search').focus();
      }
    });
  }

  function toggleHolding(sym) {
    if (state.holdings.has(sym)) { state.holdings.delete(sym); toast(`已取消收藏：${sym}`); }
    else { state.holdings.add(sym); toast(`已加入我的收藏：${sym}`, 'ok'); }
    state.evalCache.clear();
    saveLocal();
    recompute();
  }

  function setManualAdmit(sym, enable) {
    if (enable) {
      const today = new Date().toISOString().slice(0, 10);
      state.manualAdmits[sym] = { at: today };
      toast(`已人工覆核放行納入：${sym}`, 'ok');
    } else {
      delete state.manualAdmits[sym];
      toast(`已撤銷人工放行，恢復系統原判定：${sym}`);
    }
    state.evalCache.clear();
    saveLocal();
    recompute();
    if ($('#dedupe-modal') && !$('#dedupe-modal').classList.contains('hidden')) {
      renderDedupeModal($('#dedupe-search')?.value || '');
    }
  }

  let changelogCache = null;
  function closeChangelog() {
    const m = $('#changelog-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
  }
  async function openChangelog() {
    const m = $('#changelog-modal');
    const body = $('#changelog-body');
    if (!m || !body) return;
    m.classList.remove('hidden');
    m.classList.add('flex');
    if (!changelogCache) {
      body.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">載入版本時間軸中…</div>';
      try {
        const r = await fetch('data/changelog.json', { cache: 'no-cache' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        changelogCache = await r.json();
      } catch {
        body.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">無法載入更新日誌</div>';
        return;
      }
    }
    const cur = changelogCache.current || 'v2.6';
    if ($('#footer-ver')) $('#footer-ver').textContent = cur;
    if ($('#changelog-cur')) $('#changelog-cur').textContent = cur;
    const list = changelogCache.releases || [];
    body.innerHTML = `<ol class="relative border-l border-slate-200 dark:border-white/10 ml-2 space-y-6">${list.map((rel, idx) => `
      <li class="pl-5 relative">
        <span class="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full ${idx === 0 ? 'bg-[#121317] dark:bg-white ring-4 ring-slate-200/70 dark:ring-white/10' : 'bg-slate-300 dark:bg-slate-600'}"></span>
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-xs font-semibold px-2 py-0.5 rounded-full ${idx === 0 ? 'bg-[#121317] text-white dark:bg-white dark:text-[#121317]' : 'bg-[#f4f5f7] text-[#3c4043] dark:bg-[#1a1d26] dark:text-slate-300'}">${esc(rel.version)}</span>
          <span class="text-sm font-semibold text-[#121317] dark:text-white">${esc(rel.title)}</span>
          <span class="text-[11px] text-slate-400 tabular-nums ml-auto">${esc(rel.date)}</span>
        </div>
        <ul class="mt-2 space-y-1 text-xs text-[#5f6368] dark:text-slate-400 list-disc pl-4 leading-relaxed">
          ${(rel.items || []).map((it) => `<li>${esc(it)}</li>`).join('')}
        </ul>
      </li>`).join('')}</ol>`;
  }

  // =========================================================================
  // 13. Antigravity 風格輕量互動粒子背景 + 啟動
  // =========================================================================
  function initHeroParticles() {
    const canvas = $('#hero-particles');
    const band = $('#hero-band');
    if (!canvas || !band) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = canvas.getContext('2d');
    const palette = ['#3b82f6', '#2563eb', '#60a5fa', '#6366f1', '#06b6d4', '#f43f5e'];
    let W = 0, H = 0, dpr = 1;
    let pts = [];
    const mouse = { x: -9999, y: -9999, active: false };

    const seed = () => {
      const count = W < 640 ? 28 : 48;
      pts = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.28,
        vy: (Math.random() - 0.5) * 0.24,
        r: 1.4 + Math.random() * 1.8,
        len: i % 3 === 0 ? 5 + Math.random() * 6 : 0, // 部分呈現 Antigravity 短筆畫微粒
        ang: Math.random() * Math.PI * 2,
        vang: (Math.random() - 0.5) * 0.012,
        col: palette[i % palette.length],
        alpha: 0.28 + Math.random() * 0.42,
      }));
    };

    const resize = () => {
      const rect = band.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = rect.width;
      H = rect.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!pts.length) seed();
    };

    band.addEventListener('mousemove', (ev) => {
      const r = band.getBoundingClientRect();
      mouse.x = ev.clientX - r.left;
      mouse.y = ev.clientY - r.top;
      mouse.active = true;
    });
    band.addEventListener('mouseleave', () => { mouse.active = false; });

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(resize).observe(band);
    } else {
      window.addEventListener('resize', resize);
    }
    resize();

    const step = () => {
      requestAnimationFrame(step);
      if (document.hidden || state.nav !== 'list' || !W || !H) return;
      ctx.clearRect(0, 0, W, H);
      for (const p of pts) {
        if (mouse.active) {
          const dx = p.x - mouse.x;
          const dy = p.y - mouse.y;
          const dist2 = dx * dx + dy * dy;
          if (dist2 > 1 && dist2 < 14000) {
            const f = (1 - Math.sqrt(dist2) / 118) * 0.35;
            p.vx += (dx / Math.sqrt(dist2)) * f;
            p.vy += (dy / Math.sqrt(dist2)) * f;
          }
        }
        p.vx *= 0.985;
        p.vy *= 0.985;
        if (Math.abs(p.vx) < 0.08) p.vx += (Math.random() - 0.5) * 0.04;
        if (Math.abs(p.vy) < 0.08) p.vy += (Math.random() - 0.5) * 0.04;
        p.x += p.vx;
        p.y += p.vy;
        p.ang += p.vang;
        if (p.x < -12) p.x = W + 12;
        if (p.x > W + 12) p.x = -12;
        if (p.y < -12) p.y = H + 12;
        if (p.y > H + 12) p.y = -12;

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.col;
        ctx.strokeStyle = p.col;
        if (p.len > 0) {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.ang);
          ctx.lineWidth = p.r * 0.85;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-p.len / 2, 0);
          ctx.lineTo(p.len / 2, 0);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    };
    requestAnimationFrame(step);
  }

  async function init() {
    loadLocal();
    bindEvents();
    try {
      const resp = await fetch('data/universe.json', { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      state.meta = json.meta;
      state.items = json.items || [];
      const m = state.meta;
      const stamp = $('#data-stamp');
      if (stamp) stamp.textContent = `全市場 ${state.items.length.toLocaleString()} 檔 · 美股收盤基準日 ${m.asOf}（美東）`;
      const annText = $('#announce-text');
      if (annText) annText.textContent = `美股收盤基準日 ${m.asOf}（美東）· 全市場 ${m.counts.total.toLocaleString()} 檔 · ${m.counts.withBars.toLocaleString()} 檔含 30 日真實日線`;
      const heroSub = $('#hero-sub');
      if (heroSub) heroSub.textContent = `每日自動彙整 NYSE / NASDAQ 共 ${m.counts.total.toLocaleString()} 檔標的（含 ${m.counts.withBars.toLocaleString()} 檔 30 日真實日線），結合三層風控篩選與盤中即時報價。`;
      evaluateAll();
      applyFilters();
      syncDynamicParamTexts();
      renderPresetBar();
      renderRulesAndSources();
      $('#view-loading').classList.add('hidden');
      switchNav('list');
      renderList();
      initHeroParticles();
      startAutoLive();
    } catch (err) {
      $('#view-loading').innerHTML = `<p class="text-rose-600 font-medium">數據載入失敗（${esc(err.message)}）</p><p class="text-xs text-slate-500 mt-2">請確認已透過 HTTP 伺服器或 GitHub Pages 開啟本站，且 data/universe.json 已生成。</p>`;
    }
  }

  init();
})();

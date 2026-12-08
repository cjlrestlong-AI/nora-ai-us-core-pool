#!/usr/bin/env python3
"""
Nora-AI 美股核心交易池 — 每日數據建置腳本（免 API Key）

由 GitHub Actions 每個交易日收盤後自動執行，輸出：
  data/universe.json   全量 NYSE / NASDAQ 股票與 ETF 的篩選所需欄位
  data/bars/*.json     全量普通股／ADR 與 ETF 近 30 交易日真實 OHLCV（依 A–Z 分片，兼作增量滾動快取）
  data/cache/*.json    上市日 / 拆股 / ETF 資料快取（避免每天重抓）

數據來源（全部為官方或公開免費來源）：
  1. Nasdaq Trader 證券目錄   nasdaqlisted.txt / otherlisted.txt   交易所、ETF 標記、測試股、Nasdaq 財務狀態（退市預警）
  2. Nasdaq 官方 Screener API  全量股票：價格、市值、當日量、IPO 年份、國家、產業；全量 ETF 價格
  3. Nasdaq 歷史行情 API       全量普通股／ADR 與 ETF 近 30 交易日真實 OHLCV → 30 日均成交額 / 均量 / 連續低價天數
  4. SEC EDGAR                 company_tickers_exchange（CIK）、submissions（近 12 個月 8-K Item、SIC 6770 SPAC）
  5. Nasdaq 拆股日曆           近 6 個月拆股（每日累積寫入快取，形成長期歷史）
  6. StockAnalysis 公開頁面    個股精準 IPO 日、最近一次拆股（含反向拆股）；ETF 成立日與 AUM

只使用 Python 標準庫，無需安裝任何套件。
"""
from __future__ import annotations

import concurrent.futures as cf
import datetime as dt
import gzip
import io
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
BARS_DIR = os.path.join(DATA_DIR, "bars")
CACHE_DIR = os.path.join(DATA_DIR, "cache")
os.makedirs(CACHE_DIR, exist_ok=True)
os.makedirs(BARS_DIR, exist_ok=True)

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
SEC_UA = os.environ.get("SEC_USER_AGENT", "NoraAIResearch research@nora-ai.org")

TODAY = dt.date.today()
MAX_RUNTIME_SEC = int(os.environ.get("MAX_RUNTIME_SEC", "3000"))  # 50 分鐘保護
START_TS = time.time()

# 預篩門檻（用於 SEC 8-K 與 StockAnalysis 深度掃描；30 日真實日線已全面放開至全量普通股／ADR 與 ETF）
PRE_MIN_MCAP = 3e8          # 3 億美元
PRE_MIN_DOLLAR_VOL = 5e6    # 當日成交額 500 萬美元
PRE_MIN_PRICE = 1.0
PRE_MIN_ETF_AUM = 1e8       # ETF AUM 1 億美元

# 年輕投資人熱門股清單（只影響「軟性門檻豁免」，不會放行 OTC / SPAC / PTP / 反向拆股 / 退市預警）
HOT_LIST_PATH = os.path.join(DATA_DIR, "hot_list.json")


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def time_left() -> float:
    return MAX_RUNTIME_SEC - (time.time() - START_TS)


# ---------------------------------------------------------------------------
# HTTP helpers
# ---------------------------------------------------------------------------
class RateLimiter:
    def __init__(self, per_sec: float):
        self.interval = 1.0 / per_sec
        self.lock = threading.Lock()
        self.next_t = 0.0

    def wait(self) -> None:
        with self.lock:
            now = time.time()
            if now < self.next_t:
                time.sleep(self.next_t - now)
                now = time.time()
            self.next_t = now + self.interval


NASDAQ_RL = RateLimiter(18)
SEC_RL = RateLimiter(8)      # SEC 官方上限 10 req/s
SA_RL = RateLimiter(4)


import subprocess


def _curl_get(url: str, headers: dict, timeout: int) -> bytes | None:
    cmd = ["curl", "-sS", "-L", "--compressed", "-m", str(timeout), "-f"]
    for k, v in headers.items():
        if k.lower() == "accept-encoding":
            continue
        cmd.extend(["-H", f"{k}: {v}"])
    cmd.append(url)
    try:
        res = subprocess.run(cmd, capture_output=True, timeout=timeout + 5)
        if res.returncode == 0 and res.stdout:
            return res.stdout
    except Exception:
        pass
    return None


def http_get(url: str, headers: dict | None = None, timeout: int = 30, retries: int = 3,
             limiter: RateLimiter | None = None) -> bytes | None:
    hdrs = {"User-Agent": BROWSER_UA, "Accept": "application/json, text/plain, */*",
            "Accept-Encoding": "gzip", "Accept-Language": "en-US,en;q=0.9"}
    if headers:
        hdrs.update(headers)
    use_curl = ("api.nasdaq.com" in url) or ("sec.gov" in url) or url.startswith("ftp://")
    for attempt in range(retries):
        if limiter:
            limiter.wait()
        if use_curl:
            data = _curl_get(url, {} if url.startswith("ftp://") else hdrs, timeout)
            if data is not None:
                return data
            time.sleep(2 * (attempt + 1))
            continue
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                return raw
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 403:
                data = _curl_get(url, hdrs, timeout)
                if data is not None:
                    return data
            if e.code in (403, 429, 500, 502, 503, 504):
                time.sleep(2 * (attempt + 1))
                continue
            return None
        except Exception:
            time.sleep(1.5 * (attempt + 1))
    return None


def http_json(url: str, **kw):
    raw = http_get(url, **kw)
    if raw is None:
        return None
    try:
        return json.loads(raw.decode("utf-8", "replace"))
    except Exception:
        return None


def nasdaq_json(url: str, **kw):
    return http_json(url, headers={"Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"},
                     limiter=NASDAQ_RL, **kw)


def load_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path: str, obj, compact: bool = True) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        if compact:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def num(val):
    if val is None:
        return None
    s = str(val).replace("$", "").replace(",", "").replace("%", "").strip()
    if s in ("", "N/A", "NA", "-", "--"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_money_suffix(val):
    """'$32.25B' -> 3.225e10"""
    if not val:
        return None
    s = str(val).replace("$", "").replace(",", "").strip().upper()
    m = re.match(r"^(-?[\d.]+)\s*([TBMK])?$", s)
    if not m:
        return None
    mult = {"T": 1e12, "B": 1e9, "M": 1e6, "K": 1e3}.get(m.group(2) or "", 1)
    return float(m.group(1)) * mult


def canon(sym: str) -> str:
    """統一代號格式：BRK/B、BRK-B、BRK.B → BRK.B"""
    return sym.strip().upper().replace("/", ".").replace("-", ".")


def nasdaq_api_sym(sym: str) -> str:
    return urllib.parse.quote(sym.replace(".", "%sl%"), safe="")


# ---------------------------------------------------------------------------
# 1. Nasdaq Trader symbol directories
# ---------------------------------------------------------------------------
EXCHANGE_CODES = {"N": "NYSE", "A": "NYSE American", "P": "NYSE Arca", "Z": "Cboe BZX", "V": "IEX", "Q": "NASDAQ"}
FIN_STATUS = {
    "N": None, "D": "Deficient（未達上市標準）", "E": "Delinquent（延遲申報）", "Q": "Bankrupt（破產）",
    "G": "Deficient & Bankrupt", "H": "Deficient & Delinquent", "J": "Delinquent & Bankrupt",
    "K": "Deficient, Delinquent & Bankrupt",
}


def _fetch_symdir(name: str) -> bytes | None:
    for url in (
        f"ftp://ftp.nasdaqtrader.com/SymbolDirectory/{name}",
        f"https://www.nasdaqtrader.com/dynamic/symdir/{name}",
    ):
        raw = http_get(url, timeout=45, retries=2)
        if raw and b"|" in raw[:200] and b"<html" not in raw[:200].lower():
            return raw
    return None


def fetch_symbol_directory() -> dict:
    out = {}
    raw = _fetch_symdir("nasdaqlisted.txt")
    if raw:
        for line in raw.decode("utf-8", "replace").splitlines()[1:]:
            p = line.split("|")
            if len(p) < 8 or p[0].startswith("File Creation"):
                continue
            out[canon(p[0])] = {
                "name": p[1].strip(), "exchange": "NASDAQ", "test": p[3] == "Y",
                "finStatus": p[4].strip(), "etf": p[6] == "Y", "marketTier": p[2],
            }
    raw = _fetch_symdir("otherlisted.txt")
    if raw:
        for line in raw.decode("utf-8", "replace").splitlines()[1:]:
            p = line.split("|")
            if len(p) < 8 or p[0].startswith("File Creation"):
                continue
            out[canon(p[0])] = {
                "name": p[1].strip(), "exchange": EXCHANGE_CODES.get(p[2], p[2]), "test": p[6] == "Y",
                "finStatus": "", "etf": p[4] == "Y", "marketTier": "",
            }
    log(f"Nasdaq Trader 證券目錄：{len(out)} 檔")
    return out


# ---------------------------------------------------------------------------
# 2. Nasdaq screener
# ---------------------------------------------------------------------------
def fetch_screener():
    stocks = {}
    for ex_param, ex_label in (("NASDAQ", "NASDAQ"), ("NYSE", "NYSE"), ("AMEX", "NYSE American")):
        j = nasdaq_json(f"https://api.nasdaq.com/api/screener/stocks?tableonly=true&exchange={ex_param}&download=true")
        for r in (j or {}).get("data", {}).get("rows", []) or []:
            sym = canon(r.get("symbol", ""))
            if not sym:
                continue
            r["_ex"] = ex_label
            stocks[sym] = r
    etfs = {}
    j = nasdaq_json("https://api.nasdaq.com/api/screener/etf?tableonly=true&download=true")
    rows = ((j or {}).get("data", {}).get("data", {}) or {}).get("rows", []) or []
    for r in rows:
        sym = canon(r.get("symbol", ""))
        if sym:
            etfs[sym] = r
    log(f"Nasdaq Screener：股票 {len(stocks)} 檔、ETF {len(etfs)} 檔")
    return stocks, etfs


# ---------------------------------------------------------------------------
# 3. SEC tickers
# ---------------------------------------------------------------------------
def fetch_sec_tickers() -> dict:
    j = http_json("https://www.sec.gov/files/company_tickers_exchange.json", headers={"User-Agent": SEC_UA},
                  limiter=SEC_RL)
    out = {}
    if j and "data" in j:
        for cik, name, ticker, exch in j["data"]:
            if ticker:
                out[canon(ticker)] = {"cik": str(cik).zfill(10), "secName": name}
    log(f"SEC company_tickers：{len(out)} 檔")
    return out


# ---------------------------------------------------------------------------
# Classification
# ---------------------------------------------------------------------------
RE_WARRANT = re.compile(r"\bWARRANTS?\b", re.I)
RE_UNIT = re.compile(r"\bUNITS?\b", re.I)
RE_RIGHT = re.compile(r"\bRIGHTS?\b", re.I)
RE_PREF = re.compile(r"PREFERRED|DEPOSITARY SHARES? (EACH )?REPRESENTING .*(PREFERRED|INTEREST)|\bPFD\b|CUMULATIVE|PERPETUAL", re.I)
RE_NOTES = re.compile(r"\bNOTES? DUE\b|\bSENIOR NOTES\b|\bDEBENTURES?\b|\bBABY BONDS?\b|% NOTES", re.I)
RE_ADR = re.compile(r"AMERICAN DEPOSITARY|\bADS\b|\bADR\b", re.I)


def classify_security(sym: str, name: str, is_etf: bool) -> str:
    if is_etf:
        return "etf"
    if "^" in sym or RE_PREF.search(name):
        return "preferred"
    if sym.endswith((".WS", ".WT")) or RE_WARRANT.search(name):
        return "warrant"
    if RE_RIGHT.search(name) and not re.search(r"COPYRIGHT|HUMAN RIGHTS", name, re.I):
        return "right"
    if RE_UNIT.search(name) and not re.search(r"UNITED|COMMUNITY|UNITIL", name, re.I):
        # 「Units」通常是 SPAC 單位；但 PTP 也稱 Common Units，交由 PTP 規則處理
        if re.search(r"COMMON UNITS|LIMITED PARTNER|L\.P\.|PARTNERSHIP UNITS", name, re.I):
            return "common"
        return "unit"
    if RE_NOTES.search(name):
        return "notes"
    if RE_ADR.search(name):
        return "adr"
    return "common"


def clean_name(name: str) -> str:
    n = re.sub(r"\s+(Common Stock|Class [A-C] Common Stock|Ordinary Shares?|Class [A-C] Ordinary Shares?|"
               r"American Depositary Shares?.*|Common Shares?|New Common Stock|Common Units.*|"
               r"Sponsored ADR.*|ADS.*|Shares of Beneficial Interest)$", "", name.strip(), flags=re.I)
    return n.strip(" ,-") or name.strip()


# ---------------------------------------------------------------------------
# 4. Per-symbol fetchers
# ---------------------------------------------------------------------------
def fetch_bars_yahoo(sym: str):
    """備援：當 Nasdaq API 因指數撞名（如 DJIA / VFLO / VTEC）回傳 0 成交量指數點位時，改抓 Yahoo Finance 真實 ETF/個股日線。"""
    y_sym = sym.replace(".", "-")
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(y_sym)}?range=3mo&interval=1d"
    raw = http_get(url, headers={"Accept": "application/json"}, timeout=15, retries=2)
    if not raw:
        return []
    try:
        j = json.loads(raw.decode("utf-8", "replace"))
        res = ((j.get("chart") or {}).get("result") or [None])[0]
        if not res:
            return []
        ts_list = res.get("timestamp") or []
        q = ((res.get("indicators") or {}).get("quote") or [{}])[0]
        opens, highs, lows, closes, vols = q.get("open") or [], q.get("high") or [], q.get("low") or [], q.get("close") or [], q.get("volume") or []
        bars = []
        for i, ts in enumerate(ts_list):
            c = closes[i] if i < len(closes) else None
            if c is None or c <= 0:
                continue
            d = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).date().isoformat()
            o = opens[i] if (i < len(opens) and opens[i]) else c
            h = highs[i] if (i < len(highs) and highs[i]) else c
            l = lows[i] if (i < len(lows) and lows[i]) else c
            v = int(vols[i] or 0) if i < len(vols) else 0
            bars.append([d, round(float(o), 4), round(float(h), 4), round(float(l), 4), round(float(c), 4), v])
        bars.sort(key=lambda b: b[0])
        return bars[-30:]
    except Exception:
        return []


def fetch_bars(sym: str, asset: str, days_back: int = 70, ref_px: float | None = None):
    frm = (TODAY - dt.timedelta(days=days_back)).isoformat()
    url = (f"https://api.nasdaq.com/api/quote/{nasdaq_api_sym(sym)}/historical?assetclass={asset}"
           f"&fromdate={frm}&todate={TODAY.isoformat()}&limit=100")
    j = nasdaq_json(url)
    rows = (((j or {}).get("data") or {}).get("tradesTable") or {}).get("rows") or []
    bars = []
    for r in rows:
        try:
            d = dt.datetime.strptime(r["date"], "%m/%d/%Y").date().isoformat()
        except Exception:
            continue
        c, o, h, l, v = num(r.get("close")), num(r.get("open")), num(r.get("high")), num(r.get("low")), num(r.get("volume"))
        if c is None or c <= 0:
            continue
        bars.append([d, o or c, h or c, l or c, c, int(v or 0)])
    bars.sort(key=lambda b: b[0])
    bars = bars[-30:]

    # 三重異常自動偵測（個股與 ETF 一體適用）：
    # 1) Nasdaq 空回傳（如 LEN.B / UHAL.B / MKC.V 等帶點雙重股權與新掛牌 ETF）
    # 2) 全期間成交量為 0（如 DJIA / VFLO / VTEC 等指數代碼撞名）
    # 3) 收盤價與 Screener 基準價偏離超過 4 倍（防範帶成交量的同名錯誤標的）
    is_empty = not bars
    is_zero_vol = bool(bars) and all(b[5] == 0 for b in bars)
    is_px_mismatch = bool(bars and ref_px and ref_px > 0 and (bars[-1][4] / ref_px > 4.0 or bars[-1][4] / ref_px < 0.25))
    if is_empty or is_zero_vol or is_px_mismatch:
        ybars = fetch_bars_yahoo(sym)
        if ybars and any(b[5] > 0 for b in ybars):
            if not is_px_mismatch or not ref_px:
                return ybars
            # 價格偏離時，確認 Yahoo 價格確實更貼近 Screener 基準價才替換
            nq_err = abs(bars[-1][4] / ref_px - 1.0)
            yh_err = abs(ybars[-1][4] / ref_px - 1.0)
            if yh_err < nq_err:
                return ybars
    return bars


def bar_shard_key(sym: str) -> str:
    if sym and sym[0].isascii() and sym[0].isalpha():
        return sym[0].upper()
    return "OTHER"


def _mmdd_to_iso(mmdd: str, ref_date: dt.date) -> str:
    if len(mmdd) == 10 and mmdd[4] == "-":
        return mmdd
    mm, dd = int(mmdd[:2]), int(mmdd[3:5])
    y = ref_date.year
    try:
        cand = dt.date(y, mm, dd)
    except ValueError:
        cand = dt.date(y - 1, mm, dd)
        return cand.isoformat()
    if cand > ref_date + dt.timedelta(days=7):
        try:
            cand = dt.date(y - 1, mm, dd)
        except ValueError:
            cand = dt.date(y - 1, mm, min(dd, 28))
    return cand.isoformat()


def load_bars_cache() -> dict[str, list]:
    """從現有 A–Z 分片（或舊版 data/bars.json）還原完整 YYYY-MM-DD 30 日線快取。"""
    cache: dict[str, list] = {}
    shard_files = []
    if os.path.isdir(BARS_DIR):
        shard_files = [os.path.join(BARS_DIR, fn) for fn in sorted(os.listdir(BARS_DIR)) if fn.endswith(".json")]
    if not shard_files:
        legacy = os.path.join(DATA_DIR, "bars.json")
        if os.path.exists(legacy):
            shard_files = [legacy]
    for path in shard_files:
        j = load_json(path, {})
        as_of_s = j.get("asOf") or TODAY.isoformat()
        try:
            ref_d = dt.date.fromisoformat(as_of_s)
        except Exception:
            ref_d = TODAY
        for sym, rows in (j.get("bars") or {}).items():
            if not rows:
                continue
            full_rows = []
            for b in rows:
                try:
                    iso = _mmdd_to_iso(str(b[0]), ref_d)
                    full_rows.append([iso, float(b[1]), float(b[2]), float(b[3]), float(b[4]), int(b[5])])
                except Exception:
                    continue
            if full_rows:
                full_rows.sort(key=lambda x: x[0])
                cache[sym] = full_rows[-30:]
    return cache


def merge_bars(existing: list | None, fresh: list | None) -> list:
    by_date: dict[str, list] = {}
    for b in (existing or []):
        by_date[b[0]] = b
    for b in (fresh or []):
        by_date[b[0]] = b
    out = sorted(by_date.values(), key=lambda x: x[0])
    return out[-30:]


def save_bars_sharded(bars_out: dict[str, list], as_of: str) -> dict[str, int]:
    os.makedirs(BARS_DIR, exist_ok=True)
    shards: dict[str, dict[str, list]] = {chr(c): {} for c in range(ord("A"), ord("Z") + 1)}
    shards["OTHER"] = {}
    for sym, rows in bars_out.items():
        shards[bar_shard_key(sym)][sym] = rows
    counts = {}
    for k, d in shards.items():
        save_json(os.path.join(BARS_DIR, f"{k}.json"), {"asOf": as_of, "bars": d}, compact=True)
        counts[k] = len(d)
    return counts


def fetch_first_trade_date(sym: str, asset: str):
    """Nasdaq 歷史行情最早一筆日期（約 10 年內上市的股票可得精準首個交易日）。"""
    frm = (TODAY - dt.timedelta(days=365 * 6)).isoformat()
    url = (f"https://api.nasdaq.com/api/quote/{nasdaq_api_sym(sym)}/historical?assetclass={asset}"
           f"&fromdate={frm}&todate={TODAY.isoformat()}&limit=9999")
    j = nasdaq_json(url)
    rows = (((j or {}).get("data") or {}).get("tradesTable") or {}).get("rows") or []
    if not rows:
        return None
    try:
        first = min(dt.datetime.strptime(r["date"], "%m/%d/%Y").date() for r in rows)
    except Exception:
        return None
    if (first - dt.date.fromisoformat(frm)).days < 10:
        return {"date": None, "olderThan": frm}
    return {"date": first.isoformat()}


def sa_stock_stats(sym: str):
    url = f"https://stockanalysis.com/stocks/{urllib.parse.quote(sym.lower())}/statistics/"
    raw = http_get(url, headers={"Accept": "text/html"}, limiter=SA_RL, retries=2)
    if not raw:
        return None
    h = raw.decode("utf-8", "replace")
    out = {"checked": TODAY.isoformat()}
    m = re.search(r'ipoDate:"(\d{4}-\d{2}-\d{2})"', h)
    if m:
        out["ipoDate"] = m.group(1)
    m = re.search(r'id:"lastSplitDate",title:"Last Split Date",value:"([^"]*)"', h)
    t = re.search(r'id:"lastSplitType",title:"Split Type",value:"([^"]*)"', h)
    r = re.search(r'id:"splitRatio",title:"Split Ratio",value:"([^"]*)"', h)
    if m and m.group(1) not in ("n/a", ""):
        try:
            out["lastSplit"] = dt.datetime.strptime(m.group(1), "%b %d, %Y").date().isoformat()
        except Exception:
            pass
        out["lastSplitType"] = (t.group(1) if t else "").lower()
        if r:
            out["lastSplitRatio"] = r.group(1)
    return out


def sa_etf_info(sym: str):
    url = f"https://stockanalysis.com/etf/{urllib.parse.quote(sym.lower())}/"
    raw = http_get(url, headers={"Accept": "text/html"}, limiter=SA_RL, retries=2)
    if not raw:
        return None
    h = raw.decode("utf-8", "replace")
    out = {"checked": TODAY.isoformat()}
    m = re.search(r'inception:"(\d{4}-\d{2}-\d{2})"', h)
    if m:
        out["inception"] = m.group(1)
    m = re.search(r'aum:"([^"]+)"', h)
    if m:
        out["aum"] = parse_money_suffix(m.group(1))
    m = re.search(r'assetClass:"([^"]+)"', h)
    if m:
        out["assetClass"] = m.group(1)
    m = re.search(r'category:"([^"]+)"', h)
    if m:
        out["category"] = m.group(1)
    return out


def sa_etf_screener_bulk() -> dict:
    """批次從 StockAnalysis ETF Screener JSON API 抓取全量 ETF 的 AUM / 類別 / 成立日。"""
    out = {}
    for page in range(1, 20):
        url = (
            "https://stockanalysis.com/api/screener/e/f"
            f"?m=aum&s=desc&c=s,aum,etfCategory,assetClass,inceptionDate&p={page}&i=etf"
        )
        j = http_json(url, headers={"Accept": "application/json"}, limiter=SA_RL, retries=2)
        rows = ((j or {}).get("data") or {}).get("data") or []
        if not rows:
            break
        for r in rows:
            sym = canon(r.get("s") or "")
            if not sym:
                continue
            item = {"checked": TODAY.isoformat()}
            aum = r.get("aum")
            if isinstance(aum, (int, float)) and aum > 0:
                item["aum"] = float(aum)
            elif isinstance(aum, str):
                v = parse_money_suffix(aum)
                if v:
                    item["aum"] = v
            if r.get("inceptionDate"):
                item["inception"] = str(r["inceptionDate"])[:10]
            if r.get("etfCategory"):
                item["category"] = str(r["etfCategory"])
            if r.get("assetClass"):
                item["assetClass"] = str(r["assetClass"])
            out[sym] = item
        if len(rows) < 500:
            break
    log(f"StockAnalysis ETF Screener 批次補充：{len(out)} 檔")
    return out


def nasdaq_etf_aum(sym: str):
    """備援：從 Nasdaq 官方 ETF Summary API 補充 TotalAssets (AUM)。"""
    j = nasdaq_json(
        f"https://api.nasdaq.com/api/quote/{urllib.parse.quote(sym)}/summary?assetclass=etf",
        retries=1,
    )
    sd = ((j or {}).get("data") or {}).get("summaryData") or {}
    val = (sd.get("TotalAssets") or {}).get("value") or (sd.get("MarketCap") or {}).get("value")
    if not val or val in ("N/A", "--"):
        return None
    aum = parse_money_suffix(str(val))
    if not aum:
        return None
    return {"checked": TODAY.isoformat(), "aum": aum}


def nasdaq_stock_mcap(sym: str):
    """備援：從 Nasdaq 官方 Stock Summary API 補充 Screener 缺漏的個股市值 (MarketCap)。"""
    for api_sym in (nasdaq_api_sym(sym), urllib.parse.quote(sym, safe="")):
        j = nasdaq_json(
            f"https://api.nasdaq.com/api/quote/{api_sym}/summary?assetclass=stocks",
            retries=1,
        )
        sd = ((j or {}).get("data") or {}).get("summaryData") or {}
        val = (sd.get("MarketCap") or {}).get("value")
        if val and val not in ("N/A", "--"):
            mc = parse_money_suffix(str(val))
            if mc and mc > 0:
                return {"checked": TODAY.isoformat(), "mc": mc}
        if "." not in sym:
            break
    return None


RE_CJK = re.compile(r"[\u4e00-\u9fff]")


def fetch_cn_names_tencent(symbols: list[str], cache: dict) -> dict:
    """批次從騰訊財經免費介面補齊美股與 ETF 中文名稱（每批 80 檔）。"""
    need = [s for s in symbols if s not in cache]
    if not need:
        return cache

    def _batch(batch: list[str]) -> dict:
        codes = ["us" + s for s in batch]
        url = "https://qt.gtimg.cn/q=" + urllib.parse.quote(",".join(codes))
        raw = http_get(url, headers={"Accept": "*/*"}, timeout=10, retries=1)
        out = {}
        if not raw:
            return out
        txt = raw.decode("gbk", "replace")
        for line in txt.splitlines():
            m = re.match(r'^v_us([^=]+)="([^"]*)"', line.strip())
            if not m:
                continue
            sym = m.group(1)
            parts = m.group(2).split("~")
            if len(parts) > 2:
                name = parts[1].strip()
                if name and RE_CJK.search(name):
                    out[sym] = name
        return out

    cc = None
    try:
        from opencc import OpenCC
        cc = OpenCC("s2hk")
    except Exception:
        pass
    batches = [need[i:i + 80] for i in range(0, len(need), 80)]
    added = 0
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(_batch, batches):
            for k, v in res.items():
                cache[k] = cc.convert(v) if cc else v
                added += 1
    log(f"騰訊財經繁體中文名稱補齊：新增 {added} 檔，快取共 {len(cache)} 檔")
    return cache


EIGHTK_ITEMS = {
    "1.03": "bk",    # Bankruptcy or Receivership
    "3.01": "dl",    # Notice of Delisting / Failure to Satisfy Listing Rule
    "4.02": "rst",   # Non-Reliance on Previously Issued Financial Statements（財報重編）
    "4.01": "aud",   # Changes in Registrant's Certifying Accountant（更換會計師）
}


def sec_submissions(cik: str):
    j = http_json(f"https://data.sec.gov/submissions/CIK{cik}.json", headers={"User-Agent": SEC_UA},
                  limiter=SEC_RL, retries=2)
    if not j:
        return None
    recent = (j.get("filings") or {}).get("recent") or {}
    forms = recent.get("form") or []
    dates = recent.get("filingDate") or []
    items = recent.get("items") or []
    cutoff = (TODAY - dt.timedelta(days=365)).isoformat()
    hits = {}
    for i, form in enumerate(forms):
        if i >= len(dates) or dates[i] < cutoff:
            continue
        if form not in ("8-K", "8-K/A"):
            continue
        its = items[i] if i < len(items) else ""
        for code, key in EIGHTK_ITEMS.items():
            if code in (its or "") and key not in hits:
                hits[key] = dates[i]
    return {
        "sic": j.get("sic") or "",
        "sicDesc": j.get("sicDescription") or "",
        "entityType": j.get("entityType") or "",
        "hits": hits,
        "checked": TODAY.isoformat(),
    }


# ---------------------------------------------------------------------------
# 5. Splits calendar accumulation
# ---------------------------------------------------------------------------
def update_split_history() -> dict:
    path = os.path.join(CACHE_DIR, "splits_history.json")
    hist = load_json(path, {})
    j = nasdaq_json("https://api.nasdaq.com/api/calendar/splits")
    rows = ((j or {}).get("data") or {}).get("rows") or []
    added = 0
    for r in rows:
        sym = canon(r.get("symbol") or "")
        ratio = (r.get("ratio") or "").replace(" ", "")
        try:
            d = dt.datetime.strptime(r.get("executionDate", ""), "%m/%d/%Y").date().isoformat()
        except Exception:
            continue
        m = re.match(r"^([\d.]+):([\d.]+)$", ratio)
        if not sym or not m:
            continue
        new_sh, old_sh = float(m.group(1)), float(m.group(2))
        kind = "reverse" if new_sh < old_sh else "forward"
        lst = hist.setdefault(sym, [])
        if not any(x["date"] == d for x in lst):
            lst.append({"date": d, "ratio": ratio, "type": kind})
            added += 1
    # 只保留 30 個月內
    cutoff = (TODAY - dt.timedelta(days=915)).isoformat()
    hist = {k: [x for x in v if x["date"] >= cutoff] for k, v in hist.items()}
    hist = {k: v for k, v in hist.items() if v}
    save_json(path, hist, compact=False)
    log(f"Nasdaq 拆股日曆：本次 {len(rows)} 筆，新增 {added} 筆，累積 {len(hist)} 檔")
    return hist


# ---------------------------------------------------------------------------
# Parallel runner
# ---------------------------------------------------------------------------
def run_parallel(label: str, fn, keys: list, workers: int = 6, budget_sec: float | None = None) -> dict:
    out = {}
    if not keys:
        return out
    t0 = time.time()
    done = 0
    stop_at = time.time() + (budget_sec if budget_sec else time_left() - 120)
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {}
        it = iter(keys)
        # 送出有限數量，以便超時可停止
        for _ in range(workers * 2):
            k = next(it, None)
            if k is None:
                break
            futs[ex.submit(fn, k)] = k
        while futs:
            finished, _ = cf.wait(futs, return_when=cf.FIRST_COMPLETED)
            for f in finished:
                k = futs.pop(f)
                try:
                    out[k] = f.result()
                except Exception:
                    out[k] = None
                done += 1
                if done % 200 == 0:
                    log(f"  {label}: {done}/{len(keys)}（{time.time() - t0:.0f}s）")
                if time.time() < stop_at:
                    nk = next(it, None)
                    if nk is not None:
                        futs[ex.submit(fn, nk)] = nk
    log(f"{label} 完成：{len(out)}/{len(keys)}，耗時 {time.time() - t0:.0f}s")
    return out


# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# 6. 即時動態熱門熱度榜（Yahoo Finance 熱搜 + Stocktwits + ApeWisdom Reddit）
# ---------------------------------------------------------------------------
REDDIT_NOISE_WORDS = {
    "A", "I", "IT", "ON", "OR", "SO", "BE", "GO", "DO", "AT", "IN", "TO", "UP", "BY", "OF",
    "AS", "IS", "AN", "AM", "HE", "ME", "MY", "NO", "WE", "US", "ALL", "ARE", "CAN", "FOR",
    "HAS", "NEW", "NOW", "ONE", "OUT", "SEE", "THE", "YOU", "DD", "PM", "CEO", "IPO", "ETF",
}


def fetch_live_trending(valid_syms: set[str]) -> dict[str, list[str]]:
    """每日動態抓取 3 大公開散戶熱度榜，只保留存在於主板名冊的股票／ETF。"""
    trending: dict[str, list[str]] = {}

    def add_hit(raw_sym: str, label: str) -> None:
        if not raw_sym or raw_sym.endswith(("-USD", ".X")):
            return
        s = canon(raw_sym.replace("-", "."))
        if s not in valid_syms:
            s = canon(raw_sym)
        if s not in valid_syms:
            return
        trending.setdefault(s, [])
        if label not in trending[s]:
            trending[s].append(label)

    # 1. Yahoo Finance Trending US (Top 30)
    yh_cnt = 0
    raw = http_get("https://query1.finance.yahoo.com/v1/finance/trending/US?count=30", timeout=15, retries=2)
    if raw:
        try:
            quotes = (((json.loads(raw.decode("utf-8", "replace")).get("finance") or {}).get("result") or [{}])[0]).get("quotes") or []
            for q in quotes:
                sym = q.get("symbol") or ""
                before = len(trending)
                add_hit(sym, "Yahoo 熱搜")
                if len(trending) > before or canon(sym.replace("-", ".")) in trending:
                    yh_cnt += 1
        except Exception:
            pass

    # 2. Stocktwits Trending Symbols (Top 30)
    st_cnt = 0
    raw = http_get("https://api.stocktwits.com/api/2/trending/symbols.json", timeout=15, retries=2)
    if raw:
        try:
            for item in json.loads(raw.decode("utf-8", "replace")).get("symbols") or []:
                sym = item.get("symbol") or ""
                if sym.endswith(".X"):
                    continue
                add_hit(sym, "Stocktwits 熱議")
                if canon(sym) in trending:
                    st_cnt += 1
        except Exception:
            pass

    # 3. ApeWisdom Reddit (r/wallstreetbets, r/stocks, r/investing Top 100)
    rd_cnt = 0
    raw = http_get("https://apewisdom.io/api/v1.0/filter/all-stocks/page/1", timeout=15, retries=2)
    if raw:
        try:
            for item in json.loads(raw.decode("utf-8", "replace")).get("results") or []:
                sym = (item.get("ticker") or "").upper()
                rank = item.get("rank")
                if not sym or sym in REDDIT_NOISE_WORDS:
                    continue
                lbl = f"Reddit 熱議 #{rank}" if rank else "Reddit 熱議"
                add_hit(sym, lbl)
                if canon(sym) in trending:
                    rd_cnt += 1
        except Exception:
            pass

    # 快取備援：若三個來源全數短暫失效，沿用前一次成功快照
    cache_path = os.path.join(CACHE_DIR, "trending_live.json")
    if trending:
        save_json(cache_path, {"asOf": TODAY.isoformat(), "trending": trending}, compact=True)
        log(f"動態熱度榜：Yahoo {yh_cnt}、Stocktwits {st_cnt}、Reddit {rd_cnt} → 去重共 {len(trending)} 檔")
    else:
        prev = load_json(cache_path, {})
        trending = prev.get("trending") or {}
        log(f"⚠️ 動態熱度榜抓取失敗，沿用快取（{prev.get('asOf', '?')}，共 {len(trending)} 檔）")
    return trending


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main() -> int:
    hot = load_json(HOT_LIST_PATH, {"stocks": [], "etfs": []})
    static_hot_set = {canon(s) for s in hot.get("stocks", []) + hot.get("etfs", [])}

    directory = fetch_symbol_directory()
    stocks_scr, etfs_scr = fetch_screener()
    if len(stocks_scr) < 3000:
        log("❌ Nasdaq Screener 回傳過少，終止以保留上一版數據")
        return 1
    sec_map = fetch_sec_tickers()
    split_hist = update_split_history()

    # ---- 合併名冊 ----
    universe: dict[str, dict] = {}
    for sym, r in stocks_scr.items():
        d = directory.get(sym, {})
        if d.get("test"):
            continue
        name_full = d.get("name") or r.get("name") or sym
        is_etf = bool(d.get("etf"))
        sec_type = classify_security(sym, name_full, is_etf)
        universe[sym] = {
            "s": sym,
            "n": clean_name(r.get("name") or name_full),
            "fn": name_full,
            "t": "etf" if is_etf else "stock",
            "st": sec_type,
            "ex": d.get("exchange") or "",
            "px": num(r.get("lastsale")),
            "chg": num(r.get("pctchange")),
            "mc": num(r.get("marketCap")) or None,
            "v1": num(r.get("volume")),
            "ipoY": (r.get("ipoyear") or "").strip() or None,
            "ctry": r.get("country") or "",
            "sec": r.get("sector") or "",
            "ind": r.get("industry") or "",
            "fs": FIN_STATUS.get(d.get("finStatus") or "N"),
        }
    for sym, r in etfs_scr.items():
        d = directory.get(sym, {})
        if d.get("test") or sym in universe:
            continue
        universe[sym] = {
            "s": sym, "n": r.get("companyName") or d.get("name") or sym, "fn": d.get("name") or "",
            "t": "etf", "st": "etf", "ex": d.get("exchange") or "",
            "px": num(r.get("lastSalePrice")), "chg": num(r.get("percentageChange")),
        }
    # 目錄中有、Screener 沒有的 ETF（多為 Cboe / Arca 小型 ETF）
    for sym, d in directory.items():
        if d.get("etf") and not d.get("test") and sym not in universe:
            universe[sym] = {"s": sym, "n": d.get("name") or sym, "fn": d.get("name") or "", "t": "etf",
                             "st": "etf", "ex": d.get("exchange") or ""}

    # ---- 動態熱門熱度榜（Yahoo 熱搜 + Stocktwits + Reddit）----
    live_trending = fetch_live_trending(set(universe.keys()))
    hot_set = static_hot_set | set(live_trending.keys())

    for sym, it in universe.items():
        if sym in sec_map:
            it["cik"] = sec_map[sym]["cik"]
        if sym in hot_set:
            it["hotList"] = True
        if sym in live_trending:
            it["hotSrc"] = live_trending[sym]
        if it.get("n"):
            it["n"] = it["n"].strip()
    log(f"合併後名冊：{len(universe)} 檔")

    # ---- 個股市值備援補齊（Nasdaq Summary API，快取 7 天）----
    mcap_cache_path = os.path.join(CACHE_DIR, "stock_mcap.json")
    mcap_cache = load_json(mcap_cache_path, {})
    mcap_stale = (TODAY - dt.timedelta(days=7)).isoformat()
    need_mc = []
    for sym, it in universe.items():
        if it["t"] != "stock" or it["st"] not in ("common", "adr"):
            continue
        if it.get("mc"):
            continue
        c = mcap_cache.get(sym)
        if c and c.get("checked", "") >= mcap_stale:
            if c.get("mc"):
                it["mc"] = c["mc"]
            continue
        need_mc.append(sym)
    need_mc.sort(key=lambda s: -((universe[s].get("px") or 0) * (universe[s].get("v1") or 0)))
    if need_mc:
        res_mc = run_parallel("個股市值備援 (Nasdaq Summary)", nasdaq_stock_mcap, need_mc, workers=10,
                              budget_sec=min(180, time_left() * 0.08))
        filled_mc = 0
        for s, v in res_mc.items():
            if v and v.get("mc"):
                mcap_cache[s] = v
                universe[s]["mc"] = v["mc"]
                filled_mc += 1
            else:
                mcap_cache[s] = {"checked": TODAY.isoformat(), "mc": None}
        log(f"個股市值備援補齊：{filled_mc} / {len(res_mc)} 檔")
        save_json(mcap_cache_path, mcap_cache, compact=False)

    # ---- 預篩 ----
    stock_cands, etf_cands = [], []
    for sym, it in universe.items():
        if it["t"] == "stock":
            if it["st"] not in ("common", "adr"):
                continue
            px, mc, v1 = it.get("px") or 0, it.get("mc") or 0, it.get("v1") or 0
            if it.get("hotList") or (px >= PRE_MIN_PRICE and (mc >= PRE_MIN_MCAP or px * v1 >= PRE_MIN_DOLLAR_VOL)):
                stock_cands.append(sym)
        else:
            etf_cands.append(sym)
    log(f"預篩候選：股票 {len(stock_cands)} 檔、ETF {len(etf_cands)} 檔")

    # ---- ETF 資訊（AUM / 成立日），優先批次 API，再單檔補缺 + Nasdaq Summary 備援 ----
    etf_cache_path = os.path.join(CACHE_DIR, "etf_info.json")
    etf_cache = load_json(etf_cache_path, {})
    stale = (TODAY - dt.timedelta(days=7)).isoformat()
    bulk_etfs = sa_etf_screener_bulk()
    for s, v in bulk_etfs.items():
        if s in etf_cache:
            etf_cache[s].update({k: val for k, val in v.items() if val})
        else:
            etf_cache[s] = v
    need = [s for s in etf_cands if (etf_cache.get(s) or {}).get("checked", "") < stale or not (etf_cache.get(s) or {}).get("aum")]
    need.sort(key=lambda s: (s not in hot_set, s not in etf_cache, s not in etfs_scr, s))  # 優先熱門與已知 ETF
    res = run_parallel("ETF 資訊 (StockAnalysis)", sa_etf_info, need, workers=4,
                       budget_sec=min(300, time_left() * 0.12))
    for s, v in res.items():
        if v:
            etf_cache[s] = {**(etf_cache.get(s) or {}), **v}
    # 針對仍缺 AUM 的 ETF，改用 Nasdaq 官方 ETF Summary API 補抓
    need_nq = [s for s in etf_cands if not (etf_cache.get(s) or {}).get("aum")]
    if need_nq:
        res_nq = run_parallel("ETF AUM 備援 (Nasdaq Summary)", nasdaq_etf_aum, need_nq, workers=10,
                              budget_sec=min(240, time_left() * 0.10))
        for s, v in res_nq.items():
            if v and v.get("aum"):
                etf_cache[s] = {**(etf_cache.get(s) or {}), **v}
    save_json(etf_cache_path, etf_cache, compact=False)
    for s in etf_cands:
        info = etf_cache.get(s) or {}
        it = universe[s]
        if info.get("aum"):
            it["aum"] = info["aum"]
        if info.get("inception"):
            it["ld"], it["lsrc"] = info["inception"], "ETF 成立日 (StockAnalysis)"
        if info.get("category"):
            it["cat"] = info["category"]
        if info.get("assetClass"):
            it["ac"] = info["assetClass"]
    all_stock_bar_cands = [s for s, it in universe.items() if it["t"] == "stock" and it["st"] in ("common", "adr")]
    all_etf_bar_cands = list(etf_cands)
    core_bar_set = set(stock_cands) | {
        s for s in etf_cands if (universe[s].get("aum") or 0) >= PRE_MIN_ETF_AUM or universe[s].get("hotList")
    }
    log(f"30 日行情全量目標：普通股/ADR {len(all_stock_bar_cands)} 檔 + ETF {len(all_etf_bar_cands)} 檔 = {len(all_stock_bar_cands) + len(all_etf_bar_cands)} 檔")

    # ---- 個股 IPO 日 / 拆股（StockAnalysis，快取 30 天，新上市每天重查）----
    stat_cache_path = os.path.join(CACHE_DIR, "stock_stats.json")
    stat_cache = load_json(stat_cache_path, {})
    stale30 = (TODAY - dt.timedelta(days=30)).isoformat()
    need = []
    for s in stock_cands:
        c = stat_cache.get(s)
        if not c or c.get("checked", "") < stale30:
            need.append(s)
    need.sort(key=lambda s: -(universe[s].get("mc") or 0))
    res = run_parallel("個股 IPO 日/拆股 (StockAnalysis)", sa_stock_stats, need, workers=4,
                       budget_sec=min(450, time_left() * 0.18))
    for s, v in res.items():
        if v:
            stat_cache[s] = v
    save_json(stat_cache_path, stat_cache, compact=False)

    # ---- 30 日真實行情（增量滾動快取：全量普通股/ADR + 全量 ETF）----
    bars_cache = load_bars_cache()
    miss_cache_path = os.path.join(CACHE_DIR, "bars_miss.json")
    miss_cache = load_json(miss_cache_path, {})
    miss_cutoff = (TODAY - dt.timedelta(days=14)).isoformat()
    probe = fetch_bars("AAPL", "stocks", days_back=12) or []
    latest_td = probe[-1][0] if probe else TODAY.isoformat()
    log(f"既有 30 日線快取：{len(bars_cache)} 檔，最新交易日探測：{latest_td}")

    def bar_prio(k):
        sym = k[0]
        it = universe[sym]
        dv1 = (it.get("px") or 0) * (it.get("v1") or 0)
        sz = it.get("aum") if it["t"] == "etf" else (it.get("mc") or 0)
        has_cache = bool(bars_cache.get(sym))
        if sym in hot_set:
            tier = 0
        elif sym in core_bar_set:
            tier = 1
        elif not has_cache:
            tier = 2  # 優先補齊尚未有 30 日線的標的
        else:
            tier = 3  # 已有快取，滾動刷新最新交易日
        return (tier, -(sz or 0) - dv1 * 10)

    all_bar_keys = [(s, "stocks") for s in all_stock_bar_cands] + [(s, "etf") for s in all_etf_bar_cands]
    recent_cutoff = (TODAY - dt.timedelta(days=14)).isoformat()
    bar_queue = []
    skipped_fresh = 0
    for k in all_bar_keys:
        sym = k[0]
        cached = bars_cache.get(sym)
        ref_px = universe[sym].get("px")
        has_real_vol = bool(cached) and any(b[5] > 0 for b in cached)
        px_mismatch = bool(cached and ref_px and ref_px > 0 and (cached[-1][4] / ref_px > 4.0 or cached[-1][4] / ref_px < 0.25))
        if cached and has_real_vol and not px_mismatch and cached[-1][0] >= latest_td:
            skipped_fresh += 1
            continue
        if not cached and miss_cache.get(sym, "") >= miss_cutoff:
            continue
        days_back = 20 if (cached and has_real_vol and not px_mismatch and len(cached) >= 25 and cached[-1][0] >= recent_cutoff) else 70
        bar_queue.append((sym, k[1], days_back))
    bar_queue.sort(key=bar_prio)
    log(f"30 日行情待抓取：{len(bar_queue)} 檔（已最新跳過 {skipped_fresh} 檔）")

    bars_res = run_parallel("Nasdaq 30 日行情", lambda k: fetch_bars(k[0], k[1], k[2], universe[k[0]].get("px")), bar_queue, workers=16,
                            budget_sec=time_left() * 0.72)
    updated_bars = 0
    for k, fresh in bars_res.items():
        sym = k[0]
        if fresh:
            prev = bars_cache.get(sym)
            ref_px = universe[sym].get("px")
            prev_bad = bool(prev) and (
                all(b[5] == 0 for b in prev) or
                bool(ref_px and ref_px > 0 and (prev[-1][4] / ref_px > 4.0 or prev[-1][4] / ref_px < 0.25))
            )
            if prev_bad:
                prev = None  # 丟棄舊版指數撞名或價格嚴重偏離的異常快取
            bars_cache[sym] = merge_bars(prev, fresh)
            miss_cache.pop(sym, None)
            updated_bars += 1
        elif not bars_cache.get(sym):
            miss_cache[sym] = TODAY.isoformat()
    save_json(miss_cache_path, miss_cache, compact=True)
    log(f"30 日行情更新完成：本次刷新 {updated_bars} 檔，累計快取 {len(bars_cache)} 檔")

    # ---- 精準首個交易日（缺 IPO 日且上市年份較近者）----
    lst_cache_path = os.path.join(CACHE_DIR, "listing_dates.json")
    lst_cache = load_json(lst_cache_path, {})
    need = []
    for s in stock_cands:
        it, sc = universe[s], stat_cache.get(s) or {}
        if sc.get("ipoDate") or s in lst_cache:
            continue
        y = it.get("ipoY")
        if not y or int(y) >= TODAY.year - 3:
            need.append(s)
    need.sort(key=lambda s: (s not in hot_set, -(universe[s].get("mc") or 0)))
    res = run_parallel("Nasdaq 首個交易日", lambda s: fetch_first_trade_date(s, "stocks"), need, workers=6,
                       budget_sec=min(600, time_left() * 0.25))
    for s, v in res.items():
        if v:
            lst_cache[s] = v
    save_json(lst_cache_path, lst_cache, compact=False)

    # ---- SEC 8-K ----
    sec_keys = sorted([s for s in stock_cands if universe[s].get("cik")],
                      key=lambda s: (s not in hot_set, -(universe[s].get("mc") or 0)))
    cik_res = run_parallel("SEC 8-K 掃描", lambda s: sec_submissions(universe[s]["cik"]), sec_keys, workers=6,
                           budget_sec=time_left() - 90)

    # ---- 組裝 ----
    rs_cutoff = (TODAY - dt.timedelta(days=730)).isoformat()
    bars_out = {}
    for sym, it in universe.items():
        bars = bars_cache.get(sym)
        if bars:
            dvs = [b[4] * b[5] for b in bars]
            it["dv"] = round(sum(dvs) / len(dvs))
            it["sv"] = round(sum(b[5] for b in bars) / len(bars))
            it["nd"] = len(bars)
            it["cl"] = [round(b[4], 4) for b in bars]
            it["px"] = bars[-1][4]
            it["asof"] = bars[-1][0]
            if len(bars) >= 2 and bars[-2][4]:
                it["chg"] = round((bars[-1][4] / bars[-2][4] - 1) * 100, 2)
            bars_out[sym] = [[b[0][5:], round(b[1], 4), round(b[2], 4), round(b[3], 4), round(b[4], 4), b[5]] for b in bars]
        elif it.get("px") and it.get("v1") is not None:
            it["dv"] = round(it["px"] * it["v1"])
            it["sv"] = round(it["v1"])
            it["nd"] = 1  # 僅有單日成交，非 30 日均值
        it.pop("v1", None)

        if it["t"] == "stock":
            sc = stat_cache.get(sym) or {}
            if sc.get("ipoDate"):
                it["ld"], it["lsrc"] = sc["ipoDate"], "IPO 日 (StockAnalysis)"
            elif (lst_cache.get(sym) or {}).get("date"):
                it["ld"], it["lsrc"] = lst_cache[sym]["date"], "Nasdaq 歷史首個交易日"
            elif (lst_cache.get(sym) or {}).get("olderThan"):
                it["ld"], it["lsrc"] = lst_cache[sym]["olderThan"], "Nasdaq 歷史（早於此日）"
            elif it.get("ipoY"):
                it["ld"], it["lsrc"] = f"{it['ipoY']}-01-01", "Nasdaq IPO 年份（推定）"
            # 反向拆股
            rs = None
            if sc.get("lastSplit") and sc.get("lastSplitType") == "reverse" and sc["lastSplit"] >= rs_cutoff:
                rs = {"date": sc["lastSplit"], "ratio": sc.get("lastSplitRatio", ""), "src": "StockAnalysis"}
            it["rsChk"] = bool(sc) or sym in split_hist
        else:
            rs = None
            it["rsChk"] = True  # ETF 以 Nasdaq 拆股日曆累積歷史判定
        for x in split_hist.get(sym, []):
            if x["type"] == "reverse" and x["date"] >= rs_cutoff and x["date"] <= TODAY.isoformat():
                if not rs or x["date"] > rs["date"]:
                    rs = {"date": x["date"], "ratio": x["ratio"], "src": "Nasdaq 拆股日曆"}
        # 即將生效的反向拆股（日曆上未來日期）也要提醒
        for x in split_hist.get(sym, []):
            if x["type"] == "reverse" and x["date"] > TODAY.isoformat():
                it["rsUpcoming"] = {"date": x["date"], "ratio": x["ratio"]}
        if rs:
            it["rs"] = rs

        secr = cik_res.get(sym)
        if secr:
            it["sic"] = secr["sic"]
            it["k8"] = secr["hits"]
            it["secChk"] = True
        it.pop("ipoY", None)
        # 去除空值，縮小檔案
        for k in [k for k, v in it.items() if v in (None, "", [], {})]:
            if k not in ("k8",):
                it.pop(k, None)

    # ---- 中文名稱快取（騰訊財經批次補齊）----
    cn_cache_path = os.path.join(CACHE_DIR, "cn_names.json")
    cn_cache = load_json(cn_cache_path, {})
    cn_cache = fetch_cn_names_tencent(list(universe.keys()), cn_cache)
    save_json(cn_cache_path, cn_cache, compact=True)
    for sym, it in universe.items():
        if sym in cn_cache:
            it["cn"] = cn_cache[sym]

    items = sorted(universe.values(), key=lambda x: -(x.get("dv") or 0))
    as_of = max((it.get("asof") or "" for it in items), default="") or TODAY.isoformat()
    meta = {
        "asOf": as_of,
        "generatedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "counts": {
            "total": len(items),
            "stocks": sum(1 for x in items if x["t"] == "stock"),
            "etfs": sum(1 for x in items if x["t"] == "etf"),
            "withBars": len(bars_out),
            "secChecked": sum(1 for x in items if x.get("secChk")),
        },
        "sources": [
            {"name": "Nasdaq Trader 證券目錄", "use": "交易所、ETF 標記、測試股、Nasdaq 財務狀態", "url": "https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs"},
            {"name": "Nasdaq Screener API", "use": "全量股票市值、價格、IPO 年份、產業", "url": "https://www.nasdaq.com/market-activity/stocks/screener"},
            {"name": "Nasdaq 歷史行情 API", "use": "全量普通股／ADR 與 ETF 近 30 交易日真實 OHLCV（A–Z 分片與增量滾動更新）、首個交易日", "url": "https://www.nasdaq.com/market-activity/quotes/historical"},
            {"name": "SEC EDGAR", "use": "CIK、近 12 個月 8-K（1.03 / 3.01 / 4.01 / 4.02）、SIC", "url": "https://www.sec.gov/edgar/search/"},
            {"name": "Nasdaq 拆股日曆", "use": "近期拆股與反向拆股（每日累積）", "url": "https://www.nasdaq.com/market-activity/stock-splits"},
            {"name": "StockAnalysis 個股／ETF 頁面", "use": "個股精準 IPO 日、最近一次拆股；單檔 ETF 成立日與 AUM 補缺", "url": "https://stockanalysis.com/"},
            {"name": "StockAnalysis ETF Screener API", "use": "批次抓取全量 ETF 資產規模 (AUM)、分類、資產類別與成立日", "url": "https://stockanalysis.com/etf/screener/"},
            {"name": "Nasdaq ETF Summary API（備援）", "use": "針對 StockAnalysis 未收錄或缺失 AUM 的 ETF／ETV，補抓官方 TotalAssets 資產規模", "url": "https://www.nasdaq.com/market-activity/funds-and-etfs"},
            {"name": "Yahoo Finance Trending US", "use": "每日動態抓取美股即時熱搜榜 Top 30（高關注熱門標的）", "url": "https://finance.yahoo.com/markets/stocks/trending/"},
            {"name": "Stocktwits Trending", "use": "每日動態抓取美股散戶社群即時熱議榜 Top 30", "url": "https://stocktwits.com/rankings/trending"},
            {"name": "ApeWisdom (Reddit 熱議榜)", "use": "每日動態抓取 Reddit（r/wallstreetbets、r/stocks、r/investing）討論度 Top 100 美股與 ETF", "url": "https://apewisdom.io/"},
        ],
    }
    save_json(os.path.join(DATA_DIR, "universe.json"), {"meta": meta, "items": items})
    save_bars_sharded(bars_out, as_of)
    log(f"✅ 完成：{meta['counts']}，資料日期 {as_of}，總耗時 {time.time() - START_TS:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""
生成美股 (NYSE/NASDAQ)、港股 (HKEX)、A 股 (SSE/SZSE) 過去 3 年至未來 3 年（共 7 年）官方交易月曆 data/calendar.json。

數據來源：
- 美股 (XNYS)：exchange_calendars（依據 NYSE / NASDAQ 官方節假日與提早收市通告）
- 港股 (XHKG)：exchange_calendars（依據港交所 HKEX 官方通告，含半日市與補假）
- A 股 (SSE/SZSE)：優先直連深交所官方 JSON API (szse.cn monthList)，備援使用 exchange_calendars (XSHG)
"""
from __future__ import annotations

import datetime as dt
import json
import os
import urllib.request
from pathlib import Path

import exchange_calendars as xc
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = ROOT / "data" / "calendar.json"


def us_holiday_label(d: dt.date, is_half: bool) -> str:
    m, day = d.month, d.day
    if is_half:
        if m == 7 and day in (2, 3):
            return "獨立日前夕（13:00 ET 提早收市）"
        if m == 11 and day >= 23:
            return "感恩節隔日（13:00 ET 提早收市）"
        if m == 12 and day == 24:
            return "平安夜（13:00 ET 提早收市）"
        return "提早收市（13:00 ET）"
    if (m == 1 and day <= 3) or (m == 12 and day == 31):
        return "元旦休市"
    if m == 1 and day == 9 and d.year == 2025:
        return "全國哀悼日（卡特總統國葬）"
    if m == 1 and 15 <= day <= 21:
        return "馬丁路德金紀念日"
    if m == 2 and 15 <= day <= 21:
        return "總統日"
    if m in (3, 4):
        return "耶穌受難日"
    if m == 5 and day >= 25:
        return "陣亡將士紀念日"
    if m == 6 and 18 <= day <= 20:
        return "六月節（Juneteenth）"
    if m == 7 and 3 <= day <= 5:
        return "美國獨立日"
    if m == 9 and day <= 7:
        return "勞動節"
    if m == 11 and 22 <= day <= 28:
        return "感恩節"
    if m == 12 and 24 <= day <= 26:
        return "聖誕節"
    return "美股休市"


def hk_holiday_label(d: dt.date, is_half: bool) -> str:
    m, day = d.month, d.day
    if is_half:
        if m in (1, 2):
            return "農曆除夕（12:00 HKT 半日市）"
        if m == 12 and day == 24:
            return "平安夜（12:00 HKT 半日市）"
        if m == 12 and day == 31:
            return "除夕（12:00 HKT 半日市）"
        return "港股半日市（12:00 HKT）"
    if m == 1 and day <= 3:
        return "元旦"
    if m in (1, 2):
        return "農曆新年"
    if m == 3 and day >= 20:
        return "復活節假期"
    if m == 4 and day <= 7:
        return "清明節／復活節假期"
    if m == 4 and day >= 8:
        return "復活節／佛誕假期"
    if m == 5 and day <= 3:
        return "勞動節"
    if m == 5 and day >= 4:
        return "佛誕／端午節"
    if m == 6:
        return "端午節"
    if m == 7 and day <= 3:
        return "香港特區成立紀念日"
    if m == 9 and day == 6 and d.year == 2024:
        return "颱風（八號風球停市）"
    if m == 9:
        return "中秋節翌日"
    if m == 10 and day <= 3:
        return "國慶日"
    if m == 10:
        return "重陽節／中秋節翌日"
    if m == 12 and day == 25:
        return "聖誕節"
    if m == 12 and day in (26, 27):
        return "聖誕節後首個週日"
    return "港股休市"


def cn_holiday_label(d: dt.date) -> str:
    m, day = d.month, d.day
    if (m == 1 and day <= 3) or (m == 12 and day >= 30):
        return "元旦假期"
    if m in (1, 2):
        return "春節假期"
    if m == 4 and day <= 7:
        return "清明節假期"
    if (m == 4 and day >= 29) or (m == 5 and day <= 6):
        return "勞動節假期"
    if m in (5, 6):
        return "端午節假期"
    if m == 9 and day >= 29:
        return "國慶／中秋假期"
    if m == 9:
        return "中秋節假期"
    if m == 10 and day <= 10:
        return "國慶節假期"
    return "A 股休市"


def build_xc_market(code: str, start_year: int, end_year: int, label_fn):
    start_str = f"{start_year}-01-01"
    end_str = f"{end_year}-12-31"
    cal = xc.get_calendar(code, start=start_str, end=end_str)
    sessions = {ts.date() for ts in cal.sessions}
    early = {ts.date() for ts in cal.early_closes}

    events = {}
    cur = dt.date(start_year, 1, 1)
    end = dt.date(end_year, 12, 31)
    while cur <= end:
        if cur.weekday() < 5:
            iso = cur.isoformat()
            if cur not in sessions:
                events[iso] = {"s": "closed", "l": label_fn(cur, False)}
            elif cur in early:
                events[iso] = {"s": "half", "l": label_fn(cur, True)}
        cur += dt.timedelta(days=1)
    return events


def fetch_szse_year(year: int) -> dict[str, dict] | None:
    """呼叫深交所官方 monthList JSON API，回傳該年所有平日休市日；若該年尚未公佈回傳 None。"""
    events = {}
    valid_months = 0
    for month in range(1, 13):
        ym = f"{year}-{month:02d}"
        url = f"https://www.szse.cn/api/report/exchange/onepersistenthour/monthList?month={ym}"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; NoraAI/1.0)",
                "Referer": "https://www.szse.cn/",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as r:
                payload = json.loads(r.read().decode("utf-8"))
            rows = payload.get("data") or []
            if not rows:
                continue
            valid_months += 1
            for row in rows:
                # zrxh: 1=Sun, 7=Sat; jybz: "1"=trading, "0"=closed
                if row.get("jybz") == "0" and row.get("zrxh") not in (1, 7):
                    iso = row.get("jyrq")
                    if iso:
                        d = dt.date.fromisoformat(iso)
                        events[iso] = {"s": "closed", "l": cn_holiday_label(d)}
        except Exception:
            return None
    if valid_months < 12:
        return None
    return events


# 依據《國務院辦公廳關於 2027 年部分節假日安排的通知》（國辦發明電〔2026〕10 號）
# A 股休市規則：法定節假日與調休期間之工作日休市；週末調休上班日（1/31、2/14、5/8、9/26、10/9）A 股仍週末休市。
CN_STATE_COUNCIL_HOLIDAYS: dict[int, dict[str, dict[str, str]]] = {
    2027: {
        "2027-01-01": {"s": "closed", "l": "元旦休市"},
        "2027-02-05": {"s": "closed", "l": "春節休市（除夕）"},
        "2027-02-08": {"s": "closed", "l": "春節休市"},
        "2027-02-09": {"s": "closed", "l": "春節休市"},
        "2027-02-10": {"s": "closed", "l": "春節休市"},
        "2027-02-11": {"s": "closed", "l": "春節休市"},
        "2027-02-12": {"s": "closed", "l": "春節休市"},
        "2027-04-05": {"s": "closed", "l": "清明節休市"},
        "2027-05-03": {"s": "closed", "l": "勞動節休市"},
        "2027-05-04": {"s": "closed", "l": "勞動節休市"},
        "2027-05-05": {"s": "closed", "l": "勞動節休市"},
        "2027-06-09": {"s": "closed", "l": "端午節休市"},
        "2027-09-15": {"s": "closed", "l": "中秋節休市"},
        "2027-10-01": {"s": "closed", "l": "國慶節休市"},
        "2027-10-04": {"s": "closed", "l": "國慶節休市"},
        "2027-10-05": {"s": "closed", "l": "國慶節休市"},
        "2027-10-06": {"s": "closed", "l": "國慶節休市"},
        "2027-10-07": {"s": "closed", "l": "國慶節休市"},
    }
}


def build_cn_market(start_year: int, end_year: int):
    events = {}
    official_max_year = start_year - 1

    # 先嘗試 exchange_calendars XSHG 作為官方基礎（覆蓋歷史至最新已知年份）
    xshg_cal = xc.get_calendar("XSHG")
    xshg_max_year = xshg_cal.last_session.year
    xshg_sessions = {ts.date() for ts in xshg_cal.sessions}

    for y in range(start_year, end_year + 1):
        szse_ev = fetch_szse_year(y)
        if szse_ev is not None:
            events.update(szse_ev)
            official_max_year = max(official_max_year, y)
            print(f"  [CN] {y}: SZSE 官方 API OK ({len(szse_ev)} 平日休市)")
        elif y <= xshg_max_year:
            cur = dt.date(y, 1, 1)
            end = dt.date(y, 12, 31)
            cnt = 0
            while cur <= end:
                if cur.weekday() < 5 and cur not in xshg_sessions:
                    events[cur.isoformat()] = {"s": "closed", "l": cn_holiday_label(cur)}
                    cnt += 1
                cur += dt.timedelta(days=1)
            official_max_year = max(official_max_year, y)
            print(f"  [CN] {y}: XSHG 官方曆表備援 ({cnt} 平日休市)")
        elif y in CN_STATE_COUNCIL_HOLIDAYS:
            events.update(CN_STATE_COUNCIL_HOLIDAYS[y])
            official_max_year = max(official_max_year, y)
            print(f"  [CN] {y}: 國務院辦公廳正式節假日安排 ({len(CN_STATE_COUNCIL_HOLIDAYS[y])} 平日休市)")
        else:
            print(f"  [CN] {y}: 交易所尚未公佈（標記待公佈）")
    return events, official_max_year


def main():
    today = dt.date.today()
    start_year = today.year - 3
    end_year = today.year + 3
    print(f"Building official exchange calendars for {start_year}..{end_year} ...")

    us_events = build_xc_market("XNYS", start_year, end_year, us_holiday_label)
    print(f"  [US] XNYS {start_year}..{end_year}: {len(us_events)} 休市/提早收市日")

    hk_events = build_xc_market("XHKG", start_year, end_year, hk_holiday_label)
    print(f"  [HK] XHKG {start_year}..{end_year}: {len(hk_events)} 休市/半日市")

    cn_events, cn_max_year = build_cn_market(start_year, end_year)

    payload = {
        "meta": {
            "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
            "startYear": start_year,
            "endYear": end_year,
            "officialMaxYear": {
                "us": end_year,
                "hk": end_year,
                "cn": cn_max_year,
            },
            "sources": [
                {"market": "美股 (NYSE / NASDAQ)", "name": "NYSE Holidays & Trading Hours / exchange_calendars (XNYS)", "url": "https://www.nyse.com/markets/hours-calendars"},
                {"market": "港股 (HKEX)", "name": "香港交易所官方節假日與半日市通告 / exchange_calendars (XHKG)", "url": "https://www.hkex.com.hk/Mutual-Market/Stock-Connect/Reference-Materials/Trading-Hour,-Trading-and-Settlement-Calendar?sc_lang=zh-HK"},
                {"market": "A 股 · 上交所 (SSE)", "name": "上海證券交易所官方休市安排 (sse.com.cn) / 國務院節假日通知", "url": "https://www.sse.com.cn/disclosure/dealinstruc/closed/"},
                {"market": "A 股 · 深交所 (SZSE)", "name": "深圳證券交易所官方交易日曆 (szse.cn)", "url": "https://www.szse.cn/szhk/hkbussiness/tradecalendar/index.html"},
            ],
        },
        "us": us_events,
        "hk": hk_events,
        "cn": cn_events,
    }

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT_FILE} ({OUT_FILE.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()

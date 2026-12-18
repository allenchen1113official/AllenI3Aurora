"""台股全市場日 K 資料橋：共用函式（只用 Python 標準函式庫）。

資料來源一律為官方公開資料：
- 證交所 MI_INDEX（每日收盤行情，全部不含權證牛熊證）
- 櫃買中心 dailyQuotes（上櫃股票行情）
- 集保結算所開放資料 1-5（集保戶股權分散表）與 qryStock（歷史週別查詢）
- 期交所 weightedPropertion／tPEXPropertion（成分股市值佔比，用來產生 150 檔名單）

這些端點在 Claude 雲端環境一律被擋（403），但 GitHub Actions 的機器可直連，
所以抓取只在 Action 內執行；盤前速報排程只 git clone 讀檔與跑 scan_picks.py。
"""

from __future__ import annotations

import csv
import gzip
import io
import json
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from http.cookiejar import CookieJar

TAIPEI = timezone(timedelta(hours=8))
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT, "market-data")
DAILY_DIR = os.path.join(DATA_DIR, "daily")
TDCC_DIR = os.path.join(DATA_DIR, "tdcc")
UNIVERSE_DIR = os.path.join(DATA_DIR, "universe")

DAILY_FIELDS = ["code", "name", "market", "open", "high", "low", "close", "volume"]
TDCC_FIELDS = ["code", "holders_400up", "shares_400up", "ratio_400up"]
UNIVERSE_FIELDS = ["code", "name", "market", "rank"]

UA = "Mozilla/5.0 (AllenI3Aurora market-data bridge; +https://github.com/allenchen1113official/AllenI3Aurora)"


# ---------------------------------------------------------------- 日期（一律台北）

def taipei_now() -> datetime:
    return datetime.now(TAIPEI)


def ymd(d: date) -> str:
    return d.strftime("%Y%m%d")


def parse_ymd(s: str) -> date:
    s = s.replace("-", "").replace("/", "")
    return date(int(s[:4]), int(s[4:6]), int(s[6:8]))


# ---------------------------------------------------------------- 數字

def num(s) -> float | None:
    """'1,085.00' → 1085.0；'--'、''、'X' 之類無成交 → None。"""
    if s is None:
        return None
    t = re.sub(r"<[^>]*>", "", str(s)).replace(",", "").strip()
    if t in ("", "--", "---", "----", "X", "除權息", "除息", "除權"):
        return None
    try:
        return float(t)
    except ValueError:
        return None


STOCK_CODE = re.compile(r"^(\d{4}[A-Z]?|00\d{2,4}[A-Z]?)$")


def keep_code(code: str) -> bool:
    """只留股票、特別股與 ETF 代號；排除 6 碼權證等。"""
    return bool(STOCK_CODE.match(code))


# ---------------------------------------------------------------- HTTP

class Http:
    """帶 cookie、逾時、重試與每個主機最小間隔的簡易 HTTP 客戶端。"""

    def __init__(self, min_gap: float = 3.5, timeout: float = 30, retries: int = 3):
        self.min_gap = min_gap
        self.timeout = timeout
        self.retries = retries
        self.last: dict[str, float] = {}
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
        self.count = 0

    def _wait(self, host: str):
        gap = time.monotonic() - self.last.get(host, 0)
        if gap < self.min_gap:
            time.sleep(self.min_gap - gap)
        self.last[host] = time.monotonic()

    def request(self, url: str, data: dict | None = None, referer: str | None = None) -> bytes:
        host = urllib.parse.urlparse(url).netloc
        body = urllib.parse.urlencode(data).encode() if data is not None else None
        err = None
        for attempt in range(self.retries):
            self._wait(host)
            req = urllib.request.Request(url, data=body, headers={
                "User-Agent": UA,
                "Accept": "application/json, text/html, text/csv, */*",
                **({"Referer": referer} if referer else {}),
                **({"Content-Type": "application/x-www-form-urlencoded"} if body else {}),
            })
            try:
                self.count += 1
                with self.opener.open(req, timeout=self.timeout) as r:
                    return r.read()
            except Exception as e:  # noqa: BLE001 — 網路錯誤一律重試
                err = e
                time.sleep(5 * (attempt + 1))
        raise RuntimeError(f"{url} 失敗：{err}")

    def json(self, url: str):
        return json.loads(self.request(url).decode("utf-8-sig"))

    def text(self, url: str, data: dict | None = None, referer: str | None = None) -> str:
        return self.request(url, data, referer).decode("utf-8-sig", errors="replace")


# ---------------------------------------------------------------- 證交所／櫃買解析

def _norm(f: str) -> str:
    return re.sub(r"\s+", "", str(f))


def to_ymd(v) -> str:
    """'20261217'、'2026/12/17'、'115/12/17'（民國）→ '20261217'；無法辨識回傳空字串。"""
    m = re.match(r"^\s*(\d{2,4})[/-]?(\d{2})[/-]?(\d{2})\s*$", str(v))
    if not m:
        return ""
    y = int(m.group(1))
    return f"{y + 1911 if y < 1911 else y}{m.group(2)}{m.group(3)}"


def describe_payload(p) -> str:
    """回應摘要（診斷用，不含整包資料）。"""
    if not isinstance(p, dict):
        return f"非 JSON 物件：{str(p)[:120]!r}"
    parts = [f"鍵={sorted(p)[:12]}", f"stat={p.get('stat')!r}", f"date={p.get('date')!r}"]
    if isinstance(p.get("tables"), list):
        parts.append(f"tables={len(p['tables'])}")
        if p["tables"]:
            t = p["tables"][0]
            parts.append(f"t0.date={t.get('date')!r} t0.fields={(t.get('fields') or [])[:9]} "
                         f"t0.rows={len(t.get('data') or [])}")
            if t.get("data"):
                parts.append(f"t0.row0={t['data'][0][:6]}")
    if "aaData" in p:
        parts.append(f"reportDate={p.get('reportDate')!r} aaData={len(p.get('aaData') or [])}")
    return "；".join(parts)


def _pick(fields: list[str], *names: str) -> int | None:
    nf = [_norm(f) for f in fields]
    for n in names:
        if n in nf:
            return nf.index(n)
    return None


def parse_twse_mi_index(payload: dict, want: str) -> list[dict] | None:
    """證交所 MI_INDEX（type=ALLBUT0999）→ 每檔一列。

    回傳 None＝該日無資料（休市或尚未公布）；[]＝格式不符（視為失敗）。
    want：要求的 YYYYMMDD，回傳日期不符時視為無資料。
    """
    stat = str(payload.get("stat", ""))
    if "沒有符合" in stat or "查詢日期" in stat:
        return None
    if payload.get("date") and str(payload["date"]) != want:
        return None
    tables = payload.get("tables")
    if tables is None:  # 舊版格式 fields9/data9
        tables = [{"fields": payload.get(k), "data": payload.get(k.replace("fields", "data"))}
                  for k in payload if k.startswith("fields")]
    for t in tables or []:
        fields = t.get("fields") or []
        i_code = _pick(fields, "證券代號")
        i_close = _pick(fields, "收盤價")
        if i_code is None or i_close is None:
            continue
        i_name = _pick(fields, "證券名稱")
        i_vol = _pick(fields, "成交股數")
        i_open, i_high, i_low = (_pick(fields, "開盤價"), _pick(fields, "最高價"), _pick(fields, "最低價"))
        rows = []
        for r in t.get("data") or []:
            code = str(r[i_code]).strip()
            if not keep_code(code):
                continue
            rows.append({
                "code": code, "name": str(r[i_name]).strip() if i_name is not None else "", "market": "TWSE",
                "open": num(r[i_open]), "high": num(r[i_high]), "low": num(r[i_low]),
                "close": num(r[i_close]), "volume": num(r[i_vol]) or 0,
            })
        return rows
    return [] if stat.upper() == "OK" else None


def parse_tpex_daily(payload: dict, want: str) -> list[dict] | None:
    """櫃買 dailyQuotes（www/zh-tw/afterTrading/dailyQuotes）或舊版 stk_quote_result（aaData）。"""
    tables = payload.get("tables")
    if tables is None and "aaData" in payload:  # 舊版：欄位固定順序
        rd = to_ymd(payload.get("reportDate", ""))  # 民國 yyy/mm/dd
        if rd and rd != want:
            return None
        if not payload["aaData"]:
            return None
        tables = [{"fields": ["代號", "名稱", "收盤", "漲跌", "開盤", "最高", "最低", "均價", "成交股數"],
                   "data": payload["aaData"]}]
    if not tables:
        return None
    t = tables[0]
    tdate = to_ymd(t.get("date") or payload.get("date") or "")
    if tdate and tdate != want:
        return None
    data = t.get("data") or []
    if not data:
        return None
    fields = t.get("fields") or []
    i_code, i_name = _pick(fields, "代號"), _pick(fields, "名稱")
    i_close, i_vol = _pick(fields, "收盤"), _pick(fields, "成交股數")
    i_open, i_high, i_low = _pick(fields, "開盤"), _pick(fields, "最高"), _pick(fields, "最低")
    if i_code is None or i_close is None or i_vol is None:
        return []
    rows = []
    for r in data:
        code = str(r[i_code]).strip()
        if not keep_code(code):
            continue
        rows.append({
            "code": code, "name": str(r[i_name]).strip() if i_name is not None else "", "market": "TPEX",
            "open": num(r[i_open]), "high": num(r[i_high]), "low": num(r[i_low]),
            "close": num(r[i_close]), "volume": num(r[i_vol]) or 0,
        })
    return rows


def twse_url(d: date) -> str:
    return f"https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={ymd(d)}&type=ALLBUT0999&response=json"


TPEX_POST_URL = "https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes"


def tpex_form(d: date) -> dict:
    return {"date": d.strftime("%Y/%m/%d"), "id": "", "response": "json"}


def tpex_url(d: date) -> str:
    q = urllib.parse.quote(d.strftime("%Y/%m/%d"), safe="")
    return f"https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date={q}&id=&response=json"


def tpex_url_legacy(d: date) -> str:
    roc = f"{d.year - 1911}/{d.month:02d}/{d.day:02d}"
    return ("https://www.tpex.org.tw/web/stock/aftertrading/daily_close_quotes/stk_quote_result.php"
            f"?l=zh-tw&o=json&d={urllib.parse.quote(roc, safe='')}")


# ---------------------------------------------------------------- 集保解析

def parse_tdcc_opendata(text: str) -> tuple[str, dict[str, dict]]:
    """集保開放資料 1-5 CSV → (資料日期, {代號: {holders_400up, shares_400up, ratio_400up}})。

    持股分級 12～15 為 400,001 股（400 張）以上；16 差異數調整、17 合計不計入。
    """
    reader = csv.reader(io.StringIO(text))
    header = next(reader, None) or []
    h = [_norm(x).replace("\ufeff", "") for x in header]
    i_date = next((i for i, x in enumerate(h) if "日期" in x), 0)
    i_code = next((i for i, x in enumerate(h) if "代號" in x), 1)
    i_lvl = next((i for i, x in enumerate(h) if "分級" in x), 2)
    i_hold = next((i for i, x in enumerate(h) if x == "人數"), 3)
    i_shares = next((i for i, x in enumerate(h) if x.startswith("股數")), 4)
    i_pct = next((i for i, x in enumerate(h) if "比例" in x), 5)
    out: dict[str, dict] = {}
    ddate = ""
    for r in reader:
        if len(r) <= i_pct:
            continue
        try:
            lvl = int(str(r[i_lvl]).strip())
        except ValueError:
            continue
        if not 12 <= lvl <= 15:
            continue
        code = str(r[i_code]).strip()
        if not keep_code(code):
            continue
        ddate = ddate or str(r[i_date]).strip()
        o = out.setdefault(code, {"holders_400up": 0, "shares_400up": 0, "ratio_400up": 0.0})
        o["holders_400up"] += int(num(r[i_hold]) or 0)
        o["shares_400up"] += int(num(r[i_shares]) or 0)
        o["ratio_400up"] = round(o["ratio_400up"] + (num(r[i_pct]) or 0), 2)
    return ddate, out


def _cells(tr_html: str) -> list[str]:
    return [re.sub(r"\s+", "", re.sub(r"<[^>]*>", "", c))
            for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr_html, flags=re.S | re.I)]


def parse_tdcc_qry_dates(html: str) -> list[str]:
    """qryStock 頁面的週別下拉選單（新到舊）。"""
    m = re.search(r'<select[^>]*id="scaDate".*?</select>', html, flags=re.S | re.I)
    block = m.group(0) if m else html
    return re.findall(r'<option[^>]*value="(\d{8})"', block)


def parse_tdcc_qry_token(html: str) -> str | None:
    m = re.search(r'name="SYNCHRONIZER_TOKEN"[^>]*value="([^"]+)"', html) or \
        re.search(r'value="([^"]+)"[^>]*name="SYNCHRONIZER_TOKEN"', html)
    return m.group(1) if m else None


def parse_tdcc_qry_result(html: str) -> dict | None:
    """qryStock 查詢結果表 → {holders_400up, shares_400up, ratio_400up}；查無資料回傳 None。"""
    levels = {}
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I):
        c = _cells(tr)
        if len(c) >= 5 and c[0].isdigit():
            levels[int(c[0])] = c
    if not all(k in levels for k in range(1, 16)):
        return None
    o = {"holders_400up": 0, "shares_400up": 0, "ratio_400up": 0.0}
    for k in range(12, 16):
        c = levels[k]
        o["holders_400up"] += int(num(c[2]) or 0)
        o["shares_400up"] += int(num(c[3]) or 0)
        o["ratio_400up"] = round(o["ratio_400up"] + (num(c[4]) or 0), 2)
    return o


# ---------------------------------------------------------------- 期交所名單

def parse_taifex_weights(html: str, market: str) -> list[dict]:
    """期交所成分股市值佔比頁 → [{code,name,market,rank}]（依排行排序）。

    每列通常左右各一組「排行／證券代號／證券名稱／市值佔比」，逐格掃描配對即可。
    """
    out = {}
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I):
        c = _cells(tr)
        i = 0
        while i + 3 < len(c):
            rank, code, name, pct = c[i], c[i + 1], c[i + 2], c[i + 3]
            if rank.isdigit() and keep_code(code) and re.match(r"^\d+(\.\d+)?%?$", pct):
                out[int(rank)] = {"code": code, "name": name, "market": market, "rank": int(rank)}
                i += 4
            else:
                i += 1
    return [out[k] for k in sorted(out)]


# ---------------------------------------------------------------- 檔案

def write_csv_gz(path: str, fields: list[str], rows: list[dict]):
    """固定 mtime=0 的 gzip，內容相同時位元組相同，避免空提交。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fields, extrasaction="ignore", lineterminator="\n")
    w.writeheader()
    for r in rows:
        w.writerow({k: _fmt(r.get(k)) for k in fields})
    data = gzip.compress(buf.getvalue().encode("utf-8"), mtime=0)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def _fmt(v):
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:.4f}".rstrip("0").rstrip(".") if v != int(v) else str(int(v))
    return v


def read_csv_gz(path: str) -> list[dict]:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def load_json(path: str, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save_json(path: str, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")

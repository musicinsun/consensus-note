"""전력기기 월간 통계. python -m pip install openpyxl==3.1.5"""
import csv
import datetime as dt
import io
import json
import math
import re
import time
import urllib.request
from pathlib import Path

import openpyxl

OUT = Path(__file__).with_name("power-data.json")
TODAY = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
MONTH = TODAY.strftime("%Y-%m")
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=PCU335311335311"
PINK = ("https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/"
        "related/CMO-Historical-Data-Monthly.xlsx")
NAVER = ("https://api.finance.naver.com/siseJson.naver?symbol=298040&requestType=1"
         f"&startTime=20180713&endTime={TODAY:%Y%m%d}&timeframe=month")


def download(url, tries=3):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (consensus-note research)"} if url == PINK else {})
            with urllib.request.urlopen(req, timeout=45) as resp:
                return resp.read()
        except OSError:
            if attempt + 1 == tries:
                raise
            time.sleep(3 * (attempt + 1))


def ppi():
    try:
        rows = csv.DictReader(io.StringIO(download(FRED, 2).decode("utf-8-sig")))
        values = {row["observation_date"][:7]: float(row["PCU335311335311"]) for row in rows
                  if row["PCU335311335311"] not in ("", ".")}
        if "2000-01" in values:
            return values
    except (OSError, KeyError, ValueError, csv.Error):
        pass
    page = download("https://fred.stlouisfed.org/data/PCU335311335311").decode()
    return {month: float(value) for month, value in re.findall(
        r'<th[^>]*>(\d{4}-\d{2})-01</th>\s*<td[^>]*>([\d.]+)</td>', page) if value != "."}


def copper():
    book = openpyxl.load_workbook(io.BytesIO(download(PINK)), read_only=True, data_only=True)
    try:
        rows = iter(book["Monthly Prices"].values)
        header = next(row for row in rows if "Copper" in row)
        col = header.index("Copper")
        if next(rows)[col] != "($/mt)":
            raise ValueError("구리 단위 확인 필요")
        return {row[0].replace("M", "-"): round(row[col], 3) for row in rows
                if re.fullmatch(r"\d{4}M\d{2}", str(row[0])) and isinstance(row[col], (float, int))}
    finally:
        book.close()


def stock_yoy():
    page = download(NAVER).decode("utf-8", "replace")
    prices = {}
    for date, close in re.findall(r'\["(\d{8})",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)', page):
        prices[f"{date[:4]}-{date[4:6]}"] = float(close)
    # 미완료 월과 원시 종가는 저장하지 않는다.
    result = {}
    for month, price in prices.items():
        prev = prices.get(str(int(month[:4]) - 1) + month[4:])
        if prev and price > 0 and month < MONTH:
            result[month] = round(100 * (price / prev - 1), 1)
    return result


def refresh(previous):
    output = {}
    errors = []
    for name, fetch, start, minimum in (("ppi", ppi, "1999-01", 300),
                                        ("copper", copper, "1999-01", 300),
                                        ("stockYoY", stock_yoy, "2019-07", 75)):
        old = previous.get(name, {})
        try:
            values = {k: v for k, v in fetch().items() if start <= k < MONTH}
            if (len(values) < minimum or start not in values or max(values) < max(old, default=start)
                    or len(old.keys() - values.keys()) > 3):
                raise ValueError("수집 범위 축소")
            for month, v in values.items():
                dt.datetime.strptime(month, "%Y-%m")
                if not math.isfinite(v) or (v <= -100 if name == "stockYoY" else v <= 0):
                    raise ValueError(f"{month} 값 확인 필요")
            output[name] = old | values
        except Exception as exc:
            if not old:
                raise
            errors.append(f"{name} 이전 기록 유지 ({exc})")
            output[name] = old
        print(name, len(output[name]), max(output[name]))
    if sum(month.startswith("2000-") for month in output["ppi"]) != 12:
        raise ValueError("PPI 기준연도 불완전")
    return output, errors


if __name__ == "__main__":
    prior = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    data, warnings = refresh(prior)
    OUT.write_text(json.dumps(data, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    for warning in warnings:
        print(f"::warning::{warning}")
    if len(warnings) == 3:
        raise SystemExit("모든 출처 갱신 실패")

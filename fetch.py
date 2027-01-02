"""Fetch an overlapping window, retaining only completed sessions after the archive."""
import concurrent.futures
import datetime as dt
import json
import math
import subprocess
import os
import sys
import time
import threading
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

csi_lock = threading.Lock()


def market_dates(beijing):
    """Use the most recent 20:00 slot, even after midnight or a holiday boundary."""
    target = (beijing - dt.timedelta(hours=20)).date()
    # At 03:30 Beijing the previous US session may still be trading.
    overseas = (beijing - dt.timedelta(hours=8)).date() - dt.timedelta(days=1)
    return target, overseas


def run_time():
    frozen = os.environ.get("MARKET_AS_OF")
    if frozen:
        return dt.datetime.fromisoformat(frozen).astimezone(ZoneInfo("Asia/Shanghai"))
    return dt.datetime.now(ZoneInfo("Asia/Shanghai"))


now = run_time()
end, overseas_end = market_dates(now)
assets = json.loads(Path("site/data/manifest.json").read_text())["assets"]


def request(url):
    return subprocess.check_output([
        "curl", "-fsSL", "--max-time", "25", "-A", "Mozilla/5.0", url
    ]).decode("utf8", errors="replace")


def cutoff(key, provider):
    if provider in {"sina_archive", "sina_hk", "sina_futures", "sge", "csindex"} or key in {
        "taiwan", "nikkei", "kospi", "hsi"
    }:
        return end
    return overseas_end


def download(source, start, attempt, through):
    provider, symbol = source["provider"], source["symbol"]
    url = source["url"]
    if provider == "yahoo":
        until = through + dt.timedelta(days=1)
        host = 1 + attempt % 2
        url = (f"https://query{host}.finance.yahoo.com/v8/finance/chart/{quote(symbol)}"
               f"?period1={start.strftime('%s')}&period2={until.strftime('%s')}&interval=1d")
        data = json.loads(request(url))["chart"]["result"][0]
        zone = ZoneInfo(data["meta"]["exchangeTimezoneName"])
        q = data["indicators"]["quote"][0]
        rows = [(dt.datetime.fromtimestamp(t, zone).date().isoformat(),
                 *(q[key][i] for key in ("open", "high", "low", "close")))
                for i, t in enumerate(data["timestamp"]) if q["close"][i] is not None]
    elif provider == "csindex":
        url = (f"https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode={symbol}"
               f"&startDate={start:%Y%m%d}&endDate={through:%Y%m%d}")
        with csi_lock:
            time.sleep(1.2)
            payload = json.loads(request(url))
        rows = [(dt.date.fromisoformat(r["tradeDate"]).isoformat(),
                 r["open"], r["high"], r["low"], r["close"])
                for r in payload["data"] if r["indexCode"] == symbol]
    elif provider == "sge":
        rows = [(d, o, h, l, c) for d, o, c, l, h in json.loads(request(url))["time"]]
    else:
        text = request(url)
        if provider in ("sina_archive", "sina_hk"):
            # Decode only the quoted payload. Never evaluate downloaded JavaScript.
            payload = text.split('"')[1]
            records = json.loads(subprocess.check_output(
                ["node", "vendor/sina.cjs"], input=payload.encode(), timeout=15))
        elif provider in ("sina_global", "sina_futures"):
            records = json.loads(text[text.index("["):text.rindex("]")+1])
        else:
            raise ValueError(provider)
        rows = [(r["date"][:10], r["open"], r["high"], r["low"], r["close"])
                if "date" in r else (r["d"], r["o"], r["h"], r["l"], r["c"])
                for r in records]
    return url, rows


def fetch(key):
    meta = assets[key]
    last = dt.date.fromisoformat(meta["last"])
    source = meta["source"]
    through = cutoff(key, source["provider"])
    previous = meta["summaries"]["all"]["latest"]["value"]
    for attempt in range(3):
        try:
            url, rows = download(source, last - dt.timedelta(days=10), attempt, through)
            points = {}
            for day, *bar in rows:
                if not last.isoformat() <= day <= through.isoformat():
                    continue
                values = [None if x is None and key == "china-internet50" else float(x) * source["scale"] for x in bar]
                if values[-1] is None or not all(math.isfinite(x) for x in values if x is not None):
                    raise ValueError(day)
                point = dict(zip(("open", "high", "low", "value"), values), date=day)
                if points.setdefault(day, point) != point:
                    raise ValueError(f"conflict {day}")
            anchor = points.pop(meta["last"])["value"]
            if not math.isclose(previous, anchor, rel_tol=.003):
                raise ValueError(f"overlap mismatch {anchor} vs {previous}")
            dates = sorted(points)
            latest = dt.date.fromisoformat(dates[-1]) if dates else last
            if (through - latest).days > 12:
                raise ValueError(f"stale {latest}")
            print(key, len(dates), latest, flush=True)
            return dict(url=url, through=through.isoformat(), points=[points[d] for d in dates])
        except Exception as error:
            print(key, attempt+1, repr(error), flush=True)
            if attempt < 2:
                time.sleep(2 ** (attempt+1))
    return None


def trading_day(day):
    """Require an actual mainland index bar. A failed lookup is not a holiday."""
    if day.weekday() >= 5:
        return False
    start = day - dt.timedelta(days=16)
    for attempt in range(3):
        valid = 0
        for key in ("shanghai", "csi300"):
            try:
                _, rows = download(assets[key]["source"], start, attempt, day)
                dates = {date for date, *_, close in rows
                         if start.isoformat() <= date <= day.isoformat() and float(close) > 0}
                if day.isoformat() in dates:
                    print(day, "confirmed by", key)
                    return True
                if dates:
                    valid += 1
            except Exception as error:
                print(key, attempt + 1, repr(error))
        if valid == 2:
            print(day, "neither index has a daily close")
            return False
        if attempt < 2:
            time.sleep(2 ** (attempt + 1))
    raise SystemExit("Cannot verify A-share trading day")


if __name__ == "__main__":
    if sys.argv[1:] == ["--check-day"]:
        scheduled = os.environ.get("GITHUB_EVENT_NAME") == "schedule"
        run = not scheduled or trading_day(end)
        print(now.isoformat(), "target", end, "refresh" if run else "skip")
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"as_of={now.isoformat()}", file=output)
            print(f"target={end}", file=output)
            print(f"refresh={str(run).lower()}", file=output)
        sys.exit(0)

    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        result = dict(zip(assets, pool.map(fetch, assets)))
    failed = [k for k, data in result.items() if data is None]
    if failed or len(result) != 55:
        raise SystemExit(f"Invalid batch: {failed}")
    Path("quotes.json").write_text(json.dumps(dict(end=end.isoformat(), assets=result)))

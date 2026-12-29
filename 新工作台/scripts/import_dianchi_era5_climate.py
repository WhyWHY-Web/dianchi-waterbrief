"""Import 2015-2025 real daily precipitation and temperature for Dianchi (24.88N, 102.70E)
from the public Open-Meteo Historical Weather Archive (ERA5-Land).
"""
from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data" / "dianchi-era5"
SOURCE_URL = (
    "https://archive-api.open-meteo.com/v1/archive"
    "?latitude=24.88&longitude=102.70"
    "&start_date=2015-01-01&end_date=2025-12-31"
    "&daily=precipitation_sum,temperature_2m_mean"
    "&timezone=Asia%2FShanghai&models=era5_seamless"
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> None:
    resp = requests.get(SOURCE_URL, timeout=60)
    resp.raise_for_status()
    payload = resp.json()
    daily = payload["daily"]
    dates = daily["time"]
    precip = daily["precipitation_sum"]
    temp = daily["temperature_2m_mean"]
    if not (len(dates) == len(precip) == len(temp) and len(dates) >= 4000):
        raise ValueError(f"Unexpected daily series length: {len(dates)}")

    by_year: dict[int, dict[str, list[float]]] = defaultdict(lambda: {"p": [], "t": [], "n": [0]})
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["date", "precipitation_sum_mm", "temperature_2m_mean_c"])
    for d, p, t in zip(dates, precip, temp):
        y = int(d[:4])
        by_year[y]["n"][0] += 1
        if p is not None:
            by_year[y]["p"].append(float(p))
        if t is not None:
            by_year[y]["t"].append(float(t))
        writer.writerow([d, "" if p is None else f"{float(p):.2f}", "" if t is None else f"{float(t):.2f}"])

    csv_gz = gzip.compress(buf.getvalue().encode("utf-8"), compresslevel=9, mtime=0)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    csv_path = OUT_DIR / "daily-climate.csv.gz"
    csv_path.write_bytes(csv_gz)

    retrieved_at = datetime.now(timezone.utc).isoformat()
    years = []
    for y in range(2015, 2026):
        bucket = by_year[y]
        p_vals = bucket["p"]
        t_vals = bucket["t"]
        total_days = bucket["n"][0]
        years.append({
            "year": y,
            "precipitationMm": round(sum(p_vals), 1) if len(p_vals) == total_days and total_days >= 365 else None,
            "tempMeanC": round(sum(t_vals) / len(t_vals), 2) if len(t_vals) == total_days and total_days >= 365 else None,
            "validPrecipDays": len(p_vals),
            "validTempDays": len(t_vals),
            "totalDays": total_days,
        })

    annual_doc = {
        "id": "dianchi-era5",
        "label": "Open-Meteo ERA5-Land/ERA5 滇池格点气象再分析（24.88°N, 102.70°E）",
        "source": "Open-Meteo Historical Weather Archive · ECMWF ERA5-Seamless",
        "model": "era5_seamless",
        "latitude": payload.get("latitude", 24.88),
        "longitude": payload.get("longitude", 102.70),
        "elevationM": payload.get("elevation"),
        "timezone": payload.get("timezone", "Asia/Shanghai"),
        "sourceUrl": SOURCE_URL,
        "retrievedAt": retrieved_at,
        "startDate": dates[0],
        "endDate": dates[-1],
        "note": "ERA5-Seamless（约 9–25 km 网格再分析，用于陆面/湖面连续降水与气温）与 NOAA GHCN 昆明地面站（CHM00056778）口径不同，分系列展示，不直接混算。",
        "years": years,
    }
    annual_bytes = (json.dumps(annual_doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    (OUT_DIR / "annual-climate.json").write_bytes(annual_bytes)

    manifest = {
        "id": "dianchi-era5",
        "source": annual_doc["source"],
        "sourceUrl": SOURCE_URL,
        "retrievedAt": retrieved_at,
        "startYear": 2015,
        "endYear": 2025,
        "rows": len(dates),
        "file": "daily-climate.csv.gz",
        "sha256": sha256_bytes(csv_gz),
        "bytes": len(csv_gz),
        "annualFile": "annual-climate.json",
        "annualSha256": sha256_bytes(annual_bytes),
        "annualBytes": len(annual_bytes),
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"rows": len(dates), "years": len(years), "2015_2025_precip": [r["precipitationMm"] for r in years]}, ensure_ascii=False))


if __name__ == "__main__":
    main()

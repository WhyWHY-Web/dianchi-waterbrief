"""Read bounded Sentinel-2/WorldCover COG windows into an external cache.
python scripts/prepare_dianchi_patrol.py --cache D:/dianchi-cache --fetch
Omit --fetch for offline replay. Cache paths must not be in the checkout.
Requires Python 3.11+, numpy, requests, rasterio and shapely 2.
"""
import argparse
import hashlib
import json
import re
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
import requests
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[1]
STAC = "https://earth-search.aws.element84.com/v1/search"
COLLECTION = "sentinel-2-c1-l2a"
BASE = "https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/"
WATER = ("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
         "ESA_WorldCover_10m_2021_v200_N24E102_Map.tif")
BANDS = {"red": "B04", "nir": "B08", "swir16": "B11", "scl": "SCL", "green": "B03"}
CRS = 32648
EXT = (261500, 2759500, 271500, 2769000)
EAST_BANK = (271800, 2739000, 281800, 2759000)
LOCAL = threading.local()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data)
    Path(f.name).replace(path)


def fetch_bytes(url, offset=None, size=None, etag=None):
    if not hasattr(LOCAL, "session"):
        LOCAL.session = requests.Session()
    headers = {"Accept-Encoding": "identity"}
    if offset is not None:
        headers["Range"] = f"bytes={offset}-{offset+size-1}"
    if etag:
        headers["If-Match"] = etag
    for retry in range(4):
        try:
            with LOCAL.session.get(url, headers=headers, timeout=(10, 35), stream=True, allow_redirects=False) as r:
                r.raise_for_status()
                tag = r.headers.get("ETag")
                if offset is not None:
                    expected = f"bytes {offset}-{offset+size-1}/"
                    if (r.status_code != 206 or not r.headers.get("Content-Range", "").startswith(expected)
                            or not tag or (etag and tag != etag) or int(r.headers["Content-Length"]) != size):
                        raise ValueError("Invalid COG byte range or version")
                elif r.status_code != 200:
                    raise ValueError("Unexpected STAC response")
                data = r.content
                if size is not None and len(data) != size:
                    raise ValueError("Short read")
                return data, tag
        except requests.RequestException:
            if retry == 3:
                raise
            time.sleep(2 ** retry)


def query_url(year):
    params = dict(collections=COLLECTION, bbox="102.62,24.93,102.75,25.04",
                  datetime=f"{year}-01-01T00:00:00Z/{year}-12-31T23:59:59Z", limit=500)
    # Keep the original field projection for the 2025 pilot catalog.
    if year == 2025:
        params["fields"] = "id,geometry,properties.datetime,properties.eo:cloud_cover,properties.s2:mgrs_tile,properties.proj:epsg"
    return requests.Request("GET", STAC, params=params).prepare().url


def catalog(cache, year, fetch):
    path = cache / f"stac-{year}.json"
    receipt = path.with_suffix(".receipt")
    url = query_url(year)
    try:
        data = path.read_bytes()
        stamp = json.loads(receipt.read_bytes())
        if stamp != {"url": url, "sha256": digest(data)}:
            raise ValueError("Changed STAC catalog or query")
        return select_months(data, year)
    except (OSError, ValueError, TypeError, KeyError):
        if not fetch:
            raise
    payload, _ = fetch_bytes(url)
    result = select_months(payload, year)
    save(path, payload)
    save(receipt, json.dumps(dict(url=url, sha256=digest(payload))).encode())
    return result


def select_months(payload, year):
    data = json.loads(payload)
    if len(data["features"]) != data["numberMatched"]:
        raise ValueError(f"Incomplete catalog for {year}")
    footprint = box(*transform_bounds(CRS, 4326, *EXT))
    selected = {}
    for item in data["features"]:
        props = item["properties"]
        day = props["datetime"][:10]
        if item["collection"] != COLLECTION or int(day[:4]) != year:
            raise ValueError("Unexpected collection or year")
        if not re.fullmatch(r"S2[ABC]_T48RTN_\d{8}T\d{6}_L2A", item["id"]):
            continue
        if props["proj:epsg"] != CRS or not shape(item["geometry"]).covers(footprint):
            continue
        selected.setdefault(day[:7], []).append(item)
    return {month: sorted(items, key=lambda f: (f["properties"]["eo:cloud_cover"], f["id"]))
            for month, items in sorted(selected.items())}


def read_cog(url, bounds, epsg, asset=None):
    head, tag = fetch_bytes(url, 0, 65536)
    if head[:4] != b"II*\x00":
        raise ValueError("Expected little-endian TIFF")
    with rasterio.io.MemoryFile(head) as buf, buf.open(driver="GTiff") as src:
        if src.count != 1 or src.crs.to_epsg() != epsg or src.dtypes[0] not in ("uint8", "uint16"):
            raise ValueError("Unexpected band or CRS")
        if asset and (list(src.transform)[:6] != asset["proj:transform"][:6] or list(src.shape) != asset["proj:shape"]):
            raise ValueError("STAC and COG georeferencing differ")
        win = from_bounds(*bounds, src.transform).round_offsets().round_lengths()
        if win.col_off < 0 or win.row_off < 0 or win.col_off+win.width > src.width or win.row_off+win.height > src.height:
            raise ValueError("Window outside raster")
        by, bx = src.block_shapes[0]
        ranges = []
        for y in range(int(win.row_off // by), int((win.row_off+win.height-1) // by)+1):
            for x in range(int(win.col_off // bx), int((win.col_off+win.width-1) // bx)+1):
                offset, size = (int(src.get_tag_item(f"BLOCK_{k}_{x}_{y}", "TIFF", bidx=1)) for k in ("OFFSET", "SIZE"))
                if not (65536 <= offset < 500_000_000 and 0 < size < 5_000_000):
                    raise ValueError("Invalid TIFF block")
                ranges.append((offset, size))
        transform = list(src.window_transform(win))[:6]
    blocks = []
    with tempfile.TemporaryDirectory() as tmp:
        file = Path(tmp) / "window.tif"
        with file.open("wb") as dst:
            dst.write(head)
            for offset, size in ranges:
                chunk, _ = fetch_bytes(url, offset, size, tag)
                dst.seek(offset)
                dst.write(chunk)
                blocks.append([offset, size, digest(chunk)])
        with rasterio.open(file, driver="GTiff") as src:
            arr = src.read(1, window=win)
    return arr, dict(etag=tag, blocks=blocks, headerSHA256=digest(head), transform=transform)


def band(cache, item, key, fetch, extent=EXT):
    prefix = "" if extent == EXT else "east-"
    if item is None:
        name, url, epsg, asset = prefix+"worldcover", WATER, 4326, None
        bounds = transform_bounds(CRS, 4326, *extent)
        bounds = [v + (-.001 if i < 2 else .001) for i, v in enumerate(bounds)]
    else:
        scene = item["id"]
        date = item["properties"]["datetime"]
        if not re.fullmatch(r"S2[ABC]_T48RTN_\d{8}T\d{6}_L2A", scene):
            raise ValueError("Unknown scene")
        name = f"{prefix}{scene}-{key}"
        url = f"{BASE}{COLLECTION}/48/R/TN/{int(date[:4])}/{int(date[5:7])}/{scene}/{BANDS[key]}.tif"
        asset = item["assets"][key]
        if asset["href"] != url:
            raise ValueError("Unexpected STAC asset")
        epsg, bounds = CRS, extent
    file, meta = cache / (name+".npy"), cache / (name+".json")
    try:
        record = json.loads(meta.read_bytes())
        if (record["url"] == url and record["bounds"] == list(bounds) and record["epsg"] == epsg
                and record.get("asset") == asset and record["sha256"] == digest(file.read_bytes())):
            arr = np.load(file, allow_pickle=False)
            validate_band(arr, record, key, asset, extent)
            return arr, record
    except (OSError, ValueError, TypeError, KeyError, EOFError):
        if not fetch:
            raise
    if not fetch:
        raise FileNotFoundError(f"Missing or invalid cached band {name}")
    arr, record = read_cog(url, bounds, epsg, asset)
    validate_band(arr, record, key, asset, extent)
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
        np.save(tmp, arr, allow_pickle=False)
    Path(tmp.name).replace(file)
    record.update(url=url, bounds=bounds, epsg=epsg, asset=asset, sha256=digest(file.read_bytes()))
    save(meta, json.dumps(record, sort_keys=True).encode())
    print("cached", name, flush=True)
    return arr, record


def validate_band(arr, record, key, asset, extent):
    if asset:
        step = 10 if key in ("red", "green", "nir") else 20
        w, s, e, n = extent
        if record["transform"] != [step, 0, w, 0, -step, n] or arr.shape != ((n-s)//step, (e-w)//step):
            raise ValueError("Unexpected grid")
        if key == "scl" and arr.max() > 11:
            raise ValueError("Invalid SCL class")
    elif arr.ndim != 2 or arr.dtype != np.uint8 or not np.any(arr == 80):
        raise ValueError("Invalid water mask")


def check_cache(path):
    path = path.resolve()
    if path.is_relative_to(ROOT.parent) or ROOT.parent.is_relative_to(path):
        raise ValueError("Use a dedicated cache outside this checkout")
    path.mkdir(parents=True, exist_ok=True)
    return path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--east-bank", action="store_true")
    parser.add_argument("--years", type=int, nargs="+", default=[2023, 2024, 2025], choices=range(2015, 2026))
    parser.add_argument("--bands", nargs="+", default=["scl", "red", "nir", "swir16"], choices=BANDS)
    options = parser.parse_args()
    folder = check_cache(options.cache)
    bounds = EAST_BANK if options.east_bank else EXT
    jobs = [(None, "water")]
    for y in options.years:
        scenes = catalog(folder, y, options.fetch)
        missing = [m for m in range(1, 13) if f"{y}-{m:02}" not in scenes]
        print(y, len(scenes), "months, no full footprint:", missing, flush=True)
        jobs.extend((items[0], key) for items in scenes.values() for key in options.bands)
    with ThreadPoolExecutor(max_workers=5) as pool:
        futures = [pool.submit(band, folder, item, key, options.fetch, bounds) for item, key in jobs]
        for job, future in zip(jobs, futures):
            try:
                future.result()
            except Exception as exc:
                print(job[0]["id"] if job[0] else WATER, job[1], str(exc), flush=True)
    if any(f.exception() for f in futures):
        raise SystemExit("Incomplete inputs, retry with --fetch")
    print("verified windows", len(jobs))

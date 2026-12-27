"""Fetch the small original Terrarium windows for the Dianchi sample, outside the checkout."""
import argparse
import math
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import transform_bounds

from prepare_dianchi_patrol import CRS, EXT, check_cache, digest, fetch_bytes, save

TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def tile(lon, lat, z):
    n = 2 ** z
    return int((lon+180)/360*n), int((1-math.asinh(math.tan(math.radians(lat)))/math.pi)*n/2)


def elevation(cache, fetch, extent=EXT):
    zoom = 12
    west, south, east, north = transform_bounds(CRS, 4326, *extent)
    x0, y0 = tile(west-.002, north+.002, zoom)
    x1, y1 = tile(east+.002, south-.002, zoom)
    rgb = np.zeros(((y1-y0+1)*256, (x1-x0+1)*256, 3), dtype=float)
    sources = []
    for x in range(x0, x1+1):
        for y in range(y0, y1+1):
            url = TERRARIUM.format(z=zoom, x=x, y=y)
            path = cache / f"terrarium-{zoom}-{x}-{y}.png"
            if not path.exists() and fetch:
                raw, _ = fetch_bytes(url)
                Image.open(BytesIO(raw), formats=["PNG"]).verify()
                save(path, raw)
            raw = path.read_bytes()
            im = Image.open(BytesIO(raw), formats=["PNG"])
            if im.size != (256, 256) or im.mode not in ("RGB", "RGBA"):
                raise ValueError("Invalid Terrarium image")
            i, j = (y-y0)*256, (x-x0)*256
            rgb[i:i+256, j:j+256] = np.asarray(im.convert("RGB"))
            sources.append(dict(url=url, sha256=digest(raw)))
    m = math.pi * 6378137
    step = m*2 / (2 ** zoom)
    transform = from_bounds(x0*step-m, m-(y1+1)*step, (x1+1)*step-m, m-y0*step, rgb.shape[1], rgb.shape[0])
    dem = rgb[:, :, 0]*256 + rgb[:, :, 1] + rgb[:, :, 2]/256 - 32768
    return dem, transform, sources


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cache", type=Path, required=True)
    cli.add_argument("--fetch", action="store_true")
    args = cli.parse_args()
    dem, _, sources = elevation(check_cache(args.cache), args.fetch)
    print("Terrarium", len(sources), "tiles", dem.shape, "range (m)", dem.min(), dem.max())

#!/usr/bin/env python3
"""Build seamless full-Dianchi + West Mountain offline imagery (z13 WebP) and DEM (z12 Terrarium PNG)."""

from __future__ import annotations

import concurrent.futures
import hashlib
import io
import json
import math
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "nearby" / "v1"
EOX_URL = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"
TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def tile_bounds(z: int, x0: int, y0: int, count_x: int, count_y: int) -> list[float]:
    n = 2**z

    def lon(tx: int) -> float:
        return tx / n * 360.0 - 180.0

    def lat(ty: int) -> float:
        return math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * ty / n))))

    return [lon(x0), lat(y0 + count_y), lon(x0 + count_x), lat(y0)]


def fetch_bytes(url: str) -> bytes:
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "DianchiObservatory/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.read()
        except Exception as exc:
            last_err = exc
            time.sleep(0.6 * (attempt + 1))
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build_mosaic(z: int, x0: int, y0: int, count_x: int, count_y: int, tmpl: str, mode: str, label: str) -> tuple[Image.Image, list[dict]]:
    canvas = Image.new(mode, (count_x * 256, count_y * 256))
    coords = [(dx, dy, x0 + dx, y0 + dy) for dx in range(count_x) for dy in range(count_y)]
    total = len(coords)
    sources: list[dict] = []

    def load_one(item: tuple[int, int, int, int]) -> tuple[int, int, str, bytes]:
        dx, dy, tx, ty = item
        url = tmpl.format(z=z, x=tx, y=ty)
        raw = fetch_bytes(url)
        return dx, dy, url, raw

    done = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        futures = [pool.submit(load_one, item) for item in coords]
        for fut in concurrent.futures.as_completed(futures):
            dx, dy, url, raw = fut.result()
            sources.append({"url": url, "sha256": sha256_bytes(raw), "bytes": len(raw)})
            tile = Image.open(io.BytesIO(raw)).convert(mode)
            canvas.paste(tile, (dx * 256, dy * 256))
            done += 1
            if done % 20 == 0 or done == total:
                print(f"[{label}] {done}/{total} tiles fetched", flush=True)
    return canvas, sources


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    img_z, img_x0, img_y0, img_nx, img_ny = 13, 6427, 3506, 10, 10
    dem_z, dem_x0, dem_y0, dem_nx, dem_ny = 12, 3213, 1753, 6, 6

    print(f"Downloading {img_nx}x{img_ny} EOxCloudless Sentinel-2 2024 tiles (z{img_z})...", flush=True)
    img_canvas, img_sources = build_mosaic(img_z, img_x0, img_y0, img_nx, img_ny, EOX_URL, "RGB", "imagery")
    img_path = OUT_DIR / "dianchi-lake-imagery.webp"
    img_canvas.save(img_path, format="WEBP", quality=84, method=6)
    img_bytes = img_path.read_bytes()

    print(f"Downloading {dem_nx}x{dem_ny} Mapzen Terrarium elevation tiles (z{dem_z})...", flush=True)
    dem_canvas, dem_sources = build_mosaic(dem_z, dem_x0, dem_y0, dem_nx, dem_ny, TERRARIUM_URL, "RGB", "dem")
    dem_path = OUT_DIR / "dianchi-lake-elevation.png"
    dem_canvas.save(dem_path, format="PNG", optimize=True)
    dem_bytes = dem_path.read_bytes()

    manifest = {
        "version": "dianchi-basin-v1",
        "preparedAt": datetime.now(timezone.utc).isoformat(),
        "crs": "EPSG:3857; bounds and camera in EPSG:4326",
        "imagery": {
            "file": img_path.name,
            "zoom": img_z,
            "x": img_x0,
            "y": img_y0,
            "count": img_nx,
            "countY": img_ny,
            "bounds": tile_bounds(img_z, img_x0, img_y0, img_nx, img_ny),
            "sha256": sha256_bytes(img_bytes),
            "bytes": len(img_bytes),
            "attribution": "EOxCloudless 2024 (Contains modified Copernicus Sentinel data)",
            "license": "CC BY-NC-SA 4.0",
            "sourcesCount": len(img_sources),
        },
        "elevation": {
            "file": dem_path.name,
            "zoom": dem_z,
            "x": dem_x0,
            "y": dem_y0,
            "count": dem_nx,
            "countY": dem_ny,
            "bounds": tile_bounds(dem_z, dem_x0, dem_y0, dem_nx, dem_ny),
            "sha256": sha256_bytes(dem_bytes),
            "bytes": len(dem_bytes),
            "attribution": "Mapzen Terrarium / SRTM",
            "sourcesCount": len(dem_sources),
        },
    }
    scene_path = OUT_DIR / "basin-scene.json"
    scene_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {img_path.name} ({len(img_bytes)/1024:.1f} KiB) & {dem_path.name} ({len(dem_bytes)/1024:.1f} KiB)", flush=True)
    print("Imagery bounds:", manifest["imagery"]["bounds"], flush=True)
    print("Elevation bounds:", manifest["elevation"]["bounds"], flush=True)


if __name__ == "__main__":
    main()

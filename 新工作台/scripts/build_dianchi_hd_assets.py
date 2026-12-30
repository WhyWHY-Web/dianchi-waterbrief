from __future__ import annotations

import hashlib
import io
import json
import math
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / 'public' / 'nearby' / 'v1'
BASIN_SCENE_PATH = OUT_DIR / 'basin-scene.json'

OVERPASS_URLS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
]

HEIGHT_DEFAULTS = {
    'apartments': 24.0,
    'residential': 24.0,
    'hotel': 22.0,
    'commercial': 22.0,
    'office': 22.0,
    'school': 14.0,
    'university': 16.0,
    'hospital': 14.0,
    'public': 14.0,
    'civic': 14.0,
    'industrial': 10.0,
    'warehouse': 10.0,
    'greenhouse': 4.5,
}

PATCHES = [
    {'id': 'xishan-hd', 'file': 'xishan-hd.webp', 'lat': 24.9565, 'lon': 102.6345, 'zoom': 16, 'count': 6},
    {'id': 'haigeng-hd', 'file': 'haigeng-hd.webp', 'lat': 24.9665, 'lon': 102.6680, 'zoom': 16, 'count': 6},
    {'id': 'caohai-hd', 'file': 'caohai-hd.webp', 'lat': 24.9885, 'lon': 102.6520, 'zoom': 16, 'count': 6},
]


def parse_height(tags: dict[str, str]) -> float:
    raw_h = tags.get('height') or tags.get('building:height')
    if raw_h:
        cleaned = raw_h.lower().replace('m', '').strip()
        try:
            v = float(cleaned)
            if 2.0 <= v <= 260.0:
                return round(v, 1)
        except ValueError:
            pass
    raw_lvl = tags.get('building:levels')
    if raw_lvl:
        try:
            v = float(raw_lvl.strip())
            if 1.0 <= v <= 80.0:
                return round(v * 3.2, 1)
        except ValueError:
            pass
    btype = (tags.get('building') or '').lower()
    return HEIGHT_DEFAULTS.get(btype, 9.0)


def query_overpass(bbox: tuple[float, float, float, float]) -> list[dict]:
    s, w, n, e = bbox
    q = f'[out:json][timeout:45];way["building"]({s},{w},{n},{e});out body geom;'
    body = ('data=' + urllib.parse.quote(q)).encode('utf-8')
    last_err: Exception | None = None
    for endpoint in OVERPASS_URLS:
        try:
            req = urllib.request.Request(
                endpoint,
                data=body,
                headers={
                    'Accept': 'application/json',
                    'User-Agent': 'dianchi-waterbrief/1.2.0',
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            return data.get('elements', [])
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f'Overpass failed for {bbox}: {last_err}')


def build_buildings() -> dict:
    corridors = [
        (24.940, 102.615, 25.015, 102.715),  # North / Caohai / Haigeng / Xishan
        (24.800, 102.745, 24.915, 102.790),  # Dounan / Laoyuhe east shore
    ]
    seen_ids: set[int] = set()
    features: list[dict] = []
    for box in corridors:
        elements = query_overpass(box)
        for el in elements:
            eid = el.get('id')
            if eid in seen_ids:
                continue
            geom = el.get('geometry') or []
            if len(geom) < 3:
                continue
            ring = [[round(pt['lon'], 5), round(pt['lat'], 5)] for pt in geom]
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            if len(ring) < 4:
                continue
            # Drop ultra-tiny sheds if needed only after checking total count; keep clean simplify on redundant midpoints
            seen_ids.add(eid)
            h = parse_height(el.get('tags') or {})
            features.append({
                'type': 'Feature',
                'geometry': {'type': 'Polygon', 'coordinates': [ring]},
                'properties': {'h': h},
            })

    def serialize(feats: list[dict]) -> bytes:
        fc = {'type': 'FeatureCollection', 'features': feats}
        return json.dumps(fc, separators=(',', ':'), ensure_ascii=False).encode('utf-8')

    raw_bytes = serialize(features)
    if len(raw_bytes) > 780 * 1024:
        # Thin coordinates by keeping every point outside tolerance or sorting largest footprints first
        def approx_area(ring: list[list[float]]) -> float:
            xs = [p[0] for p in ring]
            ys = [p[1] for p in ring]
            return (max(xs) - min(xs)) * (max(ys) - min(ys))

        features.sort(key=lambda f: approx_area(f['geometry']['coordinates'][0]), reverse=True)
        while len(raw_bytes) > 750 * 1024 and len(features) > 1000:
            features = features[: int(len(features) * 0.85)]
            raw_bytes = serialize(features)

    out_path = OUT_DIR / 'dianchi-buildings.json'
    out_path.write_bytes(raw_bytes)
    sha = hashlib.sha256(raw_bytes).hexdigest()
    print(f'OSM buildings: {len(features)} features, {len(raw_bytes)} bytes, sha256={sha[:12]}')
    return {
        'file': 'dianchi-buildings.json',
        'sha256': sha,
        'bytes': len(raw_bytes),
        'count': len(features),
        'attribution': 'OpenStreetMap contributors (ODbL)',
    }


def lat_lon_to_tile(lat: float, lon: float, z: int) -> tuple[int, int]:
    n = 2 ** z
    tx = int((lon + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat)
    ty = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return tx, ty


def tile_to_lon_lat(tx: float, ty: float, z: int) -> tuple[float, float]:
    n = 2 ** z
    lon = tx / n * 360.0 - 180.0
    lat_rad = math.atan(math.sinh(math.pi * (1.0 - 2.0 * ty / n)))
    lat = math.degrees(lat_rad)
    return lon, lat


def fetch_esri_tile(z: int, x: int, y: int) -> Image.Image:
    url = f'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
    req = urllib.request.Request(url, headers={'User-Agent': 'dianchi-waterbrief/1.2.0'})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return Image.open(io.BytesIO(resp.read())).convert('RGB')


def build_patch(spec: dict) -> dict:
    z = spec['zoom']
    count = spec['count']
    cx, cy = lat_lon_to_tile(spec['lat'], spec['lon'], z)
    x0 = cx - count // 2
    y0 = cy - count // 2
    coords = [(dx, dy, x0 + dx, y0 + dy) for dy in range(count) for dx in range(count)]

    mosaic = Image.new('RGB', (count * 256, count * 256))
    with ThreadPoolExecutor(max_workers=8) as pool:
        tiles = list(pool.map(lambda c: (c[0], c[1], fetch_esri_tile(z, c[2], c[3])), coords))
    for dx, dy, im in tiles:
        mosaic.paste(im, (dx * 256, dy * 256))

    west, north = tile_to_lon_lat(x0, y0, z)
    east, south = tile_to_lon_lat(x0 + count, y0 + count, z)

    out_path = OUT_DIR / spec['file']
    quality = 82
    buf = io.BytesIO()
    mosaic.save(buf, format='WEBP', quality=quality, method=6)
    while buf.tell() > 680 * 1024 and quality > 64:
        quality -= 6
        buf = io.BytesIO()
        mosaic.save(buf, format='WEBP', quality=quality, method=6)

    raw_bytes = buf.getvalue()
    out_path.write_bytes(raw_bytes)
    sha = hashlib.sha256(raw_bytes).hexdigest()
    print(f"{spec['file']}: {mosaic.size[0]}x{mosaic.size[1]}, q={quality}, {len(raw_bytes)} bytes, sha256={sha[:12]}")
    return {
        'id': spec['id'],
        'file': spec['file'],
        'zoom': z,
        'x': x0,
        'y': y0,
        'count': count,
        'bounds': [west, south, east, north],
        'sha256': sha,
        'bytes': len(raw_bytes),
        'attribution': 'Esri World_Imagery z16 offline detail patch',
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    buildings_meta = build_buildings()
    closeups_meta = [build_patch(spec) for spec in PATCHES]
    total_bytes = buildings_meta['bytes'] + sum(c['bytes'] for c in closeups_meta)
    assert total_bytes <= 3 * 1024 * 1024, f'Offline HD asset budget exceeded: {total_bytes} bytes'

    scene = json.loads(BASIN_SCENE_PATH.read_text(encoding='utf-8'))
    scene['buildings'] = buildings_meta
    scene['closeups'] = closeups_meta
    BASIN_SCENE_PATH.write_text(json.dumps(scene, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'Updated basin-scene.json cleanly (total new offline assets: {total_bytes / 1024:.1f} KiB)')


if __name__ == '__main__':
    main()

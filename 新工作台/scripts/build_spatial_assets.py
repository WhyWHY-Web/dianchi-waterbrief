"""Offline spatial asset pipeline for Batch D & E.

Reads the 9 authoritative 20 m Float32 GeoTIFFs (FAI/NDVI/MNDWI across 3 AOIs),
the pinned 10 m TCI scene dump (tci-20251231.json), and the ESA WorldCover 2021
reference water polygons (water-reference-2021.geojson), producing verified
on-demand static runtime assets with SHA-256 checksums:
  - public/nearby/v1/water-reference-2021.json (+ basin-scene.json registration)
  - public/remote-sensing/<artifactId>/{fai,ndvi,mndwi}-f32.bin
  - public/remote-sensing/<artifactId>/aoi-mask.bin
  - public/remote-sensing/<artifactId>/tci-20251231.png
  - public/remote-sensing/<artifactId>/raster-meta.json
  - updated SHA-256 entries in public/remote-sensing/manifest.json
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.warp import transform as warp_transform
from rasterio.warp import transform_geom

_proj_data = Path(rasterio.__file__).resolve().parent / "proj_data"
if _proj_data.is_dir():
    os.environ["PROJ_DATA"] = str(_proj_data)
    os.environ["PROJ_LIB"] = str(_proj_data)

ROOT = Path(__file__).resolve().parent.parent
KIT_SPATIAL = Path(r"D:\金沙江研究\output\pdf\滇池核查台_Antigravity改版交接_20261231\空间样例")
NEARBY_ROOT = ROOT / "public" / "nearby" / "v1"
REMOTE_ROOT = ROOT / "public" / "remote-sensing"

SITE_BY_AREA = {
    "草海": "caohai",
    "海埂北岸": "haigeng",
    "捞鱼河口": "laoyuhe",
}


def sha256_bytes(data: bytes) -> dict[str, str | int]:
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def build_water_reference() -> None:
    src = KIT_SPATIAL / "water-reference-2021.geojson"
    data = json.loads(src.read_text(encoding="utf-8"))
    dst = NEARBY_ROOT / "water-reference-2021.json"
    encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    dst.write_bytes(encoded)
    meta = sha256_bytes(encoded)

    scene_path = NEARBY_ROOT / "basin-scene.json"
    scene = json.loads(scene_path.read_text(encoding="utf-8"))
    scene["waterReference"] = {
        "file": "water-reference-2021.json",
        "sha256": meta["sha256"],
        "bytes": meta["bytes"],
        "referenceYear": 2021,
        "attribution": "ESA WorldCover 2021 v200 (class 80, simplified context only)",
        "license": "CC BY 4.0",
        "note": "仅作制图参考定位，不充当当前水位或法定岸线",
    }
    scene_path.write_text(json.dumps(scene, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[water] {dst.name}: {meta['bytes']} B, sha256={str(meta['sha256'])[:12]}...")


def fit_grid_to_eox(
    grid_transform: list[float],
    width: int,
    height: int,
    eox_bounds: list[float],
    eox_w: int,
    eox_h: int,
) -> tuple[list[float], float]:
    cols, rows = np.meshgrid(np.arange(width + 1, dtype="float64"), np.arange(height + 1, dtype="float64"))
    col_flat = cols.ravel()
    row_flat = rows.ravel()
    a, b, ox, d, e, oy = grid_transform
    xs_utm = ox + a * col_flat + b * row_flat
    ys_utm = oy + d * col_flat + e * row_flat

    mx, my = warp_transform("EPSG:32648", "EPSG:3857", xs_utm.tolist(), ys_utm.tolist())
    bw, bs, be, bn = eox_bounds
    corner_mx, corner_my = warp_transform("EPSG:4326", "EPSG:3857", [bw, be], [bs, bn])
    min_mx, max_mx = corner_mx[0], corner_mx[1]
    min_my, max_my = corner_my[0], corner_my[1]

    px_x = (np.asarray(mx) - min_mx) / (max_mx - min_mx) * eox_w
    px_y = (max_my - np.asarray(my)) / (max_my - min_my) * eox_h

    design = np.column_stack([col_flat, row_flat, np.ones_like(col_flat)])
    coef_x, *_ = np.linalg.lstsq(design, px_x, rcond=None)
    coef_y, *_ = np.linalg.lstsq(design, px_y, rcond=None)

    pred_x = design @ coef_x
    pred_y = design @ coef_y
    err_eox_px = np.hypot(pred_x - px_x, pred_y - px_y)
    # 1 grid pixel (~20 m) corresponds to scale hypot(coef_x[0], coef_y[0]) EOX pixels
    eox_per_grid = float(np.hypot(coef_x[0], coef_y[0]))
    max_err_20m = float(np.max(err_eox_px) / max(eox_per_grid, 1e-6))

    # [a, b, c, d, tx, ty] such that eoxX = a*col + b*row + tx, eoxY = c*col + d*row + ty
    matrix = [
        float(coef_x[0]),
        float(coef_x[1]),
        float(coef_y[0]),
        float(coef_y[1]),
        float(coef_x[2]),
        float(coef_y[2]),
    ]
    return matrix, max_err_20m


def verify_and_build_bins_only() -> None:
    manifest_path = REMOTE_ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    for area in manifest["areas"]:
        area_name = area["name"]
        res = area["result"]
        art_id = res["artifactId"]
        folder = REMOTE_ROOT / art_id

        bbox = area["bbox"]
        polygon = {
            "type": "Polygon",
            "coordinates": [[[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]],
        }
        with rasterio.open(folder / "fai.tif") as src:
            width, height = src.width, src.height
            crs_str = str(src.crs)
            transform = src.transform
            inside = geometry_mask([transform_geom("EPSG:4326", src.crs, polygon)], (height, width), transform, invert=True)

        aoi_mask_u8 = inside.astype("uint8")
        aoi_bytes = aoi_mask_u8.tobytes(order="C")
        (folder / "aoi-mask.bin").write_bytes(aoi_bytes)
        actual_aoi = int(aoi_mask_u8.sum())
        expected_aoi = int(res["statistics"]["aoiPixels"])
        if actual_aoi != expected_aoi:
            raise AssertionError(f"{area_name} aoiPixels mismatch: {actual_aoi} != {expected_aoi}")
        aoi_sha = sha256_bytes(aoi_bytes)
        if res["files"].get("aoi-mask.bin") and aoi_sha != res["files"]["aoi-mask.bin"]:
            raise AssertionError(f"{area_name} aoi-mask.bin sha mismatch: {aoi_sha} != {res['files']['aoi-mask.bin']}")

        for idx in ("FAI", "NDVI", "MNDWI"):
            tif_name = f"{idx.lower()}.tif"
            bin_name = f"{idx.lower()}-f32.bin"
            with rasterio.open(folder / tif_name) as ds:
                if ds.width != width or ds.height != height or str(ds.crs) != crs_str:
                    raise AssertionError(f"{area_name} {idx} grid mismatch")
                arr = ds.read(1).astype("<f4")
            raw_f32 = arr.tobytes(order="C")
            (folder / bin_name).write_bytes(raw_f32)

            valid = int(((arr != -9999.0) & np.isfinite(arr) & inside).sum())
            expected_valid = int(res["layers"][idx]["statistics"]["validPixels"])
            if valid != expected_valid:
                raise AssertionError(f"{area_name} {idx} validPixels mismatch: {valid} != {expected_valid}")
            bin_sha = sha256_bytes(raw_f32)
            if res["files"].get(bin_name) and bin_sha != res["files"][bin_name]:
                raise AssertionError(f"{area_name} {bin_name} sha mismatch: {bin_sha} != {res['files'][bin_name]}")

        print(f"[bins-only] {area_name} ({art_id}): 4 .bin verified & written")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline spatial assets for dianchi-waterbrief")
    parser.add_argument("--bins-only", action="store_true", help="Regenerate and verify *.bin from tracked GeoTIFFs without external kit files")
    args = parser.parse_args()
    if args.bins_only:
        verify_and_build_bins_only()
        return

    build_water_reference()

    nearby_manifest = json.loads((NEARBY_ROOT / "manifest.json").read_text(encoding="utf-8"))
    nearby_by_id = {p["id"]: p for p in nearby_manifest["packages"]}

    tci_entries = json.loads((KIT_SPATIAL / "tci-20251231.json").read_text(encoding="utf-8"))
    tci_by_area = {entry["metadata"]["area"]: entry for entry in tci_entries}

    manifest_path = REMOTE_ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    for area in manifest["areas"]:
        area_name = area["name"]
        site_id = SITE_BY_AREA[area_name]
        nearby_pkg = nearby_by_id[site_id]
        res = area["result"]
        art_id = res["artifactId"]
        folder = REMOTE_ROOT / art_id

        # 1. TCI lossless 10 m PNG
        tci_entry = tci_by_area[area_name]
        tci_meta = tci_entry["metadata"]
        raw_planar = base64.b64decode(tci_entry["bands"])
        actual_planar_sha = hashlib.sha256(raw_planar).hexdigest()
        expected_planar_sha = tci_meta["sha256_planar_uint8"]
        if actual_planar_sha != expected_planar_sha:
            raise AssertionError(f"{area_name} TCI sha mismatch: {actual_planar_sha} != {expected_planar_sha}")
        w_tci, h_tci = int(tci_entry["w"]), int(tci_entry["h"])
        arr_rgb = np.frombuffer(raw_planar, dtype="uint8").reshape((3, h_tci, w_tci)).transpose((1, 2, 0))
        tci_png_path = folder / "tci-20251231.png"
        Image.fromarray(arr_rgb, mode="RGB").save(tci_png_path, compress_level=6)
        res["files"]["tci-20251231.png"] = sha256_bytes(tci_png_path.read_bytes())

        # 2. Primary GeoTIFF transform + AOI inside mask
        bbox = area["bbox"]
        polygon = {
            "type": "Polygon",
            "coordinates": [[[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]],
        }
        with rasterio.open(folder / "fai.tif") as src:
            width, height = src.width, src.height
            crs_str = str(src.crs)
            transform = src.transform
            grid_transform = [float(transform.a), float(transform.b), float(transform.c), float(transform.d), float(transform.e), float(transform.f)]
            inside = geometry_mask([transform_geom("EPSG:4326", src.crs, polygon)], (height, width), transform, invert=True)

        aoi_mask_u8 = inside.astype("uint8")
        aoi_mask_path = folder / "aoi-mask.bin"
        aoi_bytes = aoi_mask_u8.tobytes(order="C")
        aoi_mask_path.write_bytes(aoi_bytes)
        res["files"]["aoi-mask.bin"] = sha256_bytes(aoi_bytes)

        expected_aoi = int(res["statistics"]["aoiPixels"])
        actual_aoi = int(aoi_mask_u8.sum())
        if actual_aoi != expected_aoi:
            raise AssertionError(f"{area_name} aoiPixels mismatch: {actual_aoi} != {expected_aoi}")

        # 3. Export Float32 raw rasters
        layer_meta = {}
        for idx in ("FAI", "NDVI", "MNDWI"):
            tif_name = f"{idx.lower()}.tif"
            bin_name = f"{idx.lower()}-f32.bin"
            with rasterio.open(folder / tif_name) as ds:
                if ds.width != width or ds.height != height or str(ds.crs) != crs_str:
                    raise AssertionError(f"{area_name} {idx} grid mismatch")
                arr = ds.read(1).astype("<f4")
            raw_f32 = arr.tobytes(order="C")
            (folder / bin_name).write_bytes(raw_f32)
            res["files"][bin_name] = sha256_bytes(raw_f32)

            valid = int(((arr != -9999.0) & np.isfinite(arr) & inside).sum())
            expected_valid = int(res["layers"][idx]["statistics"]["validPixels"])
            if valid != expected_valid:
                raise AssertionError(f"{area_name} {idx} validPixels mismatch: {valid} != {expected_valid}")

            layer_meta[idx] = {
                "index": idx,
                "binFile": bin_name,
                "tif": tif_name,
                "preview": f"{idx.lower()}-preview.png",
                "statistics": res["layers"][idx]["statistics"],
            }

        # 4. EOX 2024 reference affine fit
        eox_file = nearby_pkg["imagery"]["file"]
        with Image.open(NEARBY_ROOT / eox_file) as eox_img:
            eox_w, eox_h = eox_img.size
        grid_to_eox, max_err_20m = fit_grid_to_eox(
            grid_transform, width, height, nearby_pkg["imagery"]["bounds"], eox_w, eox_h
        )
        if max_err_20m > 0.02:
            raise AssertionError(f"{area_name} gridToEOX residual too large: {max_err_20m}")

        meta_doc = {
            "artifactId": art_id,
            "areaName": area_name,
            "siteId": site_id,
            "itemId": res["itemId"],
            "observedAt": res["observedAt"],
            "crs": crs_str,
            "nodata": -9999,
            "width": width,
            "height": height,
            "gridTransform": grid_transform,
            "aoiMask": {
                "file": "aoi-mask.bin",
                "aoiPixels": actual_aoi,
                "bytes": len(aoi_bytes),
            },
            "tci": {
                "file": "tci-20251231.png",
                "width": w_tci,
                "height": h_tci,
                "gsd": 10,
                "crs": tci_meta["crs"],
                "transform": tci_meta["transform"],
                "sha256_planar_uint8": expected_planar_sha,
            },
            "eoxReference": {
                "file": eox_file,
                "width": eox_w,
                "height": eox_h,
                "year": nearby_manifest.get("imageryYear", 2024),
                "gridToEOX": grid_to_eox,
                "maxErrIn20mPx": max_err_20m,
                "attribution": nearby_manifest.get("imageryAttribution", ""),
                "license": nearby_manifest.get("license", "CC BY-NC-SA 4.0"),
            },
            "layers": layer_meta,
        }
        meta_bytes = (json.dumps(meta_doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        (folder / "raster-meta.json").write_bytes(meta_bytes)
        res["files"]["raster-meta.json"] = sha256_bytes(meta_bytes)

        print(
            f"[area] {area_name} ({art_id}): valid={layer_meta['FAI']['statistics']['validPixels']}/{actual_aoi}, "
            f"tci={w_tci}x{h_tci}, eoxErr={max_err_20m:.6f} px"
        )

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("[done] Updated remote-sensing/manifest.json & raster assets.")


if __name__ == "__main__":
    main()

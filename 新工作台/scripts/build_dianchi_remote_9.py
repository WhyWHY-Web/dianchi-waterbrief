"""Populate all 3 Sentinel-2 indices (FAI, NDVI, MNDWI) = 9 offline 20 m GeoTIFFs & previews
for the 3 Dianchi AOIs (Caohai, Haigeng North, Laoyuhe Mouth) from the pinned authoritative scene
S2C_T48RTN_20251231T034151_L2A on Element 84 Earth Search.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds, from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject, transform_bounds, transform_geom

_proj_data = Path(rasterio.__file__).resolve().parent / "proj_data"
if _proj_data.is_dir():
    os.environ["PROJ_DATA"] = str(_proj_data)
    os.environ["PROJ_LIB"] = str(_proj_data)

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
from process_sentinel import INDEX_BANDS, METHOD, NODATA, asset, configure_tls_bundle, summarize_scene  # noqa: E402

REMOTE_ROOT = ROOT / "public" / "remote-sensing"
INDICES = ("FAI", "NDVI", "MNDWI")
RAMP = np.array([[143, 105, 81], [210, 178, 101], [168, 198, 107], [77, 169, 103], [28, 119, 83]], dtype="float32")


def render_preview(raster: np.ndarray, src_transform, src_crs, bbox: list[float], index: str, out_png: Path) -> None:
    preview = np.full((512, 512), NODATA, dtype="float32")
    reproject(
        raster,
        preview,
        src_transform=src_transform,
        src_crs=src_crs,
        src_nodata=NODATA,
        dst_transform=from_bounds(*bbox, 512, 512),
        dst_crs="EPSG:4326",
        dst_nodata=NODATA,
        resampling=Resampling.nearest,
    )
    positions = np.clip((preview + 0.05) / 0.1 if index == "FAI" else (preview + 1) / 2, 0, 1) * 4
    rgba = np.zeros((512, 512, 4), dtype="uint8")
    for channel in range(3):
        rgba[:, :, channel] = np.interp(positions, np.arange(5), RAMP[:, channel]).astype("uint8")
    rgba[:, :, 3] = np.where(preview != NODATA, 230, 0).astype("uint8")
    Image.fromarray(rgba).save(out_png)


def file_meta(path: Path) -> dict[str, str | int]:
    data = path.read_bytes()
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def read_aoi_bands(item: dict, bbox: list[float]):
    all_keys = ("green", "red", "nir", "swir16", "scl")
    assets = {k: asset(item, k) for k in all_keys}
    polygon = {
        "type": "Polygon",
        "coordinates": [[[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]]],
    }
    for attempt in range(1, 5):
        try:
            with rasterio.Env(
                GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
                CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
                GDAL_HTTP_TIMEOUT="60",
                GDAL_HTTP_MAX_RETRY="4",
                GDAL_HTTP_RETRY_DELAY="2",
            ):
                with rasterio.open(assets["scl"]["href"]) as source:
                    crs = source.crs
                w, s, e, n = transform_bounds("EPSG:4326", crs, *bbox, densify_pts=21)
                width, height = math.ceil((e - w) / 20), math.ceil((n - s) / 20)
                transform = from_origin(w, n, 20, 20)
                inside = geometry_mask([transform_geom("EPSG:4326", crs, polygon)], (height, width), transform, invert=True)
                arrays = {}
                for key in all_keys:
                    print(f"  reading {key} (attempt {attempt})...", flush=True)
                    with rasterio.open(assets[key]["href"]) as source:
                        factor = 1 if key in ("scl", "swir16") else 2
                        with WarpedVRT(
                            source,
                            crs=crs,
                            transform=transform * transform.scale(1 / factor),
                            width=width * factor,
                            height=height * factor,
                            resampling=Resampling.nearest,
                            nodata=0,
                        ) as vrt:
                            arrays[key] = vrt.read(1)
                return arrays, inside, crs, transform
        except Exception as exc:
            print(f"  retry after error: {exc}", flush=True)
            if attempt == 4:
                raise
            time.sleep(3)


def main() -> None:
    configure_tls_bundle()
    manifest_path = REMOTE_ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    for area in manifest["areas"]:
        res = area["result"]
        art_id = res["artifactId"]
        folder = REMOTE_ROOT / art_id
        item = json.loads((folder / "item.json").read_text(encoding="utf-8"))
        bbox = area["bbox"]
        primary_index = area["index"]
        print(f"Fetching bands for {area['name']} ({item['id']})...", flush=True)
        arrays, inside, crs, transform = read_aoi_bands(item, bbox)

        layers = {}
        for idx in INDICES:
            sub_arrays = {k: arrays[k] for k in (*INDEX_BANDS[idx], "scl")}
            data = summarize_scene(idx, item, sub_arrays, inside, crs, transform)
            raster = data["raster"]
            tif_name = f"{idx.lower()}.tif"
            png_name = f"{idx.lower()}-preview.png"
            tif_path = folder / tif_name
            png_path = folder / png_name

            with rasterio.open(
                tif_path,
                "w",
                driver="GTiff",
                width=raster.shape[1],
                height=raster.shape[0],
                count=1,
                dtype="float32",
                crs=data["crs"],
                transform=data["transform"],
                nodata=NODATA,
                compress="deflate",
            ) as dst:
                dst.write(raster, 1)
                dst.update_tags(
                    observedAt=item["properties"]["datetime"],
                    sourceItem=item["id"],
                    method=METHOD,
                    index=idx,
                )

            render_preview(raster, data["transform"], data["crs"], bbox, idx, png_path)
            if idx == primary_index:
                render_preview(raster, data["transform"], data["crs"], bbox, idx, folder / "preview.png")
                res["statistics"] = data["statistics"]

            layers[idx] = {
                "index": idx,
                "tif": tif_name,
                "preview": png_name,
                "statistics": data["statistics"],
            }
            print(f"  {area['name']} · {idx}: valid={data['statistics']['validPixels']}/{data['statistics']['aoiPixels']} mean={data['statistics']['mean']:.5f}", flush=True)

        tracked_names = [
            "fai.tif",
            "fai-preview.png",
            "ndvi.tif",
            "ndvi-preview.png",
            "mndwi.tif",
            "mndwi-preview.png",
            "preview.png",
            "item.json",
        ]
        res["layers"] = layers
        res["files"] = {name: file_meta(folder / name) for name in tracked_names}
        res["notes"] = [
            "20 m 为本次处理网格，B03/B04/B08 原始采样 10 m，B11 为 20 m；最近有效影像不是实时画面。",
            f"{primary_index}（含同景 FAI/NDVI/MNDWI 全套离线栅格）为独立遥感证据，不替代官方断面水质与湖体营养评价；跨传感器或跨尺度产品不可直接作同口径变化。",
            "仅核验指定 AOI；不能据此宣称全流域无云覆盖。",
        ]
        (folder / "result.json").write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")

    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Updated 3 AOIs x 3 indices = 9 rasters & previews in", manifest_path, flush=True)


if __name__ == "__main__":
    main()

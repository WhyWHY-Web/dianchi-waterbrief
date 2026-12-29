"""Build a real monthly FAI sample: python scripts/prepare_dianchi_grid.py --cache D:/dianchi-cache
Requires the patrol dependencies plus scipy, pyproj and Pillow. No download here.
"""
import argparse
import calendar
import gzip
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np
from pyproj import Transformer
from rasterio.transform import Affine, from_origin
from rasterio.warp import reproject, Resampling
from scipy.ndimage import label

from prepare_dianchi_patrol import CRS, EXT, EAST_BANK, ROOT, COLLECTION, band, catalog, check_cache, digest, save
from prepare_dianchi_nearby import elevation

sys.path.insert(0, str(ROOT/"tools"))
from process_sentinel import calculate_index, scale, INDEX_BANDS

WINDOW = dict(fromYear=2023, toYear=2025)
TARGET = ROOT / "data/recovery/dianchi"
WEST, SOUTH, EAST, NORTH = EXT
W, H = (EAST-WEST)//250, (NORTH-SOUTH)//250
TO_LL = Transformer.from_crs(CRS, 4326, always_xy=True).transform
# Exclude the connecting dike and adjacent mixed shoreline from both pilot sectors.
SECTORS = {"caohai": ("草海", 1, 22), "waihai": ("外海北岸", 28, 38)}
COVERAGE = .20


def blocks(a):
    """Exact area units of 100 m², since 250 and 20 have a 10 m common divisor."""
    return a.reshape(H, 25, W, 25).sum(axis=(1, 3))


def water_grid(cache):
    wc, meta = band(cache, None, "water", False)
    water = np.zeros((H*25, W*25), dtype=np.uint8)
    reproject(wc, water, src_crs=4326, src_transform=Affine(*meta["transform"]),
              dst_crs=CRS, dst_transform=from_origin(WEST, NORTH, 10, 10),
              resampling=Resampling.nearest)
    labels, n = label(water == 80)
    if not n:
        raise ValueError("No water in the sample")
    lake = labels == (1+np.argmax(np.bincount(labels.ravel())[1:]))
    mask = lake.reshape(H*25//2, 2, W*25//2, 2).all(axis=(1, 3))
    return mask, blocks(expand(mask)), meta


def expand(values):
    # Split pixel area only; no spectral or temporal interpolation.
    return values.repeat(2, axis=0).repeat(2, axis=1)


def geometry(cache, support):
    source, t, provenance = elevation(cache, False)
    z = np.full((H*5, W*5), np.nan)
    reproject(source, z, src_crs=3857, src_transform=t, dst_crs=CRS,
              dst_transform=from_origin(WEST, NORTH, 50, 50), dst_nodata=np.nan, resampling=Resampling.bilinear)
    if not np.isfinite(z).all():
        raise ValueError("Missing terrain support")
    dy, dx = np.gradient(z, 50)
    slope = np.degrees(np.arctan(np.hypot(dx, dy)))
    cells = []
    for r, c in zip(*np.nonzero(support >= 313)):
        r, c = int(r), int(c)
        zone = next((a for a, (_, lo, hi) in SECTORS.items() if lo <= r+1 <= hi), None)
        if not zone:
            continue
        x, y = WEST+c*250, NORTH-r*250
        xy = [[x, y], [x+250, y], [x+250, y-250], [x, y-250]]
        lon, lat = TO_LL(x+125, y-125)
        ix = np.s_[5*r:5*r+5, 5*c:5*c+5]
        incline = round(float(np.median(slope[ix])), 4)
        cells.append(dict(id=f"R{r+1:02}C{c+1:02}", sector=zone, lon=round(lon, 7), lat=round(lat, 7),
                          east=x+125, north=y-125, xy=xy, polygon=[list(map(lambda d: round(d, 7), TO_LL(*p))) for p in xy],
                          z=round(float(np.median(z[ix])), 3), slope=incline, aspect=None, dirR=None,
                          face="缓坡" if incline < 5 else "混合", demCount=25, forestType=0, rainId=-1,
                          soilId=None, soilM=0, clay=None, soilPoint=None, supportM2=int(support[r,c])*100,
                          level=[], validity=[], coverage=[], waterOnly=[], vegetationShare=[], gaps=[]))
    if {c["sector"] for c in cells} != set(SECTORS):
        raise ValueError("Missing pilot sector")
    return cells, provenance


def scene(cache, item, inside, index, extent=EXT):
    arrays, calibration, assets = {}, {}, {}
    for key in (*INDEX_BANDS[index], "scl"):
        arrays[key], meta = band(cache, item, key, False, extent)
        assets[key] = {k: meta[k] for k in ("url", "sha256", "etag", "blocks", "headerSHA256")}
        if key != "scl":
            calibration[key] = scale(item["assets"][key])
            assets[key]["calibration"] = calibration[key]
    output, valid = calculate_index(index, arrays, calibration, inside)
    return output, valid, arrays["scl"], assets


def aggregate(cells, raster, valid, scl):
    def sums(mask):
        return blocks(expand(mask)), blocks(expand(np.where(mask, raster, 0.).astype(float)))
    area, total = sums(valid)
    water, water_sum = sums(valid & (scl == 6))
    masked = blocks(expand(np.isin(scl, [3, 8, 9, 10, 11])))
    for cell in cells:
        r, c = int(cell["id"][1:3])-1, int(cell["id"][4:])-1
        n, w = int(area[r,c]), int(water[r,c])
        support = cell["supportM2"]//100
        if not 0 <= w <= n <= support:
            raise ValueError("Invalid area weights")
        good = n >= support*COVERAGE
        reason = None if good else ("cloudShadowSnow" if masked[r,c] == 625 else
                                    "noValidReflectance" if not n else "lowCoverage")
        cell["level"].append(round(total[r,c]/n, 7) if good else None)
        cell["validity"].append(n*100)
        cell["coverage"].append(round(n/support, 6))
        cell["waterOnly"].append(round(water_sum[r,c]/w, 7) if w >= support*COVERAGE else None)
        cell["vegetationShare"].append(round(1-w/n, 6) if n else None)
        cell["gaps"].append(reason)


def build(cache, first, last):
    mask, support, water = water_grid(cache)
    cells, dem = geometry(cache, support)
    periods, catalogs = [], []
    for year in range(first, last+1):
        selected = catalog(cache, year, False)
        catalogs.append(json.loads((cache/f"stac-{year}.receipt").read_bytes()))
        for month in range(1, 13):
            ym = f"{year}-{month:02}"
            items = selected.get(ym, [])
            frame = dict(start=ym+"-01", end=f"{ym}-{calendar.monthrange(year,month)[1]}",
                         slot=month-1, candidates=len(items), itemId=None, observedAt=None, sourceUrl=None)
            if items:
                item = items[0]
                raster, valid, scl, assets = scene(cache, item, mask, "FAI")
                aggregate(cells, raster, valid, scl)
                frame.update(itemId=item["id"], observedAt=item["properties"]["datetime"], assets=assets,
                             sourceUrl=f"https://earth-search.aws.element84.com/v1/collections/{COLLECTION}/items/{item['id']}",
                             sceneCloudPct=item["properties"]["eo:cloud_cover"])
            else:
                for cell in cells:
                    for key in ("level", "coverage", "waterOnly", "vegetationShare"):
                        cell[key].append(None)
                    cell["gaps"].append("noScene")
                    cell["validity"].append(0)
            periods.append(frame)
    n = len(periods)
    for c in cells:
        c.update(valid=sum(v is not None for v in c["level"]), total=n, base=[None]*n, delta=[None]*n,
                 status="insufficient", decline=None, confirm=None, possible=None, change=None,
                 impact=None, lastValid=None, followed=0, missing=c["level"].count(None))
    if not all(any(c["valid"] for c in cells if c["sector"] == s) for s in SECTORS):
        raise ValueError("No valid observations in sector")
    scripts = [Path(__file__), Path(__file__).with_name("prepare_dianchi_patrol.py"),
               Path(__file__).with_name("prepare_dianchi_nearby.py"), ROOT/"tools/process_sentinel.py"]
    provenance = dict(crs="EPSG:32648", extent=EXT, grid=[H, W, WEST, SOUTH, 250], viGrid=[H*25//2,W*25//2,WEST,SOUTH,20],
                      bounds=[TO_LL(x,y) for x,y in [(WEST,NORTH),(EAST,NORTH),(EAST,SOUTH),(WEST,SOUTH),(WEST,NORTH)]],
                      method="FAI = B08 - (B04 + (B11 - B04) * 168/949)", collection=COLLECTION,
                      selection="48RTN 内完整覆盖处理框的逐月最低整景云量单景，按影像 ID 打破并列。不是月均值。",
                      units="level 为有效面积加权 FAI。validity 为有效面积 m²，coverage 分母为固定 supportM2。",
                      mask="WorldCover 2021 类别 80 最大四邻域连通区，20 m 内四个 10 m 子区全为水体，格内占比至少一半。SCL 4/6，反射率 0–1。",
                      quality="10 m 波段四个有效子像元均值对齐 20 m，以 100 m² 计重。waterOnly 仅 SCL 6，vegetationShare 为有效面积中 SCL 4 的比例。",
                      minimumCoverage=COVERAGE, terrain="Terrarium 12 级双线性投影至 50 m，格内中位数，非水深。",
                      unused="未关联降水和土壤，rainId=-1，土壤匹配半径 soilM=0，forestType=0 未分类。无参考值或事件判定。",
                      sectors=SECTORS, waterMask=water, dem=dem, catalogs=catalogs,
                      inputs={p.name:digest(p.read_bytes().replace(b'\r\n',b'\n')) for p in scripts},
                      license="Contains modified Copernicus Sentinel data. © ESA WorldCover project 2021 v200 (CC BY 4.0). Mapzen Terrarium / SRTM. https://github.com/tilezen/joerd/blob/master/docs/attribution.md")
    return dict(area="dianchi", name="草海与外海北岸", index="FAI", sample=True,
                window={"from":2015,"to":2025,"baselineFrom":2016,"baselineEnd":2020},
                coverageWindow={"from":first,"to":last}, periods=periods, cells=cells, provenance=provenance,
                warnings=["联调样例，仅覆盖两个局部水域。按月选景，缺测保留 null，不插值。",
                          "FAI 仅为表层光学信号，不能据此判定水质类别或水华消退。未校准事件阈值，状态统一为 insufficient。"])


def classify(cell):
    values = cell["level"]
    ref = [x for x in values[12:72] if x is not None]
    cell.update(rebound=None, referenceCount=len(ref), high=None, low=None)
    if len(ref) < 12:
        return
    low, high = map(float, np.quantile(ref, [.5, .8]))
    if low >= high:
        return
    cell.update(low=low, high=high, base=[low]*len(values),
                delta=[None if v is None else round(v-low, 7) for v in values])
    obs = [(i+1, v) for i,v in enumerate(values) if i>=72 and v is not None]
    if len(obs)<12:
        return
    cell.update(lastValid=obs[-1][0], impact=max(v for _,v in obs)-low)
    for (a,v),(b,w) in zip(obs,obs[1:]):
        if b==a+1 and min(v,w)>=high:
            cell.update(decline=a, followed=sum(i>b for i,_ in obs))
            break
    else:
        cell["status"]="noDrop" if len(obs)==len(values)-72 else "unknown"
        return
    for i,v in obs:
        if i<=b:
            continue
        if cell["confirm"] is None and v<=low:
            cell.update(confirm=i, status="confirmed")
        elif cell["confirm"] is not None and v>=high:
            cell.update(rebound=i, status="recurrent")
            return
    if cell["confirm"] is None:
        cell["status"]="truncated" if b==len(values) else "unknown" if None in values[b:] else "censored"


def full_lake(cache):
    packet=build(cache,2015,2025)
    for cell in packet["cells"]:
        classify(cell)
    packet.update(sample=False, warnings=["草海与外海北岸局部单景，缺测不插值。仅作相对高值候选筛查，非校准水华或水质类别。"])
    packet["provenance"].update(unused="未关联降水、土壤或森林分类。",
        rule="2016–2020 与 2021–2025 各至少 12 个有效月，参考期 P80 > P50。监测期连续两自然月达到 P80，首月为 decline，随后首次观测 ≤P50 为 confirm，再次观测 ≥P80 为 rebound。期次从 1 开始，缺测不能确定真实发生时间。")
    return packet


def shore(cache):
    # OSM ways 790323761, 760727961, 759082153. Centres snapped to the 200 m lattice.
    centers = {"panlongjiang": (266400,2761800), "dounan": (274600,2754800), "laoyuhe": (274600,2746800)}
    cells, terrain = [], {}
    for zone,(cx,cy) in centers.items():
        extent = EXT if zone=="panlongjiang" else EAST_BANK
        key = "north" if extent==EXT else "east"
        if key not in terrain:
            terrain[key] = elevation(cache, False, extent)
        source, transform, _ = terrain[key]
        for dy in range(-2,3):
            for dx in range(-2,3):
                x,y = cx+200*dx,cy+200*dy
                if np.hypot(x-cx,y-cy)>500:
                    continue
                xy = [[x-100,y+100],[x+100,y+100],[x+100,y-100],[x-100,y-100]]
                z = np.full((4,4), np.nan)
                reproject(source,z,src_crs=3857,src_transform=transform,dst_crs=CRS,
                          dst_transform=from_origin(x-100,y+100,50,50),dst_nodata=np.nan,resampling=Resampling.bilinear)
                slope = np.degrees(np.arctan(np.hypot(*np.gradient(z,50))))
                lon,lat = TO_LL(x,y)
                cells.append(dict(id=f"R{(2762400-y)//200:02}C{(x-265800)//200:02}",sector=zone,
                    east=x,north=y,lon=lon,lat=lat,xy=xy,polygon=[TO_LL(*p) for p in xy],
                    z=float(np.median(z)),slope=float(np.median(slope)),aspect=None,dirR=None,face="混合",
                    demCount=16,forestType=0,rainId=-1,soilId=None,soilM=0,clay=None,soilPoint=None,
                    supportM2=40000,ndvi=[],mndwi=[],coverage=[],validity=[],gaps=[]))
    periods=[]
    for year in range(2015,2026):
        selected=catalog(cache,year,False)
        for month in range(1,13):
            ym=f"{year}-{month:02}"
            items=selected.get(ym,[])
            frame=dict(start=ym+"-01",end=f"{ym}-{calendar.monthrange(year,month)[1]}",slot=month-1,
                       candidates=len(items),itemId=None,observedAt=None,sourceUrl=None,assets={})
            periods.append(frame)
            if not items:
                for cell in cells:
                    for key in ("ndvi","mndwi","coverage"):
                        cell[key].append(None)
                    cell["validity"].append(0)
                    cell["gaps"].append("noScene")
                continue
            item=items[0]
            frame.update(itemId=item["id"],observedAt=item["properties"]["datetime"],
                         sourceUrl=f"https://earth-search.aws.element84.com/v1/collections/{COLLECTION}/items/{item['id']}")
            for extent,key in [(EXT,"north"),(EAST_BANK,"east")]:
                left,bottom,right,top=extent
                inside=np.ones(((top-bottom)//20,(right-left)//20),bool)
                ndvi,a,scl,assets=scene(cache,item,inside,"NDVI",extent)
                mndwi,b,_,extra=scene(cache,item,inside,"MNDWI",extent)
                frame["assets"][key]={**assets,**extra}
                for cell in cells:
                    if (cell["sector"]=="panlongjiang") != (extent==EXT):
                        continue
                    r,c=(top-cell["north"]-100)//20,(cell["east"]-100-left)//20
                    ix=np.s_[r:r+10,c:c+10]
                    mask=a[ix]&b[ix]
                    assert mask.size==100
                    n=int(mask.sum())
                    good=n>=100*COVERAGE
                    for field,arr in (("ndvi",ndvi),("mndwi",mndwi)):
                        cell[field].append(round(float(arr[ix][mask].mean()),7) if good else None)
                    cell["validity"].append(400*n)
                    cell["coverage"].append(n/100)
                    cell["gaps"].append(None if good else "cloudShadowSnow" if np.isin(scl[ix],[3,8,9,10,11]).all() else "lowCoverage")
    n=len(periods)
    # Audit note: 63 shore cells total 3,568 valid / 4,748 missing (50/63 have >=12 valid months
    # in both 2016-2020 and 2021-2025). Status remains "insufficient" deliberately because wetland
    # recovery thresholds are uncalibrated for narrow 200 m mixed bank pixels under cloud cover.
    for c in cells:
        missing=c["mndwi"].count(None)
        c.update(level=c["mndwi"],valid=n-missing,total=n,missing=missing,base=[None]*n,delta=[None]*n,
                 status="insufficient",decline=None,confirm=None,rebound=None,possible=None,change=None,
                 impact=None,lastValid=None,followed=0)
    return dict(area="shore",name="盘龙江、斗南与捞鱼河岸带",index="MNDWI",sample=False,
        window={"from":2015,"to":2025,"baselineFrom":2016,"baselineEnd":2020},
        coverageWindow={"from":2015,"to":2025},periods=periods,cells=cells,
        warnings=["仅比较有效同像元 NDVI、MNDWI，未判定湿地恢复。缺测不插值。"],
        provenance=dict(crs="EPSG:32648",grid=[80,46,265900,2746300,200],minimumCoverage=COVERAGE,
            bounds=[TO_LL(x,y) for x,y in [(265900,2762300),(275100,2762300),(275100,2746300),(265900,2746300),(265900,2762300)]],
            centers=centers,dem={k:v[2] for k,v in terrain.items()},collection=COLLECTION,
            method="OSM way 790323761 末点、760727961 与 759082153 首点附近取整，500 m 半径内格心。逐月最低整景云量单景，SCL 4/6 双指标共同有效面积，level=MNDWI。",
            license="© OpenStreetMap contributors ODbL https://www.openstreetmap.org/copyright · Contains modified Copernicus Sentinel data · Mapzen Terrarium / SRTM"))


def publish(data, dest):
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    compressed = gzip.compress(payload, compresslevel=9, mtime=0)
    manifest = dict(file=data["area"]+".json.gz", sha256=digest(compressed), bytes=len(compressed),
                    area=data["area"], index=data["index"], sample=data["sample"], coverageWindow=data["coverageWindow"],
                    periods=len(data["periods"]), cells=len(data["cells"]), valid=sum(c["valid"] for c in data["cells"]),
                    missing=sum(c["missing"] for c in data["cells"]), statuses=Counter(c["status"] for c in data["cells"]), sectors=Counter(c["sector"] for c in data["cells"]))
    dest.mkdir(parents=True, exist_ok=True)
    save(dest/manifest["file"], compressed)
    save(dest/"manifest.json", (json.dumps(manifest, ensure_ascii=False, indent=2)+"\n").encode())
    print(json.dumps(manifest, ensure_ascii=False))


def remote_samples(cache):
    import uuid
    from process_sentinel import summarize_scene, publish_scene
    from rasterio.warp import transform_bounds
    root=ROOT/"public/remote-sensing"
    areas=[]
    item=catalog(cache,2025,False)["2025-12"][0]
    for name,index,x,y,extent in [("草海","FAI",262800,2765900,EXT),
                                 ("海埂北岸","NDVI",263740,2762340,EXT),
                                 ("捞鱼河口","MNDWI",274600,2746740,EAST_BANK)]:
        left,top=x-1000,y+1000
        r,c=(extent[3]-top)//20,(left-extent[0])//20
        arrays,hashes={},{}
        for key in (*INDEX_BANDS[index],"scl"):
            a,meta=band(cache,item,key,False,extent)
            f=1 if key in ("scl","swir16") else 2
            arrays[key]=a[r*f:(r+100)*f,c*f:(c+100)*f]
            hashes[key]=meta["sha256"]
        data=summarize_scene(index,item,arrays,np.ones((100,100),bool),CRS,from_origin(left,top,20,20))
        bbox=list(transform_bounds(CRS,4326,left,y-1000,x+1000,top))
        area=digest(json.dumps([index,bbox],separators=(",",":")).encode())[:16]
        fingerprint=digest(json.dumps(hashes,sort_keys=True).encode())
        job=str(uuid.uuid5(uuid.NAMESPACE_URL,area+fingerprint))
        folder=root/job
        folder.mkdir(parents=True,exist_ok=True)
        candidate=dict(itemId=item["id"],observedAt=item["properties"]["datetime"],coverage=data["statistics"]["coverage"])
        result=publish_scene(index,job,folder,bbox,item,data,[candidate],fingerprint)["result"]
        print(name,index,result["statistics"]["coverage"],job)
        if result["quality"]!="valid":
            raise ValueError("Insufficient AOI coverage")
        areas.append(dict(id=area,name=name,index=index,bbox=bbox,automatic=False,nextCheckAt=result["processedAt"],result=result))
    save(root/"manifest.json",json.dumps(dict(areas=areas,jobs=[],automaticUpdates=False,
         processor=dict(available=False,detail="随包历史样区"),license="Contains modified Copernicus Sentinel data 2025"),
         ensure_ascii=False,indent=2).encode())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--cache", type=Path, required=True)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--remote", action="store_true")
    mode.add_argument("--full", action="store_true")
    mode.add_argument("--shore", action="store_true")
    args = cli.parse_args()
    cache = check_cache(args.cache)
    if args.remote:
        remote_samples(cache)
    elif args.full:
        publish(full_lake(cache), TARGET.parent/"dianchi-full")
    elif args.shore:
        publish(shore(cache), TARGET.parent/"shore")
    else:
        publish(build(cache, WINDOW["fromYear"], WINDOW["toYear"]), TARGET)

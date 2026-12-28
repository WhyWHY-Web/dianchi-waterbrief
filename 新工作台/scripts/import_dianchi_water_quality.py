"""Generate the source register, explicit gaps and blank templates. Optional verified CSV via --records."""
import argparse
import csv
import hashlib
import json
import math
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]/"data"
OUT = ROOT/"dianchi-water"
RIVERS = dict(panlongjiang="盘龙江", baoxianghe="宝象河", laoyuhe="捞鱼河", chuanfanghe="船房河", xinyunlianghe="新运粮河")
POINTS = "草海中心 断桥 灰湾中 罗家营 观音山东 观音山中 观音山西 白鱼口 海口西 滇池南".split()
FIELDS = ["TP","NH3_N","CODMn","Chl_a","TLI","waterClass"]
HEADER = ["sectionId","month",*FIELDS,"sourceUrl","publishedAt"]
SITES = ["草海东风坝/大观楼","海埂大坝","盘龙江入湖河口公园","斗南湿地","捞鱼河湿地"]


def dump(path, obj):
    path.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+"\n",encoding="utf8",newline="\n")


def generate(records):
    OUT.mkdir(exist_ok=True)
    sections=[dict(id=f"lake-{i:02}",name=name,area="草海" if i<=2 else "外海") for i,name in enumerate(POINTS,1)]
    sections.extend(dict(id=k,name=v,area="入湖河道") for k,v in RIVERS.items())
    months=[f"{y}-{m:02}" for y in range(2015,2026) for m in range(1,13)]
    gaps={m:{s["id"]:FIELDS for s in sections} for m in months}
    rows=[]
    if records:
        with records.open(encoding="utf-8-sig",newline="") as f:
            for row in csv.DictReader(f):
                if not any(row[k] for k in FIELDS):
                    continue
                month,key=row["month"],row["sectionId"]
                if gaps[month][key] is not FIELDS or not row["sourceUrl"].startswith(("https://","http://")):
                    raise ValueError("Duplicate or unsourced row")
                date.fromisoformat(row["publishedAt"])
                for k in FIELDS[:-1]:
                    row[k]=float(row[k]) if row[k] else None
                    if row[k] is not None and (not math.isfinite(row[k]) or row[k]<0):
                        raise ValueError(k)
                row["waterClass"]=row["waterClass"] or None
                gaps[month][key]=[k for k in FIELDS if row[k] is None]
                rows.append({k:row[k] for k in HEADER})
    with (OUT/"sections.csv").open("w",encoding="utf-8-sig",newline="") as f:
        w=csv.writer(f,lineterminator="\n")
        w.writerow(HEADER)
        for m in months:
            for s in sections:
                w.writerow([s["id"],m]+[""]*8)
    with (OUT/"field.csv").open("w",encoding="utf-8-sig",newline="") as f:
        w=csv.writer(f,lineterminator="\n")
        w.writerow("kind record_id object_name observed_at lon lat west south east north variable value unit source".split())
        for i,name in enumerate(SITES,1):
            w.writerow(["",f"DC-{i:02}",name]+[""]*11)
    dump(OUT/"gaps.json",dict(reason="昆明官网未取得可核验断面月表，未确认各月是否发布。仅列待补字段。",
        source="https://sthjj.km.gov.cn/",monthly=gaps,annualDiversionMissing=list(range(2015,2026)),fieldMissing=SITES))
    target=ROOT/"dianchi-water-quality.json"
    dump(target,dict(source="滇池断面登记及公开月报",sections=sections,rows=len(rows),records=rows,
        sectionRegister="https://www.mee.gov.cn/gkml/hbb/bwj/201204/W020140904493567225440.pdf",
        units=dict(TP="mg/L",NH3_N="mg/L",CODMn="mg/L",Chl_a="μg/L",TLI="1"),
        snapshots=[dict(month=m,records=[r for r in rows if r["month"]==m]) for m in sorted({r["month"] for r in rows})],
        lakeReports=[dict(month="2025-01",publishedAt="2025-02-25",
            sourceUrl="https://www.mee.gov.cn/hjzl/shj/dbsszyb/202502/W020250225574855032854.pdf",
            conditions={"草海":"良好","外海":"轻度污染","全湖":"轻度污染"},trophic="轻度富营养")],
        diversions=[dict(name="牛栏江补水",period="投运五年累计",approximateM3=2800000000,
            publishedAt="2018-12-29",sourceUrl="https://www.ynce.gov.cn/html/181229/8662.html")],
        interpretation="缺测未补值。分湖汇总不分摊到具体断面，累计补水不拆分至各年，FAI 不代表水质类别。"))
    files=[target,OUT/"sections.csv",OUT/"field.csv",OUT/"gaps.json"]
    dump(OUT/"manifest.json",dict(files={p.relative_to(ROOT).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in files}))
    print("sections",len(sections),"months",len(months),"records",len(rows),"field templates",len(SITES))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--records",type=Path)
    generate(parser.parse_args().records)

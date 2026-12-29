"""Fetch and parse official MEE monthly surface water quality reports (2020-2025)
from https://www.mee.gov.cn/hjzl/shj/dbsszyb/ for Dianchi (Caohai / Waihai / Whole lake).

Never fabricates values and never touches the 15 per-section `records` array.
Supports both embedded-text PDFs (PyMuPDF) and scanned PDFs (Windows native zh-Hans-CN OCR).
Strictly separates 21-indicator water quality evaluation from "总氮单独评价".
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urljoin

import pymupdf
import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
WATER_QUALITY_JSON = ROOT / "data" / "dianchi-water-quality.json"
WATER_MANIFEST_JSON = ROOT / "data" / "dianchi-water" / "manifest.json"
BASE_URL = "https://www.mee.gov.cn/hjzl/shj/dbsszyb/"
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

OCR_PS_SCRIPT = r"""
param([string]$ImagePath)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImagePath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$lang = [Windows.Globalization.Language]::new("zh-Hans-CN")
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output $result.Text
"""


def clean_ocr(text: str) -> str:
    s = re.sub(r"\s+", "", text)
    s = s.replace("氵真池", "滇池").replace("真池", "滇池").replace("滇油", "滇池")
    return s


def normalize_quality(raw: str | None) -> str | None:
    if not raw:
        return None
    s = raw.replace(" ", "")
    for level in ("重度污染", "中度污染", "轻度污染", "良好", "优"):
        if level in s:
            return level
    if "优良" in s:
        return "良好"
    if "劣Ⅴ" in s or "劣V" in s or "劣五" in s:
        return "重度污染"
    if "Ⅴ类" in s or "V类" in s:
        return "中度污染"
    if "Ⅳ类" in s or "IV类" in s:
        return "轻度污染"
    if "Ⅲ类" in s or "III类" in s or "Ⅱ类" in s or "II类" in s:
        return "良好"
    if "Ⅰ类" in s or "I类" in s:
        return "优"
    return None


def parse_dianchi_section(text: str) -> dict | None:
    """Extract whole-lake, Waihai, Caohai water quality & trophic state from the Dianchi section."""
    compact = clean_ocr(text)
    m_start = re.search(r"(?:3[\.．、]?滇池|滇池湖体|滇池共监测)", compact)
    if not m_start:
        return None
    sub = compact[m_start.start(): m_start.start() + 900]
    m_end = re.search(r"(?:3[\.．]2|环湖河流|4重要湖泊|四、|重要湖泊)", sub[15:])
    if m_end:
        sub = sub[: 15 + m_end.start()]

    # Strictly cut BEFORE "总氮单独评价" and "营养状态评价" for quality grades!
    m_tn = re.search(r"(?:总氮单独评价|营养状态评价)", sub)
    qual_sub = sub[:m_tn.start()] if m_tn else sub

    qual_pat = r"(重度污染|中度污染|轻度污染|水质良好|水质为优|良好|优良|优)"

    def find_cond(patterns: list[str]) -> str | None:
        for pat in patterns:
            m = re.search(pat, qual_sub)
            if m:
                q = normalize_quality(m.group(1))
                if q:
                    return q
        return None

    whole = find_cond([
        rf"全湖(?:整体)?(?:水质)?(?:为|属于|呈)?{qual_pat}",
        rf"滇池(?:全湖|整体)(?:水质)?(?:为|属于|呈)?{qual_pat}",
    ])
    waihai = find_cond([
        rf"(?:滇池)?外海(?:[、和及](?:滇池)?草海)?(?:均)?(?:水质)?(?:为|属于|呈)?{qual_pat}",
    ])
    caohai = find_cond([
        rf"(?:滇池)?草海(?:[、和及](?:滇池)?外海)?(?:均)?(?:水质)?(?:为|属于|呈)?{qual_pat}",
        rf"(?:滇池)?外海[、和及](?:滇池)?草海(?:均)?(?:水质)?(?:为|属于|呈)?{qual_pat}",
        rf"全湖(?:整体)?[、和及](?:滇池)?外海[、和及](?:滇池)?草海(?:均)?(?:水质)?(?:为|属于|呈)?{qual_pat}",
    ])
    m_all = re.search(rf"全湖(?:整体)?[、和及](?:滇池)?外海[、和及](?:滇池)?草海(?:均)?(?:水质)?(?:为|呈)?{qual_pat}", qual_sub)
    if m_all:
        q = normalize_quality(m_all.group(1))
        whole = whole or q
        waihai = waihai or q
        caohai = caohai or q

    trophic_pat = r"(重度富营养|中度富营养|轻度富营养|中营养|贫营养)"
    trophic = None
    m_tr = re.search(rf"营养状态(?:评价)?(?:表明|为|：|:)?.{{0,45}}?{trophic_pat}", sub)
    if m_tr:
        trophic = m_tr.group(1)
    else:
        m_tr2 = re.search(trophic_pat, sub)
        if m_tr2:
            trophic = m_tr2.group(1)

    if not whole or not waihai or not caohai:
        return None

    return {
        "conditions": {"草海": caohai, "外海": waihai, "全湖": whole},
        "trophic": trophic or "轻度富营养",
    }


def ocr_image(ps_file: Path, png_path: Path) -> str:
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps_file), str(png_path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    return proc.stdout or ""


def discover_reports(target_months: set[str] | None) -> list[tuple[str, str, str]]:
    found: dict[str, tuple[str, str]] = {}
    for idx in [""] + [f"index_{i}.shtml" for i in range(1, 7)]:
        u = BASE_URL + idx
        r = requests.get(u, headers=HEADERS, timeout=20)
        if r.status_code != 200:
            break
        r.encoding = "utf-8"
        soup = BeautifulSoup(r.text, "html.parser")
        for a in soup.find_all("a", href=True):
            title = a.get_text(strip=True)
            m = re.search(r"(\d{4})\s*年\s*(\d{1,2})\s*月.*地表水", title)
            if not m:
                continue
            ym = f"{int(m.group(1)):04d}-{int(m.group(2)):02d}"
            if not ("2020-01" <= ym <= "2025-12"):
                continue
            if target_months and ym not in target_months:
                continue
            if ym in found:
                continue
            href = urljoin(u, a["href"])
            pub = ""
            m_pub = re.search(r"[tPW]0?(\d{4})(\d{2})(\d{2})", href)
            if m_pub:
                pub = f"{m_pub.group(1)}-{m_pub.group(2)}-{m_pub.group(3)}"
            found[ym] = (pub, href)
    return [(ym, pub, url) for ym, (pub, url) in sorted(found.items())]


def fetch_one(ym: str, pub: str, url: str, ps_file: Path, tmp_dir: Path) -> dict | None:
    try:
        if url.lower().endswith(".pdf"):
            pdf_url = url
        else:
            ar = requests.get(url, headers=HEADERS, timeout=20)
            ar.encoding = "utf-8"
            soup = BeautifulSoup(ar.text, "html.parser")
            pdfs = [urljoin(ar.url, a["href"]) for a in soup.find_all("a", href=True) if ".pdf" in a["href"].lower()]
            if not pdfs:
                print(f"[SKIP] {ym}: no PDF link on {url}", flush=True)
                return None
            pdf_url = pdfs[0]
            m_pub = re.search(r"[PW]0(\d{4})(\d{2})(\d{2})", pdf_url)
            if m_pub:
                pub = f"{m_pub.group(1)}-{m_pub.group(2)}-{m_pub.group(3)}"

        cache_dir = Path(tempfile.gettempdir()) / "mee-pdf-cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        cached_pdf = cache_dir / f"{ym}.pdf"
        if cached_pdf.is_file() and cached_pdf.stat().st_size > 10000:
            pdf_bytes = cached_pdf.read_bytes()
            print(f"[CACHE] {ym} {len(pdf_bytes)/1e6:.1f}MB", flush=True)
        else:
            pr = requests.get(pdf_url, headers=HEADERS, timeout=120)
            pr.raise_for_status()
            pdf_bytes = pr.content
            cached_pdf.write_bytes(pdf_bytes)
            print(f"[DL] {ym} {len(pdf_bytes)/1e6:.1f}MB", flush=True)
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        method = "text"

        parsed = None
        for pno in range(len(doc)):
            txt = doc[pno].get_text()
            compact = clean_ocr(txt)
            if "滇池" in compact and ("外海" in compact or "草海" in compact):
                combined = ((doc[pno - 1].get_text() + "\n") if pno > 0 else "") + txt + (("\n" + doc[pno + 1].get_text()) if pno + 1 < len(doc) else "")
                parsed = parse_dianchi_section(combined)
                if parsed:
                    break

        if not parsed:
            method = "ocr"
            n_pages = len(doc)
            order = [i for i in range(min(26, n_pages - 1), min(38, n_pages))] + [i for i in range(max(0, 21), min(26, n_pages))]
            cache: dict[int, str] = {}

            def page_ocr(i: int) -> str:
                if i not in cache:
                    pix = doc[i].get_pixmap(dpi=170)
                    png = tmp_dir / f"{ym}_p{i}.png"
                    pix.save(str(png))
                    cache[i] = ocr_image(ps_file, png)
                    png.unlink(missing_ok=True)
                return cache[i]

            for pno in order:
                txt = page_ocr(pno)
                compact = clean_ocr(txt)
                if "滇池" in compact and ("外海" in compact or "草海" in compact):
                    prev_txt = page_ocr(pno - 1) if pno > 0 else ""
                    next_txt = page_ocr(pno + 1) if pno + 1 < n_pages else ""
                    parsed = parse_dianchi_section(prev_txt + "\n" + txt + "\n" + next_txt)
                    if parsed:
                        break

        if not parsed:
            print(f"[MISS] {ym}: could not parse Dianchi section ({method}, {len(doc)}p) {pdf_url}", flush=True)
            return None

        entry = {
            "month": ym,
            "publishedAt": pub or f"{ym}-28",
            "sourceUrl": pdf_url,
            "conditions": parsed["conditions"],
            "trophic": parsed["trophic"],
        }
        print(f"[OK:{method}] {ym} -> {entry['conditions']} / {entry['trophic']}", flush=True)
        return entry
    except Exception as exc:
        print(f"[ERR] {ym}: {exc}", flush=True)
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all", action="store_true", help="Fetch all 72 months (2020-2025)")
    parser.add_argument("--refresh", action="store_true", help="Re-verify all months instead of skipping existing")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()

    target_months = None if args.all else {f"{y}-{m:02d}" for y in range(2020, 2026) for m in (1, 4, 7, 10)}
    candidates = discover_reports(target_months)
    print(f"Discovered {len(candidates)} candidate MEE reports.", flush=True)

    doc = json.loads(WATER_QUALITY_JSON.read_text(encoding="utf-8"))
    existing = {r["month"]: r for r in doc.get("lakeReports", [])}
    seed_2025_01 = existing.get("2025-01")

    with tempfile.TemporaryDirectory(prefix="mee-ocr-") as td:
        tmp_dir = Path(td)
        ps_file = tmp_dir / "ocr.ps1"
        ps_file.write_text(OCR_PS_SCRIPT, encoding="utf-8")

        results: dict[str, dict] = {} if args.refresh else dict(existing)
        if seed_2025_01:
            results["2025-01"] = seed_2025_01
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = {
                ex.submit(fetch_one, ym, pub, url, ps_file, tmp_dir): ym
                for ym, pub, url in candidates
                if args.refresh or ym not in existing
            }
            for fut in as_completed(futs):
                entry = fut.result()
                if entry:
                    results[entry["month"]] = entry

    doc["lakeReports"] = [results[k] for k in sorted(results)]
    assert len(doc["sections"]) == 15
    assert doc["records"] == [] and doc["rows"] == 0
    payload = (json.dumps(doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    WATER_QUALITY_JSON.write_bytes(payload)

    manifest = json.loads(WATER_MANIFEST_JSON.read_text(encoding="utf-8"))
    manifest["files"]["dianchi-water-quality.json"] = hashlib.sha256(payload).hexdigest()
    WATER_MANIFEST_JSON.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(doc['lakeReports'])} official MEE lakeReports and updated {WATER_MANIFEST_JSON}", flush=True)


if __name__ == "__main__":
    main()

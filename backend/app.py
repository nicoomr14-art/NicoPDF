"""
Sejda PDF Editor Clone — FastAPI + PyMuPDF (fitz) Backend
Mirrors Sejda's exact API architecture:
  - POST /api/files              : Upload a PDF file (or fetch from URL)
  - POST /api/files/blank        : Create a blank A4 PDF document
  - GET  /api/files/{id}/info    : Extract pages, existing text spans, existing images,
                                   existing links, existing form fields, attachments
  - GET  /api/files/{id}/page/{p}: Render high-DPI PNG of page p (fallback/fast render)
  - GET  /api/files/{id}/pdf     : Serve raw PDF bytes (for PDF.js / preview)
  - POST /api/files/{id}/detect-fields : Auto-detect static form fields on pages
  - POST /api/tasks              : Compile all client edits into a real output PDF
  - GET  /api/tasks/{id}/download/{filename} : Download or preview compiled PDF
"""

from __future__ import annotations

import asyncio
import base64
import io
import math
import os
import re
import time
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

import fitz  # PyMuPDF
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

MAX_UPLOAD_MB = 150
MAX_PAGES = 2000
EAGER_META_THRESHOLD = 15

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
STORAGE_DIR = BASE_DIR / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"
OUTPUTS_DIR = STORAGE_DIR / "outputs"

for d in (STORAGE_DIR, UPLOADS_DIR, OUTPUTS_DIR):
    d.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="ChennaiTechsPDF Editor API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory registry of uploaded files, per-page metadata cache, and compiled tasks
FILES_DB: Dict[str, Dict[str, Any]] = {}
PAGE_META_CACHE: Dict[tuple, Dict[str, Any]] = {}
TASKS_DB: Dict[str, Dict[str, Any]] = {}


def hex_to_rgb01(hex_color: Optional[str], default=(0.0, 0.0, 0.0)):
    if not hex_color or hex_color.lower() in ("transparent", "none", ""):
        return None
    h = hex_color.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    if len(h) != 6:
        return default
    try:
        return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)
    except ValueError:
        return default


def int_color_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 255
    g = (color_int >> 8) & 255
    b = color_int & 255
    return f"#{r:02x}{g:02x}{b:02x}"


def map_font_name(font_family: str, bold: bool = False, italic: bool = False) -> str:
    """Map UI font family names to PyMuPDF built-in Base-14 PDF fonts."""
    f = (font_family or "Helvetica").lower()
    if any(k in f for k in ("courier", "mono", "consola")):
        if bold and italic:
            return "cobi"
        if bold:
            return "cobo"
        if italic:
            return "coit"
        return "cour"
    if any(k in f for k in ("times", "serif", "georgia", "garamond", "caladea", "palatino", "pagella", "bonum", "amiri")):
        if bold and italic:
            return "tibi"
        if bold:
            return "tibo"
        if italic:
            return "tiit"
        return "tiro"
    # Sans-serif default (Helvetica)
    if bold and italic:
        return "hebi"
    if bold:
        return "hebo"
    if italic:
        return "heit"
    return "helv"


def decode_data_url(data_url: str) -> bytes:
    if "," in data_url:
        _, b64 = data_url.split(",", 1)
    else:
        b64 = data_url
    return base64.b64decode(b64)


def resolve_system_fontfile(font_family: str, bold: bool = False, italic: bool = False) -> Optional[str]:
    """Resolve a matching Windows TrueType font file so exported PDF matches original font closely."""
    fonts_dir = Path("C:/Windows/Fonts")
    if not fonts_dir.exists():
        return None
    f = (font_family or "").lower()
    # Map family -> (regular, bold, italic, bold_italic)
    table = {
        "calibri": ("calibri.ttf", "calibrib.ttf", "calibrii.ttf", "calibriz.ttf"),
        "arial": ("arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf"),
        "helvetica": ("arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf"),
        "times": ("times.ttf", "timesbd.ttf", "timesi.ttf", "timesbi.ttf"),
        "georgia": ("georgia.ttf", "georgiab.ttf", "georgiai.ttf", "georgiaz.ttf"),
        "verdana": ("verdana.ttf", "verdanab.ttf", "verdanai.ttf", "verdanaz.ttf"),
        "tahoma": ("tahoma.ttf", "tahomabd.ttf", "tahoma.ttf", "tahomabd.ttf"),
        "trebuchet": ("trebuc.ttf", "trebucbd.ttf", "trebucit.ttf", "trebucbi.ttf"),
        "segoe": ("segoeui.ttf", "segoeuib.ttf", "segoeuii.ttf", "segoeuiz.ttf"),
        "courier": ("cour.ttf", "courbd.ttf", "couri.ttf", "courbi.ttf"),
        "consolas": ("consola.ttf", "consolab.ttf", "consolai.ttf", "consolaz.ttf"),
        "cambria": ("cambriab.ttf", "cambriab.ttf", "cambriai.ttf", "cambriaz.ttf"),
        "garamond": ("GARA.TTF", "GARABD.TTF", "GARAIT.TTF", "GARABD.TTF"),
    }
    idx = (3 if bold and italic else 1 if bold else 2 if italic else 0)
    for key, files in table.items():
        if key in f:
            candidate = fonts_dir / files[idx]
            if candidate.exists():
                return str(candidate)
            fallback = fonts_dir / files[0]
            if fallback.exists():
                return str(fallback)
    return None


def sample_bbox_bg_color(pix: fitz.Pixmap, bbox: tuple, text_rgb: tuple, page_w: float, page_h: float) -> str:
    """Sample true background color INSIDE the text bbox (avoids outer black table borders!)."""
    pw, ph = pix.width, pix.height
    sx = pw / max(1.0, page_w)
    sy = ph / max(1.0, page_h)
    x0, y0, x1, y1 = bbox
    ix0 = max(0, min(pw - 1, int(round(x0 * sx)) + 1))
    iy0 = max(0, min(ph - 1, int(round(y0 * sy)) + 1))
    ix1 = max(ix0 + 1, min(pw - 1, int(round(x1 * sx)) - 1))
    iy1 = max(iy0 + 1, min(ph - 1, int(round(y1 * sy)) - 1))

    # Sample a compact interior grid inside the text bounding box
    step_x = max(1, (ix1 - ix0) // 16)
    step_y = max(1, (iy1 - iy0) // 5)
    samples = []
    tr, tg, tb = text_rgb
    for py in range(iy0, iy1 + 1, step_y):
        for px in range(ix0, ix1 + 1, step_x):
            try:
                r, g, b = pix.pixel(px, py)[:3]
            except Exception:
                continue
            # Ignore pixels close to text foreground color (glyph strokes)
            if abs(r - tr) + abs(g - tg) + abs(b - tb) > 45:
                samples.append((r, g, b))

    if not samples:
        return "#ffffff"

    # Dominant (mode) quantized color inside box -> >75% of interior pixels are the true flat background
    counts: Dict[tuple, int] = {}
    for r, g, b in samples:
        key = (r // 6 * 6, g // 6 * 6, b // 6 * 6)
        counts[key] = counts.get(key, 0) + 1
    best_bucket = max(counts.items(), key=lambda kv: kv[1])[0]
    matched = [s for s in samples if (s[0] // 6 * 6, s[1] // 6 * 6, s[2] // 6 * 6) == best_bucket]
    ar = round(sum(s[0] for s in matched) / len(matched))
    ag = round(sum(s[1] for s in matched) / len(matched))
    ab = round(sum(s[2] for s in matched) / len(matched))
    return f"#{ar:02x}{ag:02x}{ab:02x}"


def split_script_segments(text: str, bbox: tuple) -> List[tuple]:
    """Split mixed non-ASCII (e.g. Hindi/Tamil/PUA) and ASCII/English text on the same span into separate editable blocks."""
    if not text or not text.strip():
        return []
    # Normalize common Latin typographic ligatures so English words like "Confirmation" stay intact
    for lig, rep in (("\ufb00", "ff"), ("\ufb01", "fi"), ("\ufb02", "fl"), ("\ufb03", "ffi"), ("\ufb04", "ffl")):
        text = text.replace(lig, rep)
    has_non_ascii = any(ord(c) > 127 for c in text)
    has_ascii_alpha = any(("a" <= c <= "z") or ("A" <= c <= "Z") for c in text)
    if not (has_non_ascii and has_ascii_alpha):
        return [(text, bbox)]

    # Split into runs: non-ASCII runs (with adjacent spaces/slashes) vs ASCII runs (e.g. "(Personal Detail)")
    parts = re.findall(r"[^\x00-\x7f][^\x00-\x7f0-9\s/()\-]*|[\x00-\x7f]+", text)
    # Re-group into contiguous non-ASCII vs ASCII chunks
    chunks = []
    for p in parts:
        is_na = any(ord(c) > 127 for c in p)
        if chunks and chunks[-1][0] == is_na:
            chunks[-1] = (is_na, chunks[-1][1] + p)
        else:
            # Attach leading/trailing whitespace cleanly
            if chunks and not p.strip():
                chunks[-1] = (chunks[-1][0], chunks[-1][1] + p)
            else:
                chunks.append((is_na, p))

    if len(chunks) <= 1:
        return [(text, bbox)]

    x0, y0, x1, y1 = bbox
    total_w = max(1.0, x1 - x0)
    total_len = max(1, len(text))
    result = []
    cur_x = x0
    for _, chunk_txt in chunks:
        frac = len(chunk_txt) / total_len
        w = total_w * frac
        if chunk_txt.strip():
            # Trim leading/trailing spaces from bbox
            lead = len(chunk_txt) - len(chunk_txt.lstrip())
            trail = len(chunk_txt) - len(chunk_txt.rstrip())
            cx0 = cur_x + (lead / max(1, len(chunk_txt))) * w
            cx1 = cur_x + w - (trail / max(1, len(chunk_txt))) * w
            result.append((chunk_txt.strip(), (cx0, y0, max(cx0 + 6.0, cx1), y1)))
        cur_x += w
    return result or [(text, bbox)]


def normalize_pdf_font_family(raw_font: str) -> str:
    """Strip PDF subset prefix (e.g. ABCDEF+Calibri-Bold) and map to clean web/PDF font name."""
    if not raw_font:
        return "Helvetica"
    name = re.sub(r"^[A-Z]{6}\+", "", raw_font.strip())
    low = name.lower()
    if "calibri" in low or "carlito" in low:
        return "Calibri"
    if "cambria" in low or "caladea" in low:
        return "Cambria"
    if "times" in low or "tiro" in low or "tinos" in low or "freeserif" in low or "nimbusrom" in low:
        return "Times New Roman"
    if "arial" in low or "arimo" in low or "freesans" in low or "liberation sans" in low or "liberationsans" in low:
        return "Arial"
    if "helvetica" in low or "helv" in low or "nimbus" in low:
        return "Helvetica"
    if "courier" in low or "cousine" in low or "freemono" in low or "mono" in low:
        return "Courier"
    if "consola" in low:
        return "Consolas"
    if "segoe" in low or "selawik" in low:
        return "Segoe UI"
    if "tahoma" in low:
        return "Tahoma"
    if "georgia" in low:
        return "Georgia"
    if "verdana" in low:
        return "Verdana"
    if "trebuchet" in low or "trebuc" in low:
        return "Trebuchet MS"
    if "dejavusans" in low or "dejavu sans" in low:
        return "DejaVu Sans"
    if "roboto" in low:
        return "Roboto"
    if "inter" in low:
        return "Inter"
    if "lato" in low:
        return "Lato"
    if "opensans" in low or "open sans" in low:
        return "Open Sans"
    if "poppins" in low:
        return "Poppins"
    if "montserrat" in low:
        return "Montserrat"
    if "source sans" in low or "sourcesans" in low:
        return "Source Sans 3"
    if "pt sans" in low or "ptsans" in low:
        return "PT Sans"
    if "pt serif" in low or "ptserif" in low:
        return "PT Serif"
    if "garamond" in low:
        return "Garamond"
    if "serif" in low or "palatino" in low:
        return "Times New Roman"
    cleaned = re.sub(r"[-,](Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Black|MT|PS).*$", "", name, flags=re.I)
    cleaned = re.sub(r"(MT|PSMT|PS)$", "", cleaned)
    return cleaned.strip() or "Helvetica"


def extract_single_page_metadata(doc: fitz.Document, page_idx: int) -> Dict[str, Any]:
    """Extract editable text, images, links, and form widgets for ONE single page."""
    page = doc[page_idx]
    rect = page.rect
    w, h = float(rect.width), float(rect.height)

    # Render 1.5x pixmap once for this page to sample exact interior background colors
    bg_pix = page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)

    # 1. Existing text runs grouped by matching style + script separation
    text_items = []
    text_dict = page.get_text("dict")
    for b_idx, block in enumerate(text_dict.get("blocks", [])):
        if block.get("type") != 0:
            continue
        for l_idx, line in enumerate(block.get("lines", [])):
            spans = [s for s in line.get("spans", []) if s.get("text", "")]
            if not spans:
                continue

            groups = []
            for s in spans:
                raw_f = s.get("font", "Helvetica")
                ff = normalize_pdf_font_family(raw_f)
                bold = any(k in raw_f.lower() for k in ("bold", "heavy", "demi", "semibold"))
                italic = any(k in raw_f.lower() for k in ("italic", "oblique"))
                sz = round(float(s.get("size", 12.0)), 1)
                col = int(s.get("color", 0))
                style_key = (ff, bold, italic, round(sz * 2) / 2, col)
                sb = s.get("bbox")
                if groups:
                    prev = groups[-1]
                    gap = sb[0] - prev["bbox"][2]
                    if prev["style"] == style_key and gap < max(14.0, sz * 1.4):
                        prev["text"] += s.get("text", "")
                        prev["bbox"] = (
                            min(prev["bbox"][0], sb[0]),
                            min(prev["bbox"][1], sb[1]),
                            max(prev["bbox"][2], sb[2]),
                            max(prev["bbox"][3], sb[3]),
                        )
                        continue
                groups.append({
                    "style": style_key,
                    "text": s.get("text", ""),
                    "bbox": tuple(sb),
                    "origin": s.get("origin") or (sb[0], sb[3]),
                    "ascender": float(s.get("ascender", 0.85)),
                    "descender": float(s.get("descender", -0.2)),
                    "rawFont": raw_f,
                    "fontFamily": ff,
                    "bold": bold,
                    "italic": italic,
                    "fontSize": float(s.get("size", 12.0)),
                    "colorInt": col,
                })

            for g_idx, grp in enumerate(groups):
                if not grp["text"].strip():
                    continue
                color_int = grp["colorInt"]
                tr, tg, tb = (color_int >> 16) & 255, (color_int >> 8) & 255, color_int & 255
                segments = split_script_segments(grp["text"], grp["bbox"])
                for s_idx, (seg_text, seg_bbox) in enumerate(segments):
                    bg_hex = sample_bbox_bg_color(bg_pix, seg_bbox, (tr, tg, tb), w, h)
                    text_items.append({
                        "id": f"orig-txt-{page_idx}-{b_idx}-{l_idx}-{g_idx}-{s_idx}",
                        "text": seg_text,
                        "x": seg_bbox[0],
                        "y": seg_bbox[1],
                        "originY": round(float(grp["origin"][1]), 2),
                        "ascender": round(grp["ascender"], 3),
                        "descender": round(grp["descender"], 3),
                        "width": max(8.0, seg_bbox[2] - seg_bbox[0]),
                        "height": max(8.0, seg_bbox[3] - seg_bbox[1]),
                        "fontSize": round(grp["fontSize"], 2),
                        "fontFamily": grp["fontFamily"],
                        "rawFont": grp["rawFont"],
                        "color": int_color_to_hex(color_int),
                        "bgColor": bg_hex,
                        "bold": grp["bold"],
                        "italic": grp["italic"],
                    })

    # 2. Existing images
    image_items = []
    try:
        for img_info in page.get_image_info(xrefs=True):
            bbox = img_info.get("bbox")
            xref = img_info.get("xref", 0)
            if bbox and xref:
                iw = bbox[2] - bbox[0]
                ih = bbox[3] - bbox[1]
                if iw > 8 and ih > 8:
                    image_items.append({
                        "id": f"orig-img-{page_idx}-{xref}",
                        "xref": xref,
                        "x": bbox[0],
                        "y": bbox[1],
                        "width": iw,
                        "height": ih,
                    })
    except Exception:
        pass

    # 3. Existing links
    link_items = []
    for lk_idx, lk in enumerate(page.get_links()):
        r = lk.get("from")
        if not r:
            continue
        kind = "url"
        target = lk.get("uri", "")
        if target.startswith("mailto:"):
            kind = "email"
            target = target[7:]
        elif target.startswith("tel:"):
            kind = "phone"
            target = target[4:]
        elif "page" in lk and lk["page"] is not None:
            kind = "page"
            target = str(lk["page"] + 1)
        link_items.append({
            "id": f"orig-link-{page_idx}-{lk_idx}",
            "x": r.x0,
            "y": r.y0,
            "width": r.width,
            "height": r.height,
            "kind": kind,
            "target": target,
        })

    # 4. Existing interactive form widgets
    form_items = []
    try:
        for w_idx, widget in enumerate(page.widgets() or []):
            r = widget.rect
            ft = widget.field_type
            kind = "text"
            if ft == fitz.PDF_WIDGET_TYPE_CHECKBOX:
                kind = "checkbox"
            elif ft == fitz.PDF_WIDGET_TYPE_RADIOBUTTON:
                kind = "radio"
            elif ft in (fitz.PDF_WIDGET_TYPE_COMBOBOX, fitz.PDF_WIDGET_TYPE_LISTBOX):
                kind = "dropdown"
            elif ft == fitz.PDF_WIDGET_TYPE_SIGNATURE:
                kind = "signature"
            elif ft == fitz.PDF_WIDGET_TYPE_TEXT and (widget.field_flags & 4096):
                kind = "textarea"
            choices = []
            if widget.choice_values:
                for c in widget.choice_values:
                    choices.append(c[0] if isinstance(c, (list, tuple)) else str(c))
            form_items.append({
                "id": f"orig-ff-{page_idx}-{w_idx}",
                "name": widget.field_name or f"field_{page_idx + 1}_{w_idx + 1}",
                "kind": kind,
                "x": r.x0,
                "y": r.y0,
                "width": max(14.0, r.width),
                "height": max(14.0, r.height),
                "value": widget.field_value or "",
                "choices": choices,
                "fontSize": float(widget.text_fontsize or 12) or 12.0,
                "required": bool(widget.field_flags & 2),
                "maxLength": int(widget.text_maxlen or 0),
                "existing": True,
            })
    except Exception:
        pass

    return {
        "pageNum": page_idx + 1,
        "originalPageNum": page_idx + 1,
        "width": w,
        "height": h,
        "rotation": page.rotation,
        "metaLoaded": True,
        "textItems": text_items,
        "imageItems": image_items,
        "linkItems": link_items,
        "formItems": form_items,
    }


def extract_document_metadata(pdf_path: Path) -> Dict[str, Any]:
    """Fast upload scanner: eager for small PDFs (<=15 pages), instant lazy shells for large PDFs (up to 2,000 pages)."""
    doc = fitz.open(str(pdf_path))
    total_pages = len(doc)
    if total_pages > MAX_PAGES:
        doc.close()
        raise ValueError(f"PDF has {total_pages} pages, which exceeds the {MAX_PAGES}-page limit.")

    lazy_mode = total_pages > EAGER_META_THRESHOLD
    pages_info = []
    for page_idx in range(total_pages):
        if lazy_mode:
            page = doc[page_idx]
            rect = page.rect
            pages_info.append({
                "pageNum": page_idx + 1,
                "originalPageNum": page_idx + 1,
                "width": float(rect.width),
                "height": float(rect.height),
                "rotation": page.rotation,
                "metaLoaded": False,
                "textItems": [],
                "imageItems": [],
                "linkItems": [],
                "formItems": [],
            })
        else:
            pages_info.append(extract_single_page_metadata(doc, page_idx))

    attachments = []
    try:
        for name in doc.embfile_names():
            info = doc.embfile_info(name)
            attachments.append({
                "name": name,
                "filename": info.get("filename", name),
                "size": info.get("size", 0),
            })
    except Exception:
        pass

    doc.close()
    return {
        "pageCount": len(pages_info),
        "lazyMode": lazy_mode,
        "pages": pages_info,
        "attachments": attachments,
    }


@app.post("/api/files")
async def upload_file(file: Optional[UploadFile] = File(None), url: Optional[str] = Form(None)):
    file_id = uuid.uuid4().hex[:12].upper()
    if file is not None:
        raw_name = file.filename or "document.pdf"
        safe_name = re.sub(r"[^a-zA-Z0-9._\- ]+", "_", raw_name)
        if not safe_name.lower().endswith(".pdf"):
            safe_name += ".pdf"
        data = await file.read()
    elif url:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = resp.read()
            safe_name = os.path.basename(url.split("?")[0]) or "remote_document.pdf"
            if not safe_name.lower().endswith(".pdf"):
                safe_name += ".pdf"
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Failed to fetch PDF from URL: {exc}")
    else:
        raise HTTPException(status_code=400, detail="Provide a PDF file or URL")

    if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status_code=400, detail=f"File size exceeds {MAX_UPLOAD_MB} MB limit.")

    dest = UPLOADS_DIR / f"{file_id}.pdf"
    dest.write_bytes(data)

    # Validate PDF & extract lightweight page metadata in worker thread (never blocks event loop)
    try:
        meta = await asyncio.to_thread(extract_document_metadata, dest)
    except ValueError as ve:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Invalid or encrypted PDF file: {exc}")

    FILES_DB[file_id] = {
        "id": file_id,
        "filename": safe_name,
        "path": str(dest),
        "created_at": time.time(),
    }
    return {"fileId": file_id, "filename": safe_name, **meta}


@app.post("/api/files/blank")
async def create_blank_file():
    file_id = uuid.uuid4().hex[:12].upper()
    dest = UPLOADS_DIR / f"{file_id}.pdf"
    doc = fitz.open()
    doc.new_page(width=595.28, height=841.89)  # Standard A4
    doc.save(str(dest))
    doc.close()

    meta = extract_document_metadata(dest)
    FILES_DB[file_id] = {
        "id": file_id,
        "filename": "new_document.pdf",
        "path": str(dest),
        "created_at": time.time(),
    }
    return {"fileId": file_id, "filename": "new_document.pdf", **meta}


@app.get("/api/files/{file_id}/pdf")
async def get_raw_pdf(file_id: str):
    entry = FILES_DB.get(file_id)
    if not entry or not Path(entry["path"]).exists():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(entry["path"], media_type="application/pdf", filename=entry["filename"])


@app.get("/api/files/{file_id}/page/{page_num}/meta")
async def get_page_metadata(file_id: str, page_num: int):
    """On-demand single-page metadata extraction for Lazy Loading large PDFs."""
    entry = FILES_DB.get(file_id)
    if not entry or not Path(entry["path"]).exists():
        raise HTTPException(status_code=404, detail="File not found")
    cache_key = (file_id, page_num)
    if cache_key in PAGE_META_CACHE:
        return PAGE_META_CACHE[cache_key]

    def _extract():
        doc = fitz.open(entry["path"])
        if page_num < 1 or page_num > len(doc):
            doc.close()
            raise IndexError("Page out of range")
        res = extract_single_page_metadata(doc, page_num - 1)
        doc.close()
        return res

    try:
        data = await asyncio.to_thread(_extract)
    except IndexError:
        raise HTTPException(status_code=404, detail="Page out of range")
    PAGE_META_CACHE[cache_key] = data
    return data


@app.get("/api/files/{file_id}/page/{page_num}")
async def render_page_png(file_id: str, page_num: int, scale: float = 2.0):
    entry = FILES_DB.get(file_id)
    if not entry or not Path(entry["path"]).exists():
        raise HTTPException(status_code=404, detail="File not found")
    doc = fitz.open(entry["path"])
    if page_num < 1 or page_num > len(doc):
        doc.close()
        raise HTTPException(status_code=404, detail="Page out of range")
    page = doc[page_num - 1]
    mat = fitz.Matrix(scale, scale)
    pix = page.get_pixmap(matrix=mat, alpha=False)
    png_bytes = pix.tobytes("png")
    doc.close()
    return Response(content=png_bytes, media_type="image/png")


@app.post("/api/files/{file_id}/detect-fields")
async def detect_static_form_fields(file_id: str):
    """Auto-detect static form fields (underlines, empty rectangles, checkboxes) via PyMuPDF drawings."""
    entry = FILES_DB.get(file_id)
    if not entry or not Path(entry["path"]).exists():
        raise HTTPException(status_code=404, detail="File not found")
    doc = fitz.open(entry["path"])
    detected = []
    for p_idx in range(len(doc)):
        page = doc[p_idx]
        drawings = page.get_drawings()
        seen_rects = []
        for d in drawings:
            r = d.get("rect")
            if not r:
                continue
            rw, rh = r.width, r.height
            # Checkbox candidate: small square 8..22pt
            if 8 <= rw <= 22 and 8 <= rh <= 22 and abs(rw - rh) <= 4:
                kind = "checkbox"
                box = (r.x0, r.y0, rw, rh)
            # Horizontal underline candidate: wide thin line
            elif rw >= 60 and rh <= 3.5:
                kind = "text"
                box = (r.x0, max(0, r.y0 - 18), rw, 18.0)
            # Input box rectangle candidate
            elif 60 <= rw <= 480 and 14 <= rh <= 34:
                kind = "text"
                box = (r.x0 + 2, r.y0 + 2, rw - 4, rh - 4)
            else:
                continue

            # Deduplicate overlapping detections
            if any(abs(box[0] - s[0]) < 8 and abs(box[1] - s[1]) < 8 for s in seen_rects):
                continue
            seen_rects.append(box)
            detected.append({
                "originalPageNum": p_idx + 1,
                "kind": kind,
                "x": round(box[0], 1),
                "y": round(box[1], 1),
                "width": round(box[2], 1),
                "height": round(box[3], 1),
                "name": f"auto_field_{p_idx + 1}_{len(seen_rects)}",
            })
            if len(seen_rects) >= 40:
                break
    doc.close()
    return {"fields": detected}


class TaskPayload(BaseModel):
    fileId: str
    filename: Optional[str] = None
    pages: List[Dict[str, Any]]
    attachments: Optional[List[Dict[str, Any]]] = None
    deletedAttachments: Optional[List[str]] = None


@app.post("/api/tasks")
async def apply_pdf_edits(payload: TaskPayload):
    """Compile all client-side edits into a genuine edited PDF using PyMuPDF."""
    entry = FILES_DB.get(payload.fileId)
    if not entry or not Path(entry["path"]).exists():
        raise HTTPException(status_code=404, detail="Source PDF not found")

    src_doc = fitz.open(entry["path"])
    out_doc = fitz.open()

    # Preserve existing attachments unless deleted
    deleted_att = set(payload.deletedAttachments or [])
    try:
        for name in src_doc.embfile_names():
            if name not in deleted_att:
                buf = src_doc.embfile_get(name)
                out_doc.embfile_add(name, buf, filename=name)
    except Exception:
        pass

    # Add newly uploaded attachments
    for att in (payload.attachments or []):
        if att.get("dataUrl") and att.get("name"):
            try:
                raw = decode_data_url(att["dataUrl"])
                out_doc.embfile_add(att["name"], raw, filename=att["name"])
            except Exception:
                pass

    # Build output pages in the user's exact page order (supports insert, delete, reorder, rotate)
    for page_spec in payload.pages:
        if page_spec.get("deleted"):
            continue
        orig_num = page_spec.get("originalPageNum")
        if orig_num and 1 <= orig_num <= len(src_doc):
            out_doc.insert_pdf(src_doc, from_page=orig_num - 1, to_page=orig_num - 1)
            page = out_doc[-1]
        else:
            w = float(page_spec.get("width", 595.28))
            h = float(page_spec.get("height", 841.89))
            page = out_doc.new_page(width=w, height=h)

        # Apply rotation if changed
        rot = int(page_spec.get("rotation", 0)) % 360
        if rot:
            page.set_rotation(rot)

        # 1. Delete existing PDF images marked for deletion
        for del_img in page_spec.get("deletedImages", []):
            xref = del_img.get("xref")
            if xref:
                try:
                    page.delete_image(int(xref))
                except Exception:
                    r = fitz.Rect(del_img["x"], del_img["y"], del_img["x"] + del_img["width"], del_img["y"] + del_img["height"])
                    page.draw_rect(r, color=None, fill=(1, 1, 1))

        # 2. Redact modified or deleted original text blocks using their sampled original background color
        redactions_applied = False
        for mod_txt in page_spec.get("modifiedOriginalTexts", []):
            r = fitz.Rect(
                float(mod_txt["origX"]) - 0.8,
                float(mod_txt["origY"]) - 0.8,
                float(mod_txt["origX"]) + float(mod_txt["origWidth"]) + 1.5,
                float(mod_txt["origY"]) + float(mod_txt["origHeight"]) + 0.8,
            )
            bg_fill = hex_to_rgb01(mod_txt.get("bgColor"), (1.0, 1.0, 1.0)) or (1.0, 1.0, 1.0)
            page.add_redact_annot(r, fill=bg_fill)
            redactions_applied = True
        if redactions_applied:
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)

        # 3. Whiteouts & Vector Shapes (drawLayer)
        for shp in page_spec.get("shapes", []):
            kind = shp.get("kind", "rectangle")
            x, y = float(shp["x"]), float(shp["y"])
            w, h = float(shp.get("width", 50)), float(shp.get("height", 50))
            stroke_rgb = hex_to_rgb01(shp.get("borderColor"))
            fill_rgb = hex_to_rgb01(shp.get("bgColor"))
            bw = float(shp.get("borderWidth", 2))
            rect = fitz.Rect(x, y, x + w, y + h)

            if kind == "whiteout":
                page.draw_rect(rect, color=stroke_rgb if bw > 0 else None, fill=fill_rgb or (1, 1, 1), width=bw)
            elif kind == "rectangle":
                page.draw_rect(rect, color=stroke_rgb, fill=fill_rgb, width=bw)
            elif kind == "ellipse":
                page.draw_oval(rect, color=stroke_rgb, fill=fill_rgb, width=bw)
            elif kind in ("line", "arrow"):
                x1 = float(shp.get("x1", x))
                y1 = float(shp.get("y1", y))
                x2 = float(shp.get("x2", x + w))
                y2 = float(shp.get("y2", y + h))
                c = stroke_rgb or (0, 0, 0)
                page.draw_line(fitz.Point(x1, y1), fitz.Point(x2, y2), color=c, width=max(1.0, bw))
                if kind == "arrow":
                    angle = math.atan2(y2 - y1, x2 - x1)
                    head_len = max(10.0, bw * 4.0)
                    p1 = fitz.Point(x2 - head_len * math.cos(angle - math.pi / 6), y2 - head_len * math.sin(angle - math.pi / 6))
                    p2 = fitz.Point(x2 - head_len * math.cos(angle + math.pi / 6), y2 - head_len * math.sin(angle + math.pi / 6))
                    page.draw_polyline([p1, fitz.Point(x2, y2), p2], color=c, width=max(1.0, bw))

        # 4. Freehand strokes (highlight & draw)
        for stroke in page_spec.get("strokes", []):
            pts = stroke.get("points", [])
            if len(pts) < 2:
                continue
            c = hex_to_rgb01(stroke.get("color"), (0, 0, 0))
            width = float(stroke.get("width", 2.5))
            opacity = float(stroke.get("opacity", 1.0))
            fitz_pts = [fitz.Point(float(p["x"]), float(p["y"])) for p in pts]
            shape = page.new_shape()
            shape.draw_polyline(fitz_pts)
            shape.finish(color=c, width=width, stroke_opacity=opacity, lineCap=1, lineJoin=1)
            shape.commit()

        # 5. Text annotations (highlight, underline, strikeout)
        for ann in page_spec.get("annotations", []):
            kind = ann.get("kind")
            r = fitz.Rect(float(ann["x"]), float(ann["y"]), float(ann["x"]) + float(ann["width"]), float(ann["y"]) + float(ann["height"]))
            c = hex_to_rgb01(ann.get("color"), (1.0, 0.84, 0.0))
            if kind == "highlight":
                shape = page.new_shape()
                shape.draw_rect(r)
                shape.finish(color=None, fill=c, fill_opacity=0.38)
                shape.commit()
            elif kind == "underline":
                page.draw_line(fitz.Point(r.x0, r.y1 - 1), fitz.Point(r.x1, r.y1 - 1), color=c, width=1.6)
            elif kind == "strikeout":
                mid_y = (r.y0 + r.y1) / 2.0
                page.draw_line(fitz.Point(r.x0, mid_y), fitz.Point(r.x1, mid_y), color=c, width=1.6)

        # 6. Images, Stamps, Signatures, and Form Symbols (X, Check, Dot)
        for img in page_spec.get("images", []):
            data_url = img.get("dataUrl")
            if not data_url:
                continue
            try:
                raw_bytes = decode_data_url(data_url)
                pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGBA")
                angle = float(img.get("rotation", 0))
                if angle % 360 != 0:
                    pil_img = pil_img.rotate(-angle, expand=True, resample=Image.Resampling.BICUBIC)
                buf = io.BytesIO()
                pil_img.save(buf, format="PNG")
                r = fitz.Rect(float(img["x"]), float(img["y"]), float(img["x"]) + float(img["width"]), float(img["y"]) + float(img["height"]))
                page.insert_image(r, stream=buf.getvalue(), keep_proportion=False)
            except Exception:
                pass

        # 7. New & Edited Text Blocks (exact baseline + real system TrueType font when available)
        for txt in page_spec.get("texts", []):
            content = txt.get("text", "")
            if not content or not content.strip():
                continue
            x, y = float(txt["x"]), float(txt["y"])
            fs = max(4.0, float(txt.get("fontSize", 12)))
            color = hex_to_rgb01(txt.get("color"), (0, 0, 0))
            ff_name = txt.get("fontFamily", "Helvetica")
            is_bold = bool(txt.get("bold"))
            is_italic = bool(txt.get("italic"))
            fontfile = resolve_system_fontfile(ff_name, is_bold, is_italic)
            fontname = map_font_name(ff_name, is_bold, is_italic)
            lines = content.splitlines()
            line_height = fs * 1.22
            first_baseline = float(txt["originY"]) if txt.get("originY") is not None else (y + fs * 0.85)
            for idx, ln in enumerate(lines):
                baseline_y = first_baseline + idx * line_height
                inserted = False
                if fontfile:
                    try:
                        safe_alias = f"sys_{re.sub(r'[^a-z0-9]', '', ff_name.lower())}_{int(is_bold)}{int(is_italic)}"
                        page.insert_font(fontname=safe_alias, fontfile=fontfile)
                        page.insert_text(
                            fitz.Point(x, baseline_y),
                            ln,
                            fontsize=fs,
                            fontname=safe_alias,
                            color=color,
                        )
                        inserted = True
                    except Exception:
                        inserted = False
                if not inserted:
                    page.insert_text(
                        fitz.Point(x, baseline_y),
                        ln,
                        fontsize=fs,
                        fontname=fontname,
                        color=color,
                    )
            # If text has an attached hyperlink
            if txt.get("linkUrl"):
                est_w = max(40.0, float(txt.get("width", len(content) * fs * 0.55)))
                est_h = max(fs * 1.2, len(lines) * line_height)
                page.insert_link({
                    "kind": fitz.LINK_URI,
                    "from": fitz.Rect(x, y, x + est_w, y + est_h),
                    "uri": txt["linkUrl"],
                })

        # 8. Clickable Links
        for lk in page_spec.get("links", []):
            r = fitz.Rect(float(lk["x"]), float(lk["y"]), float(lk["x"]) + float(lk["width"]), float(lk["y"]) + float(lk["height"]))
            kind = lk.get("kind", "url")
            target = (lk.get("target") or "").strip()
            if not target:
                continue
            if kind == "page":
                try:
                    p_target = max(0, int(target) - 1)
                    page.insert_link({"kind": fitz.LINK_GOTO, "from": r, "page": p_target})
                except ValueError:
                    pass
            else:
                uri = target
                if kind == "email" and not uri.startswith("mailto:"):
                    uri = f"mailto:{uri}"
                elif kind == "phone" and not uri.startswith("tel:"):
                    uri = f"tel:{uri}"
                elif kind == "url" and not re.match(r"^https?://", uri, re.I):
                    uri = f"https://{uri}"
                page.insert_link({"kind": fitz.LINK_URI, "from": r, "uri": uri})

        # 9. Interactive PDF Form Fields (AcroForm widgets)
        for ff in page_spec.get("forms", []):
            if ff.get("deleted"):
                continue
            kind = ff.get("kind", "text")
            r = fitz.Rect(float(ff["x"]), float(ff["y"]), float(ff["x"]) + float(ff["width"]), float(ff["y"]) + float(ff["height"]))
            widget = fitz.Widget()
            widget.rect = r
            widget.field_name = ff.get("name") or f"field_{uuid.uuid4().hex[:6]}"
            widget.border_color = hex_to_rgb01(ff.get("borderColor"), (0.2, 0.5, 0.9))
            widget.fill_color = hex_to_rgb01(ff.get("bgColor"), (0.93, 0.96, 1.0))
            widget.text_color = hex_to_rgb01(ff.get("textColor"), (0, 0, 0))
            widget.text_fontsize = float(ff.get("fontSize", 11))
            widget.border_width = 1
            if ff.get("required"):
                widget.field_flags |= 2
            if ff.get("maxLength"):
                widget.text_maxlen = int(ff["maxLength"])
            if ff.get("combCount") and int(ff["combCount"]) > 0:
                widget.field_flags |= (1 << 24)  # PDF Comb flag
                widget.text_maxlen = int(ff["combCount"])
            align_map = {"left": 0, "center": 1, "right": 2}
            if ff.get("textAlign") in align_map:
                try:
                    widget.text_align = align_map[ff["textAlign"]]
                except Exception:
                    pass

            if kind == "checkbox":
                widget.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
                widget.field_value = bool(ff.get("checked"))
            elif kind == "radio":
                widget.field_type = fitz.PDF_WIDGET_TYPE_RADIOBUTTON
                widget.field_value = bool(ff.get("checked"))
            elif kind == "dropdown":
                widget.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
                choices = ff.get("choices") or ["Option 1", "Option 2", "Option 3"]
                widget.choice_values = choices
                widget.field_value = ff.get("value") or (choices[0] if choices else "")
            elif kind == "signature":
                widget.field_type = fitz.PDF_WIDGET_TYPE_SIGNATURE
            else:
                widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
                if kind == "textarea":
                    widget.field_flags |= 4096
                widget.field_value = str(ff.get("value", ""))

            try:
                page.add_widget(widget)
            except Exception:
                # Fallback visual rendering if widget creation conflicts
                page.draw_rect(r, color=(0.2, 0.5, 0.9), fill=(0.95, 0.97, 1.0), width=1)

        # 10. Sticky Comments (PDF Text Annotations)
        for cmt in page_spec.get("comments", []):
            text_val = (cmt.get("text") or "").strip()
            if not text_val:
                continue
            pt = fitz.Point(float(cmt["x"]), float(cmt["y"]))
            try:
                annot = page.add_text_annot(pt, text_val, icon="Comment")
                annot.set_info(title=cmt.get("author", "User"))
                annot.update()
            except Exception:
                pass

    task_id = f"{uuid.uuid4().hex[:8].upper()}-{time.strftime('%Y%m%d%H%M')}"
    out_filename = payload.filename or entry["filename"]
    if not out_filename.lower().endswith(".pdf"):
        out_filename += ".pdf"
    out_path = OUTPUTS_DIR / f"{task_id}.pdf"
    out_doc.save(str(out_path), garbage=3, deflate=True)
    out_doc.close()
    src_doc.close()

    TASKS_DB[task_id] = {
        "taskId": task_id,
        "filename": out_filename,
        "path": str(out_path),
        "size": out_path.stat().st_size,
        "created_at": time.time(),
    }
    return {
        "taskId": task_id,
        "status": "DONE",
        "filename": out_filename,
        "size": TASKS_DB[task_id]["size"],
        "downloadUrl": f"/api/tasks/{task_id}/download/{out_filename}",
    }


@app.get("/api/tasks/{task_id}/download/{filename}")
async def download_task_result(task_id: str, filename: str, v: Optional[str] = None):
    task = TASKS_DB.get(task_id)
    if not task or not Path(task["path"]).exists():
        raise HTTPException(status_code=404, detail="Compiled PDF not found")
    headers = {}
    if v == "true":
        headers["Content-Disposition"] = f'inline; filename="{filename}"'
    else:
        headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return FileResponse(task["path"], media_type="application/pdf", headers=headers)


# Serve static frontend
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
@app.get("/pdf-editor")
async def serve_index():
    return FileResponse(str(STATIC_DIR / "index.html"))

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

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
STORAGE_DIR = BASE_DIR / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"
OUTPUTS_DIR = STORAGE_DIR / "outputs"

for d in (STORAGE_DIR, UPLOADS_DIR, OUTPUTS_DIR):
    d.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="NicoPDF Editor API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory registry of uploaded files and compiled tasks
FILES_DB: Dict[str, Dict[str, Any]] = {}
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


def normalize_pdf_font_family(raw_font: str) -> str:
    """Strip PDF subset prefix (e.g. ABCDEF+Calibri-Bold) and map to clean web/PDF font name."""
    if not raw_font:
        return "Helvetica"
    # Strip 6-letter subset prefix like BCDEEE+
    name = re.sub(r"^[A-Z]{6}\+", "", raw_font.strip())
    low = name.lower()
    if "calibri" in low or "carlito" in low:
        return "Calibri"
    if "cambria" in low or "caladea" in low:
        return "Cambria"
    if "times" in low or "tiro" in low or "nimbusrom" in low:
        return "Times New Roman"
    if "arial" in low or "liberation sans" in low or "liberationsans" in low:
        return "Arial"
    if "helvetica" in low or "helv" in low or "nimbus" in low:
        return "Helvetica"
    if "courier" in low or "mono" in low or "consola" in low:
        return "Courier"
    if "georgia" in low:
        return "Georgia"
    if "verdana" in low:
        return "Verdana"
    if "trebuchet" in low:
        return "Trebuchet MS"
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
    if "serif" in low or "garamond" in low or "palatino" in low:
        return "Georgia"
    # Strip style suffixes like -Bold, -Italic, MT, PS
    cleaned = re.sub(r"[-,](Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Black|MT|PS).*$", "", name, flags=re.I)
    cleaned = re.sub(r"(MT|PSMT|PS)$", "", cleaned)
    return cleaned.strip() or "Helvetica"


def extract_document_metadata(pdf_path: Path) -> Dict[str, Any]:
    """Extract all editable elements per page matching Sejda's 6-layer model."""
    doc = fitz.open(str(pdf_path))
    pages_info = []

    for page_idx in range(len(doc)):
        page = doc[page_idx]
        rect = page.rect
        w, h = float(rect.width), float(rect.height)

        # 1. Existing text lines/blocks for inline editing & Find/Replace
        text_items = []
        text_dict = page.get_text("dict")
        for b_idx, block in enumerate(text_dict.get("blocks", [])):
            if block.get("type") != 0:
                continue
            for l_idx, line in enumerate(block.get("lines", [])):
                spans = line.get("spans", [])
                if not spans:
                    continue
                full_text = "".join(s.get("text", "") for s in spans)
                if not full_text.strip():
                    continue
                # Pick the dominant (longest non-space) span for accurate font/size/color
                dominant = max(spans, key=lambda s: len(s.get("text", "").strip()))
                raw_font = dominant.get("font", "Helvetica")
                bbox = line.get("bbox", dominant.get("bbox"))
                flags = dominant.get("flags", 0)
                text_items.append({
                    "id": f"orig-txt-{page_idx}-{b_idx}-{l_idx}",
                    "text": full_text,
                    "x": bbox[0],
                    "y": bbox[1],
                    "width": max(10.0, bbox[2] - bbox[0]),
                    "height": max(10.0, bbox[3] - bbox[1]),
                    "fontSize": round(float(dominant.get("size", 12.0)), 2),
                    "fontFamily": normalize_pdf_font_family(raw_font),
                    "rawFont": raw_font,
                    "color": int_color_to_hex(int(dominant.get("color", 0))),
                    "bold": any(k in raw_font.lower() for k in ("bold", "heavy", "demi", "semibold", "medi")),
                    "italic": any(k in raw_font.lower() for k in ("italic", "oblique")),
                })

        # 2. Existing images (for Delete Existing Image tool)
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

        pages_info.append({
            "pageNum": page_idx + 1,
            "originalPageNum": page_idx + 1,
            "width": w,
            "height": h,
            "rotation": page.rotation,
            "textItems": text_items,
            "imageItems": image_items,
            "linkItems": link_items,
            "formItems": form_items,
        })

    # 5. Embedded file attachments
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

    dest = UPLOADS_DIR / f"{file_id}.pdf"
    dest.write_bytes(data)

    # Validate PDF
    try:
        meta = extract_document_metadata(dest)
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

        # 2. Redact modified or deleted original text blocks (clean whiteout behind edited text)
        redactions_applied = False
        for mod_txt in page_spec.get("modifiedOriginalTexts", []):
            r = fitz.Rect(
                float(mod_txt["origX"]) - 1,
                float(mod_txt["origY"]) - 1,
                float(mod_txt["origX"]) + float(mod_txt["origWidth"]) + 2,
                float(mod_txt["origY"]) + float(mod_txt["origHeight"]) + 1,
            )
            page.add_redact_annot(r, fill=(1, 1, 1))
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

        # 7. New & Edited Text Blocks
        for txt in page_spec.get("texts", []):
            content = txt.get("text", "")
            if not content or not content.strip():
                continue
            x, y = float(txt["x"]), float(txt["y"])
            fs = max(4.0, float(txt.get("fontSize", 12)))
            color = hex_to_rgb01(txt.get("color"), (0, 0, 0))
            fontname = map_font_name(txt.get("fontFamily", "Helvetica"), bool(txt.get("bold")), bool(txt.get("italic")))
            lines = content.splitlines()
            line_height = fs * 1.25
            for idx, ln in enumerate(lines):
                baseline_y = y + fs * 0.9 + idx * line_height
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

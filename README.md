# ChennaiTechsPDF — Online PDF Editor

Full-featured local web PDF editor built with **FastAPI + PyMuPDF (fitz)** and a clean 6-layer browser editing workspace.

## Features
- **Text Editing**: Inline editing of existing PDF text preserving original font/size/color, new text boxes, Bold/Italic/Font Family/Color Picker + Eyedropper, and **Find & Replace**.
- **Links**: External URL, email, phone, and internal page links.
- **Forms**: Symbols (X-mark, Checkmark, Dot), interactive AcroForm fields (Text, Multiline, Dropdown, Radio, Checkbox, Signature box), auto-detect static fields, Form Edit mode, and Tab Order editor.
- **Images & Stamps**: Image upload, delete existing PDF images, custom SVG/PNG Stamp creator, rotate, duplicate, and repeat on all pages.
- **Sign**: 4-tab Signature creator (Type with handwriting fonts, Draw canvas, Upload image, Camera capture).
- **Whiteout, Shapes & Annotate**: Whiteout, Ellipse/Rectangle/Line/Arrow, Highlight/Underline/Strikeout, Freehand Highlight & Draw, and Sticky Comments.
- **Page Management & Selective Undo**: Insert/Delete/Rotate/Zoom pages, Navigator/Attachments/Comments drawers, and non-linear selective Undo Changes modal.

## Quick Start
```bash
pip install -r requirements.txt
python run.py
```
Open `http://127.0.0.1:8080` in your browser.

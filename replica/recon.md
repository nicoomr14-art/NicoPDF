# Recon map: Sejda Online PDF Editor (Web)

Scope: Online PDF Editor (`/pdf-editor`) — full in-browser PDF editing, inline text editing, form filling & creation, signing, stamping, whiteout, annotations, shapes, page management, selective undo, and PDF compilation/download.
For: NicoPDF (`sejda-pdf-editor-clone`) — high-accuracy clean-room web PDF editor.
Date: 2026-12-30

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | Live PDF Editor (public, no login) | https://www.sejda.com/pdf-editor | Landing hero, upload sources, blank document launch, full 9-tool editor workspace, modals, drawers, and Results screen |
| 2 | Pricing & tier limits | https://www.sejda.com/upgrade | Free limits (200 pages / 50 MB / 3 tasks/hr) vs Web Week/Monthly/Annual plans |
| 3 | Help & how-to sections | https://www.sejda.com/pdf-editor#how-to | Feature list: edit text, add image, fill forms, links, whiteout, shapes, find & replace, annotate, sign |
| 4 | Desktop comparison page | https://www.sejda.com/desktop | Clarifies web vs offline desktop split |

## Core loop

Upload a PDF (or start blank), edit existing text/forms/images/annotations directly on the rendered pages with zero layout distortion, click **Apply changes**, and download the compiled PDF.

## Screens

| ID | screen | route / how to reach | purpose | key components | states seen |
| --- | --- | --- | --- | --- | --- |
| S01 | Landing / Upload Hero | `/pdf-editor` | Upload PDF from computer, cloud/URL, or start blank | Top navbar, Hero H1 + BETA badge, Split green Upload CTA + dropdown, Blank doc link, Drag-and-drop zone, How-to sections | empty, drag-over, uploading/loading, invalid-file error |
| S02 | URL Import Modal | S01 -> Upload dropdown -> Web Address (URL) | Load a remote PDF via URL | Modal dialog, URL input, Cancel/Open buttons | empty, loading, fetch error |
| S03 | Editor Workspace | After upload or Blank doc | Main single-column scrollable PDF canvas with 6-layer overlay | Sticky 9-group `#tools-menu`, black `"Press ESC to cancel"` mode pill, per-page bar (Page N, Delete, Zoom +/-, Rotate L/R), `"Insert page here"` dividers, `#thumbs-menu` right icon stack, bottom `"Apply changes >"` bar | loading, blank page, multi-page PDF, active placement mode, Fill & Sign mode |
| S04 | Text Contextual Toolbar & Color Picker | S03 -> Click existing or new text | Format text inline without cluttering main toolbar | Bold, Italic, Font Size input, Font Family select + "More fonts...", 70-swatch Material Color Picker + Hex + Eyedropper, Create Link, Move, Duplicate, Delete | default, active bold/italic, color picker open, blurred (box hidden until hover) |
| S05 | More Fonts Modal | S04 -> Font Family -> "More fonts..." | Search and enable additional Google Fonts | Search input, scrollable checkbox list of Google Fonts, Ok/Cancel | default, filtered, empty search |
| S06 | Find & Replace Modal | S03 -> Text caret -> Find & Replace | Search & replace text across all pages | Find input, Replace input, Match case & Include links checkboxes, Find / Replace / Replace all buttons, match count status | empty, matches found, 0 matches, replaced |
| S07 | Link Properties Popover/Modal | S03 -> Links -> drag rect (or click existing link) | Configure clickable PDF hyperlink | Radio options (External URL, Email, Phone, Internal page), target input, Delete link, Save/Close | new, editing existing, invalid target |
| S08 | Form Field Properties & Tab Order Modals | S03 -> Forms -> Field Props / Change tab order | Configure AcroForm widget attributes and keyboard tab sequence | Field name, Comb boxes (`Divide into N boxes`), Max length, Mandatory checkbox, Dropdown choices; Tab Order modal with Sort by rows / Sort by columns / drag reorder | empty, filled, edit mode vs fill mode, auto-detect loading |
| S09 | Create Stamp Modal | S03 -> Images -> New Stamp | Create custom rounded bordered SVG/PNG stamp | Live SVG preview, Subject input, Author input, Date/Time format select (5 presets), 7 color circles, Save/Cancel | default ("Approved"), customized |
| S10 | Create Signature Modal (4 Tabs) | S03 -> Sign -> New Signature | Create reusable signature via Type, Draw, Upload, or Camera | 4 tabs (`Type`, `Draw`, `Upload Image`, `Camera`), 7 ink colors, 12+ handwriting font cards, drawing canvas + Clear, file picker, webcam capture, Save | Type active, Draw empty/drawn, Upload preview, Camera active/denied |
| S11 | Shape / Whiteout Contextual Toolbar | S03 -> Click placed shape or whiteout | Style vector shapes and whiteouts | Border width (`0px`–`12px`), Border color, Fill/Background color (with transparent), Duplicate, Delete | default, color picker open |
| S12 | Image / Signature Contextual Toolbar | S03 -> Click placed image/stamp/signature | Transform & repeat placed media | Rotate 90°, Duplicate, `Repeat on all pages` checkbox, Delete, corner resize handle | default, repeated across pages |
| S13 | Undo Changes Modal | S03 -> Undo | Selective non-linear undo across session | Chronological table (checkbox, tool icon + edit snippet, `HH:MM:SS` timestamp, `Page N`), green `"Revert selected"` button | empty ("No changes"), populated, partial selection |
| S14 | Right-Side Drawers (Navigator / Attachments / Comments) | S03 -> `#thumbs-menu` icons | Quick page jump, embedded file attachments, comment list | Page jump input + thumbnails; Attachment list + upload/delete; Comment cards with page jump & delete | collapsed, Navigator open, Attachments open, Comments open |
| S15 | Compiling / Processing Overlay | S03 -> Click `"Apply changes >"` | Feedback while backend compiles edits into PDF | Centered spinner + status message | loading, error retry |
| S16 | Results & Download Screen | After S15 completes | Preview, rename, download, or print compiled PDF | Green check + `"Your document is ready"`, inline filename rename, green Download button, Print, embedded live PDF preview, Back to editing, Start over | ready, renamed, preview loaded |

## Flows

```
F01 Inline Edit Existing PDF Text (Core Loop)
    S01 (Upload PDF) -> S03 (Click existing text line) -> S04 (Type edits / adjust font/color) -> S03 (Click Apply changes) -> S15 -> S16 (Download)
    happy path clicks: 5
    edge: subset PDF font name (ABCDEF+Calibri), non-white shaded/colored text background, vertical baseline shift on click, multi-span mixed formatting on one line, encrypted/scanned PDF with no selectable text

F02 Add New Text & Move Empty Box
    S03 (Text tool active -> click page) -> S04 (Type text) -> S03 (Click elsewhere)
    happy path clicks: 2
    edge: clicking elsewhere before typing moves the single empty box instead of leaving blank boxes; ESC cancels empty box; accidental browser multi-selection prevented

F03 Find & Replace Across Document
    S03 (Text caret -> Find & Replace) -> S06 (Enter Find + Replace -> Replace all) -> S03
    happy path clicks: 4
    edge: case-sensitive vs insensitive, zero matches, replacing text inside links, reverting via selective Undo

F04 Fill & Create Interactive PDF Form
    S03 (Forms dropdown -> choose field or Detect fields) -> S03 (Click to place) -> S08 (Field properties / Tab order) -> Toggle Form Edit mode off to fill -> S16
    happy path clicks: 5
    edge: static scanned/vector form lines auto-detection, comb fields (N boxes), required field flag, dropdown options

F05 Sign PDF (Type / Draw / Upload / Camera)
    S03 (Sign dropdown -> New Signature) -> S10 (Create & Save) -> S03 (Click page to place) -> S12 (Resize / Repeat on all pages) -> S16
    happy path clicks: 5
    edge: camera permission denied, transparent PNG background, rotating placed signature

F06 Create & Place Custom Stamp / Image / Delete Existing Image
    S03 (Images dropdown -> New Stamp or Upload or Delete existing image) -> S09 -> S03 (Place or delete) -> S16
    happy path clicks: 4
    edge: deleting embedded PDF image xref vs redacting fallback, aspect-ratio lock on resize

F07 Whiteout, Shapes & Annotations (Highlight / Underline / Strikeout / Freehand / Comments)
    S03 (Select Whiteout / Shape / Annotate sub-tool) -> S03 (Drag or draw on page) -> S11 (Style) -> S14 (Comments drawer) -> S16
    happy path clicks: 3
    edge: toggling "Show annotations", ESC cancels active placement mode, snapping highlight to existing text lines

F08 Page Management (Insert / Delete / Rotate / Zoom)
    S03 (Insert page here / Delete page / Rotate L-R / Zoom +/-) -> S14 (Navigator jump) -> S16
    happy path clicks: 2
    edge: cannot delete the last remaining page, overlays rotate/scale consistently with page rotation & zoom

F09 Selective Non-Linear Undo
    S03 (Undo) -> S13 (Uncheck items to keep, check items to revert -> Revert selected) -> S03
    happy path clicks: 3
    edge: reverting an earlier edit without discarding newer edits on other pages
```

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| Primary CTA Button | solid green (`#00BB88`), split button with caret | default, hover, disabled, loading | S01, S03, S06–S13, S16 |
| Main Toolbar Button | direct tool, split tool + caret, dropdown tool | default, hover, active (`#E8F4FD`) | S03 |
| Contextual Floating Toolbar | Text, Shape/Whiteout, Image/Sign, Form | hidden, visible above target (flips below if near top) | S04, S11, S12, S08 |
| 70-Swatch Color Picker | Material 7x10 grid + Hex + Eyedropper + Transparent | closed, open | S04, S08, S11 |
| 6-Layer Page Canvas | Image, Draw (SVG), Annotation, Text, Form, Guides | idle, hover, dragging, zoomed, rotated | S03 |
| Mode Status Pill | dark pill (`#111`) `"Press ESC to cancel"` | hidden, visible | S03 |
| Slide-Over Drawer | Navigator, Attachments, Comments | closed, open | S14 |
| Modal Dialog | small (`420px`), medium (`560px`), tabbed | closed, open | S02, S05–S10, S13 |

## Inferred data model

```
Document          id, filename, source_path, page_count, created_at
                  evidence: S01 upload, S03 header badge, S16 filename rename
                  confidence: high

Page              id, document_id, original_page_num (nullable for inserted blank),
                  width, height, rotation (0|90|180|270), zoom, deleted (bool)
                  evidence: S03 per-page bar, "Insert page here", S14 Navigator
                  confidence: high

TextBlock         id, page_id, is_original (bool), text, orig_text,
                  x, y, origin_y, width, height, font_size, font_family, raw_font,
                  color, bg_color, bold, italic, link_url, modified (bool), deleted (bool)
                  evidence: S03 textLayer, S04 contextual toolbar, S06 Find & Replace
                  confidence: high

FormField         id, page_id, name, kind (text|textarea|dropdown|radio|checkbox|signature),
                  x, y, width, height, value, checked, choices[], font_size,
                  align (left|center|right), border_color, bg_color, text_color,
                  comb_count, max_length, required, tab_index
                  evidence: S03 formLayer, S08 Field properties & Tab order
                  confidence: high

MediaOverlay      id, page_id, kind (image|stamp|signature|symbol), data_url,
                  x, y, width, height, rotation, repeat_all_pages (bool)
                  evidence: S03 imageLayer, S09 Stamp, S10 Signature, S12 toolbar
                  confidence: high

ShapeOverlay      id, page_id, kind (whiteout|rectangle|ellipse|line|arrow),
                  x, y, width, height, x1, y1, x2, y2, border_width, border_color, bg_color
                  evidence: S03 drawLayer, S11 contextual toolbar
                  confidence: high

AnnotationItem    id, page_id, kind (highlight|underline|strikeout|freehand_highlight|freehand_draw|comment),
                  x, y, width, height, points[], color, opacity, text, author
                  evidence: S03 annotationLayer/drawLayer, S14 Comments drawer
                  confidence: high

LinkHotspot       id, page_id, x, y, width, height, kind (url|email|phone|page), target
                  evidence: S03 annotationLayer, S07 Link properties
                  confidence: high

Attachment        id, document_id, name, size, data_url, deleted (bool)
                  evidence: S14 Attachments drawer
                  confidence: high

EditHistoryEntry  id, label, icon, page_num, timestamp, revert_action
                  evidence: S13 Undo changes modal
                  confidence: high

CompileTask       task_id, document_id, filename, status, output_path, size
                  evidence: S15 Processing, S16 Results screen
                  confidence: high
```

Relationships: `Document 1-n Page`, `Document 1-n Attachment`, `Document 1-n CompileTask`, `Page 1-n TextBlock / FormField / MediaOverlay / ShapeOverlay / AnnotationItem / LinkHotspot`.

## Feature matrix

See `replica/features.csv`. Must: 34, should: 13, could: 5, skip: 5.

## Out of scope (cannot or should not be cloned)

- **Sejda Cloud OAuth Integrations** (Dropbox, Google Drive, OneDrive pickers & "Publish for others to fill & sign" via Sejda-hosted Google Drive links) — requires Sejda's third-party OAuth apps & hosted sharing backend.
- **Sejda Desktop Offline App** (`/desktop`) — separate packaged native application.
- **Sejda Paid Quota / Billing System** (3 tasks/hour free limit, Week Pass / Monthly / Annual subscriptions) — NicoPDF runs locally with zero artificial limits.
- **Sejda's Other 30+ Standalone Tool Routes** (OCR, HTML-to-PDF, PDF-to-Word/Excel, etc.) — outside the `/pdf-editor` slice.
- **Sejda Brand Assets & Copy** — replaced cleanly with **NicoPDF** branding.

## Size

Screens: 16, Flows: 9, Entities: 11.
Hard parts:
1. **Pixel-accurate inline PDF text editing**: matching embedded/subset PDF fonts, exact baseline alignment (`originY`), non-white background sampling/redaction, and mixed-style multi-span lines.
2. **Vector PDF rendering & zoom crispness**: rendering pages via live PDF.js canvas (instead of fixed-scale PNG) so zoom and rotated pages stay razor-sharp with aligned overlays.
3. **Interactive AcroForm fidelity**: comb fields (`Divide into N boxes`), text alignment, tab order persistence in compiled PDF, and accurate static form field auto-detection.

Size: **M** (core clone already built and running in NicoPDF; remaining accuracy gaps tracked in `features.csv`).

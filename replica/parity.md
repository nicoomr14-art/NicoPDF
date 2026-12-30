# Parity Report: NicoPDF vs Sejda Online PDF Editor

Date: 2026-12-30
Source matrix: [features.csv](features.csv)

## Overall Score & Verdict

- **Overall Feature Parity**: **88.8 / 100** (49 scored features; 5 intentionally skipped)
- **Must-Haves Done**: **30 / 32** (2 partial)
- **Verdict**: **Not shippable yet** — 2 `must` features are still `partial` (once those 2 are completed, NicoPDF crosses **93+ / 100** with 100% must-haves done -> **Shippable**).

## Parity by Area (Weakest First)

| Area | Score | Features |
| --- | ---: | ---: |
| `rendering` | 0.0 | 1 |
| `ux` | 33.3 | 2 |
| `forms` | 84.2 | 8 |
| `text` | 85.0 | 11 |
| `annotate` | 86.4 | 4 |
| `pages` | 91.7 | 5 |
| `landing` | 100.0 | 3 |
| `links` | 100.0 | 2 |
| `images` | 100.0 | 4 |
| `sign` | 100.0 | 4 |
| `whiteout` | 100.0 | 1 |
| `shapes` | 100.0 | 2 |
| `undo` | 100.0 | 1 |
| `export` | 100.0 | 1 |

## Missing / Partial Features in Build Order

1. **[must] `annotate`** — *Text Highlight / Underline / Strikeout with color presets* (`partial`): Currently works via drag-rectangle only; should also snap cleanly to clicked/dragged existing PDF text spans.
2. **[must] `text`** — *Preserve original PDF font family and weight on edit* (`partial`): Metric-compatible web fonts + Windows TrueType export added; needs per-span font preservation & optional embedded PDF font extraction.
3. **[should] `forms`** — *Form field text alignment (Left / Center / Right)* (`no`): Add L/C/R alignment buttons to `#form-ctx-menu` and map to PyMuPDF widget alignment (`text_align`).
4. **[should] `rendering`** — *Live PDF.js high-DPI vector page rendering* (`no`): Currently renders 2x PNG via backend; switching to PDF.js `<canvas>` keeps zoomed & rotated pages razor-sharp.
5. **[should] `text`** — *Edit/preserve multi-span mixed-style single text lines* (`no`): Currently merges all spans on a line using the dominant span style; splitting distinct-style spans preserves mixed bold/regular text on one line.
6. **[should] `ux`** — *Mobile/responsive toolbar & touch drag/resize* (`partial`): Toolbar wraps, but touch pointer events (`pointerdown/move/up`) are needed for mobile/tablet drag & resize.
7. **[could] `forms`** — *Form field comb option (`Divide into N boxes`)* (`no`).
8. **[could] `pages`** — *Drag-and-drop page reordering in Navigator* (`no`).
9. **[could] `text`** — *More Fonts searchable Google Fonts modal* (`no`).
10. **[could] `ux`** — *Alignment snap guides in `guidesLayer`* (`no`).

## Behaviour Diff (Flows F01–F09)

| Flow | Original (Sejda) | Clone (NicoPDF) | Action |
| --- | --- | --- | --- |
| F01 Inline text edit | Clicks text -> inline edit matching font, baseline & sampled edge bg | Same flow, 5 clicks; sampled bg & exact baseline implemented; mixed-style spans still merged per line | **Fix** (split distinct-style spans) |
| F02 Add new text | Click creates box; clicking elsewhere without typing removes/moves empty box | Same behavior implemented cleanly, zero multi-select | **Keep** |
| F03 Find & Replace | Modal with Match case / Include links / Find / Replace / Replace all | Identical flow, 4 clicks | **Keep** |
| F04 Forms | Create/fill fields + Detect fields + Tab order + L/C/R alignment + Comb boxes | All implemented except L/C/R alignment & Comb boxes | **Fix** (add L/C/R + comb) |
| F05 Sign PDF | 4-tab modal (Type/Draw/Upload/Camera) + Repeat on all pages | Identical 4-tab flow | **Keep** |
| F06 Images & Stamps | Upload, Delete existing image, SVG Stamp creator, Rotate, Repeat all pages | Identical flow | **Keep** |
| F07 Annotate | Highlight/Underline/Strikeout snaps to text spans + freehand + comments | Freehand & comments match; text highlight/underline/strikeout is drag-box only | **Fix** (add click-to-snap on PDF text spans) |
| F08 Pages | Insert/Delete/Rotate/Zoom + Navigator thumbnails | Identical, except Navigator lacks drag-reorder | **Fix** (optional `could`) |
| F09 Limits & Privacy | 3 tasks/hr free limit, 200 pages / 50 MB, remote server | Local unlimited, private, instant | **Keep (win over original)** |

## Top 5 Things to Build Next

1. **Snap-to-text Highlight / Underline / Strikeout** (`must`) — clicking or dragging across existing PDF text spans snaps the highlight/underline/strikeout cleanly to the exact text bounding box.
2. **Per-span inline text extraction & font fidelity** (`must` + `should`) — split mixed-style lines into separate editable spans so bold labels + regular values on the same line keep their exact individual fonts/weights.
3. **Form field L/C/R alignment** (`should`) — add Left/Center/Right alignment buttons to the Form contextual toolbar and wire to PyMuPDF widget export.
4. **Live PDF.js vector page rendering** (`should`) — render pages crisp at any zoom level via PDF.js canvas with seamless fallback to backend PNG.
5. **Pointer/touch support + alignment snap guides** (`should`/`could`) — unify mouse/touch drag & resize and draw smart center/edge snap lines in `guidesLayer`.

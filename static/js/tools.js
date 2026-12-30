/**
 * Sejda PDF Editor Clone — All 9 Editing Tools, Modals, Contextual Toolbars & Layer Interactions
 */
window.EditorTools = (() => {
  const App = window.EditorApp;
  const { state, uid, $, $$, openModal, closeModal, hideAllCtxToolbars, recordHistory, updateBadges, setActiveTool, renderAllPages } = App;

  const MATERIAL_SWATCHES = [
    "#000000","#434343","#666666","#999999","#b7b7b7","#cccccc","#d9d9d9","#efefef","#f3f3f3","#ffffff",
    "#980000","#ff0000","#ff9900","#ffff00","#00ff00","#00ffff","#4a86e8","#0000ff","#9900ff","#ff00ff",
    "#e6b8af","#f4cccc","#fce5cd","#fff2cc","#d9ead3","#d0e0e3","#c9daf8","#cfe2f3","#d9d2e9","#ead1dc",
    "#dd7e6b","#ea9999","#f9cb9c","#ffe599","#b6d7a8","#a2c4c9","#a4c2f4","#9fc5e8","#b4a7d6","#d5a6bd",
    "#cc4125","#e06666","#f6b26b","#ffd966","#93c47d","#76a5af","#6d9eeb","#6fa8dc","#8e7cc3","#c27ba0",
    "#a61c00","#cc0000","#e69138","#f1c232","#6aa84f","#45818e","#3c78d8","#3d85c6","#674ea7","#a64d79",
    "#5b0f00","#660000","#783f04","#7f6000","#274e13","#0c343d","#1c4587","#073763","#20124d","#4c1130",
  ];

  const SIG_FONTS = [
    "Caveat", "Dancing Script", "Satisfy", "Kristi", "Reenie Beanie",
    "Stalemate", "Cedarville Cursive", "Zeyada", "Georgia", "Times New Roman"
  ];

  let colorPickerCallback = null;
  let activeLinkEdit = null; // { page, link }
  let activeFormEdit = null; // { page, ff }
  let activeSigTab = "type";
  let selectedSigFont = SIG_FONTS[0];
  let selectedSigInk = "#000000";
  let uploadedSigDataUrl = null;
  let cameraStream = null;
  let stampColor = "#1E88E5";

  // ==================== HELPERS ====================
  function placeCaretAtEnd(el) {
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function findUntypedTextBox(excludeId = null) {
    for (const p of state.pages) {
      if (p.deleted) continue;
      for (const t of p.texts) {
        if (t.id !== excludeId && !(t.text || "").trim()) {
          return { page: p, item: t };
        }
      }
    }
    return null;
  }

  function hasUntypedActiveTextBox(excludeId = null) {
    return !!findUntypedTextBox(excludeId);
  }

  function focusActiveTextBox() {
    const found = findUntypedTextBox();
    if (!found) return;
    state.selected = { type: "text", pageId: found.page.id, itemId: found.item.id };
    const el = document.querySelector(`.text-editable[data-item-id="${found.item.id}"]`);
    if (el) {
      placeCaretAtEnd(el);
      showTextCtxMenu(found.page, found.item, el, false);
    }
    const banner = $("#modeBanner");
    $("#modeBannerText").textContent = "Finish typing in the active text box first (or press ESC to cancel it)";
    banner.classList.remove("hidden");
  }

  function cssFontStack(fontFamily) {
    const f = (fontFamily || "Helvetica").trim();
    const low = f.toLowerCase();
    if (low.includes("calibri") || low.includes("carlito")) {
      return `'Calibri', 'Carlito', 'Inter', Arial, sans-serif`;
    }
    if (low.includes("cambria") || low.includes("caladea")) {
      return `'Cambria', 'Caladea', Georgia, serif`;
    }
    if (low.includes("arial") || low.includes("arimo")) {
      return `'Arial', 'Arimo', Helvetica, sans-serif`;
    }
    if (low.includes("helvetica")) {
      return `'Helvetica Neue', Helvetica, 'Arimo', Arial, sans-serif`;
    }
    if (low.includes("times") || low.includes("tinos")) {
      return `'Times New Roman', 'Tinos', Georgia, serif`;
    }
    if (low.includes("courier") || low.includes("cousine") || low.includes("mono") || low.includes("consola")) {
      return `'${f}', 'Courier New', 'Cousine', Courier, monospace`;
    }
    if (low.includes("georgia") || low.includes("serif") || low.includes("garamond") || low.includes("palatino")) {
      return `'${f}', 'PT Serif', Georgia, 'Times New Roman', serif`;
    }
    if (low.includes("segoe") || low.includes("tahoma") || low.includes("verdana") || low.includes("trebuchet")) {
      return `'${f}', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif`;
    }
    return `'${f}', 'Arimo', Arial, Helvetica, sans-serif`;
  }

  function positionFloatingMenu(menuEl, anchorEl) {
    hideAllCtxToolbars();
    menuEl.classList.remove("hidden");
    const rect = anchorEl.getBoundingClientRect();
    const mw = menuEl.offsetWidth || 320;
    let left = Math.max(10, Math.min(window.innerWidth - mw - 10, rect.left));
    let top = rect.top - 46;
    if (top < 64) top = rect.bottom + 8;
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
  }

  function drawSnapGuides(pageWrap, snapX, snapY, zoom) {
    const gl = pageWrap?.querySelector(".guidesLayer");
    if (!gl) return;
    gl.querySelectorAll(".snap-guide-line").forEach((n) => n.remove());
    if (snapX !== null) {
      const v = document.createElement("div");
      v.className = "snap-guide-line snap-v";
      v.style.left = `${snapX * zoom}px`;
      gl.appendChild(v);
    }
    if (snapY !== null) {
      const h = document.createElement("div");
      h.className = "snap-guide-line snap-h";
      h.style.top = `${snapY * zoom}px`;
      gl.appendChild(h);
    }
  }

  function clearSnapGuides(pageWrap) {
    pageWrap?.querySelectorAll(".guidesLayer .snap-guide-line").forEach((n) => n.remove());
  }

  function makeDraggable(el, page, item, onMoveEnd) {
    el.style.touchAction = "none";
    el.addEventListener("pointerdown", (e) => {
      if (e.target.classList.contains("resize-handle")) return;
      if (el.isContentEditable && document.activeElement === el && e.detail >= 2) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = item.x;
      const origY = item.y;
      const pageWrap = el.closest(".page-wrap");
      let moved = false;

      const onMove = (me) => {
        const dx = (me.clientX - startX) / page.zoom;
        const dy = (me.clientY - startY) / page.zoom;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
        let nx = Math.max(0, origX + dx);
        let ny = Math.max(0, origY + dy);

        // Snap to page center X/Y within 5pt threshold
        const w = item.width || 60;
        const h = item.height || 20;
        const centerX = page.width / 2;
        const centerY = page.height / 2;
        let snapX = null;
        let snapY = null;
        if (Math.abs(nx + w / 2 - centerX) < 5) {
          nx = centerX - w / 2;
          snapX = centerX;
        }
        if (Math.abs(ny + h / 2 - centerY) < 5) {
          ny = centerY - h / 2;
          snapY = centerY;
        }
        drawSnapGuides(pageWrap, snapX, snapY, page.zoom);

        item.x = nx;
        item.y = ny;
        el.style.left = `${item.x * page.zoom}px`;
        el.style.top = `${item.y * page.zoom}px`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        clearSnapGuides(pageWrap);
        if (moved && onMoveEnd) onMoveEnd(origX, origY);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  }

  function makeResizable(el, page, item, onResizeEnd) {
    const handle = document.createElement("div");
    handle.className = "resize-handle";
    handle.style.touchAction = "none";
    el.appendChild(handle);
    handle.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const origW = item.width;
      const origH = item.height;
      const onMove = (me) => {
        item.width = Math.max(16, origW + (me.clientX - startX) / page.zoom);
        item.height = Math.max(16, origH + (me.clientY - startY) / page.zoom);
        el.style.width = `${item.width * page.zoom}px`;
        el.style.height = `${item.height * page.zoom}px`;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (onResizeEnd) onResizeEnd();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  }

  // Generate PNG dataUrl from an SVG string (for stamps & symbols)
  function svgToPngDataUrl(svgStr, width, height) {
    return new Promise((resolve) => {
      const img = new Image();
      const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = width * 2;
        c.height = height * 2;
        const ctx = c.getContext("2d");
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/png"));
      };
      img.src = url;
    });
  }

  function createSymbolPng(symbolKind) {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 96;
    const ctx = c.getContext("2d");
    ctx.strokeStyle = "#111111";
    ctx.fillStyle = "#111111";
    ctx.lineWidth = 10;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (symbolKind === "xmark") {
      ctx.beginPath();
      ctx.moveTo(20, 20); ctx.lineTo(76, 76);
      ctx.moveTo(76, 20); ctx.lineTo(20, 76);
      ctx.stroke();
    } else if (symbolKind === "checkmark") {
      ctx.beginPath();
      ctx.moveTo(16, 52); ctx.lineTo(40, 76); ctx.lineTo(82, 22);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(48, 48, 22, 0, Math.PI * 2);
      ctx.fill();
    }
    return c.toDataURL("image/png");
  }

  // ==================== COLOR PICKER ====================
  function openColorPicker(anchorEl, currentHex, onPick) {
    colorPickerCallback = onPick;
    const pop = $("#colorPickerPopover");
    pop.classList.remove("hidden");
    $("#colorHexInput").value = currentHex || "#000000";
    const r = anchorEl.getBoundingClientRect();
    pop.style.left = `${Math.min(window.innerWidth - 260, Math.max(8, r.left))}px`;
    pop.style.top = `${Math.min(window.innerHeight - 240, r.bottom + 6)}px`;
  }

  function initColorPicker() {
    const grid = $("#colorSwatchGrid");
    MATERIAL_SWATCHES.forEach((hex) => {
      const btn = document.createElement("button");
      btn.className = "cp-swatch";
      btn.style.background = hex;
      btn.title = hex;
      btn.addEventListener("click", () => {
        if (colorPickerCallback) colorPickerCallback(hex);
        $("#colorPickerPopover").classList.add("hidden");
      });
      grid.appendChild(btn);
    });
    $("#colorHexInput").addEventListener("change", (e) => {
      let val = e.target.value.trim();
      if (!val.startsWith("#")) val = "#" + val;
      if (colorPickerCallback) colorPickerCallback(val);
    });
    $("#colorTransparentBtn").addEventListener("click", () => {
      if (colorPickerCallback) colorPickerCallback("transparent");
      $("#colorPickerPopover").classList.add("hidden");
    });
    $("#colorEyedropperBtn").addEventListener("click", async () => {
      $("#colorPickerPopover").classList.add("hidden");
      if (window.EyeDropper) {
        try {
          const res = await new window.EyeDropper().open();
          if (colorPickerCallback) colorPickerCallback(res.sRGBHex);
        } catch (_) {}
      } else {
        alert("Eyedropper API is not supported in this browser; enter hex code directly.");
      }
    });
  }

  // ==================== RENDER ALL 6 LAYERS PER PAGE ====================
  function renderPageLayers(page, pageWrap, layers) {
    const z = page.zoom;
    const pageIdx = App.getVisiblePages().indexOf(page) + 1;

    // 1. IMAGE LAYER (existing images in delete mode + placed images/stamps/signatures)
    if (state.activeTool === "delete-image") {
      page.origImages.filter((im) => !im.deleted).forEach((im) => {
        const div = document.createElement("div");
        div.className = "existing-img-overlay";
        div.style.left = `${im.x * z}px`;
        div.style.top = `${im.y * z}px`;
        div.style.width = `${im.width * z}px`;
        div.style.height = `${im.height * z}px`;
        div.innerHTML = `<span><i class="fa-regular fa-trash-can"></i> Delete image</span>`;
        div.addEventListener("click", (e) => {
          e.stopPropagation();
          im.deleted = true;
          recordHistory("Deleted existing image", "fa-regular fa-image", pageIdx, () => { im.deleted = false; });
          renderAllPages();
        });
        layers.imageLayer.appendChild(div);
      });
    }

    // Cover deleted existing images with white box visually
    page.origImages.filter((im) => im.deleted).forEach((im) => {
      const mask = document.createElement("div");
      mask.style.cssText = `position:absolute;background:#fff;left:${im.x * z}px;top:${im.y * z}px;width:${im.width * z}px;height:${im.height * z}px;`;
      layers.imageLayer.appendChild(mask);
    });

    page.images.forEach((im) => {
      const div = document.createElement("div");
      div.className = "placed-item";
      if (state.selected?.itemId === im.id) div.classList.add("selected");
      div.style.left = `${im.x * z}px`;
      div.style.top = `${im.y * z}px`;
      div.style.width = `${im.width * z}px`;
      div.style.height = `${im.height * z}px`;
      const imgEl = document.createElement("img");
      imgEl.src = im.dataUrl;
      imgEl.draggable = false;
      imgEl.style.cssText = `width:100%;height:100%;object-fit:fill;transform:rotate(${im.rotation || 0}deg);`;
      div.appendChild(imgEl);
      div.addEventListener("click", (e) => {
        e.stopPropagation();
        state.selected = { type: "image", pageId: page.id, itemId: im.id };
        showImageCtxMenu(page, im, div);
      });
      makeDraggable(div, page, im);
      makeResizable(div, page, im);
      layers.imageLayer.appendChild(div);
    });

    // 2. DRAW LAYER (whiteouts, vector shapes, freehand SVG strokes)
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "draw-svg-canvas");
    svg.setAttribute("viewBox", `0 0 ${page.width} ${page.height}`);

    // Freehand strokes
    if (state.showAnnotations) {
      page.strokes.forEach((st) => {
        if (!st.points || st.points.length < 2) return;
        const poly = document.createElementNS(svgNS, "polyline");
        poly.setAttribute("points", st.points.map((pt) => `${pt.x},${pt.y}`).join(" "));
        poly.setAttribute("fill", "none");
        poly.setAttribute("stroke", st.color || "#000000");
        poly.setAttribute("stroke-width", st.width || 2.5);
        poly.setAttribute("stroke-opacity", st.opacity ?? 1);
        poly.setAttribute("stroke-linecap", "round");
        poly.setAttribute("stroke-linejoin", "round");
        svg.appendChild(poly);
      });
    }

    // Line & Arrow shapes on SVG
    page.shapes.filter((s) => s.kind === "line" || s.kind === "arrow").forEach((s) => {
      const line = document.createElementNS(svgNS, "line");
      line.setAttribute("x1", s.x1); line.setAttribute("y1", s.y1);
      line.setAttribute("x2", s.x2); line.setAttribute("y2", s.y2);
      line.setAttribute("stroke", s.borderColor || "#000000");
      line.setAttribute("stroke-width", s.borderWidth || 2);
      line.style.pointerEvents = "stroke";
      line.style.cursor = "pointer";
      line.addEventListener("click", (e) => {
        e.stopPropagation();
        state.selected = { type: "shape", pageId: page.id, itemId: s.id };
        showShapeCtxMenu(page, s, pageWrap);
      });
      svg.appendChild(line);

      if (s.kind === "arrow") {
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const len = Math.max(10, (s.borderWidth || 2) * 4);
        const p1x = s.x2 - len * Math.cos(angle - Math.PI / 6);
        const p1y = s.y2 - len * Math.sin(angle - Math.PI / 6);
        const p2x = s.x2 - len * Math.cos(angle + Math.PI / 6);
        const p2y = s.y2 - len * Math.sin(angle + Math.PI / 6);
        const head = document.createElementNS(svgNS, "polyline");
        head.setAttribute("points", `${p1x},${p1y} ${s.x2},${s.y2} ${p2x},${p2y}`);
        head.setAttribute("fill", "none");
        head.setAttribute("stroke", s.borderColor || "#000000");
        head.setAttribute("stroke-width", s.borderWidth || 2);
        svg.appendChild(head);
      }
    });
    layers.drawLayer.appendChild(svg);

    // Rect, Ellipse, Whiteout shapes as interactive DOM overlays
    page.shapes.filter((s) => s.kind !== "line" && s.kind !== "arrow").forEach((s) => {
      const div = document.createElement("div");
      div.className = "placed-item";
      if (state.selected?.itemId === s.id) div.classList.add("selected");
      div.style.left = `${s.x * z}px`;
      div.style.top = `${s.y * z}px`;
      div.style.width = `${s.width * z}px`;
      div.style.height = `${s.height * z}px`;
      div.style.background = s.bgColor === "transparent" ? "transparent" : (s.bgColor || "#ffffff");
      div.style.border = s.borderWidth > 0 && s.borderColor !== "transparent"
        ? `${s.borderWidth * z}px solid ${s.borderColor}`
        : "none";
      if (s.kind === "ellipse") div.style.borderRadius = "50%";
      div.addEventListener("click", (e) => {
        e.stopPropagation();
        state.selected = { type: "shape", pageId: page.id, itemId: s.id };
        showShapeCtxMenu(page, s, div);
      });
      makeDraggable(div, page, s);
      makeResizable(div, page, s);
      layers.drawLayer.appendChild(div);
    });

    // 3. ANNOTATION LAYER (highlights, underlines, strikeouts, links, comments)
    if (state.showAnnotations) {
      page.annotations.forEach((ann) => {
        const div = document.createElement("div");
        div.className = "annot-rect";
        div.style.left = `${ann.x * z}px`;
        div.style.top = `${ann.y * z}px`;
        div.style.width = `${ann.width * z}px`;
        div.style.height = `${ann.height * z}px`;
        if (ann.kind === "highlight") {
          div.style.background = ann.color;
          div.style.opacity = "0.38";
        } else if (ann.kind === "underline") {
          div.style.borderBottom = `2px solid ${ann.color}`;
        } else if (ann.kind === "strikeout") {
          div.style.background = `linear-gradient(transparent 46%, ${ann.color} 46%, ${ann.color} 54%, transparent 54%)`;
        }
        div.title = "Click to remove annotation";
        div.addEventListener("click", (e) => {
          e.stopPropagation();
          if (confirm("Delete this annotation?")) {
            page.annotations = page.annotations.filter((a) => a.id !== ann.id);
            renderAllPages();
          }
        });
        layers.annotationLayer.appendChild(div);
      });

      page.comments.forEach((cmt) => {
        const pin = document.createElement("div");
        pin.className = "comment-pin";
        pin.style.left = `${cmt.x * z}px`;
        pin.style.top = `${cmt.y * z}px`;
        pin.title = cmt.text || "Comment";
        pin.innerHTML = `<i class="fa-solid fa-comment"></i>`;
        pin.addEventListener("click", (e) => {
          e.stopPropagation();
          const updated = prompt("Edit comment (leave blank to delete):", cmt.text);
          if (updated === null) return;
          if (!updated.trim()) {
            page.comments = page.comments.filter((c) => c.id !== cmt.id);
          } else {
            cmt.text = updated.trim();
          }
          updateBadges();
          renderAllPages();
        });
        layers.annotationLayer.appendChild(pin);
      });
    }

    // Links
    page.links.forEach((lk) => {
      const div = document.createElement("div");
      div.className = "link-hotspot";
      div.style.left = `${lk.x * z}px`;
      div.style.top = `${lk.y * z}px`;
      div.style.width = `${lk.width * z}px`;
      div.style.height = `${lk.height * z}px`;
      div.title = `${lk.kind}: ${lk.target || "(unset)"}`;
      div.addEventListener("click", (e) => {
        e.stopPropagation();
        openLinkModal(page, lk);
      });
      layers.annotationLayer.appendChild(div);
    });

    // 4. TEXT LAYER (original editable PDF text + new text blocks)
    // Only the single active selected text item is contentEditable to prevent accidental multi-selection.
    page.origTexts.forEach((t) => {
      const bgHex = t.bgColor || "#ffffff";
      if (t.deleted) {
        const mask = document.createElement("div");
        mask.style.cssText = `position:absolute;background:${bgHex};left:${t.origX * z}px;top:${t.origY * z}px;width:${t.origWidth * z}px;height:${t.origHeight * z}px;`;
        layers.textLayer.appendChild(mask);
        return;
      }
      const isEditingThis = state.selected?.type === "origText" && state.selected?.itemId === t.id;
      const div = document.createElement("div");
      div.className = "orig-text-box" + (t.modified ? " edited" : "") + (isEditingThis ? " editing" : "");
      div.dataset.itemId = t.id;
      div.contentEditable = isEditingThis ? "true" : "false";
      // Match exact PDF bounding box height & line-height so text never shifts vertically on click
      const boxH = t.height * z;
      div.style.left = `${t.x * z}px`;
      div.style.top = `${t.y * z}px`;
      div.style.minWidth = `${t.width * z}px`;
      div.style.height = `${boxH}px`;
      div.style.lineHeight = `${boxH}px`;
      div.style.fontSize = `${t.fontSize * z}px`;
      div.style.fontFamily = cssFontStack(t.fontFamily);
      div.style.fontWeight = t.bold ? "700" : "400";
      div.style.fontStyle = t.italic ? "italic" : "normal";
      if (t.modified || isEditingThis) {
        div.style.color = t.color;
        div.style.backgroundColor = bgHex;
      }
      div.textContent = t.text;

      div.addEventListener("blur", () => {
        setTimeout(() => {
          const active = document.activeElement;
          if (!active || !active.closest("#text-ctx-menu, #colorPickerPopover")) {
            div.classList.remove("editing");
            div.contentEditable = "false";
            if (!t.modified) {
              div.style.color = "transparent";
              div.style.backgroundColor = "transparent";
            }
            if (state.selected?.itemId === t.id) state.selected = null;
          }
        }, 120);
      });

      div.addEventListener("mousedown", (e) => {
        if (state.activeTool === "text") e.stopPropagation();
        if (state.activeTool === "annot" && ["highlight", "underline", "strikeout"].includes(state.toolOption.annot)) {
          e.stopPropagation();
        }
      });
      div.addEventListener("click", (e) => {
        // Snap-to-text Highlight / Underline / Strikeout on click
        if (state.activeTool === "annot" && ["highlight", "underline", "strikeout"].includes(state.toolOption.annot)) {
          e.stopPropagation();
          const kind = state.toolOption.annot;
          const ann = {
            id: uid("ann"),
            kind,
            x: t.x,
            y: t.y,
            width: t.width,
            height: t.height,
            color: state.toolOption.color || "#FFD500",
          };
          page.annotations.push(ann);
          recordHistory(`Snapped ${kind} to "${t.text.slice(0, 18)}"`, "fa-solid fa-highlighter", pageIdx, () => {
            page.annotations = page.annotations.filter((x) => x.id !== ann.id);
          });
          renderAllPages();
          return;
        }
        if (state.activeTool !== "text") return;
        e.stopPropagation();
        // Cleanly remove any leftover empty untyped text box
        const untyped = findUntypedTextBox(t.id);
        if (untyped) {
          untyped.page.texts = untyped.page.texts.filter((x) => x.id !== untyped.item.id);
        }
        // Do NOT mark modified on mere click — only mark modified when user actually edits text or styles!
        window.getSelection()?.removeAllRanges();
        state.selected = { type: "origText", pageId: page.id, itemId: t.id };
        renderAllPages();
        const activeEl = document.querySelector(`.orig-text-box[data-item-id="${t.id}"]`);
        if (activeEl) {
          placeCaretAtEnd(activeEl);
          showTextCtxMenu(page, t, activeEl, true);
        }
      });
      div.addEventListener("input", () => {
        t.text = div.textContent;
        if (!t.modified && t.text !== t.origText) {
          t.modified = true;
          div.classList.add("edited");
          div.style.color = t.color;
          div.style.backgroundColor = bgHex;
          recordHistory(`Edited text "${t.origText.slice(0, 18)}"`, "fa-solid fa-t", pageIdx, () => {
            t.text = t.origText;
            t.modified = false;
          });
        }
      });
      layers.textLayer.appendChild(div);
    });

    page.texts.forEach((t) => {
      const isSelected = state.selected?.type === "text" && state.selected?.itemId === t.id;
      const div = document.createElement("div");
      div.className = "text-editable" + (isSelected ? " selected editing" : "");
      div.dataset.itemId = t.id;
      div.dataset.placeholder = "Type your text...";
      div.contentEditable = isSelected ? "true" : "false";
      div.style.left = `${t.x * z}px`;
      div.style.top = `${t.y * z}px`;
      div.style.fontSize = `${t.fontSize * z}px`;
      div.style.fontFamily = cssFontStack(t.fontFamily);
      div.style.color = t.color;
      div.style.fontWeight = t.bold ? "700" : "400";
      div.style.fontStyle = t.italic ? "italic" : "normal";
      if (t.linkUrl) div.style.textDecoration = "underline";
      div.textContent = t.text;

      div.addEventListener("blur", () => {
        setTimeout(() => {
          const active = document.activeElement;
          if (!active || !active.closest("#text-ctx-menu, #colorPickerPopover")) {
            div.classList.remove("editing", "selected");
            div.contentEditable = "false";
            if (state.selected?.itemId === t.id) state.selected = null;
          }
        }, 120);
      });

      div.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        if (!isSelected) e.preventDefault();
      });
      div.addEventListener("click", (e) => {
        e.stopPropagation();
        const untyped = findUntypedTextBox(t.id);
        if (untyped) {
          untyped.page.texts = untyped.page.texts.filter((x) => x.id !== untyped.item.id);
        }
        if (!isSelected) {
          window.getSelection()?.removeAllRanges();
          state.selected = { type: "text", pageId: page.id, itemId: t.id };
          renderAllPages();
          const activeEl = document.querySelector(`.text-editable[data-item-id="${t.id}"]`);
          if (activeEl) {
            placeCaretAtEnd(activeEl);
            showTextCtxMenu(page, t, activeEl, false);
          }
        } else {
          showTextCtxMenu(page, t, div, false);
        }
      });
      div.addEventListener("input", () => {
        t.text = div.textContent;
        t.width = Math.max(40, div.offsetWidth / z);
        if (t.text.trim()) $("#modeBanner")?.classList.add("hidden");
      });
      makeDraggable(div, page, t);
      layers.textLayer.appendChild(div);
    });

    // 5. FORM LAYER
    page.forms.forEach((ff) => {
      const wrap = document.createElement("div");
      wrap.className = "form-widget-wrap";
      if (state.selected?.itemId === ff.id) wrap.classList.add("selected");
      wrap.style.left = `${ff.x * z}px`;
      wrap.style.top = `${ff.y * z}px`;
      wrap.style.width = `${ff.width * z}px`;
      wrap.style.height = `${ff.height * z}px`;

      let inputEl;
      if (ff.kind === "textarea") {
        inputEl = document.createElement("textarea");
        inputEl.value = ff.value || "";
        inputEl.addEventListener("input", () => (ff.value = inputEl.value));
      } else if (ff.kind === "checkbox" || ff.kind === "radio") {
        inputEl = document.createElement("input");
        inputEl.type = ff.kind;
        inputEl.checked = !!ff.checked;
        inputEl.addEventListener("change", () => (ff.checked = inputEl.checked));
      } else if (ff.kind === "dropdown") {
        inputEl = document.createElement("select");
        (ff.choices || ["Option 1", "Option 2"]).forEach((ch) => {
          const opt = document.createElement("option");
          opt.value = ch; opt.textContent = ch;
          if (ff.value === ch) opt.selected = true;
          inputEl.appendChild(opt);
        });
        inputEl.addEventListener("change", () => (ff.value = inputEl.value));
      } else if (ff.kind === "signature") {
        inputEl = document.createElement("div");
        inputEl.style.cssText = "display:flex;align-items:center;justify-content:center;font-size:11px;color:#1565c0;";
        inputEl.innerHTML = `<i class="fa-solid fa-signature"></i>&nbsp;Sign here`;
      } else {
        inputEl = document.createElement("input");
        inputEl.type = "text";
        inputEl.value = ff.value || "";
        inputEl.placeholder = ff.name || "";
        inputEl.addEventListener("input", () => (ff.value = inputEl.value));
      }

      inputEl.className = "form-widget-input";
      inputEl.style.borderColor = ff.borderColor || "#3388ff";
      inputEl.style.background = ff.bgColor || "rgba(232,244,253,0.85)";
      inputEl.style.color = ff.textColor || "#000";
      inputEl.style.fontSize = `${(ff.fontSize || 11) * z}px`;
      inputEl.style.textAlign = ff.textAlign || "left";
      if (ff.combCount && ff.combCount > 0 && ff.kind === "text") {
        inputEl.style.letterSpacing = `${Math.max(2, (ff.width / ff.combCount - (ff.fontSize || 11) * 0.6) * z)}px`;
      }
      if (state.formEditMode) {
        inputEl.style.pointerEvents = "none";
      }
      wrap.appendChild(inputEl);

      wrap.addEventListener("click", (e) => {
        e.stopPropagation();
        if (state.formEditMode) {
          state.selected = { type: "form", pageId: page.id, itemId: ff.id };
          showFormCtxMenu(page, ff, wrap);
        }
      });

      if (state.formEditMode) {
        makeDraggable(wrap, page, ff);
        makeResizable(wrap, page, ff);
      }
      layers.formLayer.appendChild(wrap);
    });
  }

  // ==================== PAGE POINTER INTERACTIONS ====================
  function bindPagePointerEvents(page, pageWrap, guidesLayer) {
    const z = page.zoom;
    const pageIdx = App.getVisiblePages().indexOf(page) + 1;

    pageWrap.addEventListener("mousedown", (e) => {
      if (e.target !== pageWrap && !e.target.classList.contains("page-layer") && !e.target.classList.contains("draw-svg-canvas")) {
        return;
      }
      const rect = pageWrap.getBoundingClientRect();
      const startX = (e.clientX - rect.left) / z;
      const startY = (e.clientY - rect.top) / z;

      // 1. TEXT click -> if an empty untyped box exists, move it to the newly clicked spot; otherwise create a new box
      if (state.activeTool === "text") {
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        $("#modeBanner")?.classList.add("hidden");

        // If an empty/untyped text box already exists, move it to the newly clicked position!
        const untyped = findUntypedTextBox();
        if (untyped) {
          if (untyped.page.id !== page.id) {
            untyped.page.texts = untyped.page.texts.filter((x) => x.id !== untyped.item.id);
            page.texts.push(untyped.item);
          }
          untyped.item.x = startX;
          untyped.item.y = Math.max(0, startY - 8);
          state.selected = { type: "text", pageId: page.id, itemId: untyped.item.id };
          renderAllPages();
          const movedEl = document.querySelector(`.text-editable[data-item-id="${untyped.item.id}"]`);
          if (movedEl) {
            placeCaretAtEnd(movedEl);
            showTextCtxMenu(page, untyped.item, movedEl, false);
          }
          return;
        }

        const newTxt = {
          id: uid("txt"),
          text: "",
          x: startX,
          y: Math.max(0, startY - 8),
          width: 140,
          height: 22,
          fontSize: 13,
          fontFamily: "Helvetica",
          color: "#000000",
          bold: false,
          italic: false,
          linkUrl: "",
        };
        page.texts.push(newTxt);
        recordHistory("Added text", "fa-solid fa-t", pageIdx, () => {
          page.texts = page.texts.filter((x) => x.id !== newTxt.id);
        });
        state.selected = { type: "text", pageId: page.id, itemId: newTxt.id };
        renderAllPages();
        const el = document.querySelector(`.text-editable[data-item-id="${newTxt.id}"]`);
        if (el) {
          placeCaretAtEnd(el);
          showTextCtxMenu(page, newTxt, el, false);
        }
        return;
      }

      // 2. SYMBOL click (X-mark, Checkmark, Black dot)
      if (state.activeTool === "symbol") {
        const sym = state.toolOption.symbol || "checkmark";
        const im = {
          id: uid("sym"),
          dataUrl: createSymbolPng(sym),
          x: startX - 10,
          y: startY - 10,
          width: 22,
          height: 22,
          rotation: 0,
        };
        page.images.push(im);
        recordHistory(`Placed ${sym}`, "fa-solid fa-check", pageIdx, () => {
          page.images = page.images.filter((x) => x.id !== im.id);
        });
        renderAllPages();
        return;
      }

      // 3. IMAGE / STAMP / SIGNATURE placement
      if (state.activeTool === "image" || state.activeTool === "sign") {
        const opt = state.toolOption;
        if (!opt.dataUrl) return;
        const w = opt.width || 160;
        const h = opt.height || 64;
        const im = {
          id: uid("img"),
          dataUrl: opt.dataUrl,
          x: Math.max(0, startX - w / 2),
          y: Math.max(0, startY - h / 2),
          width: w,
          height: h,
          rotation: 0,
        };
        page.images.push(im);
        recordHistory(state.activeTool === "sign" ? "Placed signature" : "Placed image/stamp", "fa-regular fa-image", pageIdx, () => {
          page.images = page.images.filter((x) => x.id !== im.id);
        });
        setActiveTool("text");
        return;
      }

      // 4. FORM FIELD placement
      if (state.activeTool === "form") {
        const kind = state.toolOption.ffKind || "text";
        const w = kind === "checkbox" || kind === "radio" ? 18 : 160;
        const h = kind === "textarea" ? 64 : (kind === "signature" ? 44 : (kind === "checkbox" || kind === "radio" ? 18 : 24));
        const ff = {
          id: uid("ff"),
          name: `${kind}_${page.forms.length + 1}`,
          kind,
          x: startX,
          y: startY,
          width: w,
          height: h,
          value: "",
          checked: false,
          choices: kind === "dropdown" ? ["Option 1", "Option 2", "Option 3"] : [],
          fontSize: 11,
          borderColor: "#3388ff",
          bgColor: "#eef5ff",
          textColor: "#000000",
          required: false,
          maxLength: 0,
        };
        page.forms.push(ff);
        recordHistory(`Added ${kind} form field`, "fa-regular fa-rectangle-list", pageIdx, () => {
          page.forms = page.forms.filter((x) => x.id !== ff.id);
        });
        state.selected = { type: "form", pageId: page.id, itemId: ff.id };
        setActiveTool("text");
        return;
      }

      // 5. COMMENT pin placement
      if (state.activeTool === "comment") {
        const text = prompt("Enter comment:");
        if (text && text.trim()) {
          const cmt = { id: uid("cmt"), x: startX, y: startY, text: text.trim(), author: "User" };
          page.comments.push(cmt);
          recordHistory("Added comment", "fa-regular fa-comment-dots", pageIdx, () => {
            page.comments = page.comments.filter((x) => x.id !== cmt.id);
          });
          updateBadges();
        }
        setActiveTool("text");
        return;
      }

      // 6. FREEHAND DRAW / HIGHLIGHT
      if (state.activeTool === "annot" && (state.toolOption.annot === "freehand-draw" || state.toolOption.annot === "freehand-highlight")) {
        const isHl = state.toolOption.annot === "freehand-highlight";
        const stroke = {
          id: uid("strk"),
          color: state.toolOption.color || "#FFD500",
          width: isHl ? 14 : 2.5,
          opacity: isHl ? 0.38 : 1.0,
          points: [{ x: startX, y: startY }],
        };
        page.strokes.push(stroke);
        const onMove = (me) => {
          const px = (me.clientX - rect.left) / z;
          const py = (me.clientY - rect.top) / z;
          stroke.points.push({ x: px, y: py });
          renderAllPages();
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          recordHistory(isHl ? "Freehand highlight" : "Freehand draw", "fa-solid fa-highlighter", pageIdx, () => {
            page.strokes = page.strokes.filter((x) => x.id !== stroke.id);
          });
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        return;
      }

      // 7. DRAG-TO-CREATE tools (Whiteout, Shapes, Links, Text Highlight/Underline/Strikeout)
      if (["whiteout", "shape", "link", "annot"].includes(state.activeTool)) {
        const preview = document.createElement("div");
        preview.className = "drag-preview-rect";
        guidesLayer.appendChild(preview);
        let curX = startX;
        let curY = startY;

        const onMove = (me) => {
          curX = (me.clientX - rect.left) / z;
          curY = (me.clientY - rect.top) / z;
          const lx = Math.min(startX, curX);
          const ly = Math.min(startY, curY);
          const lw = Math.abs(curX - startX);
          const lh = Math.abs(curY - startY);
          preview.style.left = `${lx * z}px`;
          preview.style.top = `${ly * z}px`;
          preview.style.width = `${lw * z}px`;
          preview.style.height = `${lh * z}px`;
        };

        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          preview.remove();

          const lx = Math.min(startX, curX);
          const ly = Math.min(startY, curY);
          const lw = Math.max(12, Math.abs(curX - startX));
          const lh = Math.max(10, Math.abs(curY - startY));

          if (state.activeTool === "whiteout") {
            const shp = { id: uid("wo"), kind: "whiteout", x: lx, y: ly, width: lw, height: lh, bgColor: "#ffffff", borderColor: "transparent", borderWidth: 0 };
            page.shapes.push(shp);
            recordHistory("Added whiteout", "fa-solid fa-eraser", pageIdx, () => {
              page.shapes = page.shapes.filter((x) => x.id !== shp.id);
            });
            renderAllPages();
          } else if (state.activeTool === "shape") {
            const kind = state.toolOption.shape || "rectangle";
            const shp = {
              id: uid("shp"),
              kind,
              x: lx, y: ly, width: lw, height: lh,
              x1: startX, y1: startY, x2: curX, y2: curY,
              borderColor: "#1976D2",
              bgColor: "transparent",
              borderWidth: 2,
            };
            page.shapes.push(shp);
            recordHistory(`Added ${kind}`, "fa-regular fa-shapes", pageIdx, () => {
              page.shapes = page.shapes.filter((x) => x.id !== shp.id);
            });
            renderAllPages();
          } else if (state.activeTool === "link") {
            const lk = { id: uid("lk"), x: lx, y: ly, width: lw, height: lh, kind: "url", target: "" };
            page.links.push(lk);
            recordHistory("Added link", "fa-solid fa-link", pageIdx, () => {
              page.links = page.links.filter((x) => x.id !== lk.id);
            });
            renderAllPages();
            openLinkModal(page, lk);
          } else if (state.activeTool === "annot") {
            const kind = state.toolOption.annot || "highlight";
            const ann = { id: uid("ann"), kind, x: lx, y: ly, width: lw, height: Math.max(12, lh), color: state.toolOption.color || "#FFD500" };
            page.annotations.push(ann);
            recordHistory(`Added ${kind}`, "fa-solid fa-highlighter", pageIdx, () => {
              page.annotations = page.annotations.filter((x) => x.id !== ann.id);
            });
            renderAllPages();
          }
        };

        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      }
    });
  }

  // ==================== CONTEXTUAL FLOATING TOOLBARS ====================
  function showTextCtxMenu(page, item, anchorEl, isOriginal) {
    const menu = $("#text-ctx-menu");
    positionFloatingMenu(menu, anchorEl);
    $("#ctxBoldBtn").classList.toggle("active", !!item.bold);
    $("#ctxItalicBtn").classList.toggle("active", !!item.italic);
    $("#ctxFontSize").value = Math.round((item.fontSize || 12) * 10) / 10;
    const fontSel = $("#ctxFontFamily");
    const targetFont = item.fontFamily || "Helvetica";
    if (!Array.from(fontSel.options).some((o) => o.value === targetFont)) {
      const opt = document.createElement("option");
      opt.value = targetFont;
      opt.textContent = targetFont;
      fontSel.appendChild(opt);
    }
    fontSel.value = targetFont;
    $("#ctxTextColorSwatch").style.background = item.color || "#000000";

    const applyLiveStyle = () => {
      const sel = isOriginal
        ? `.orig-text-box[data-item-id="${item.id}"]`
        : `.text-editable[data-item-id="${item.id}"]`;
      const el = document.querySelector(sel);
      if (el) {
        const z = page.zoom;
        el.style.fontWeight = item.bold ? "700" : "400";
        el.style.fontStyle = item.italic ? "italic" : "normal";
        el.style.fontSize = `${item.fontSize * z}px`;
        el.style.fontFamily = cssFontStack(item.fontFamily);
        el.style.color = item.color;
        el.style.textDecoration = item.linkUrl ? "underline" : "none";
        placeCaretAtEnd(el);
      }
      $("#ctxBoldBtn").classList.toggle("active", !!item.bold);
      $("#ctxItalicBtn").classList.toggle("active", !!item.italic);
      $("#ctxTextColorSwatch").style.background = item.color || "#000000";
    };

    $("#ctxBoldBtn").onmousedown = (e) => e.preventDefault();
    $("#ctxBoldBtn").onclick = (e) => {
      e.stopPropagation();
      item.bold = !item.bold;
      if (isOriginal) item.modified = true;
      applyLiveStyle();
    };
    $("#ctxItalicBtn").onmousedown = (e) => e.preventDefault();
    $("#ctxItalicBtn").onclick = (e) => {
      e.stopPropagation();
      item.italic = !item.italic;
      if (isOriginal) item.modified = true;
      applyLiveStyle();
    };
    $("#ctxFontSize").oninput = (e) => {
      item.fontSize = Math.max(6, Math.min(144, parseFloat(e.target.value) || 12));
      if (isOriginal) item.modified = true;
      applyLiveStyle();
    };
    $("#ctxFontSize").onchange = $("#ctxFontSize").oninput;
    $("#ctxFontFamily").onchange = (e) => {
      item.fontFamily = e.target.value;
      if (isOriginal) item.modified = true;
      applyLiveStyle();
    };
    $("#ctxTextColorBtn").onmousedown = (e) => e.preventDefault();
    $("#ctxTextColorBtn").onclick = (e) => {
      e.stopPropagation();
      openColorPicker(e.currentTarget, item.color, (hex) => {
        item.color = hex === "transparent" ? "#000000" : hex;
        if (isOriginal) item.modified = true;
        applyLiveStyle();
      });
    };
    $("#ctxTextLinkBtn").onclick = () => {
      const url = prompt("Enter hyperlink URL for this text:", item.linkUrl || "https://");
      if (url !== null) {
        item.linkUrl = url.trim();
        if (isOriginal) item.modified = true;
        applyLiveStyle();
      }
    };
    $("#ctxTextCloneBtn").onclick = () => {
      if (!(item.text || "").trim()) return;
      const copy = { ...item, id: uid("txt"), x: item.x + 14, y: item.y + 14 };
      page.texts.push(copy);
      state.selected = { type: "text", pageId: page.id, itemId: copy.id };
      renderAllPages();
    };
    $("#ctxTextDeleteBtn").onclick = () => {
      if (isOriginal) {
        item.deleted = true;
      } else {
        page.texts = page.texts.filter((x) => x.id !== item.id);
      }
      state.selected = null;
      $("#modeBanner")?.classList.add("hidden");
      hideAllCtxToolbars();
      renderAllPages();
    };
  }

  function showShapeCtxMenu(page, item, anchorEl) {
    const menu = $("#shape-ctx-menu");
    positionFloatingMenu(menu, anchorEl);
    $("#ctxShapeBorderWidth").value = String(item.borderWidth ?? 2);
    $("#ctxShapeBorderSwatch").style.background = item.borderColor || "#000000";
    $("#ctxShapeBgSwatch").style.background = item.bgColor || "transparent";

    $("#ctxShapeBorderWidth").onchange = (e) => { item.borderWidth = parseInt(e.target.value, 10); renderAllPages(); };
    $("#ctxShapeBorderColorBtn").onclick = (e) => {
      e.stopPropagation();
      openColorPicker(e.currentTarget, item.borderColor, (hex) => {
        item.borderColor = hex;
        $("#ctxShapeBorderSwatch").style.background = hex;
        renderAllPages();
      });
    };
    $("#ctxShapeBgColorBtn").onclick = (e) => {
      e.stopPropagation();
      openColorPicker(e.currentTarget, item.bgColor, (hex) => {
        item.bgColor = hex;
        $("#ctxShapeBgSwatch").style.background = hex;
        renderAllPages();
      });
    };
    $("#ctxShapeCloneBtn").onclick = () => {
      page.shapes.push({ ...item, id: uid("shp"), x: item.x + 14, y: item.y + 14, x1: (item.x1 || 0) + 14, y1: (item.y1 || 0) + 14, x2: (item.x2 || 0) + 14, y2: (item.y2 || 0) + 14 });
      renderAllPages();
    };
    $("#ctxShapeDeleteBtn").onclick = () => {
      page.shapes = page.shapes.filter((x) => x.id !== item.id);
      hideAllCtxToolbars();
      renderAllPages();
    };
  }

  function showImageCtxMenu(page, item, anchorEl) {
    const menu = $("#image-ctx-menu");
    positionFloatingMenu(menu, anchorEl);
    $("#ctxImageRepeatAll").checked = false;

    $("#ctxImageRotateBtn").onclick = () => {
      item.rotation = ((item.rotation || 0) + 90) % 360;
      renderAllPages();
    };
    $("#ctxImageCloneBtn").onclick = () => {
      page.images.push({ ...item, id: uid("img"), x: item.x + 16, y: item.y + 16 });
      renderAllPages();
    };
    $("#ctxImageRepeatAll").onchange = (e) => {
      if (e.target.checked) {
        App.getVisiblePages().forEach((p) => {
          if (p.id !== page.id) {
            p.images.push({ ...item, id: uid("img") });
          }
        });
        renderAllPages();
      }
    };
    $("#ctxImageDeleteBtn").onclick = () => {
      page.images = page.images.filter((x) => x.id !== item.id);
      hideAllCtxToolbars();
      renderAllPages();
    };
  }

  function showFormCtxMenu(page, ff, anchorEl) {
    const menu = $("#form-ctx-menu");
    positionFloatingMenu(menu, anchorEl);
    $("#ctxFormBorderSwatch").style.background = ff.borderColor || "#3388ff";
    $("#ctxFormBgSwatch").style.background = ff.bgColor || "#eef5ff";
    $("#ctxFormFontSize").value = ff.fontSize || 11;
    const align = ff.textAlign || "left";
    $("#ctxFormAlignLeft").classList.toggle("active", align === "left");
    $("#ctxFormAlignCenter").classList.toggle("active", align === "center");
    $("#ctxFormAlignRight").classList.toggle("active", align === "right");

    $("#ctxFormBorderColorBtn").onclick = (e) => {
      e.stopPropagation();
      openColorPicker(e.currentTarget, ff.borderColor, (hex) => { ff.borderColor = hex; renderAllPages(); });
    };
    $("#ctxFormBgColorBtn").onclick = (e) => {
      e.stopPropagation();
      openColorPicker(e.currentTarget, ff.bgColor, (hex) => { ff.bgColor = hex; renderAllPages(); });
    };
    $("#ctxFormAlignLeft").onclick = () => { ff.textAlign = "left"; renderAllPages(); };
    $("#ctxFormAlignCenter").onclick = () => { ff.textAlign = "center"; renderAllPages(); };
    $("#ctxFormAlignRight").onclick = () => { ff.textAlign = "right"; renderAllPages(); };
    $("#ctxFormFontSize").onchange = (e) => { ff.fontSize = parseInt(e.target.value, 10) || 11; renderAllPages(); };
    $("#ctxFormPropsBtn").onclick = () => {
      activeFormEdit = { page, ff };
      $("#ffPropName").value = ff.name || "";
      $("#ffPropComb").value = ff.combCount || 0;
      $("#ffPropMaxLen").value = ff.maxLength || 0;
      $("#ffPropRequired").checked = !!ff.required;
      const isDD = ff.kind === "dropdown";
      $("#ffChoicesWrap").classList.toggle("hidden", !isDD);
      if (isDD) $("#ffPropChoices").value = (ff.choices || []).join("\n");
      openModal("formPropsModal");
    };
    $("#ctxFormCloneBtn").onclick = () => {
      page.forms.push({ ...ff, id: uid("ff"), name: `${ff.name}_copy`, x: ff.x + 14, y: ff.y + 14 });
      renderAllPages();
    };
    $("#ctxFormDeleteBtn").onclick = () => {
      page.forms = page.forms.filter((x) => x.id !== ff.id);
      hideAllCtxToolbars();
      renderAllPages();
    };
  }

  // ==================== LINK MODAL ====================
  function openLinkModal(page, lk) {
    activeLinkEdit = { page, lk };
    $$("input[name='linkKind']").forEach((r) => (r.checked = r.value === (lk.kind || "url")));
    $("#linkTargetInput").value = lk.target || "";
    openModal("linkModal");
  }

  // ==================== SAVED IMAGES & SIGNATURES LISTS ====================
  function renderSavedMediaLists() {
    const imgList = $("#savedImagesList");
    imgList.innerHTML = "";
    state.savedImages.forEach((im) => {
      const row = document.createElement("div");
      row.className = "saved-media-item";
      row.innerHTML = `<img src="${im.dataUrl}" alt="${im.name}" /><button class="saved-media-del"><i class="fa-solid fa-xmark"></i></button>`;
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) {
          state.savedImages = state.savedImages.filter((x) => x.id !== im.id);
          renderSavedMediaLists();
          return;
        }
        setActiveTool("image", { dataUrl: im.dataUrl, width: im.width || 160, height: im.height || 68 }, "Click on page to place image/stamp");
      });
      imgList.appendChild(row);
    });

    const sigList = $("#savedSignaturesList");
    sigList.innerHTML = "";
    state.savedSignatures.forEach((sg) => {
      const row = document.createElement("div");
      row.className = "saved-media-item";
      row.innerHTML = `<img src="${sg.dataUrl}" alt="${sg.name}" /><button class="saved-media-del"><i class="fa-solid fa-xmark"></i></button>`;
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) {
          state.savedSignatures = state.savedSignatures.filter((x) => x.id !== sg.id);
          renderSavedMediaLists();
          return;
        }
        setActiveTool("sign", { dataUrl: sg.dataUrl, width: 170, height: 58 }, "Click on page to place signature");
      });
      sigList.appendChild(row);
    });
  }

  // ==================== STAMP CREATOR ====================
  function formatStampDate(fmt) {
    const d = new Date();
    const mon = d.toLocaleString("en-US", { month: "short" });
    const day = d.getDate();
    const yr = d.getFullYear();
    const tm = d.toLocaleString("en-US", { hour: "numeric", minute: "2-digit" });
    if (fmt === "mdy") return `${mon} ${day}, ${yr}`;
    if (fmt === "tmdy") return `${tm}, ${mon} ${day}, ${yr}`;
    if (fmt === "dmy") return `${day} ${mon} ${yr}`;
    if (fmt === "tdmy") return `${tm}, ${day} ${mon} ${yr}`;
    return "";
  }

  function buildStampSvg() {
    const subj = ($("#stampSubject").value || "APPROVED").trim();
    const author = ($("#stampAuthor").value || "").trim();
    const dateStr = formatStampDate($("#stampDateFmt").value);
    const subLine = [author ? `By ${author}` : "", dateStr].filter(Boolean).join(" • ");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="84" viewBox="0 0 260 84">
      <rect x="4" y="4" width="252" height="76" rx="14" fill="white" fill-opacity="0.9" stroke="${stampColor}" stroke-width="4"/>
      <text x="130" y="${subLine ? 40 : 50}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="24" fill="${stampColor}">${subj.replace(/</g, "&lt;")}</text>
      ${subLine ? `<text x="130" y="64" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" fill="${stampColor}">${subLine.replace(/</g, "&lt;")}</text>` : ""}
    </svg>`;
  }

  function updateStampPreview() {
    $("#stampPreviewBox").innerHTML = buildStampSvg();
  }

  // ==================== SIGNATURE CREATOR (4 TABS) ====================
  function renderSigFontGrid() {
    const name = $("#sigNameInput").value || "Your Name";
    const grid = $("#sigFontOptions");
    grid.innerHTML = "";
    SIG_FONTS.forEach((f) => {
      const card = document.createElement("div");
      card.className = "sig-font-card" + (f === selectedSigFont ? " active" : "");
      card.style.fontFamily = `'${f}', cursive`;
      card.style.color = selectedSigInk;
      card.textContent = name;
      card.addEventListener("click", () => {
        selectedSigFont = f;
        renderSigFontGrid();
      });
      grid.appendChild(card);
    });
  }

  function renderTypedSigToPng(name, font, color) {
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = 140;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.font = `56px '${font}', cursive`;
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, c.width / 2, c.height / 2);
    return c.toDataURL("image/png");
  }

  function initSigDrawCanvas() {
    const canvas = $("#sigDrawCanvas");
    const ctx = canvas.getContext("2d");
    let drawing = false;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000000";

    const getPos = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
    };
    canvas.addEventListener("mousedown", (e) => {
      drawing = true;
      ctx.strokeStyle = selectedSigInk;
      const p = getPos(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    });
    canvas.addEventListener("mousemove", (e) => {
      if (!drawing) return;
      const p = getPos(e);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });
    window.addEventListener("mouseup", () => (drawing = false));
    $("#clearSigCanvasBtn").addEventListener("click", () => ctx.clearRect(0, 0, canvas.width, canvas.height));
  }

  // ==================== FIND & REPLACE ====================
  function runFindReplace(mode) {
    const query = $("#findInput").value;
    const repl = $("#replaceInput").value;
    const matchCase = $("#replaceMatchCase").checked;
    const status = $("#findReplaceStatus");
    if (!query) {
      status.textContent = "Enter text to find.";
      return;
    }
    const flags = matchCase ? "g" : "gi";
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, flags);

    let matches = 0;
    let replaced = 0;
    const visible = App.getVisiblePages();
    for (const p of visible) {
      const allTexts = [...p.origTexts.filter((t) => !t.deleted), ...p.texts];
      for (const t of allTexts) {
        const found = (t.text || "").match(regex);
        if (found) {
          matches += found.length;
          if (mode === "all" || (mode === "one" && replaced === 0)) {
            const oldText = t.text;
            t.text = mode === "one" ? t.text.replace(new RegExp(escaped, matchCase ? "" : "i"), repl) : t.text.replace(regex, repl);
            t.modified = true;
            replaced += mode === "one" ? 1 : found.length;
            recordHistory(`Replaced "${query}" → "${repl}"`, "fa-solid fa-magnifying-glass", visible.indexOf(p) + 1, () => {
              t.text = oldText;
            });
          }
        }
      }
    }
    if (mode === "find") {
      status.textContent = `Found ${matches} match(es) across ${visible.length} page(s).`;
    } else {
      status.textContent = `Replaced ${replaced} occurrence(s).`;
      renderAllPages();
    }
  }

  // ==================== TAB ORDER MODAL ====================
  function renderTabOrderList() {
    const list = $("#tabOrderList");
    list.innerHTML = "";
    const visible = App.getVisiblePages();
    let total = 0;
    visible.forEach((p, pIdx) => {
      p.forms.forEach((ff, fIdx) => {
        total++;
        const row = document.createElement("div");
        row.className = "tab-order-row";
        row.innerHTML = `
          <span><b>#${fIdx + 1}</b> (Page ${pIdx + 1}) — ${ff.name} [${ff.kind}]</span>
          <div style="display:flex;gap:4px;">
            <button class="page-tool-btn" data-dir="-1" title="Move up"><i class="fa-solid fa-arrow-up"></i></button>
            <button class="page-tool-btn" data-dir="1" title="Move down"><i class="fa-solid fa-arrow-down"></i></button>
          </div>
        `;
        row.querySelectorAll("button").forEach((b) => {
          b.addEventListener("click", () => {
            const dir = parseInt(b.dataset.dir, 10);
            const target = fIdx + dir;
            if (target < 0 || target >= p.forms.length) return;
            const [moved] = p.forms.splice(fIdx, 1);
            p.forms.splice(target, 0, moved);
            renderTabOrderList();
          });
        });
        list.appendChild(row);
      });
    });
    if (total === 0) {
      list.innerHTML = `<p class="hint-sm">No form fields in this document yet.</p>`;
    }
  }

  // ==================== INIT ALL TOOL HANDLERS ====================
  async function init() {
    initColorPicker();
    initSigDrawCanvas();

    // Seed sample DRAFT stamp & sample J. Appleseed signature (just like Sejda)
    const draftSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="72" viewBox="0 0 220 72"><rect x="4" y="4" width="212" height="64" rx="12" fill="white" fill-opacity="0.9" stroke="#E53935" stroke-width="4"/><text x="110" y="45" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="28" fill="#E53935">DRAFT</text></svg>`;
    const draftPng = await svgToPngDataUrl(draftSvg, 220, 72);
    state.savedImages.push({ id: "sample_draft", name: "DRAFT", dataUrl: draftPng, width: 150, height: 50 });
    state.savedSignatures.push({ id: "sample_sig", name: "J. Appleseed", dataUrl: renderTypedSigToPng("J. Appleseed", "Dancing Script", "#222222") });
    renderSavedMediaLists();

    // Find & Replace
    $("#openFindReplaceBtn").addEventListener("click", () => { App.closeAllDropdowns(); openModal("findReplaceModal"); });
    $("#doFindBtn").addEventListener("click", () => runFindReplace("find"));
    $("#doReplaceOneBtn").addEventListener("click", () => runFindReplace("one"));
    $("#doReplaceAllBtn").addEventListener("click", () => runFindReplace("all"));

    // Links modal
    $("#saveLinkBtn").addEventListener("click", () => {
      if (!activeLinkEdit) return;
      const kind = $("input[name='linkKind']:checked")?.value || "url";
      activeLinkEdit.lk.kind = kind;
      activeLinkEdit.lk.target = $("#linkTargetInput").value.trim();
      closeModal("linkModal");
      renderAllPages();
    });
    $("#deleteLinkBtn").addEventListener("click", () => {
      if (!activeLinkEdit) return;
      activeLinkEdit.page.links = activeLinkEdit.page.links.filter((x) => x.id !== activeLinkEdit.lk.id);
      closeModal("linkModal");
      renderAllPages();
    });

    // Forms menu: symbols, form fields, auto-detect, edit mode, tab order
    $$("[data-symbol]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.symbol === "text") setActiveTool("text");
        else setActiveTool("symbol", { symbol: btn.dataset.symbol }, `Click on page to place ${btn.dataset.symbol}`);
      });
    });
    $$("[data-ff-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveTool("form", { ffKind: btn.dataset.ffKind }, `Click on page to place ${btn.dataset.ffKind} field`);
      });
    });
    $("#formEditModeToggle").addEventListener("change", (e) => {
      state.formEditMode = e.target.checked;
      renderAllPages();
    });
    $("#autoDetectFormFieldsBtn").addEventListener("click", async () => {
      if (!state.fileId) return;
      App.closeAllDropdowns();
      App.showLoading("Detecting static form fields...");
      try {
        const res = await fetch(`/api/files/${state.fileId}/detect-fields`, { method: "POST" });
        const data = await res.json();
        let added = 0;
        (data.fields || []).forEach((f) => {
          const page = state.pages.find((p) => p.originalPageNum === f.originalPageNum && !p.deleted);
          if (page) {
            page.forms.push({
              id: uid("ff"),
              name: f.name,
              kind: f.kind,
              x: f.x, y: f.y, width: f.width, height: f.height,
              value: "", checked: false, choices: [], fontSize: 11,
              borderColor: "#3388ff", bgColor: "#eef5ff", textColor: "#000000",
            });
            added++;
          }
        });
        alert(added > 0 ? `Auto-detected ${added} form field(s)!` : "No static form lines/boxes detected on this document.");
        renderAllPages();
      } catch (e) {
        alert("Auto-detect failed: " + e.message);
      } finally {
        App.hideLoading();
      }
    });
    $("#saveFormPropsBtn").addEventListener("click", () => {
      if (!activeFormEdit) return;
      const { ff } = activeFormEdit;
      ff.name = $("#ffPropName").value.trim() || ff.name;
      ff.combCount = parseInt($("#ffPropComb").value, 10) || 0;
      ff.maxLength = parseInt($("#ffPropMaxLen").value, 10) || 0;
      ff.required = $("#ffPropRequired").checked;
      if (ff.kind === "dropdown") {
        ff.choices = $("#ffPropChoices").value.split("\n").map((s) => s.trim()).filter(Boolean);
      }
      closeModal("formPropsModal");
      renderAllPages();
    });
    $("#changeTabOrderBtn").addEventListener("click", () => {
      App.closeAllDropdowns();
      renderTabOrderList();
      openModal("tabOrderModal");
    });
    $("#tabSortRowsBtn").addEventListener("click", () => {
      App.getVisiblePages().forEach((p) => p.forms.sort((a, b) => Math.round(a.y / 15) - Math.round(b.y / 15) || a.x - b.x));
      renderTabOrderList();
    });
    $("#tabSortColsBtn").addEventListener("click", () => {
      App.getVisiblePages().forEach((p) => p.forms.sort((a, b) => Math.round(a.x / 40) - Math.round(b.x / 40) || a.y - b.y));
      renderTabOrderList();
    });

    // Images menu
    $("#uploadNewImageBtn").addEventListener("click", () => $("#imageFileInput").click());
    $("#imageFileInput").addEventListener("change", (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const ratio = img.width / (img.height || 1);
          const w = Math.min(220, img.width);
          const h = Math.round(w / ratio);
          state.savedImages.unshift({ id: uid("simg"), name: f.name, dataUrl: reader.result, width: w, height: h });
          renderSavedMediaLists();
          setActiveTool("image", { dataUrl: reader.result, width: w, height: h }, "Click on page to place image");
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(f);
      e.target.value = "";
    });
    $("#deleteExistingImageBtn").addEventListener("click", () => {
      setActiveTool("delete-image", {}, "Click any highlighted existing PDF image to delete it");
    });

    // Stamp creator
    $("#openStampModalBtn").addEventListener("click", () => {
      App.closeAllDropdowns();
      updateStampPreview();
      openModal("stampModal");
    });
    ["stampSubject", "stampAuthor", "stampDateFmt"].forEach((id) => {
      $(`#${id}`).addEventListener("input", updateStampPreview);
      $(`#${id}`).addEventListener("change", updateStampPreview);
    });
    $$("#stampColors .stamp-color-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        $$("#stampColors .stamp-color-dot").forEach((d) => d.classList.remove("active"));
        dot.classList.add("active");
        stampColor = dot.dataset.color;
        updateStampPreview();
      });
    });
    $("#saveStampBtn").addEventListener("click", async () => {
      const png = await svgToPngDataUrl(buildStampSvg(), 260, 84);
      state.savedImages.unshift({ id: uid("stamp"), name: $("#stampSubject").value || "Stamp", dataUrl: png, width: 170, height: 56 });
      renderSavedMediaLists();
      closeModal("stampModal");
      setActiveTool("image", { dataUrl: png, width: 170, height: 56 }, "Click on page to place stamp");
    });

    // Signature creator modal
    $("#openSignModalBtn").addEventListener("click", () => {
      App.closeAllDropdowns();
      renderSigFontGrid();
      openModal("signModal");
    });
    $$("#signTabs .modal-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        activeSigTab = tab.dataset.sigTab;
        $$("#signTabs .modal-tab").forEach((t) => t.classList.toggle("active", t === tab));
        $$(".sig-tab-panel").forEach((p) => p.classList.add("hidden"));
        $(`#sigTab${activeSigTab.charAt(0).toUpperCase() + activeSigTab.slice(1)}`).classList.remove("hidden");
      });
    });
    $("#sigNameInput").addEventListener("input", renderSigFontGrid);
    $$("#sigInkColors .sig-ink-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        $$("#sigInkColors .sig-ink-dot").forEach((d) => d.classList.remove("active"));
        dot.classList.add("active");
        selectedSigInk = dot.dataset.color;
        renderSigFontGrid();
      });
    });
    $("#sigUploadInput").addEventListener("change", (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        uploadedSigDataUrl = reader.result;
        $("#sigUploadPreview").innerHTML = `<img src="${uploadedSigDataUrl}" alt="Uploaded signature" />`;
      };
      reader.readAsDataURL(f);
    });
    $("#startCameraBtn").addEventListener("click", async () => {
      try {
        cameraStream = await navigator.mediaDevices.getUserMedia({ video: true });
        $("#sigCameraVideo").srcObject = cameraStream;
      } catch (e) {
        alert("Camera access unavailable: " + e.message);
      }
    });
    $("#captureCameraBtn").addEventListener("click", () => {
      const v = $("#sigCameraVideo");
      const c = $("#sigCameraCanvas");
      if (!v.videoWidth) return;
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      uploadedSigDataUrl = c.toDataURL("image/png");
      alert("Signature captured from camera! Click Save.");
    });
    $("#saveSignatureBtn").addEventListener("click", () => {
      let dataUrl = null;
      if (activeSigTab === "type") {
        dataUrl = renderTypedSigToPng($("#sigNameInput").value || "Signature", selectedSigFont, selectedSigInk);
      } else if (activeSigTab === "draw") {
        dataUrl = $("#sigDrawCanvas").toDataURL("image/png");
      } else {
        dataUrl = uploadedSigDataUrl;
      }
      if (!dataUrl) {
        alert("Please create or upload a signature first.");
        return;
      }
      if (cameraStream) {
        cameraStream.getTracks().forEach((t) => t.stop());
        cameraStream = null;
      }
      state.savedSignatures.unshift({ id: uid("sig"), name: "Signature", dataUrl });
      renderSavedMediaLists();
      closeModal("signModal");
      setActiveTool("sign", { dataUrl, width: 170, height: 58 }, "Click on page to place signature");
    });

    // Annotate menu
    $("#showAnnotationsToggle").addEventListener("change", (e) => {
      state.showAnnotations = e.target.checked;
      renderAllPages();
    });
    $$("[data-annot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const annot = btn.dataset.annot;
        const color = btn.dataset.color;
        setActiveTool("annot", { annot, color }, `Drag on page to ${annot.replace("-", " ")}`);
      });
    });
    $("#commentToolBtn").addEventListener("click", () => {
      setActiveTool("comment", {}, "Click on page to place a comment");
    });

    // Shapes menu
    $$("[data-shape]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveTool("shape", { shape: btn.dataset.shape }, `Drag on page to draw ${btn.dataset.shape}`);
      });
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    renderPageLayers,
    bindPagePointerEvents,
  };
})();

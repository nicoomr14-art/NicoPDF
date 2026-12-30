/**
 * Sejda PDF Editor Clone — Core State, Page Renderer, Drawers, Undo History & Apply Flow
 */
window.EditorApp = (() => {
  const DEFAULT_FONTS = [
    "Helvetica", "Arial", "Inter", "Roboto", "Open Sans", "Lato", "Poppins",
    "Times New Roman", "Georgia", "Courier", "DejaVu Sans", "DejaVu Serif",
    "DejaVu Sans Mono", "Calibri", "Cambria", "Trebuchet MS", "Verdana",
    "Noto Sans", "Noto Serif", "Noto Serif Tamil", "EB Garamond", "Droid Serif",
    "Fira Sans", "PT Sans", "PT Serif", "Liberation Sans", "Liberation Serif",
    "Liberation Mono", "Amiri", "Arimo", "Bookman Old Style", "Century Gothic"
  ];

  const state = {
    fileId: null,
    filename: "new_document.pdf",
    pages: [], // Each page: { id, originalPageNum, width, height, zoom, rotation, deleted, origTexts, origImages, texts, images, shapes, strokes, annotations, links, forms, comments, deletedImages }
    attachments: [], // { name, size, dataUrl?, isNew? }
    deletedAttachments: [],
    history: [], // { id, label, icon, pageNum, timestamp, revertFn }
    activeTool: "text", // text | link | whiteout | shape | annot | form | symbol | image | sign | delete-image | comment | eyedropper
    toolOption: {}, // e.g., { shape: 'rectangle' } or { annot: 'highlight', color: '#FFD500' } or { ffKind: 'text' } or { dataUrl, w, h }
    formEditMode: true,
    showAnnotations: true,
    selected: null, // { type, pageId, itemId }
    savedImages: [], // { id, name, dataUrl }
    savedSignatures: [], // { id, name, dataUrl }
    activeDrawer: null, // 'nav' | 'attachments' | 'comments' | null
    lastTask: null,
  };

  let idCounter = 1;
  const uid = (prefix = "item") => `${prefix}_${Date.now().toString(36)}_${idCounter++}`;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function showLoading(msg = "Processing PDF...") {
    $("#loadingText").textContent = msg;
    $("#loadingOverlay").classList.remove("hidden");
  }
  function hideLoading() {
    $("#loadingOverlay").classList.add("hidden");
  }

  function openModal(id) {
    $(`#${id}`)?.classList.remove("hidden");
  }
  function closeModal(id) {
    $(`#${id}`)?.classList.add("hidden");
  }
  function closeAllDropdowns() {
    $$(".dropdown-panel").forEach((el) => el.classList.add("hidden"));
  }
  function hideAllCtxToolbars() {
    $$(".ctx-toolbar").forEach((el) => el.classList.add("hidden"));
    $("#colorPickerPopover")?.classList.add("hidden");
  }

  function recordHistory(label, icon, pageNum, revertFn) {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    state.history.push({ id: uid("hist"), label, icon, pageNum: pageNum || 1, timestamp: ts, revertFn });
    updateBadges();
  }

  function updateBadges() {
    const uBadge = $("#undoCountBadge");
    if (state.history.length > 0) {
      uBadge.textContent = state.history.length;
      uBadge.classList.remove("hidden");
    } else {
      uBadge.classList.add("hidden");
    }
    const aBadge = $("#attachmentsCountBadge");
    const attCount = state.attachments.length;
    aBadge.textContent = attCount;
    aBadge.classList.toggle("hidden", attCount === 0);

    const cBadge = $("#commentsCountBadge");
    const cCount = state.pages.filter((p) => !p.deleted).reduce((acc, p) => acc + p.comments.length, 0);
    cBadge.textContent = cCount;
    cBadge.classList.toggle("hidden", cCount === 0);
  }

  function setActiveTool(tool, option = {}, bannerMsg = "") {
    state.activeTool = tool;
    state.toolOption = option;
    closeAllDropdowns();
    $$("#tools-menu .tool-btn").forEach((b) => b.classList.remove("active"));
    const mapBtn = {
      text: "#toolTextBtn",
      link: "#toolLinkBtn",
      form: "#toolFormsBtn",
      symbol: "#toolFormsBtn",
      image: "#toolImagesBtn",
      "delete-image": "#toolImagesBtn",
      sign: "#toolSignBtn",
      whiteout: "#toolWhiteoutBtn",
      annot: "#toolAnnotateBtn",
      comment: "#toolAnnotateBtn",
      shape: "#toolShapesBtn",
    };
    const btnSel = mapBtn[tool];
    if (btnSel) $(btnSel)?.classList.add("active");

    const banner = $("#modeBanner");
    if (bannerMsg) {
      $("#modeBannerText").textContent = `${bannerMsg} — Press ESC to cancel`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
    renderAllPages();
  }

  let pdfJsDoc = null;

  async function loadPdfJsDocument(fileId) {
    pdfJsDoc = null;
    if (!window.pdfjsLib) return;
    try {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      pdfJsDoc = await window.pdfjsLib.getDocument(`/api/files/${fileId}/pdf`).promise;
    } catch (_) {
      pdfJsDoc = null;
    }
  }

  async function renderPdfJsCanvas(page, canvas) {
    if (!pdfJsDoc || !page.originalPageNum) return false;
    try {
      const pdfPage = await pdfJsDoc.getPage(page.originalPageNum);
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const vp = pdfPage.getViewport({ scale: page.zoom * dpr, rotation: page.rotation || 0 });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext("2d");
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
      return true;
    } catch (_) {
      return false;
    }
  }

  // ==================== LANDING & FILE LOADING ====================
  async function loadDocumentFromResponse(data) {
    state.fileId = data.fileId;
    state.filename = data.filename || "document.pdf";
    state.history = [];
    state.selected = null;
    state.deletedAttachments = [];
    state.attachments = (data.attachments || []).map((a) => ({ ...a, isNew: false }));

    await loadPdfJsDocument(data.fileId);

    state.pages = (data.pages || []).map((p) => ({
      id: uid("page"),
      originalPageNum: p.originalPageNum,
      width: p.width || 595.28,
      height: p.height || 841.89,
      zoom: 1.0,
      rotation: p.rotation || 0,
      deleted: false,
      metaLoaded: p.metaLoaded !== false,
      metaLoading: false,
      origTexts: (p.textItems || []).map((t) => ({ ...t, origText: t.text, origX: t.x, origY: t.y, origWidth: t.width, origHeight: t.height, modified: false, deleted: false })),
      origImages: (p.imageItems || []).map((im) => ({ ...im, deleted: false })),
      texts: [],
      images: [],
      shapes: [],
      strokes: [],
      annotations: [],
      links: (p.linkItems || []).map((lk) => ({ ...lk })),
      forms: (p.formItems || []).map((ff) => ({ ...ff, borderColor: "#3388ff", bgColor: "#eef5ff", textColor: "#000000" })),
      comments: [],
    }));

    $("#activeDocName").textContent = state.filename;
    $("#activeDocBadge").classList.remove("hidden");
    $("#headerStartOverBtn").classList.remove("hidden");
    $("#landing-view").classList.add("hidden");
    $("#results-view").classList.add("hidden");
    $("#editor-view").classList.remove("hidden");

    setActiveTool("text");
    updateBadges();
    renderAllPages();
  }

  async function uploadPdfFile(file) {
    if (!file) return;
    showLoading(`Loading ${file.name}...`);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/files", { method: "POST", body: fd });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Upload failed");
      }
      const data = await res.json();
      await loadDocumentFromResponse(data);
    } catch (e) {
      alert(e.message);
    } finally {
      hideLoading();
    }
  }

  async function loadPdfFromUrl(url) {
    if (!url) return;
    showLoading("Fetching PDF from URL...");
    try {
      const fd = new FormData();
      fd.append("url", url);
      const res = await fetch("/api/files", { method: "POST", body: fd });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Failed to load URL");
      }
      const data = await res.json();
      closeModal("urlModal");
      await loadDocumentFromResponse(data);
    } catch (e) {
      alert(e.message);
    } finally {
      hideLoading();
    }
  }

  async function startBlankDocument() {
    showLoading("Creating blank document...");
    try {
      const res = await fetch("/api/files/blank", { method: "POST" });
      const data = await res.json();
      await loadDocumentFromResponse(data);
    } catch (e) {
      alert("Failed to create blank document: " + e.message);
    } finally {
      hideLoading();
    }
  }

  function resetToLanding() {
    state.fileId = null;
    state.pages = [];
    state.history = [];
    state.selected = null;
    hideAllCtxToolbars();
    closeDrawer();
    $("#editor-view").classList.add("hidden");
    $("#results-view").classList.add("hidden");
    $("#activeDocBadge").classList.add("hidden");
    $("#headerStartOverBtn").classList.add("hidden");
    $("#landing-view").classList.remove("hidden");
  }

  // ==================== PAGE RENDERER (6-LAYER MODEL) ====================
  function getVisiblePages() {
    return state.pages.filter((p) => !p.deleted);
  }

  let pageObserver = null;

  async function hydrateVisiblePage(page, pageWrap, layers) {
    if (!page || page.deleted) return;
    // 1. Render PDF.js canvas (or fallback PNG) once when visible
    if (!pageWrap.dataset.bgRendered) {
      pageWrap.dataset.bgRendered = "1";
      if (page.originalPageNum && pdfJsDoc) {
        const bgCanvas = document.createElement("canvas");
        bgCanvas.className = "page-bg-canvas";
        pageWrap.prepend(bgCanvas);
        renderPdfJsCanvas(page, bgCanvas);
      } else {
        const bgImg = document.createElement("img");
        bgImg.className = "page-bg-canvas";
        bgImg.draggable = false;
        if (page.originalPageNum) {
          bgImg.src = `/api/files/${state.fileId}/page/${page.originalPageNum}?scale=2`;
        } else {
          bgImg.style.background = "#ffffff";
        }
        if (page.rotation) bgImg.style.transform = `rotate(${page.rotation}deg)`;
        pageWrap.prepend(bgImg);
      }
    }

    // 2. Fetch per-page editable metadata on demand for large PDFs
    if (!page.metaLoaded && !page.metaLoading && page.originalPageNum) {
      page.metaLoading = true;
      try {
        const res = await fetch(`/api/files/${state.fileId}/page/${page.originalPageNum}/meta`);
        if (res.ok) {
          const p = await res.json();
          page.origTexts = (p.textItems || []).map((t) => ({
            ...t, origText: t.text, origX: t.x, origY: t.y, origWidth: t.width, origHeight: t.height, modified: false, deleted: false,
          }));
          page.origImages = (p.imageItems || []).map((im) => ({ ...im, deleted: false }));
          page.links = (p.linkItems || []).map((lk) => ({ ...lk }));
          page.forms = (p.formItems || []).map((ff) => ({ ...ff, borderColor: "#3388ff", bgColor: "#eef5ff", textColor: "#000000" }));
          page.metaLoaded = true;
        }
      } catch (_) {
      } finally {
        page.metaLoading = false;
      }
    }

    // 3. Populate 6 overlay layers for this visible page
    if (window.EditorTools && !pageWrap.dataset.layersRendered) {
      pageWrap.dataset.layersRendered = "1";
      Object.values(layers).forEach((l) => (l.innerHTML = ""));
      window.EditorTools.renderPageLayers(page, pageWrap, layers);
    }
  }

  function renderAllPages() {
    if (pageObserver) {
      pageObserver.disconnect();
      pageObserver = null;
    }
    const wrap = $("#edit-pages-wrap");
    wrap.innerHTML = "";
    const visible = getVisiblePages();
    const useLazy = visible.length > 12;

    const pendingMap = new WeakMap();
    if (useLazy && window.IntersectionObserver) {
      pageObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              const info = pendingMap.get(entry.target);
              if (info) {
                hydrateVisiblePage(info.page, entry.target, info.layers);
              }
            }
          });
        },
        { rootMargin: "700px 0px" }
      );
    }

    visible.forEach((page, idx) => {
      // Insert page button before each page (skip between-page clutter for huge docs except first/last)
      if (!useLazy || idx === 0) {
        wrap.appendChild(createInsertPageDivider(idx));
      }

      const container = document.createElement("div");
      container.className = "page-container";
      container.dataset.pageId = page.id;

      const displayW = Math.round(page.width * page.zoom);
      const displayH = Math.round(page.height * page.zoom);

      const toolsBar = document.createElement("div");
      toolsBar.className = "page-tools-menu";
      toolsBar.style.width = `${displayW}px`;
      toolsBar.innerHTML = `
        <span class="page-number-label">Page ${idx + 1} / ${visible.length}</span>
        <div class="page-tools-btns">
          <button class="page-tool-btn" data-paction="delete" title="Delete page"><i class="fa-regular fa-trash-can"></i></button>
          <button class="page-tool-btn" data-paction="zoom-in" title="Zoom in"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
          <button class="page-tool-btn" data-paction="zoom-out" title="Zoom out"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
          <button class="page-tool-btn" data-paction="rot-left" title="Rotate left"><i class="fa-solid fa-rotate-left"></i></button>
          <button class="page-tool-btn" data-paction="rot-right" title="Rotate right"><i class="fa-solid fa-rotate-right"></i></button>
        </div>
      `;
      toolsBar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-paction]");
        if (!btn) return;
        handlePageAction(page, btn.dataset.paction, idx + 1);
      });
      container.appendChild(toolsBar);

      const pageWrap = document.createElement("div");
      pageWrap.className = "page-wrap";
      pageWrap.dataset.pageId = page.id;
      pageWrap.style.width = `${displayW}px`;
      pageWrap.style.height = `${displayH}px`;

      const imageLayer = document.createElement("div");
      imageLayer.className = "page-layer imageLayer";
      const drawLayer = document.createElement("div");
      drawLayer.className = "page-layer drawLayer";
      const annotationLayer = document.createElement("div");
      annotationLayer.className = "page-layer annotationLayer";
      const textLayer = document.createElement("div");
      textLayer.className = "page-layer textLayer";
      const formLayer = document.createElement("div");
      formLayer.className = "page-layer formLayer";
      const guidesLayer = document.createElement("div");
      guidesLayer.className = "page-layer guidesLayer";
      const layers = { imageLayer, drawLayer, annotationLayer, textLayer, formLayer, guidesLayer };

      pageWrap.append(imageLayer, drawLayer, annotationLayer, textLayer, formLayer, guidesLayer);

      if (window.EditorTools) {
        window.EditorTools.bindPagePointerEvents(page, pageWrap, guidesLayer);
      }

      if (useLazy && pageObserver) {
        pendingMap.set(pageWrap, { page, layers });
        pageObserver.observe(pageWrap);
      } else {
        hydrateVisiblePage(page, pageWrap, layers);
      }

      container.appendChild(pageWrap);
      wrap.appendChild(container);
    });

    wrap.appendChild(createInsertPageDivider(visible.length));
    if (state.activeDrawer) renderDrawerContent();
  }

  function createInsertPageDivider(insertIndex) {
    const div = document.createElement("div");
    div.className = "page-between";
    const btn = document.createElement("button");
    btn.className = "insert-page-btn";
    btn.innerHTML = `<i class="fa-solid fa-plus"></i> Insert page here`;
    btn.addEventListener("click", () => {
      const newPage = {
        id: uid("page"),
        originalPageNum: null,
        width: 595.28,
        height: 841.89,
        zoom: 1.0,
        rotation: 0,
        deleted: false,
        origTexts: [],
        origImages: [],
        texts: [],
        images: [],
        shapes: [],
        strokes: [],
        annotations: [],
        links: [],
        forms: [],
        comments: [],
      };
      // Find actual array index matching visible insertIndex
      let visCount = 0;
      let realIdx = state.pages.length;
      for (let i = 0; i < state.pages.length; i++) {
        if (!state.pages[i].deleted) {
          if (visCount === insertIndex) {
            realIdx = i;
            break;
          }
          visCount++;
        }
      }
      state.pages.splice(realIdx, 0, newPage);
      recordHistory("Inserted blank page", "fa-regular fa-file", insertIndex + 1, () => {
        newPage.deleted = true;
      });
      renderAllPages();
    });
    div.appendChild(btn);
    return div;
  }

  function handlePageAction(page, action, pageNum) {
    if (action === "delete") {
      if (getVisiblePages().length <= 1) {
        alert("Cannot delete the last remaining page.");
        return;
      }
      page.deleted = true;
      recordHistory(`Deleted page ${pageNum}`, "fa-regular fa-trash-can", pageNum, () => {
        page.deleted = false;
      });
      renderAllPages();
    } else if (action === "zoom-in") {
      page.zoom = Math.min(2.2, +(page.zoom + 0.15).toFixed(2));
      renderAllPages();
    } else if (action === "zoom-out") {
      page.zoom = Math.max(0.5, +(page.zoom - 0.15).toFixed(2));
      renderAllPages();
    } else if (action === "rot-left") {
      const prev = page.rotation;
      page.rotation = (page.rotation - 90 + 360) % 360;
      recordHistory("Rotated page left", "fa-solid fa-rotate-left", pageNum, () => {
        page.rotation = prev;
      });
      renderAllPages();
    } else if (action === "rot-right") {
      const prev = page.rotation;
      page.rotation = (page.rotation + 90) % 360;
      recordHistory("Rotated page right", "fa-solid fa-rotate-right", pageNum, () => {
        page.rotation = prev;
      });
      renderAllPages();
    }
  }

  // ==================== RIGHT-SIDE DRAWERS ====================
  function openDrawer(kind) {
    if (state.activeDrawer === kind) {
      closeDrawer();
      return;
    }
    state.activeDrawer = kind;
    $("#sideDrawer").classList.remove("hidden");
    $$("#thumbs-menu .side-icon-btn").forEach((b) => b.classList.remove("active"));
    if (kind === "nav") $("#navOpenBtn").classList.add("active");
    if (kind === "attachments") $("#attachmentsOpenBtn").classList.add("active");
    if (kind === "comments") $("#commentsOpenBtn").classList.add("active");
    renderDrawerContent();
  }

  function closeDrawer() {
    state.activeDrawer = null;
    $("#sideDrawer").classList.add("hidden");
    $$("#thumbs-menu .side-icon-btn").forEach((b) => b.classList.remove("active"));
  }

  function renderDrawerContent() {
    const body = $("#drawerBody");
    const title = $("#drawerTitle");
    body.innerHTML = "";
    const visible = getVisiblePages();

    if (state.activeDrawer === "nav") {
      title.textContent = `Document Navigator (${visible.length} pages)`;
      const jumpWrap = document.createElement("div");
      jumpWrap.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:14px;";
      jumpWrap.innerHTML = `
        <span style="font-size:13px;">Page:</span>
        <input type="number" id="navJumpInput" class="form-input" style="width:70px;" min="1" max="${visible.length}" value="1" />
        <span style="font-size:13px;">/ ${visible.length}</span>
      `;
      body.appendChild(jumpWrap);
      jumpWrap.querySelector("#navJumpInput").addEventListener("change", (e) => {
        const pIdx = Math.max(1, Math.min(visible.length, parseInt(e.target.value, 10) || 1)) - 1;
        const el = document.querySelector(`.page-container[data-page-id="${visible[pIdx].id}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      visible.forEach((p, idx) => {
        const card = document.createElement("div");
        card.className = "thumb-card";
        card.innerHTML = `
          ${p.originalPageNum && visible.length <= 40 ? `<img loading="lazy" src="/api/files/${state.fileId}/page/${p.originalPageNum}?scale=0.5" alt="Page ${idx + 1}" />` : ``}
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;">
            <span style="font-size:12px;font-weight:600;">Page ${idx + 1}</span>
            <div style="display:flex;gap:4px;">
              <button class="page-tool-btn" data-move="-1" title="Move page up"><i class="fa-solid fa-arrow-up"></i></button>
              <button class="page-tool-btn" data-move="1" title="Move page down"><i class="fa-solid fa-arrow-down"></i></button>
            </div>
          </div>
        `;
        card.addEventListener("click", (e) => {
          const mvBtn = e.target.closest("[data-move]");
          if (mvBtn) {
            e.stopPropagation();
            const dir = parseInt(mvBtn.dataset.move, 10);
            const targetIdx = idx + dir;
            if (targetIdx < 0 || targetIdx >= visible.length) return;
            const realA = state.pages.indexOf(visible[idx]);
            const realB = state.pages.indexOf(visible[targetIdx]);
            [state.pages[realA], state.pages[realB]] = [state.pages[realB], state.pages[realA]];
            recordHistory(`Reordered page ${idx + 1} → ${targetIdx + 1}`, "fa-solid fa-arrows-up-down", targetIdx + 1, () => {
              [state.pages[realA], state.pages[realB]] = [state.pages[realB], state.pages[realA]];
            });
            renderAllPages();
            return;
          }
          document.querySelector(`.page-container[data-page-id="${p.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        body.appendChild(card);
      });
    } else if (state.activeDrawer === "attachments") {
      title.textContent = "Attachments";
      const addBtn = document.createElement("button");
      addBtn.className = "btn-sejda-green";
      addBtn.style.cssText = "width:100%;margin-bottom:14px;";
      addBtn.innerHTML = `<i class="fa-solid fa-plus"></i> New Attachment`;
      const fileInp = document.createElement("input");
      fileInp.type = "file";
      fileInp.hidden = true;
      addBtn.addEventListener("click", () => fileInp.click());
      fileInp.addEventListener("change", (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const att = { name: f.name, size: f.size, dataUrl: reader.result, isNew: true };
          state.attachments.push(att);
          recordHistory(`Attached ${f.name}`, "fa-solid fa-paperclip", 1, () => {
            state.attachments = state.attachments.filter((x) => x !== att);
          });
          updateBadges();
          renderDrawerContent();
        };
        reader.readAsDataURL(f);
      });
      body.append(addBtn, fileInp);

      if (state.attachments.length === 0) {
        body.innerHTML += `<p class="hint-sm">No attachments in this PDF.</p>`;
      } else {
        state.attachments.forEach((att) => {
          const row = document.createElement("div");
          row.className = "tab-order-row";
          row.style.marginBottom = "8px";
          row.innerHTML = `
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <i class="fa-solid fa-paperclip"></i> ${att.name}
            </span>
            <button class="saved-media-del" title="Remove"><i class="fa-solid fa-xmark"></i></button>
          `;
          row.querySelector("button").addEventListener("click", () => {
            state.attachments = state.attachments.filter((x) => x !== att);
            if (!att.isNew) state.deletedAttachments.push(att.name);
            updateBadges();
            renderDrawerContent();
          });
          body.appendChild(row);
        });
      }
    } else if (state.activeDrawer === "comments") {
      title.textContent = "Comments";
      let count = 0;
      visible.forEach((p, idx) => {
        p.comments.forEach((c) => {
          count++;
          const card = document.createElement("div");
          card.className = "tab-order-row";
          card.style.cssText = "flex-direction:column;align-items:flex-start;gap:4px;margin-bottom:8px;cursor:pointer;";
          card.innerHTML = `
            <div style="display:flex;justify-content:space-between;width:100%;font-size:11.5px;color:#607d8b;">
              <span><b>Page ${idx + 1}</b></span>
              <button class="saved-media-del"><i class="fa-regular fa-trash-can"></i></button>
            </div>
            <div style="font-size:13px;">${c.text || "(Empty comment)"}</div>
          `;
          card.addEventListener("click", (e) => {
            if (e.target.closest("button")) {
              p.comments = p.comments.filter((x) => x.id !== c.id);
              updateBadges();
              renderAllPages();
              return;
            }
            document.querySelector(`.page-container[data-page-id="${p.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
          });
          body.appendChild(card);
        });
      });
      if (count === 0) {
        body.innerHTML = `<p class="hint-sm">No comments yet. Use <b>Annotate → Comment</b> to add one.</p>`;
      }
    }
  }

  // ==================== NON-LINEAR UNDO MODAL ====================
  function openUndoModal() {
    const wrap = $("#undoTableWrap");
    if (state.history.length === 0) {
      wrap.innerHTML = `<p class="hint-sm" style="padding:16px;">No changes made yet.</p>`;
    } else {
      const rows = [...state.history].reverse().map((h) => `
        <tr>
          <td><input type="checkbox" class="undo-check" value="${h.id}" checked /></td>
          <td><i class="${h.icon}"></i> ${h.label}</td>
          <td>${h.timestamp}</td>
          <td>Page ${h.pageNum}</td>
        </tr>
      `).join("");
      wrap.innerHTML = `
        <table class="undo-table">
          <thead><tr><th></th><th>Change</th><th>Time</th><th>Page</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      `;
    }
    openModal("undoModal");
  }

  function revertSelectedHistory() {
    const ids = new Set($$(".undo-check:checked").map((cb) => cb.value));
    if (ids.size === 0) {
      closeModal("undoModal");
      return;
    }
    // Revert in reverse chronological order
    for (let i = state.history.length - 1; i >= 0; i--) {
      const entry = state.history[i];
      if (ids.has(entry.id)) {
        try { entry.revertFn(); } catch (_) {}
        state.history.splice(i, 1);
      }
    }
    hideAllCtxToolbars();
    updateBadges();
    renderAllPages();
    closeModal("undoModal");
  }

  // ==================== APPLY CHANGES -> COMPILE PDF ====================
  async function applyChanges() {
    if (!state.fileId) return;
    showLoading("Compiling edited PDF with PyMuPDF...");
    try {
      const payload = {
        fileId: state.fileId,
        filename: state.filename,
        attachments: state.attachments.filter((a) => a.isNew),
        deletedAttachments: state.deletedAttachments,
        pages: state.pages.map((p) => {
          const modifiedOrig = p.origTexts.filter((t) => t.modified || t.deleted);
          const editedOrigAsTexts = p.origTexts
            .filter((t) => t.modified && !t.deleted && t.text.trim())
            .map((t) => ({
              text: t.text,
              x: t.x,
              y: t.y,
              originY: t.originY,
              width: t.width,
              height: t.height,
              fontSize: t.fontSize,
              fontFamily: t.fontFamily,
              color: t.color,
              bold: t.bold,
              italic: t.italic,
              linkUrl: t.linkUrl || "",
            }));
          return {
            originalPageNum: p.originalPageNum,
            width: p.width,
            height: p.height,
            rotation: p.rotation,
            deleted: p.deleted,
            deletedImages: p.origImages.filter((im) => im.deleted),
            modifiedOriginalTexts: modifiedOrig.map((t) => ({
              origX: t.origX,
              origY: t.origY,
              origWidth: t.origWidth,
              origHeight: t.origHeight,
              bgColor: t.bgColor || "#ffffff",
            })),
            texts: [...editedOrigAsTexts, ...p.texts],
            images: p.images,
            shapes: p.shapes,
            strokes: p.strokes,
            annotations: p.annotations,
            links: p.links,
            forms: p.forms,
            comments: p.comments,
          };
        }),
      };

      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Failed to compile PDF");
      }
      const task = await res.json();
      state.lastTask = task;

      $("#resultFilenameInput").value = task.filename;
      $("#downloadResultBtn").href = task.downloadUrl;
      $("#downloadResultBtn").setAttribute("download", task.filename);
      $("#resultsPreviewFrame").src = `${task.downloadUrl}?v=true`;

      hideAllCtxToolbars();
      closeDrawer();
      $("#editor-view").classList.add("hidden");
      $("#results-view").classList.remove("hidden");
    } catch (e) {
      alert("Apply changes failed: " + e.message);
    } finally {
      hideLoading();
    }
  }

  // ==================== BOOTSTRAP ====================
  function init() {
    // Populate font family dropdown
    const fontSel = $("#ctxFontFamily");
    DEFAULT_FONTS.forEach((f) => {
      const opt = document.createElement("option");
      opt.value = f;
      opt.textContent = f;
      fontSel.appendChild(opt);
    });

    // Landing events
    $("#pdfFileInput").addEventListener("change", (e) => {
      if (e.target.files[0]) uploadPdfFile(e.target.files[0]);
      e.target.value = "";
    });
    $("#startBlankBtn").addEventListener("click", startBlankDocument);
    $("#uploadBlankFromMenuBtn").addEventListener("click", () => {
      closeAllDropdowns();
      startBlankDocument();
    });
    $("#uploadFromComputerBtn").addEventListener("click", () => {
      closeAllDropdowns();
      $("#pdfFileInput").click();
    });
    $("#uploadFromUrlBtn").addEventListener("click", () => {
      closeAllDropdowns();
      openModal("urlModal");
    });
    $("#loadUrlPdfBtn").addEventListener("click", () => {
      loadPdfFromUrl($("#pdfUrlInput").value.trim());
    });
    $("#uploadSourceCaret").addEventListener("click", (e) => {
      e.stopPropagation();
      $("#uploadSourceMenu").classList.toggle("hidden");
    });

    // Drag & Drop on landing
    const dz = $("#dropZone");
    ["dragenter", "dragover"].forEach((ev) =>
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.add("drag-over");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.remove("drag-over");
      })
    );
    dz.addEventListener("drop", (e) => {
      const f = e.dataTransfer?.files?.[0];
      if (f && f.name.toLowerCase().endsWith(".pdf")) uploadPdfFile(f);
    });

    // Header nav
    $("#brandHomeBtn").addEventListener("click", (e) => { e.preventDefault(); resetToLanding(); });
    $("#headerStartOverBtn").addEventListener("click", resetToLanding);
    $("#navBlankLink").addEventListener("click", (e) => { e.preventDefault(); startBlankDocument(); });
    $("#navFillSignLink").addEventListener("click", (e) => {
      e.preventDefault();
      if (!state.fileId) startBlankDocument();
      else openModal("signModal");
    });

    // Toolbar dropdown toggles
    $$("[data-dropdown]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const target = $(`#${btn.dataset.dropdown}`);
        const wasHidden = target.classList.contains("hidden");
        closeAllDropdowns();
        if (wasHidden) target.classList.remove("hidden");
      });
    });

    // Direct toolbar buttons
    $("#toolTextBtn").addEventListener("click", () => setActiveTool("text"));
    $("#toolLinkBtn").addEventListener("click", () => setActiveTool("link", {}, "Drag on page to create a clickable link"));
    $("#toolWhiteoutBtn").addEventListener("click", () => setActiveTool("whiteout", {}, "Drag on page to whiteout content"));
    $("#toolUndoBtn").addEventListener("click", openUndoModal);
    $("#revertSelectedBtn").addEventListener("click", revertSelectedHistory);

    // Drawers
    $("#navOpenBtn").addEventListener("click", () => openDrawer("nav"));
    $("#attachmentsOpenBtn").addEventListener("click", () => openDrawer("attachments"));
    $("#commentsOpenBtn").addEventListener("click", () => openDrawer("comments"));
    $("#closeDrawerBtn").addEventListener("click", closeDrawer);

    // Apply & Results
    $("#applyChangesBtn").addEventListener("click", applyChanges);
    $("#backToEditingBtn").addEventListener("click", () => {
      $("#results-view").classList.add("hidden");
      $("#editor-view").classList.remove("hidden");
    });
    $("#resultsStartOverBtn").addEventListener("click", resetToLanding);
    $("#renameFocusBtn").addEventListener("click", () => $("#resultFilenameInput").focus());
    $("#resultFilenameInput").addEventListener("input", (e) => {
      let name = e.target.value.trim() || "document.pdf";
      if (!name.toLowerCase().endsWith(".pdf")) name += ".pdf";
      $("#downloadResultBtn").setAttribute("download", name);
    });
    $("#printResultBtn").addEventListener("click", () => {
      const frame = $("#resultsPreviewFrame");
      frame?.contentWindow?.focus();
      frame?.contentWindow?.print();
    });

    // Modal close buttons
    $$("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });

    // Global click & ESC
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".dropdown-panel") && !e.target.closest("[data-dropdown]") && !e.target.closest("#uploadSourceCaret")) {
        closeAllDropdowns();
      }
      if (!e.target.closest(".ctx-toolbar") && !e.target.closest("#colorPickerPopover") && !e.target.closest(".placed-item") && !e.target.closest(".text-editable") && !e.target.closest(".orig-text-box") && !e.target.closest(".form-widget-wrap")) {
        hideAllCtxToolbars();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        // Remove any empty/untyped text boxes when pressing ESC
        state.pages.forEach((p) => {
          p.texts = p.texts.filter((t) => (t.text || "").trim().length > 0);
        });
        state.selected = null;
        window.getSelection()?.removeAllRanges();
        setActiveTool("text");
        hideAllCtxToolbars();
        closeAllDropdowns();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    state,
    uid,
    $,
    $$,
    openModal,
    closeModal,
    closeAllDropdowns,
    hideAllCtxToolbars,
    recordHistory,
    updateBadges,
    setActiveTool,
    renderAllPages,
    getVisiblePages,
    showLoading,
    hideLoading,
  };
})();

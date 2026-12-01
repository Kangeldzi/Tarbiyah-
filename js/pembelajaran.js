/**
 * TARBIYAH — PEMBELAJARAN
 * Versi 2.0.0
 * - Supabase database
 * - Private Storage Signed URL
 * - PDF viewer
 * - Video/audio player
 * - PPTX canvas viewer
 * - PPT download
 */

(function (window, document) {
  "use strict";

  const TABLE_PROGRAMS = "learning_programs";
  const TABLE_MATERIALS = "learning_materials";
  const BUCKET = "learning-materials";
  const WAIT_LIMIT = 15000;
  const SIGNED_URL_TTL = 3600;

  let supabase = null;
  let pptxRenderer = null;
  let currentMaterial = null;
  let currentSignedUrl = null;

  const log = (...args) =>
    console.info("[TARBIYAH PEMBELAJARAN]", ...args);

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;",
      '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  async function waitForClient() {
    const started = Date.now();

    while (Date.now() - started < WAIT_LIMIT) {
      const client = window.tarbiyahSupabase;

      if (client?.auth && typeof client.from === "function") {
        supabase = client;
        return client;
      }

      await wait(250);
    }

    throw new Error("Supabase belum tersedia.");
  }

  async function waitForLearningPage() {
    const started = Date.now();

    while (Date.now() - started < WAIT_LIMIT) {
      if (
        window.LearningPage &&
        typeof window.LearningPage.setPrograms === "function" &&
        typeof window.LearningPage.setMaterials === "function"
      ) return window.LearningPage;

      await wait(100);
    }

    throw new Error("LearningPage belum tersedia.");
  }

  async function loadPrograms() {
    const { data, error } = await supabase
      .from(TABLE_PROGRAMS)
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false });

    if (error) throw error;
    return data || [];
  }

  async function loadMaterials() {
    const { data, error } = await supabase
      .from(TABLE_MATERIALS)
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(8);

    if (error) throw error;
    return data || [];
  }

  async function refresh() {
    const page = await waitForLearningPage();

    const [programs, materials] = await Promise.all([
      loadPrograms(),
      loadMaterials()
    ]);

    page.setPrograms(programs);
    page.setMaterials(materials);

    log("Data berhasil dimuat.", {
      jumlahProgram: programs.length,
      jumlahMateri: materials.length
    });

    return { programs, materials };
  }

  /* =========================================
     STORAGE SIGNED URL
  ========================================= */

  function isExternalUrl(value) {
    return /^https?:\/\//i.test(String(value || ""));
  }

  async function createFileUrl(path) {
    if (!path) throw new Error("File materi belum tersedia.");

    // Kompatibilitas dengan URL lama.
    if (isExternalUrl(path)) return path;

    const { data, error } = await supabase
      .storage
      .from(BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL);

    if (error) throw error;
    if (!data?.signedUrl) throw new Error("Gagal membuat Signed URL.");

    return data.signedUrl;
  }

  /* =========================================
     VIEWER MODAL
  ========================================= */

  function injectViewerStyles() {
    if (document.getElementById("tlViewerStyles")) return;

    const style = document.createElement("style");
    style.id = "tlViewerStyles";

    style.textContent = `
      .tl-viewer-overlay {
        position:fixed;
        inset:0;
        z-index:100000;
        display:none;
        align-items:center;
        justify-content:center;
        padding:12px;
        background:rgba(0,0,0,.78);
      }

      .tl-viewer-overlay.open { display:flex; }

      .tl-viewer-dialog {
        display:flex;
        flex-direction:column;
        width:min(100%,1000px);
        height:min(92vh,850px);
        overflow:hidden;
        border:1px solid var(--border-color,#dce8e5);
        border-radius:16px;
        background:var(--bg-secondary,#fff);
        color:var(--text-primary,#183b37);
      }

      .tl-viewer-header {
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:10px;
        padding:13px 16px;
        border-bottom:1px solid var(--border-color,#ddd);
      }

      .tl-viewer-title {
        min-width:0;
        overflow:hidden;
        font-weight:700;
        text-overflow:ellipsis;
        white-space:nowrap;
      }

      .tl-viewer-close {
        flex:0 0 auto;
        width:38px;
        height:38px;
        border:0;
        border-radius:10px;
        background:var(--bg-tertiary,#eee);
        color:inherit;
        cursor:pointer;
        font-size:20px;
      }

      .tl-viewer-content {
        flex:1;
        min-height:0;
        overflow:auto;
        padding:12px;
        background:#202522;
      }

      .tl-viewer-content iframe {
        display:block;
        width:100%;
        height:100%;
        min-height:450px;
        border:0;
        background:white;
      }

      .tl-viewer-content video,
      .tl-viewer-content audio {
        display:block;
        width:100%;
        max-height:100%;
        margin:auto;
      }

      .tl-viewer-content video {
        height:100%;
        min-height:250px;
      }

      .tl-pptx-stage {
        display:grid;
        gap:14px;
        justify-items:center;
      }

      .tl-pptx-stage canvas {
        display:block;
        width:100%;
        height:auto;
        background:white;
        border-radius:5px;
      }

      .tl-pptx-controls {
        display:flex;
        align-items:center;
        justify-content:center;
        gap:12px;
        flex-wrap:wrap;
        padding:12px;
        color:var(--text-primary);
      }

      .tl-pptx-controls button {
        padding:9px 15px;
        border:0;
        border-radius:9px;
        background:#267a78;
        color:white;
        cursor:pointer;
      }

      .tl-pptx-controls button:disabled {
        opacity:.4;
        cursor:not-allowed;
      }

      .tl-viewer-message {
        padding:25px;
        color:white;
        text-align:center;
        line-height:1.7;
      }

      .tl-viewer-message a {
        color:#70dfb7;
      }

      .tl-open-material {
        display:inline-flex;
        align-items:center;
        gap:6px;
        margin-top:8px;
        padding:8px 13px;
        border:0;
        border-radius:9px;
        background:#267a78;
        color:white;
        font-size:12px;
        font-weight:700;
        cursor:pointer;
      }

      @media(max-width:600px) {
        .tl-viewer-overlay { padding:0; }
        .tl-viewer-dialog {
          width:100%;
          height:100%;
          max-height:100%;
          border-radius:0;
        }

/* =====================================
   TARBIYAH ARTICLE VIEWER - READABILITY
===================================== */

#tlViewer .tl-article {
  box-sizing: border-box;
  width: 100%;
  max-width: 900px;
  margin: 0 auto;
  padding: clamp(22px, 5vw, 42px);
  background: #ffffff;
  color: #26332e;
  border-radius: 22px;
  line-height: 1.85;
  overflow-wrap: anywhere;
  text-align: left;
}

#tlViewer .tl-article-title {
  margin: 0 0 20px;
  padding: 0;
  color: #123d2e !important;
  font-size: clamp(24px, 5vw, 34px);
  font-weight: 800;
  line-height: 1.3;
  letter-spacing: -0.5px;
  opacity: 1 !important;
}

#tlViewer .tl-article-description {
  margin: 0 0 28px;
  padding: 0;
  color: #64748b !important;
  font-size: clamp(15px, 3.8vw, 19px);
  font-weight: 500;
  line-height: 1.7;
  opacity: 1 !important;
}

#tlViewer .tl-article-body {
  color: #26332e !important;
  font-size: clamp(16px, 4vw, 20px);
  font-weight: 400;
  line-height: 1.9;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  opacity: 1 !important;
}

#tlViewer .tl-article-body p {
  margin: 0 0 18px;
  color: #26332e !important;
}

#tlViewer .tl-article-body h1,
#tlViewer .tl-article-body h2,
#tlViewer .tl-article-body h3 {
  color: #123d2e !important;
  line-height: 1.4;
  margin: 24px 0 12px;
}

#tlViewer .tl-article-body ul,
#tlViewer .tl-article-body ol {
  padding-left: 25px;
  margin: 12px 0 20px;
}

#tlViewer .tl-article-body li {
  margin-bottom: 8px;
}

#tlViewer .tl-article-body strong {
  color: #123d2e;
  font-weight: 800;
}

@media (max-width: 480px) {
  #tlViewer .tl-article {
    padding: 22px 20px;
    border-radius: 18px;
  }

  #tlViewer .tl-article-title {
    margin-bottom: 16px;
  }

  #tlViewer .tl-article-description {
    margin-bottom: 22px;
  }
}
      
    `;

    document.head.appendChild(style);
  }

  function createViewer() {
    if (document.getElementById("tlViewer")) return;

    injectViewerStyles();

    const overlay = document.createElement("div");
    overlay.id = "tlViewer";
    overlay.className = "tl-viewer-overlay";

    overlay.innerHTML = `
      <section class="tl-viewer-dialog" role="dialog"
        aria-modal="true" aria-label="Penampil materi">

        <header class="tl-viewer-header">
          <div class="tl-viewer-title" id="tlViewerTitle">
            Materi Pembelajaran
          </div>
          <button type="button" class="tl-viewer-close"
            id="tlViewerClose" aria-label="Tutup">×</button>
        </header>

        <div class="tl-viewer-content" id="tlViewerContent"></div>
      </section>
    `;

    document.body.appendChild(overlay);

    document.getElementById("tlViewerClose")
      .addEventListener("click", closeViewer);

    overlay.addEventListener("click", event => {
      if (event.target === overlay) closeViewer();
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeViewer();
    });
  }

  function clearViewer() {
    const content = document.getElementById("tlViewerContent");
    if (content) content.innerHTML = "";

    if (pptxRenderer) {
      try { pptxRenderer.destroy(); } catch (_) {}
      pptxRenderer = null;
    }

    currentMaterial = null;
    currentSignedUrl = null;
  }

  function closeViewer() {
    document.getElementById("tlViewer")?.classList.remove("open");
    clearViewer();
  }

  function showViewer(title) {
    createViewer();

    document.getElementById("tlViewerTitle").textContent =
      title || "Materi Pembelajaran";

    document.getElementById("tlViewer").classList.add("open");
  }

  function viewerMessage(message) {
    const content = document.getElementById("tlViewerContent");
    if (content) {
      content.innerHTML =
        `<div class="tl-viewer-message">${escapeHTML(message)}</div>`;
    }
  }

  function extensionOf(path) {
    const clean = String(path || "").split("?")[0].split("#")[0];
    return (clean.split(".").pop() || "").toLowerCase();
  }

  /* =========================================
     PPTX VIEWER
  ========================================= */

  async function openPPTX(url) {
    const content = document.getElementById("tlViewerContent");

    content.innerHTML = `
      <div class="tl-viewer-message" id="tlPptxLoading">
        Memuat presentasi...
      </div>
      <div class="tl-pptx-stage" id="tlPptxStage"></div>
      <div class="tl-pptx-controls" id="tlPptxControls" hidden>
        <button id="tlPptxPrev" type="button">← Sebelumnya</button>
        <span id="tlPptxCounter"></span>
        <button id="tlPptxNext" type="button">Berikutnya →</button>
      </div>
    `;

    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Gagal mengambil file PPTX.");

      const blob = await response.blob();

      // Import pustaka browser secara dinamis.
      const module = await import(
        "https://esm.sh/pptx-browser@4.1.5"
      );

      const PptxRenderer = module.PptxRenderer;
      if (!PptxRenderer) {
        throw new Error("Pustaka PPTX tidak menyediakan PptxRenderer.");
      }

      pptxRenderer = new PptxRenderer();
      await pptxRenderer.load(blob);

      const count = pptxRenderer.slideCount;
      if (!count) throw new Error("Presentasi tidak memiliki slide.");

      let current = 0;
      const stage = document.getElementById("tlPptxStage");
      const controls = document.getElementById("tlPptxControls");
      const counter = document.getElementById("tlPptxCounter");
      const prev = document.getElementById("tlPptxPrev");
      const next = document.getElementById("tlPptxNext");

      const canvas = document.createElement("canvas");
      stage.appendChild(canvas);

      async function renderSlide(index) {
        current = index;
        await pptxRenderer.renderSlide(index, canvas, 1280);

        counter.textContent = `Slide ${index + 1} dari ${count}`;
        prev.disabled = index <= 0;
        next.disabled = index >= count - 1;
      }

      prev.addEventListener("click", () => {
        if (current > 0) renderSlide(current - 1).catch(console.error);
      });

      next.addEventListener("click", () => {
        if (current < count - 1) renderSlide(current + 1).catch(console.error);
      });

      await renderSlide(0);

      document.getElementById("tlPptxLoading")?.remove();
      controls.hidden = false;

    } catch (error) {
      console.error("[TARBIYAH PPTX]", error);
      viewerMessage(
        "Pratinjau PPTX tidak dapat dibuka di perangkat ini. " +
        "Silakan unduh file dan buka menggunakan aplikasi PowerPoint."
      );
    }
  }

  /* =========================================
     OPEN MATERIAL
  ========================================= */

  async function openMaterial(materialId) {
    const material = (window.LearningPage?.getState()?.materials || [])
      .find(item => String(item.id) === String(materialId));

    if (!material) {
      alert("Materi tidak ditemukan atau belum dimuat.");
      return;
    }

    currentMaterial = material;
    showViewer(material.title);

    const content = document.getElementById("tlViewerContent");
    content.innerHTML =
      `<div class="tl-viewer-message">Menyiapkan materi...</div>`;

    try {
      const path = material.file_url;

      if (!path && material.material_type !== "article") {
        throw new Error("File atau tautan materi belum tersedia.");
      }

      const url = path ? await createFileUrl(path) : null;
      currentSignedUrl = url;

      const type = String(material.material_type || "article").toLowerCase();
      const ext = extensionOf(path);
      const safeUrl = url ? escapeHTML(url) : "";

      if (type === "article") {
        content.innerHTML = `
          <article class="tl-article">
          <h2 class="tl-article-title">
           ${escapeHTML(material.title || "Materi Pembelajaran")}
          </h2>

           ${
            material.description
            ? `<p class="tl-article-description">${escapeHTML(material.description)}</p>`
            : ""
       }

       <div class="tl-article-body">
       ${escapeHTML(material.content || "Belum ada isi materi.")}
       </div>
       </article>
        `;
        return;
      }

      if (type === "pdf" || ext === "pdf") {
        content.innerHTML = `
          <iframe src="${safeUrl}" title="Dokumen PDF"
            allow="fullscreen"></iframe>
        `;
        return;
      }

      if (type === "video" || ["mp4", "webm"].includes(ext)) {
        content.innerHTML = `
          <video controls playsinline preload="metadata">
            <source src="${safeUrl}">
            Browser tidak mendukung pemutaran video ini.
          </video>
        `;
        return;
      }

      if (type === "audio" ||
          ["mp3", "mpeg", "m4a", "wav", "ogg", "weba"].includes(ext)) {
        content.innerHTML = `
          <div style="max-width:650px;margin:50px auto;text-align:center;color:white">
            <div style="font-size:48px">🎧</div>
            <h3>${escapeHTML(material.title)}</h3>
            <p>${escapeHTML(material.description || "")}</p>
            <audio controls preload="metadata">
              <source src="${safeUrl}">
              Browser tidak mendukung pemutaran audio ini.
            </audio>
          </div>
        `;
        return;
      }

      if (type === "presentation" && ext === "pptx") {
        await openPPTX(url);
        return;
      }

      if (type === "presentation" && ext === "ppt") {
        content.innerHTML = `
          <div class="tl-viewer-message">
            <div style="font-size:48px">📊</div>
            <h3>Presentasi PowerPoint</h3>
            <p>Format PPT lama perlu dibuka melalui aplikasi PowerPoint.</p>
            <a href="${safeUrl}" download>Unduh Presentasi PPT</a>
          </div>
        `;
        return;
      }

      if (type === "link") {
        content.innerHTML = `
          <div class="tl-viewer-message">
            <p>Materi ini berupa tautan eksternal.</p>
            <a href="${safeUrl}" target="_blank" rel="noopener noreferrer">
              Buka Tautan Materi
            </a>
          </div>
        `;
        return;
      }

      content.innerHTML = `
        <div class="tl-viewer-message">
          Format file belum didukung untuk pratinjau.
          <br><br>
          <a href="${safeUrl}" download>Unduh File</a>
        </div>
      `;

    } catch (error) {
      console.error("[TARBIYAH VIEWER]", error);
      viewerMessage(error.message || "Gagal membuka materi.");
    }
  }

  /* =========================================
     INIT
  ========================================= */

  async function init() {
    try {
      log("Memulai koneksi database...");
      await waitForClient();
      createViewer();
      await refresh();
      log("Integrasi pembelajaran berhasil dijalankan.");
    } catch (error) {
      console.error("[TARBIYAH PEMBELAJARAN]", error);

      const target =
        document.querySelector("[data-learning-status]") ||
        document.querySelector("[data-learning-programs]");

      if (target) {
        target.textContent =
          error.message || "Gagal memuat data pembelajaran.";
      }
    }
  }

  window.TARBIYAH_LEARNING = {
    refresh,
    loadPrograms,
    loadMaterials,
    createFileUrl,
    openMaterial,
    closeViewer
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

})(window, document);

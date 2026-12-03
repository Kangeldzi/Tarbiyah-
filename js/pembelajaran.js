/**
 * ============================================================
 * TARBIYAH — PEMBELAJARAN ENGINE
 * File    : js/pembelajaran.js
 * Version : 3.0.0
 *
 * FUNGSI:
 * - Memuat seluruh program pembelajaran
 * - Memuat seluruh materi published dengan pagination
 * - Mengelola progres belajar anggota
 * - Private Supabase Storage Signed URL
 * - Viewer artikel, PDF, video, audio, PPT, PPTX, dan link
 * - Gambar artikel dari Supabase Storage
 * - Kompatibel dengan LearningPage dan pembelajaran-admin.js
 *
 * TIDAK MENGUBAH:
 * - Struktur tabel database
 * - Data program dan materi
 * - Data learning_progress
 * - Storage bucket dan file
 * - Hak akses/RLS
 * - Fungsi CRUD dan upload milik pembelajaran-admin.js
 * ============================================================
 */

(function (window, document) {
  "use strict";

  /* ==========================================================
     01. KONFIGURASI
  ========================================================== */

  const VERSION = "3.0.0";

  const TABLE_PROGRAMS = "learning_programs";
  const TABLE_MATERIALS = "learning_materials";
  const TABLE_PROGRESS = "learning_progress";

  const STORAGE_BUCKET = "learning-materials";

  const WAIT_LIMIT = 15000;
  const SIGNED_URL_TTL = 3600;

  // Pengambilan data bertahap untuk menghindari batas respons.
  const PAGE_SIZE = 500;

  let supabase = null;
  let initialized = false;
  let initializing = false;

  let currentUserId = null;

  let programsCache = [];
  let materialsCache = [];

  let learningProgress = new Map();

  let currentMaterial = null;
  let currentSignedUrl = null;
  let pptxRenderer = null;

  let progressSaving = false;
  let progressLoading = false;

  const log = (...args) => {
    console.info("[TARBIYAH PEMBELAJARAN]", ...args);
  };

  const warn = (...args) => {
    console.warn("[TARBIYAH PEMBELAJARAN]", ...args);
  };

  const wait = ms =>
    new Promise(resolve => window.setTimeout(resolve, ms));

  const byId = id =>
    document.getElementById(id);

  const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);

  function notify(message, type = "info") {
    if (typeof window.TARBIYAH_NOTIFY === "function") {
      window.TARBIYAH_NOTIFY(message, type);
      return;
    }

    log(message);
  }

  /* ==========================================================
     02. MENUNGGU SUPABASE CLIENT
  ========================================================== */

  async function waitForClient() {
    const started = Date.now();

    while (Date.now() - started < WAIT_LIMIT) {
      const client = window.tarbiyahSupabase;

      if (
        client &&
        client.auth &&
        typeof client.from === "function" &&
        client.storage
      ) {
        supabase = client;
        return client;
      }

      await wait(250);
    }

    throw new Error(
      "Supabase belum tersedia. Periksa supabase-client.js dan config.js."
    );
  }

  async function waitForLearningPage() {
    const started = Date.now();

    while (Date.now() - started < WAIT_LIMIT) {
      const page = window.LearningPage;

      if (
        page &&
        typeof page.setPrograms === "function" &&
        typeof page.setMaterials === "function"
      ) {
        return page;
      }

      await wait(100);
    }

    throw new Error(
      "LearningPage belum tersedia. Periksa script pembelajaran.html."
    );
  }

  /* ==========================================================
     03. PEMUATAN PROGRAM PEMBELAJARAN
  ========================================================== */

  async function loadPrograms() {
    if (!supabase) {
      await waitForClient();
    }

    const { data, error } = await supabase
      .from(TABLE_PROGRAMS)
      .select("*")
      .eq("status", "published")
      .order("created_at", {
        ascending: false
      });

    if (error) {
      throw error;
    }

    programsCache = Array.isArray(data) ? data : [];

    log("Program berhasil dimuat:", programsCache.length);

    return programsCache;
  }

  /* ==========================================================
     04. PEMUATAN SELURUH MATERI

     Versi sebelumnya menggunakan .limit(8).
     Sekarang data dimuat bertahap menggunakan range().

     Tidak ada penghapusan atau perubahan data.
  ========================================================== */

  async function loadMaterials() {
    if (!supabase) {
      await waitForClient();
    }

    const allMaterials = [];

    let from = 0;
    let hasMore = true;

    while (hasMore) {
      const to = from + PAGE_SIZE - 1;

      const { data, error } = await supabase
        .from(TABLE_MATERIALS)
        .select("*")
        .eq("status", "published")
        .order("created_at", {
          ascending: false
        })
        .range(from, to);

      if (error) {
        throw error;
      }

      const batch = Array.isArray(data) ? data : [];

      allMaterials.push(...batch);

      if (batch.length < PAGE_SIZE) {
        hasMore = false;
      } else {
        from += PAGE_SIZE;
      }
    }

    materialsCache = allMaterials;

    log("Seluruh materi berhasil dimuat:", materialsCache.length);

    return materialsCache;
  }

  /* ==========================================================
     05. REFRESH DATA HALAMAN
  ========================================================== */

  async function refresh() {
    const page = await waitForLearningPage();

    const results = await Promise.allSettled([
      loadPrograms(),
      loadMaterials()
    ]);

    const programResult = results[0];
    const materialResult = results[1];

    if (programResult.status === "fulfilled") {
      page.setPrograms(programResult.value);
    } else {
      console.error(
        "[TARBIYAH] Gagal memuat program:",
        programResult.reason
      );
    }

    if (materialResult.status === "fulfilled") {
      page.setMaterials(materialResult.value);
    } else {
      console.error(
        "[TARBIYAH] Gagal memuat materi:",
        materialResult.reason
      );
    }

    if (
      programResult.status === "rejected" &&
      materialResult.status === "rejected"
    ) {
      throw new Error(
        "Program dan materi gagal dimuat. Periksa koneksi database dan RLS."
      );
    }

    const result = {
      programs:
        programResult.status === "fulfilled"
          ? programResult.value
          : [],

      materials:
        materialResult.status === "fulfilled"
          ? materialResult.value
          : []
    };

    log("Refresh pembelajaran selesai.", {
      jumlahProgram: result.programs.length,
      jumlahMateri: result.materials.length
    });

    return result;
  }

  /* ==========================================================
     06. IDENTITAS ANGGOTA
  ========================================================== */

  async function getCurrentUser() {
    if (!supabase) {
      await waitForClient();
    }

    const { data, error } = await supabase.auth.getUser();

    if (error) {
      throw error;
    }

    if (!data || !data.user) {
      currentUserId = null;

      throw new Error(
        "Sesi login tidak ditemukan."
      );
    }

    currentUserId = data.user.id;

    return data.user;
  }

  /* ==========================================================
     07. LOAD LEARNING PROGRESS
  ========================================================== */

  async function loadProgress() {
    if (progressLoading) {
      return learningProgress;
    }

    progressLoading = true;

    try {
      await getCurrentUser();

      const { data, error } = await supabase
        .from(TABLE_PROGRESS)
        .select(
          "material_id, status, started_at, completed_at"
        )
        .eq("user_id", currentUserId);

      if (error) {
        throw error;
      }

      const nextProgress = new Map();

      (data || []).forEach(item => {
        if (item.material_id == null) return;

        nextProgress.set(
          String(item.material_id),
          item
        );
      });

      learningProgress = nextProgress;

      log(
        "Progres belajar berhasil dimuat:",
        learningProgress.size
      );

      return learningProgress;

    } finally {
      progressLoading = false;
    }
  }

  /* ==========================================================
     08. MEMBUAT PROGRES SAAT MATERI DIBUKA
  ========================================================== */

  async function ensureProgress(materialId) {
    if (!currentUserId) {
      await getCurrentUser();
    }

    const key = String(materialId);

    const existing = learningProgress.get(key);

    // Jangan menimpa progres yang sudah selesai.
    if (existing) {
      return existing;
    }

    const now = new Date().toISOString();

    const payload = {
      user_id: currentUserId,
      material_id: materialId,
      status: "in_progress",
      started_at: now,
      completed_at: null,
      updated_at: now
    };

    const { data, error } = await supabase
      .from(TABLE_PROGRESS)
      .upsert(payload, {
        onConflict: "user_id,material_id"
      })
      .select(
        "material_id, status, started_at, completed_at"
      )
      .single();

    if (error) {
      throw error;
    }

    learningProgress.set(key, data);

    return data;
  }

  /* ==========================================================
     09. TANDAI MATERI SELESAI
  ========================================================== */

  async function completeMaterial(materialId) {
    if (progressSaving) return null;

    if (!currentUserId) {
      await getCurrentUser();
    }

    const key = String(materialId);

    const existing = learningProgress.get(key);

    if (existing?.status === "completed") {
      updateProgressButton("✓ Materi Selesai", true);
      return existing;
    }

    progressSaving = true;

    updateProgressButton("Menyimpan...", true);

    try {
      const now = new Date().toISOString();

      const payload = {
        user_id: currentUserId,
        material_id: materialId,
        status: "completed",
        started_at: existing?.started_at || now,
        completed_at: now,
        updated_at: now
      };

      const { data, error } = await supabase
        .from(TABLE_PROGRESS)
        .upsert(payload, {
          onConflict: "user_id,material_id"
        })
        .select(
          "material_id, status, started_at, completed_at"
        )
        .single();

      if (error) {
        throw error;
      }

      learningProgress.set(key, data);

      updateProgressButton("✓ Materi Selesai", true);

      log("Materi selesai:", materialId);

      notify(
        "Progres pembelajaran berhasil disimpan.",
        "success"
      );

      return data;

    } catch (error) {
      console.error(
        "[TARBIYAH] Gagal menyimpan progres:",
        error
      );

      updateProgressButton("Coba Lagi", false);

      notify(
        error.message || "Gagal menyimpan progres belajar.",
        "error"
      );

      return null;

    } finally {
      progressSaving = false;
    }
  }

  function updateProgressButton(label, disabled = false) {
    const button = byId("tlProgressButton");

    if (!button) return;

    button.textContent = label;
    button.disabled = Boolean(disabled);

    button.classList.toggle(
      "is-completed",
      label.includes("Selesai")
    );
  }

  function renderProgressButton(materialId) {
    const button = byId("tlProgressButton");

    if (!button) return;

    const progress = learningProgress.get(
      String(materialId)
    );

    if (progress?.status === "completed") {
      updateProgressButton("✓ Materi Selesai", true);
      return;
    }

    updateProgressButton("✓ Tandai Selesai", false);

    button.onclick = () => {
      completeMaterial(materialId);
    };
  }

  function getProgress(materialId) {
    return learningProgress.get(String(materialId)) || null;
  }

  /* ==========================================================
     10. SUPABASE STORAGE — SIGNED URL
  ========================================================== */

  function isExternalUrl(value) {
    return /^https?:\/\//i.test(
      String(value || "").trim()
    );
  }

  async function createFileUrl(path) {
    if (!path) {
      throw new Error("File materi belum tersedia.");
    }

    const value = String(path).trim();

    // Kompatibilitas dengan URL eksternal lama.
    if (isExternalUrl(value)) {
      return value;
    }

    if (!supabase) {
      await waitForClient();
    }

    const { data, error } = await supabase
      .storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(
        value,
        SIGNED_URL_TTL
      );

    if (error) {
      throw error;
    }

    if (!data?.signedUrl) {
      throw new Error(
        "Supabase tidak mengembalikan Signed URL."
      );
    }

    return data.signedUrl;
  }

  /* ==========================================================
     11. SANITASI HTML ARTIKEL

     Mengizinkan format tulisan yang diperlukan.
     Script, iframe, form, dan elemen berbahaya dibuang.
  ========================================================== */

  function sanitizeArticleHTML(html) {
    const allowedTags = new Set([
      "P",
      "BR",
      "H1",
      "H2",
      "H3",
      "STRONG",
      "B",
      "EM",
      "I",
      "U",
      "UL",
      "OL",
      "LI",
      "BLOCKQUOTE",
      "A",
      "IMG",
      "HR",
      "DIV",
      "SPAN"
    ]);

    const blockedTags = new Set([
      "SCRIPT",
      "STYLE",
      "IFRAME",
      "OBJECT",
      "EMBED",
      "FORM",
      "INPUT",
      "BUTTON",
      "SVG",
      "MATH",
      "TEMPLATE",
      "VIDEO",
      "AUDIO"
    ]);

    const parser = new DOMParser();

    const parsed = parser.parseFromString(
      String(html || ""),
      "text/html"
    );

    function clean(parent) {
      [...parent.children].forEach(node => {
        const tag = node.tagName;

        if (blockedTags.has(tag)) {
          node.remove();
          return;
        }

        if (!allowedTags.has(tag)) {
          clean(node);
          node.replaceWith(...node.childNodes);
          return;
        }

        const href =
          tag === "A"
            ? node.getAttribute("href")
            : null;

        const src =
          tag === "IMG"
            ? node.getAttribute("src")
            : null;

        const alt =
          tag === "IMG"
            ? node.getAttribute("alt")
            : null;

        const title = node.getAttribute("title");

        const storagePath =
          tag === "IMG"
            ? node.getAttribute("data-storage-path")
            : null;

        [...node.attributes].forEach(attribute => {
          node.removeAttribute(attribute.name);
        });

        if (tag === "A" && href) {
          try {
            const parsedURL = new URL(
              href,
              document.baseURI
            );

            if (
              ["http:", "https:", "mailto:"].includes(
                parsedURL.protocol
              )
            ) {
              node.setAttribute(
                "href",
                parsedURL.href
              );

              if (
                ["http:", "https:"].includes(
                  parsedURL.protocol
                )
              ) {
                node.setAttribute("target", "_blank");
                node.setAttribute(
                  "rel",
                  "noopener noreferrer"
                );
              }
            }
          } catch (_) {}
        }

        if (tag === "IMG") {
          let validImage = false;

          if (storagePath) {
            if (
              /^materials\/[^/]+\/images\/[^/]+$/.test(
                storagePath
              )
            ) {
              node.setAttribute(
                "data-storage-path",
                storagePath
              );

              validImage = true;
            }
          } else if (src) {
            try {
              const parsedURL = new URL(
                src,
                document.baseURI
              );

              if (
                ["http:", "https:"].includes(
                  parsedURL.protocol
                )
              ) {
                node.setAttribute(
                  "src",
                  parsedURL.href
                );

                validImage = true;
              }
            } catch (_) {}
          }

          if (!validImage) {
            node.remove();
            return;
          }

          if (alt) {
            node.setAttribute("alt", alt);
          }

          node.setAttribute("loading", "lazy");
          node.setAttribute(
            "referrerpolicy",
            "no-referrer"
          );
        }

        if (title) {
          node.setAttribute("title", title);
        }

        clean(node);
      });
    }

    clean(parsed.body);

    return parsed.body.innerHTML;
  }

  /* ==========================================================
     12. GAMBAR ARTIKEL DARI STORAGE
  ========================================================== */

  async function hydrateArticleImages(container) {
    if (!container) return;

    const images = [
      ...container.querySelectorAll(
        "img[data-storage-path]"
      )
    ];

    await Promise.all(
      images.map(async image => {
        const storagePath = image.getAttribute(
          "data-storage-path"
        );

        if (
          !storagePath ||
          !/^materials\/[^/]+\/images\/[^/]+$/.test(
            storagePath
          )
        ) {
          image.remove();
          return;
        }

        try {
          const signedUrl = await createFileUrl(
            storagePath
          );

          image.src = signedUrl;

          image.style.display = "block";
          image.style.maxWidth = "100%";
          image.style.width = "auto";
          image.style.height = "auto";
          image.style.objectFit = "contain";

          image.onerror = () => {
            image.removeAttribute("src");
            image.style.display = "none";
            image.alt = "Gambar gagal dimuat.";
          };

        } catch (error) {
          image.removeAttribute("src");
          image.style.display = "none";

          warn(
            "Gambar artikel gagal dimuat:",
            storagePath,
            error
          );
        }
      })
    );
  }

  /* ==========================================================
     13. VIEWER STYLES
  ========================================================== */

  function injectViewerStyles() {
    if (byId("tlViewerStyles")) return;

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

      .tl-viewer-overlay.open {
        display:flex;
      }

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
        flex:1;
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

      .tl-progress-button {
        flex:0 0 auto;
        padding:9px 12px;
        border:1px solid #267a78;
        border-radius:9px;
        background:#267a78;
        color:#fff;
        font-size:12px;
        font-weight:700;
        cursor:pointer;
      }

      .tl-progress-button:disabled {
        opacity:.75;
        cursor:default;
      }

      .tl-progress-button.is-completed {
        border-color:#28734f;
        background:#28734f;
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
        background:#fff;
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

      .tl-viewer-message {
        padding:25px;
        color:#fff;
        text-align:center;
        line-height:1.7;
      }

      .tl-viewer-message a {
        color:#70dfb7;
        font-weight:700;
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
        background:#fff;
        border-radius:5px;
      }

      .tl-pptx-controls {
        display:flex;
        align-items:center;
        justify-content:center;
        gap:12px;
        flex-wrap:wrap;
        padding:12px;
        color:#fff;
      }

      .tl-pptx-controls button {
        padding:9px 15px;
        border:0;
        border-radius:9px;
        background:#267a78;
        color:#fff;
        cursor:pointer;
      }

      .tl-pptx-controls button:disabled {
        opacity:.4;
        cursor:not-allowed;
      }

      /* EDITORIAL ARTICLE */

      #tlViewer .tl-article {
        width:100%;
        max-width:920px;
        margin:0 auto;
        overflow:hidden;
        border-radius:20px;
        background:#fff;
        color:#263b32;
        text-align:left;
        box-shadow:0 12px 40px rgba(0,0,0,.08);
      }

      #tlViewer .tl-article-hero {
        position:relative;
        overflow:hidden;
        padding:clamp(28px,6vw,54px);
        background:
          radial-gradient(circle at 85% 15%,rgba(210,185,116,.2),transparent 35%),
          linear-gradient(135deg,#174b38,#103629 65%,#0b2921);
        color:#fff;
      }

      #tlViewer .tl-article-hero-content {
        position:relative;
        z-index:1;
      }

      #tlViewer .tl-hero-pattern {
        position:absolute;
        inset:0;
        opacity:.13;
        background-image:
          repeating-linear-gradient(45deg,transparent 0,transparent 23px,rgba(255,255,255,.22) 24px,transparent 25px),
          repeating-linear-gradient(-45deg,transparent 0,transparent 23px,rgba(255,255,255,.14) 24px,transparent 25px);
      }

      #tlViewer .tl-article-meta {
        display:flex;
        align-items:center;
        flex-wrap:wrap;
        gap:12px;
        margin-bottom:24px;
      }

      #tlViewer .tl-category {
        display:inline-flex;
        padding:7px 13px;
        border:1px solid rgba(221,195,128,.65);
        border-radius:30px;
        background:rgba(213,182,111,.13);
        color:#f0d99f;
        font-size:10px;
        font-weight:800;
        letter-spacing:1.5px;
      }

      #tlViewer .tl-reading-time {
        color:rgba(255,255,255,.76);
        font-size:12px;
      }

      #tlViewer .tl-article-title {
        max-width:760px;
        margin:0;
        color:#fff !important;
        font-size:clamp(28px,6vw,46px);
        font-weight:850;
        line-height:1.2;
        letter-spacing:-1px;
      }

      #tlViewer .tl-title-decoration {
        display:flex;
        gap:5px;
        margin-top:25px;
      }

      #tlViewer .tl-title-decoration span {
        width:27px;
        height:3px;
        border-radius:5px;
        background:#d5b66f;
      }

      #tlViewer .tl-title-decoration span:nth-child(2) {
        width:9px;
        opacity:.65;
      }

      #tlViewer .tl-title-decoration span:nth-child(3) {
        width:5px;
        opacity:.4;
      }

      #tlViewer .tl-article-inner {
        padding:clamp(22px,5vw,48px);
      }

      #tlViewer .tl-article-intro {
        padding:23px 24px;
        border:1px solid #dce9df;
        border-left:4px solid #31805b;
        border-radius:5px 16px 16px 5px;
        background:linear-gradient(135deg,#f3f8f3,#eaf2eb);
      }

      #tlViewer .tl-intro-label {
        margin-bottom:12px;
        color:#286347;
        font-size:10px;
        font-weight:850;
        letter-spacing:1.6px;
      }

      #tlViewer .tl-article-intro p {
        margin:0;
        color:#536b5e;
        font-size:clamp(15px,3.8vw,18px);
        line-height:1.8;
      }

      #tlViewer .tl-article-divider {
        display:flex;
        align-items:center;
        gap:13px;
        margin:32px 0;
      }

      #tlViewer .tl-article-divider > span {
        height:1px;
        flex:1;
        background:linear-gradient(90deg,transparent,#d8e4da);
      }

      #tlViewer .tl-divider-symbol {
        color:#c3a45f;
      }

      #tlViewer .tl-article-body {
        color:#34473d;
        font-size:clamp(16px,4vw,19px);
        line-height:1.95;
        overflow-wrap:anywhere;
      }

      #tlViewer .tl-article-body p {
        margin:0 0 18px;
      }

      #tlViewer .tl-article-body strong {
        color:#17613f;
        font-weight:800;
      }

      #tlViewer .tl-article-body h1,
      #tlViewer .tl-article-body h2,
      #tlViewer .tl-article-body h3 {
        margin:30px 0 14px;
        color:#174b38;
        font-weight:850;
        line-height:1.4;
      }

      #tlViewer .tl-article-body h1 {
        font-size:1.7em;
      }

      #tlViewer .tl-article-body h2 {
        font-size:1.45em;
      }

      #tlViewer .tl-article-body h3 {
        font-size:1.2em;
      }

      #tlViewer .tl-article-body ul,
      #tlViewer .tl-article-body ol {
        margin:18px 0 24px;
        padding-left:26px;
      }

      #tlViewer .tl-article-body li {
        margin-bottom:10px;
      }

      #tlViewer .tl-article-body blockquote {
        margin:25px 0;
        padding:18px 22px;
        border-left:4px solid #c3a45f;
        border-radius:0 12px 12px 0;
        background:#f4f7f3;
        color:#315a45;
        font-style:italic;
      }

      #tlViewer .tl-article-body a {
        color:#23714d;
        font-weight:700;
        text-decoration:underline;
        overflow-wrap:anywhere;
      }

      #tlViewer .tl-article-body img {
        display:block;
        max-width:100%;
        height:auto;
        margin:22px auto;
        border-radius:12px;
      }

      #tlViewer .tl-article-body hr {
        margin:28px 0;
        border:0;
        border-top:1px solid #dce8df;
      }

      #tlViewer .tl-article-footer {
        margin-top:48px;
        padding:28px 12px 10px;
        text-align:center;
      }

      #tlViewer .tl-footer-line {
        width:65px;
        height:2px;
        margin:0 auto 17px;
        background:linear-gradient(90deg,transparent,#c3a45f,transparent);
      }

      #tlViewer .tl-footer-symbol {
        color:#b99a58;
        font-size:20px;
      }

      #tlViewer .tl-article-footer p {
        margin:9px 0;
        color:#536b5e;
        font-size:14px;
        font-style:italic;
      }

      #tlViewer .tl-article-footer > span {
        color:#8a9b90;
        font-size:10px;
        font-weight:800;
        letter-spacing:1.6px;
      }

      @media(max-width:600px) {
        .tl-viewer-overlay {
          padding:0;
        }

        .tl-viewer-dialog {
          width:100%;
          height:100%;
          max-height:100%;
          border-radius:0;
        }
      }

      @media(max-width:480px) {
        .tl-progress-button {
          padding:8px 9px;
          font-size:11px;
        }

        #tlViewer .tl-article {
          border-radius:17px;
        }

        #tlViewer .tl-article-hero {
          padding:30px 23px 34px;
        }

        #tlViewer .tl-article-inner {
          padding:23px 19px;
        }

        #tlViewer .tl-article-intro {
          padding:19px 17px;
        }
      }
    `;

    document.head.appendChild(style);
  }

  /* ==========================================================
     14. VIEWER MODAL
  ========================================================== */

  function createViewer() {
    if (byId("tlViewer")) return;

    injectViewerStyles();

    const overlay = document.createElement("div");

    overlay.id = "tlViewer";
    overlay.className = "tl-viewer-overlay";

    overlay.innerHTML = `
      <section
        class="tl-viewer-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Penampil materi"
      >
        <header class="tl-viewer-header">

          <div
            class="tl-viewer-title"
            id="tlViewerTitle"
          >
            Materi Pembelajaran
          </div>

          <button
            type="button"
            class="tl-progress-button"
            id="tlProgressButton"
          >
            ✓ Tandai Selesai
          </button>

          <button
            type="button"
            class="tl-viewer-close"
            id="tlViewerClose"
            aria-label="Tutup"
          >
            ×
          </button>

        </header>

        <div
          class="tl-viewer-content"
          id="tlViewerContent"
        ></div>
      </section>
    `;

    document.body.appendChild(overlay);

    byId("tlViewerClose").addEventListener(
      "click",
      closeViewer
    );

    overlay.addEventListener("click", event => {
      if (event.target === overlay) {
        closeViewer();
      }
    });

    document.addEventListener("keydown", event => {
      if (
        event.key === "Escape" &&
        overlay.classList.contains("open")
      ) {
        closeViewer();
      }
    });
  }

  function clearViewer() {
    const content = byId("tlViewerContent");

    if (content) {
      content.replaceChildren();
    }

    if (pptxRenderer) {
      try {
        pptxRenderer.destroy();
      } catch (_) {}

      pptxRenderer = null;
    }

    currentMaterial = null;
    currentSignedUrl = null;
  }

  function closeViewer() {
    const viewer = byId("tlViewer");

    if (viewer) {
      viewer.classList.remove("open");
    }

    clearViewer();
  }

  function showViewer(title) {
    createViewer();

    const titleElement = byId("tlViewerTitle");

    if (titleElement) {
      titleElement.textContent =
        title || "Materi Pembelajaran";
    }

    byId("tlViewer").classList.add("open");
  }

  function viewerMessage(message) {
    const content = byId("tlViewerContent");

    if (!content) return;

    content.innerHTML = `
      <div class="tl-viewer-message">
        ${escapeHTML(message)}
      </div>
    `;
  }

  function extensionOf(path) {
    const clean = String(path || "")
      .split("?")[0]
      .split("#")[0];

    return (
      clean.split(".").pop() || ""
    ).toLowerCase();
  }

  /* ==========================================================
     15. PPTX VIEWER
  ========================================================== */

  async function openPPTX(url) {
    const content = byId("tlViewerContent");

    content.innerHTML = `
      <div
        class="tl-viewer-message"
        id="tlPptxLoading"
      >
        Memuat presentasi...
      </div>

      <div
        class="tl-pptx-stage"
        id="tlPptxStage"
      ></div>

      <div
        class="tl-pptx-controls"
        id="tlPptxControls"
        hidden
      >
        <button id="tlPptxPrev" type="button">
          ← Sebelumnya
        </button>

        <span id="tlPptxCounter"></span>

        <button id="tlPptxNext" type="button">
          Berikutnya →
        </button>
      </div>
    `;

    try {
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(
          "Gagal mengambil file PPTX."
        );
      }

      const blob = await response.blob();

      const module = await import(
        "https://esm.sh/pptx-browser@4.1.5"
      );

      const PptxRenderer = module.PptxRenderer;

      if (!PptxRenderer) {
        throw new Error(
          "Pustaka PPTX tidak menyediakan PptxRenderer."
        );
      }

      pptxRenderer = new PptxRenderer();

      await pptxRenderer.load(blob);

      const count = pptxRenderer.slideCount;

      if (!count) {
        throw new Error(
          "Presentasi tidak memiliki slide."
        );
      }

      const stage = byId("tlPptxStage");
      const controls = byId("tlPptxControls");
      const counter = byId("tlPptxCounter");
      const previous = byId("tlPptxPrev");
      const next = byId("tlPptxNext");

      const canvas = document.createElement("canvas");

      stage.appendChild(canvas);

      let current = 0;

      async function renderSlide(index) {
        current = index;

        await pptxRenderer.renderSlide(
          index,
          canvas,
          1280
        );

        counter.textContent =
          `Slide ${index + 1} dari ${count}`;

        previous.disabled = index <= 0;
        next.disabled = index >= count - 1;
      }

      previous.addEventListener("click", () => {
        if (current > 0) {
          renderSlide(current - 1).catch(console.error);
        }
      });

      next.addEventListener("click", () => {
        if (current < count - 1) {
          renderSlide(current + 1).catch(console.error);
        }
      });

      await renderSlide(0);

      byId("tlPptxLoading")?.remove();

      controls.hidden = false;

    } catch (error) {
      console.error(
        "[TARBIYAH PPTX]",
        error
      );

      viewerMessage(
        "Pratinjau PPTX tidak dapat dibuka di perangkat ini. " +
        "Silakan unduh file dan buka menggunakan aplikasi PowerPoint."
      );
    }
  }

  /* ==========================================================
     16. ARTIKEL
  ========================================================== */

  async function renderArticle(material) {
    const content = byId("tlViewerContent");

    const categoryNames = {
      akidah: "AKIDAH",
      aqidah: "AKIDAH",
      ibadah: "IBADAH",
      quran: "AL-QURAN",
      alquran: "AL-QURAN",
      hadis: "HADIS",
      akhlak: "AKHLAK",
      sejarah: "SEJARAH",
      umum: "PENGETAHUAN ISLAM"
    };

    const categoryKey = String(
      material.category || ""
    ).toLowerCase();

    const categoryLabel =
      categoryNames[categoryKey] ||
      "MATERI PEMBELAJARAN";

    const articleHTML = sanitizeArticleHTML(
      material.content || "<p>Belum ada isi materi.</p>"
    );

    const articleText = new DOMParser()
      .parseFromString(articleHTML, "text/html")
      .body.textContent || "";

    const wordCount = articleText
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;

    const readingTime = Math.max(
      1,
      Math.ceil(wordCount / 200)
    );

    content.innerHTML = `
      <article class="tl-article">

        <header class="tl-article-hero">

          <div class="tl-hero-pattern"></div>

          <div class="tl-article-hero-content">

            <div class="tl-article-meta">

              <span class="tl-category">
                ${escapeHTML(categoryLabel)}
              </span>

              <span class="tl-reading-time">
                ◷ ${readingTime} menit membaca
              </span>

            </div>

            <h1 class="tl-article-title">
              ${escapeHTML(
                material.title || "Materi Pembelajaran"
              )}
            </h1>

            <div class="tl-title-decoration">
              <span></span>
              <span></span>
              <span></span>
            </div>

          </div>

        </header>

        <div class="tl-article-inner">

          ${
            material.description
              ? `
                <section class="tl-article-intro">

                  <div class="tl-intro-label">
                    <span>✦</span>
                    PENGANTAR MATERI
                  </div>

                  <p>
                    ${escapeHTML(material.description)}
                  </p>

                </section>
              `
              : ""
          }

          <div class="tl-article-divider">
            <span></span>
            <span class="tl-divider-symbol">✦</span>
            <span></span>
          </div>

          <section class="tl-article-body">
            ${articleHTML}
          </section>

          <footer class="tl-article-footer">

            <div class="tl-footer-line"></div>

            <div class="tl-footer-symbol">
              ✦
            </div>

            <p>
              Semoga ilmu ini bermanfaat dan menjadi amal kebaikan.
            </p>

            <span>
              TARBIYAH TAUHID — Pembelajaran Muslim
            </span>

          </footer>

        </div>

      </article>
    `;

    await hydrateArticleImages(
      content.querySelector(".tl-article-body")
    );
  }

  /* ==========================================================
     17. MEMBUKA MATERI
  ========================================================== */

  function findMaterial(materialId) {
    const stateMaterials =
      window.LearningPage?.getState?.()?.materials;

    const sources = [
      materialsCache,
      Array.isArray(stateMaterials)
        ? stateMaterials
        : []
    ];

    for (const source of sources) {
      const found = source.find(item =>
        String(item.id) === String(materialId)
      );

      if (found) return found;
    }

    return null;
  }

  async function openMaterial(materialId) {
    const material = findMaterial(materialId);

    if (!material) {
      notify(
        "Materi tidak ditemukan atau belum dimuat.",
        "error"
      );

      return;
    }

    currentMaterial = material;

    showViewer(material.title);

    const content = byId("tlViewerContent");

    content.innerHTML = `
      <div class="tl-viewer-message">
        Menyiapkan materi...
      </div>
    `;

    try {
      // Progres dicatat saat materi dibuka.
      // Jika gagal, materi tetap boleh ditampilkan.
      try {
        await ensureProgress(material.id);
      } catch (progressError) {
        warn(
          "Progres belum dapat dicatat:",
          progressError
        );
      }

      renderProgressButton(material.id);

      const path = material.file_url || "";

      const type = String(
        material.material_type || "article"
      ).toLowerCase();

      const ext = extensionOf(path);

      const isArticle =
        type === "article" ||
        type === "text" ||
        type === "text/html";

      if (!path && !isArticle) {
        throw new Error(
          "File atau tautan materi belum tersedia."
        );
      }

      const url = path
        ? await createFileUrl(path)
        : null;

      currentSignedUrl = url;

      const safeUrl = url
        ? escapeHTML(url)
        : "";

      /* ARTIKEL */

      if (isArticle) {
        await renderArticle(material);
        return;
      }

      /* PDF */

      if (
        type === "pdf" ||
        ext === "pdf"
      ) {
        content.innerHTML = `
          <iframe
            src="${safeUrl}"
            title="Dokumen PDF"
            allow="fullscreen"
          ></iframe>
        `;

        return;
      }

      /* VIDEO */

      if (
        type === "video" ||
        ["mp4", "webm", "mov", "m4v"].includes(ext)
      ) {
        content.innerHTML = `
          <video
            controls
            playsinline
            preload="metadata"
          >
            <source src="${safeUrl}">
            Browser tidak mendukung pemutaran video ini.
          </video>
        `;

        return;
      }

      /* AUDIO */

      if (
        type === "audio" ||
        [
          "mp3",
          "mpeg",
          "m4a",
          "wav",
          "ogg",
          "weba",
          "aac"
        ].includes(ext)
      ) {
        content.innerHTML = `
          <div style="
            max-width:650px;
            margin:50px auto;
            text-align:center;
            color:white;
          ">

            <div style="font-size:48px">
              🎧
            </div>

            <h3>
              ${escapeHTML(material.title)}
            </h3>

            <p>
              ${escapeHTML(material.description || "")}
            </p>

            <audio controls preload="metadata">
              <source src="${safeUrl}">
              Browser tidak mendukung pemutaran audio ini.
            </audio>

          </div>
        `;

        return;
      }

      /* POWERPOINT PPTX */

      if (
        type === "pptx" ||
        (
          ["presentation", "ppt"].includes(type) &&
          ext === "pptx"
        )
      ) {
        await openPPTX(url);
        return;
      }

      /* POWERPOINT PPT LAMA */

      if (
        type === "ppt" ||
        (
          type === "presentation" &&
          ext === "ppt"
        )
      ) {
        content.innerHTML = `
          <div class="tl-viewer-message">

            <div style="font-size:48px">
              📊
            </div>

            <h3>Presentasi PowerPoint</h3>

            <p>
              Format PPT lama perlu dibuka melalui aplikasi PowerPoint.
            </p>

            <a
              href="${safeUrl}"
              target="_blank"
              rel="noopener noreferrer"
              download
            >
              Unduh Presentasi PPT
            </a>

          </div>
        `;

        return;
      }

      /* TAUTAN EKSTERNAL */

      if (
        type === "link" ||
        type === "external_link" ||
        type === "url"
      ) {
        content.innerHTML = `
          <div class="tl-viewer-message">

            <p>
              Materi ini berupa tautan eksternal.
            </p>

            <a
              href="${safeUrl}"
              target="_blank"
              rel="noopener noreferrer"
            >
              Buka Tautan Materi
            </a>

          </div>
        `;

        return;
      }

      /* FORMAT LAIN */

      content.innerHTML = `
        <div class="tl-viewer-message">

          <p>
            Format file belum didukung untuk pratinjau.
          </p>

          <br>

          <a
            href="${safeUrl}"
            target="_blank"
            rel="noopener noreferrer"
            download
          >
            Unduh File Materi
          </a>

        </div>
      `;

    } catch (error) {
      console.error(
        "[TARBIYAH VIEWER]",
        error
      );

      viewerMessage(
        error.message || "Gagal membuka materi."
      );
    }
  }

  /* ==========================================================
     18. STATUS DAN ERROR HALAMAN
  ========================================================== */

  function setPageStatus(message, type = "error") {
    const target =
      document.querySelector("[data-learning-status]");

    if (!target) return;

    target.textContent = message;
    target.dataset.status = type;
  }

  /* ==========================================================
     19. INITIALIZATION
  ========================================================== */

  async function init() {
    if (initialized || initializing) return;

    initializing = true;

    try {
      log("Memulai engine pembelajaran v" + VERSION);

      await waitForClient();

      createViewer();

      // Pemuatan progres tidak boleh menghentikan materi.
      try {
        await loadProgress();
      } catch (progressError) {
        warn(
          "Progres belum dapat dimuat:",
          progressError
        );

        learningProgress = new Map();
      }

      await refresh();

      initialized = true;

      setPageStatus(
        "Pembelajaran berhasil dimuat.",
        "success"
      );

      log("Engine pembelajaran siap.");

    } catch (error) {
      console.error(
        "[TARBIYAH PEMBELAJARAN]",
        error
      );

      setPageStatus(
        error.message || "Gagal memuat pembelajaran.",
        "error"
      );

    } finally {
      initializing = false;
    }
  }

  /* ==========================================================
     20. PUBLIC API

     Nama API lama dipertahankan agar kompatibel dengan:
     - pembelajaran.html
     - pembelajaran-admin.js
     - komponen LearningPage
  ========================================================== */

  window.TARBIYAH_LEARNING = {
    version: VERSION,

    refresh,

    loadPrograms,
    loadMaterials,

    createFileUrl,

    openMaterial,
    closeViewer,

    loadProgress,
    completeMaterial,

    ensureProgress,

    getProgress,

    getPrograms: () => programsCache,

    getMaterials: () => materialsCache,

    getCurrentUserId: () => currentUserId,

    getState: () => ({
      initialized,
      initializing,
      programs: programsCache,
      materials: materialsCache,
      progress: learningProgress
    })
  };

  /* ==========================================================
     21. DOM READY
  ========================================================== */

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      init,
      { once: true }
    );
  } else {
    init();
  }

})(window, document);

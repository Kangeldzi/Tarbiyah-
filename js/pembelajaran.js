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
  let currentUserId = null;
  let learningProgress = new Map();
  let progressSaving = false;

  const log = (...args) =>
    console.info("[TARBIYAH PEMBELAJARAN]", ...args);

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;",
      '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  
/* =========================================
   RICH TEXT ARTICLE SANITIZER
   Mengamankan HTML artikel sebelum ditampilkan
========================================= */
function sanitizeArticleHTML(html) {
  const allowedTags = new Set([
    "P", "BR",
    "H1", "H2", "H3",
    "STRONG", "B", "EM", "I", "U",
    "UL", "OL", "LI",
    "BLOCKQUOTE",
    "A", "IMG",
    "HR", "DIV", "SPAN"
  ]);

  const parser = new DOMParser();

  const parsed = parser.parseFromString(
    String(html || ""),
    "text/html"
  );

  function sanitizeElement(parent) {
    [...parent.children].forEach(node => {
      const tag = node.tagName;

      // Buang elemen berbahaya.
      if ([
        "SCRIPT", "STYLE", "IFRAME",
        "OBJECT", "EMBED", "FORM",
        "INPUT", "BUTTON", "SVG",
        "MATH", "TEMPLATE"
      ].includes(tag)) {
        node.remove();
        return;
      }

      // Pertahankan isi elemen yang tag-nya tidak diizinkan.
      if (!allowedTags.has(tag)) {
        sanitizeElement(node);
        node.replaceWith(...node.childNodes);
        return;
      }

      // Ambil atribut sebelum dibersihkan.
      const href = tag === "A"
        ? node.getAttribute("href")
        : null;

      const src = tag === "IMG"
        ? node.getAttribute("src")
        : null;

      const alt = tag === "IMG"
        ? node.getAttribute("alt")
        : null;

      const title = node.getAttribute("title");

      const storagePath = tag === "IMG"
        ? node.getAttribute("data-storage-path")
        : null;

      // Bersihkan semua atribut.
      [...node.attributes].forEach(attr => {
        node.removeAttribute(attr.name);
      });

      // Validasi tautan.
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
            node.setAttribute("href", parsedURL.href);

            if (
              ["http:", "https:"].includes(parsedURL.protocol)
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

      // Validasi gambar.
      if (tag === "IMG") {
        let validImage = false;

        // Gambar dari Supabase Storage.
        if (storagePath) {
          const validStoragePath =
            /^materials\/[^/]+\/images\/[^/]+$/.test(
              storagePath
            );

          if (validStoragePath) {
            node.setAttribute(
              "data-storage-path",
              storagePath
            );

            validImage = true;
          }
        }

        // Kompatibilitas gambar eksternal lama.
        else if (src) {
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

      sanitizeElement(node);
    });
  }

  sanitizeElement(parsed.body);

  return parsed.body.innerHTML;
}     

  
/* =========================================
   ARTICLE STORAGE IMAGE LOADER
   Membuat Signed URL untuk gambar artikel
========================================= */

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

      if (!storagePath) return;

      // Validasi path Storage.
      if (
        !/^materials\/[^/]+\/images\/[^/]+$/.test(
          storagePath
        )
      ) {
        image.removeAttribute("src");
        image.alt = "Lokasi gambar tidak valid.";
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

        image.loading = "lazy";

        image.onerror = () => {
          image.removeAttribute("src");
          image.alt = "Gambar gagal dimuat.";
          image.style.display = "none";

          console.error(
            "[TARBIYAH PEMBELAJARAN] Gagal menampilkan gambar:",
            storagePath
          );
        };

      } catch (error) {
        image.removeAttribute("src");
        image.style.display = "none";

        console.error(
          "[TARBIYAH PEMBELAJARAN] Gagal membuat Signed URL gambar:",
          storagePath,
          error
        );
      }
    })
  );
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
  const PAGE_SIZE = 100;
  const allMaterials = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from(TABLE_MATERIALS)
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      console.error(
        "[TARBIYAH PEMBELAJARAN] Gagal memuat materi:",
        error
      );
      throw error;
    }

    const batch = data || [];
    allMaterials.push(...batch);

    if (batch.length < PAGE_SIZE) break;

    from += PAGE_SIZE;
  }

  log("Materi berhasil dimuat:", allMaterials.length);

  return allMaterials;
}

  
  /* =========================================
     REFRESH LEARNING DATA
     Memuat program dan materi secara terpisah
  ========================================= */

  async function refresh() {
    const page = await waitForLearningPage();

    const [programResult, materialResult] =
      await Promise.allSettled([
        loadPrograms(),
        loadMaterials()
      ]);

    let successCount = 0;

    // Perbarui daftar program.
    if (programResult.status === "fulfilled") {
      page.setPrograms(programResult.value);
      successCount++;

      log(
        "Program berhasil dimuat:",
        programResult.value.length
      );
    } else {
      console.error(
        "[TARBIYAH PEMBELAJARAN] Gagal memuat program:",
        programResult.reason
      );
    }

    // Perbarui daftar materi.
    if (materialResult.status === "fulfilled") {
      page.setMaterials(materialResult.value);
      successCount++;

      log(
        "Materi berhasil dimuat:",
        materialResult.value.length
      );
    } else {
      console.error(
        "[TARBIYAH PEMBELAJARAN] Gagal memuat materi:",
        materialResult.reason
      );
    }

    // Hentikan proses hanya jika keduanya gagal.
    if (successCount === 0) {
      throw new Error(
        "Program dan materi pembelajaran gagal dimuat."
      );
    }

    return {
      programs:
        programResult.status === "fulfilled"
          ? programResult.value
          : [],

      materials:
        materialResult.status === "fulfilled"
          ? materialResult.value
          : []
    };
  }

  /* =========================================
     LEARNING PROGRESS
     Progres belajar pribadi setiap anggota
  ========================================= */

  async function getCurrentUser() {
    const { data, error } = await supabase.auth.getUser();

    if (error) throw error;

    if (!data?.user) {
      throw new Error("Sesi login tidak ditemukan.");
    }

    currentUserId = data.user.id;
    return data.user;
  }

  async function loadProgress() {
    await getCurrentUser();

    const { data, error } = await supabase
      .from("learning_progress")
      .select("material_id, status, started_at, completed_at")
      .eq("user_id", currentUserId);

    if (error) throw error;

    learningProgress.clear();

    (data || []).forEach(item => {
      learningProgress.set(String(item.material_id), item);
    });

    log("Progres belajar berhasil dimuat.", {
      jumlah: learningProgress.size
    });

    return learningProgress;
  }

  async function ensureProgress(materialId) {
    if (!currentUserId) {
      await getCurrentUser();
    }

    const key = String(materialId);
    const existing = learningProgress.get(key);

    // Jangan mengubah materi yang sudah selesai.
    if (existing) return existing;

    const now = new Date().toISOString();

    const { data, error } = await supabase
      .from("learning_progress")
      .upsert({
        user_id: currentUserId,
        material_id: materialId,
        status: "in_progress",
        started_at: now,
        completed_at: null,
        updated_at: now
      }, {
        onConflict: "user_id,material_id"
      })
      .select("material_id, status, started_at, completed_at")
      .single();

    if (error) throw error;

    learningProgress.set(key, data);
    return data;
  }

  async function completeMaterial(materialId) {
    if (progressSaving) return;

    if (!currentUserId) {
      await getCurrentUser();
    }

    const key = String(materialId);
    const existing = learningProgress.get(key);

    if (existing?.status === "completed") return existing;

    progressSaving = true;
    updateProgressButton("Menyimpan...", true);

    try {
      const now = new Date().toISOString();

      const { data, error } = await supabase
        .from("learning_progress")
        .upsert({
          user_id: currentUserId,
          material_id: materialId,
          status: "completed",
          started_at: existing?.started_at || now,
          completed_at: now,
          updated_at: now
        }, {
          onConflict: "user_id,material_id"
        })
        .select("material_id, status, started_at, completed_at")
        .single();

      if (error) throw error;

      learningProgress.set(key, data);
      updateProgressButton("✓ Materi Selesai", true);

      log("Materi berhasil ditandai selesai.", materialId);

      return data;

    } catch (error) {
      console.error(
        "[TARBIYAH PEMBELAJARAN] Gagal menyimpan progres:",
        error
      );

      updateProgressButton("Coba Lagi", false);
      alert(error.message || "Gagal menyimpan progres belajar.");

    } finally {
      progressSaving = false;
    }
  }

  function updateProgressButton(label, completed = false) {
    const button = document.getElementById("tlProgressButton");
    if (!button) return;

    button.textContent = label;
    button.disabled = completed || progressSaving;

    button.classList.toggle("is-completed", completed);
  }

  function renderProgressButton(materialId) {
    const button = document.getElementById("tlProgressButton");
    if (!button) return;

    const progress = learningProgress.get(String(materialId));

    if (progress?.status === "completed") {
      updateProgressButton("✓ Materi Selesai", true);
      return;
    }

    updateProgressButton("✓ Tandai Selesai", false);

    button.onclick = () => {
      completeMaterial(materialId);
    };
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

            .tl-progress-button {
        flex: 0 0 auto;
        padding: 9px 12px;
        border: 1px solid #267a78;
        border-radius: 9px;
        background: #267a78;
        color: #fff;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }

      .tl-progress-button:disabled {
        opacity: .75;
        cursor: default;
      }

      .tl-progress-button.is-completed {
        border-color: #28734f;
        background: #28734f;
      }

      @media(max-width:480px) {
        .tl-progress-button {
          padding: 8px 9px;
          font-size: 11px;
        }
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

/* ==========================================
   TARBIYAH EDITORIAL READER v2.1.0
========================================== */

#tlViewer .tl-article {
  --tl-emerald: #174b38;
  --tl-deep: #103629;
  --tl-gold: #d5b66f;
  --tl-ink: #263b32;
  --tl-muted: #64766d;
  --tl-paper: #ffffff;
  --tl-sage: #eff5f0;

  width: 100%;
  max-width: 920px;
  margin: 0 auto;
  overflow: hidden;
  border-radius: 22px;
  background: var(--tl-paper);
  color: var(--tl-ink);
  box-shadow: 0 12px 40px rgba(0, 0, 0, .08);
  text-align: left;
  box-sizing: border-box;
}

/* HERO HEADER */

#tlViewer .tl-article-hero {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: clamp(28px, 6vw, 54px);
  background:
    radial-gradient(
      circle at 85% 15%,
      rgba(210, 185, 116, .20),
      transparent 35%
    ),
    linear-gradient(135deg, #174b38 0%, #103629 65%, #0b2921 100%);
  color: #ffffff;
}

#tlViewer .tl-hero-pattern {
  position: absolute;
  z-index: -1;
  inset: 0;
  opacity: .13;
  background-image:
    repeating-linear-gradient(
      45deg,
      transparent 0,
      transparent 23px,
      rgba(255,255,255,.22) 24px,
      transparent 25px
    ),
    repeating-linear-gradient(
      -45deg,
      transparent 0,
      transparent 23px,
      rgba(255,255,255,.14) 24px,
      transparent 25px
    );
  mask-image: linear-gradient(135deg, black, transparent 85%);
}

#tlViewer .tl-article-hero-content {
  position: relative;
  z-index: 1;
}

#tlViewer .tl-article-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 24px;
}

#tlViewer .tl-category {
  display: inline-flex;
  align-items: center;
  padding: 7px 13px;
  border: 1px solid rgba(221, 195, 128, .65);
  border-radius: 30px;
  background: rgba(213, 182, 111, .13);
  color: #f0d99f;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 1.5px;
}

#tlViewer .tl-reading-time {
  color: rgba(255,255,255,.76);
  font-size: 12px;
  font-weight: 500;
}

#tlViewer .tl-clock-icon {
  margin-right: 4px;
  color: #e5ca8c;
  font-size: 17px;
}

#tlViewer .tl-article-title {
  max-width: 760px;
  margin: 0;
  padding: 0;
  color: #ffffff !important;
  font-size: clamp(28px, 6vw, 46px);
  font-weight: 850;
  line-height: 1.2;
  letter-spacing: -1px;
  opacity: 1 !important;
  text-shadow: 0 3px 18px rgba(0,0,0,.16);
}

#tlViewer .tl-title-decoration {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 25px;
}

#tlViewer .tl-title-decoration span {
  display: block;
  height: 3px;
  width: 27px;
  border-radius: 5px;
  background: var(--tl-gold);
}

#tlViewer .tl-title-decoration span:nth-child(2) {
  width: 9px;
  opacity: .65;
}

#tlViewer .tl-title-decoration span:nth-child(3) {
  width: 5px;
  opacity: .4;
}

/* ARTICLE CONTENT */

#tlViewer .tl-article-inner {
  padding: clamp(22px, 5vw, 48px);
}

#tlViewer .tl-article-intro {
  position: relative;
  padding: 23px 24px;
  border: 1px solid #dce9df;
  border-left: 4px solid #31805b;
  border-radius: 5px 16px 16px 5px;
  background:
    radial-gradient(
      circle at 100% 0,
      rgba(49,128,91,.09),
      transparent 45%
    ),
    linear-gradient(135deg, #f3f8f3, #eaf2eb);
}

#tlViewer .tl-intro-label {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 12px;
  color: #286347;
  font-size: 10px;
  font-weight: 850;
  letter-spacing: 1.6px;
}

#tlViewer .tl-intro-mark {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #c3a45f;
  box-shadow: 0 0 0 4px rgba(195,164,95,.15);
}

#tlViewer .tl-article-intro p {
  margin: 0;
  color: #536b5e !important;
  font-size: clamp(15px, 3.8vw, 18px);
  font-weight: 500;
  line-height: 1.8;
}

/* DIVIDER */

#tlViewer .tl-article-divider {
  display: flex;
  align-items: center;
  gap: 13px;
  margin: 32px 0;
}

#tlViewer .tl-article-divider > span {
  height: 1px;
  flex: 1;
  background: linear-gradient(90deg, transparent, #d8e4da);
}

#tlViewer .tl-article-divider > span:last-child {
  background: linear-gradient(90deg, #d8e4da, transparent);
}

#tlViewer .tl-divider-symbol {
  color: #c3a45f;
  font-size: 15px;
}

/* BODY TYPOGRAPHY */

#tlViewer .tl-article-body {
  color: #34473d !important;
  font-family: inherit;
  font-size: clamp(16px, 4vw, 19px);
  font-weight: 400;
  line-height: 1.95;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  opacity: 1 !important;
}

#tlViewer .tl-article-body::first-letter {
  color: #23714d;
  font-size: 2.8em;
  font-weight: 800;
  line-height: .9;
  float: left;
  padding: 7px 9px 0 0;
}

#tlViewer .tl-article-body strong {
  color: #17613f;
  font-weight: 800;
}

#tlViewer .tl-article-body h1,
#tlViewer .tl-article-body h2,
#tlViewer .tl-article-body h3 {
  margin: 30px 0 14px;
  background: linear-gradient(90deg, #174b38, #47966b);
  background-clip: text;
  -webkit-background-clip: text;
  color: transparent !important;
  font-weight: 850;
  line-height: 1.4;
}

#tlViewer .tl-article-body ul,
#tlViewer .tl-article-body ol {
  padding-left: 26px;
  margin: 18px 0 24px;
}

#tlViewer .tl-article-body li {
  margin-bottom: 10px;
  padding-left: 5px;
}

#tlViewer .tl-article-body blockquote {
  margin: 25px 0;
  padding: 18px 22px;
  border-left: 4px solid #c3a45f;
  border-radius: 0 12px 12px 0;
  background: #f4f7f3;
  color: #315a45;
  font-style: italic;
}

#tlViewer .tl-article-body p {
  margin: 0 0 18px;
}

#tlViewer .tl-article-body a {
  color: #23714d;
  font-weight: 700;
  text-decoration: underline;
  overflow-wrap: anywhere;
}

#tlViewer .tl-article-body img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 22px auto;
  border-radius: 12px;
}

#tlViewer .tl-article-body hr {
  margin: 28px 0;
  border: 0;
  border-top: 1px solid #dce8df;
}

#tlViewer .tl-article-body h1 {
  font-size: 1.7em;
}

#tlViewer .tl-article-body h2 {
  font-size: 1.45em;
}

#tlViewer .tl-article-body h3 {
  font-size: 1.2em;
}

/* FOOTER */

#tlViewer .tl-article-footer {
  margin-top: 48px;
  padding: 28px 12px 10px;
  text-align: center;
}

#tlViewer .tl-footer-line {
  width: 65px;
  height: 2px;
  margin: 0 auto 17px;
  background: linear-gradient(90deg, transparent, #c3a45f, transparent);
}

#tlViewer .tl-footer-symbol {
  color: #b99a58;
  font-size: 20px;
}

#tlViewer .tl-article-footer p {
  margin: 9px 0;
  color: #536b5e;
  font-size: 14px;
  font-style: italic;
}

#tlViewer .tl-article-footer > span {
  color: #8a9b90;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 1.6px;
}

/* MOBILE */

@media (max-width: 480px) {
  #tlViewer .tl-article {
    border-radius: 17px;
  }

  #tlViewer .tl-article-hero {
    padding: 30px 23px 34px;
  }

  #tlViewer .tl-article-meta {
    gap: 9px;
    margin-bottom: 20px;
  }

  #tlViewer .tl-article-title {
    letter-spacing: -.6px;
  }

  #tlViewer .tl-article-inner {
    padding: 23px 19px;
  }

  #tlViewer .tl-article-intro {
    padding: 19px 17px;
  }

  #tlViewer .tl-article-divider {
    margin: 25px 0;
  }

  #tlViewer .tl-article-footer {
    margin-top: 35px;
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

          <button
            type="button"
            class="tl-progress-button"
            id="tlProgressButton"
          >
            ✓ Tandai Selesai
          </button>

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
      // Catat progres saat anggota membuka materi.
      await ensureProgress(material.id);

      // Tampilkan status progres pada tombol Viewer.
      renderProgressButton(material.id);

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
  const categoryNames = {
    akidah: "AKIDAH",
    ibadah: "IBADAH",
    quran: "AL-QURAN",
    hadis: "HADIS",
    akhlak: "AKHLAK",
    sejarah: "SEJARAH",
    umum: "PENGETAHUAN ISLAM"
  };

  const categoryLabel =
    categoryNames[String(material.category || "").toLowerCase()] ||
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

const readingTime = Math.max(1, Math.ceil(wordCount / 200));
  
  content.innerHTML = `
    <article class="tl-article">

      <header class="tl-article-hero">
        <div class="tl-hero-pattern"></div>

        <div class="tl-article-hero-content">
          <div class="tl-article-meta">
            <span class="tl-category">${escapeHTML(categoryLabel)}</span>
            <span class="tl-reading-time">
              <span class="tl-clock-icon">◷</span>
              ${readingTime} menit membaca
            </span>
          </div>

          <h1 class="tl-article-title">
            ${escapeHTML(material.title || "Materi Pembelajaran")}
          </h1>

          <div class="tl-title-decoration">
            <span></span><span></span><span></span>
          </div>
        </div>
      </header>

      <div class="tl-article-inner">

        ${
          material.description
            ? `
              <section class="tl-article-intro">
                <div class="tl-intro-label">
                  <span class="tl-intro-mark"></span>
                  PENGANTAR MATERI
                </div>
                <p>${escapeHTML(material.description)}</p>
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
          <div class="tl-footer-symbol">✦</div>
          <p>Semoga ilmu ini bermanfaat dan menjadi amal kebaikan.</p>
          <span>TARBIYAH TAUHID — Pembelajaran Muslim</span>
        </footer>

      
      </div>
    </article>
  `;

  // Muat gambar dari private Supabase Storage.
  await hydrateArticleImages(
    content.querySelector(".tl-article-body")
  );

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

    // 1. Muat program dan materi terlebih dahulu.
    await refresh();

    log("Daftar materi berhasil dimuat.");

    // 2. Muat progres secara terpisah.
    // Kegagalan progres tidak boleh menghentikan daftar materi.
    try {
      await loadProgress();

      // Perbarui tampilan progres setelah data tersedia.
      const page = window.LearningPage;

      if (page && typeof page.setMaterials === "function") {
        const materials = page.getState().materials || [];
        page.setMaterials(materials);
      }

      log("Progres belajar berhasil dimuat.");

    } catch (progressError) {
      console.warn(
        "[TARBIYAH PEMBELAJARAN] Progres belum dapat dimuat:",
        progressError
      );
    }

    log("Integrasi pembelajaran berhasil dijalankan.");

  } catch (error) {
    console.error(
      "[TARBIYAH PEMBELAJARAN] Inisialisasi gagal:",
      error
    );

    const target =
      document.querySelector("[data-learning-status]") ||
      document.querySelector("[data-learning-materials]") ||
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
    closeViewer,
    loadProgress,
    completeMaterial,
    getProgress: () => learningProgress
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

})(window, document);


/* =========================================================
   TARBIYAH — BERITA & PENGUMUMAN
   File: js/berita-pengumuman.js
   Backend: Supabase
   Table : public.news_articles

   FITUR:
   - Daftar publikasi, pencarian, dan filter kategori
   - Detail artikel dengan rich HTML yang disanitasi
   - Artikel unggulan
   - Panel Admin untuk membuat dan mengedit publikasi
   - Kelola Draft, Published, dan Archived
   - Hapus permanen khusus Super Admin
   - Rich text editor: bold, italic, underline, H2, H3,
     paragraf, list, kutipan, tautan, gambar URL, YouTube
   - Mempertahankan data dan struktur tabel yang tersedia

   CATATAN STORAGE:
   Upload gambar langsung dari perangkat belum diaktifkan.
   Jangan gunakan bucket learning-materials untuk berita.
   ========================================================= */

(() => {
  "use strict";

  if (window.TARBIYAH_NEWS?.version === "2.0.0") {
    console.info("[TARBIYAH NEWS] Modul v2 sudah aktif.");
    return;
  }

  const CONFIG = {
    table: "news_articles",
    categories: ["Pengumuman", "Kegiatan", "Berita", "Informasi"],
    statuses: ["draft", "published", "archived"],
    pageSize: 100,
    adminPageSize: 200
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    [...root.querySelectorAll(selector)];

  const state = {
    supabase: null,
    user: null,
    roleNames: [],
    isAdmin: false,
    isSuperAdmin: false,
    articles: [],
    adminArticles: [],
    selectedId: null,
    loading: false,
    saving: false,
    initialized: false
  };

  const log = (...args) =>
    console.info("[TARBIYAH NEWS]", ...args);

  const errorLog = (...args) =>
    console.error("[TARBIYAH NEWS]", ...args);

  const elements = {
    form: $("[data-news-search-form]"),
    search: $("[data-news-search]"),
    category: $("[data-news-category]"),
    chips: $$("[data-news-chip]"),
    list: $("[data-news-list]"),
    detail: $("[data-news-detail]"),
    count: $("[data-news-count]"),
    toast: $("[data-news-toast]")
  };

  /* =======================================================
     1. UTILITAS DASAR
     ======================================================= */

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);
  }

  function clean(value) {
    return String(value ?? "").trim();
  }

  function normalize(value) {
    return clean(value).toLocaleLowerCase("id-ID");
  }

  function categoryName(value) {
    return CONFIG.categories.find(
      item => normalize(item) === normalize(value)
    ) || "Berita";
  }

  function statusName(value) {
    const labels = {
      draft: "Draf",
      published: "Terbit",
      archived: "Arsip"
    };

    return labels[value] || value;
  }

  function formatDate(value) {
    if (!value) return "Tanggal belum tersedia";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Tanggal tidak valid";
    }

    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function notify(message) {
    if (window.TARBIYAH_NEWS_UI?.notify) {
      window.TARBIYAH_NEWS_UI.notify(message);
      return;
    }

    if (!elements.toast) {
      window.alert(String(message || ""));
      return;
    }

    elements.toast.textContent = String(message || "");
    elements.toast.classList.add("show");

    window.clearTimeout(window.__tarbiyahNewsToastTimer);

    window.__tarbiyahNewsToastTimer = window.setTimeout(() => {
      elements.toast.classList.remove("show");
    }, 2800);
  }

  function showListMessage(title, message) {
    if (!elements.list) return;

    elements.list.innerHTML = `
      <div class="news-empty">
        <span class="news-empty-icon" aria-hidden="true">▤</span>
        <strong>${escapeHTML(title)}</strong>
        <br>
        ${escapeHTML(message)}
      </div>
    `;

    if (elements.count) {
      elements.count.textContent = title;
    }
  }

  function showDetailPlaceholder(message) {
    if (!elements.detail) return;

    elements.detail.innerHTML = `
      <div class="news-detail-placeholder">
        <span class="detail-icon" aria-hidden="true">▧</span>
        ${escapeHTML(
          message ||
          "Pilih salah satu publikasi untuk membaca informasi selengkapnya."
        )}
      </div>
    `;
  }

  function makeSlug(title) {
    const slug = clean(title)
      .toLocaleLowerCase("id-ID")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 90);

    return slug || `publikasi-${Date.now()}`;
  }

  async function createUniqueSlug(title, currentId = null) {
    const base = makeSlug(title);

    const { data, error } = await state.supabase
      .from(CONFIG.table)
      .select("id")
      .eq("slug", base)
      .limit(1);

    if (error) throw error;

    const duplicate = (data || []).some(
      row => row.id !== currentId
    );

    if (!duplicate) return base;

    return `${base}-${Date.now().toString(36)}`;
  }

  function safeExternalURL(value, allowMail = false) {
    try {
      const url = new URL(
        String(value || "").trim(),
        window.location.origin
      );

      const protocols = allowMail
        ? ["http:", "https:", "mailto:"]
        : ["http:", "https:"];

      return protocols.includes(url.protocol)
        ? url.href
        : null;
    } catch (_) {
      return null;
    }
  }

  /* =======================================================
     2. SANITASI KONTEN RICH TEXT
     ======================================================= */

  const ALLOWED_TAGS = new Set([
    "P", "BR", "H1", "H2", "H3",
    "STRONG", "B", "EM", "I", "U",
    "UL", "OL", "LI", "BLOCKQUOTE",
    "A", "IMG", "IFRAME", "HR", "DIV"
  ]);

  function getYouTubeEmbedURL(value) {
    try {
      const url = new URL(String(value || "").trim());

      const host = url.hostname
        .toLowerCase()
        .replace(/^www\./, "");

      let id = null;

      if (host === "youtu.be") {
        id = url.pathname.split("/").filter(Boolean)[0] || null;
      }

      if (
        ["youtube.com", "m.youtube.com", "youtube-nocookie.com"]
          .includes(host)
      ) {
        if (url.pathname === "/watch") {
          id = url.searchParams.get("v");
        } else if (/^\/(embed|shorts|live)\//.test(url.pathname)) {
          id = url.pathname.split("/")[2];
        }
      }

      if (!/^[A-Za-z0-9_-]{11}$/.test(id || "")) {
        return null;
      }

      return `https://www.youtube-nocookie.com/embed/${id}`;
    } catch (_) {
      return null;
    }
  }

  function sanitizeNewsHTML(html) {
    const doc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    function cleanNode(parent) {
      [...parent.childNodes].forEach(node => {
        if (node.nodeType === Node.COMMENT_NODE) {
          node.remove();
          return;
        }

        if (node.nodeType !== Node.ELEMENT_NODE) return;

        const tag = node.tagName;

        if (tag === "SCRIPT" || tag === "STYLE" ||
            tag === "OBJECT" || tag === "EMBED") {
          node.remove();
          return;
        }

        if (tag === "IFRAME") {
          const safeURL = getYouTubeEmbedURL(
            node.getAttribute("src")
          );

          if (!safeURL) {
            node.remove();
            return;
          }

          const frame = doc.createElement("iframe");
          frame.src = safeURL;
          frame.title = "Video YouTube";
          frame.loading = "lazy";
          frame.referrerPolicy = "strict-origin-when-cross-origin";
          frame.allow =
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
          frame.allowFullscreen = true;
          frame.setAttribute(
            "sandbox",
            "allow-scripts allow-same-origin allow-presentation allow-popups"
          );

          node.replaceWith(frame);
          return;
        }

        if (!ALLOWED_TAGS.has(tag)) {
          cleanNode(node);

          while (node.firstChild) {
            node.parentNode.insertBefore(node.firstChild, node);
          }

          node.remove();
          return;
        }

        [...node.attributes].forEach(attr => {
          const name = attr.name.toLowerCase();

          const allowed =
            (tag === "A" && ["href", "title"].includes(name)) ||
            (tag === "IMG" && ["src", "alt", "title"].includes(name));

          if (!allowed) {
            node.removeAttribute(attr.name);
          }
        });

        if (tag === "A") {
          const href = safeExternalURL(
            node.getAttribute("href"),
            true
          );

          if (!href) {
            node.removeAttribute("href");
          } else {
            node.setAttribute("href", href);
            node.setAttribute("target", "_blank");
            node.setAttribute("rel", "noopener noreferrer");
          }
        }

        if (tag === "IMG") {
          const src = safeExternalURL(
            node.getAttribute("src")
          );

          if (!src) {
            node.remove();
            return;
          }

          node.setAttribute("src", src);
          node.setAttribute("loading", "lazy");
          node.setAttribute("referrerpolicy", "no-referrer");
        }

        cleanNode(node);
      });
    }

    cleanNode(doc.body);

    return doc.body.innerHTML;
  }

  function plainTextFromHTML(html) {
    const doc = new DOMParser().parseFromString(
      sanitizeNewsHTML(html),
      "text/html"
    );

    return clean(doc.body.textContent);
  }

  /* =======================================================
     3. FILTER DAN PENCARIAN
     ======================================================= */

  function getFilteredArticles() {
    const query = normalize(elements.search?.value);
    const rawCategory = normalize(elements.category?.value);

    const category =
      ["", "all", "semua"].includes(rawCategory)
        ? ""
        : rawCategory;

    return state.articles.filter(article => {
      const categoryMatch =
        !category ||
        normalize(article.category) === category;

      const searchable = normalize([
        article.title,
        article.excerpt,
        plainTextFromHTML(article.content),
        article.category
      ].join(" "));

      return categoryMatch &&
        (!query || searchable.includes(query));
    });
  }

  function synchronizeCategory(value) {
    const selected = normalize(value);

    if (elements.category) {
      elements.category.value = selected;
    }

    elements.chips.forEach(button => {
      const chipValue = normalize(button.dataset.newsChip);
      const active = chipValue === selected;

      button.classList.toggle("active", active);
      button.setAttribute(
        "aria-pressed",
        active ? "true" : "false"
      );
    });
  }

  /* =======================================================
     4. RENDER DETAIL ARTIKEL
     ======================================================= */

  function renderDetail(id) {
    const article = state.articles.find(
      item => item.id === id
    );

    if (!article || !elements.detail) return;

    state.selectedId = id;

    const cover = article.cover_url
      ? `
        <img
          class="news-detail-cover"
          src="${escapeHTML(article.cover_url)}"
          alt="${escapeHTML(article.title)}"
          loading="lazy"
          referrerpolicy="no-referrer"
        >
      `
      : "";

    const adminActions = state.isAdmin
      ? `
        <div class="news-admin-detail-actions">
          <button
            type="button"
            class="news-admin-button"
            data-news-edit="${escapeHTML(article.id)}"
          >
            Edit publikasi
          </button>
        </div>
      `
      : "";

    const featuredLabel = article.is_featured
      ? `<span class="news-featured-label">✦ Publikasi unggulan</span>`
      : "";

    elements.detail.innerHTML = `
      ${cover}
      ${featuredLabel}

      <span class="news-category">
        ${escapeHTML(categoryName(article.category))}
      </span>

      <h3 class="news-detail-title">
        ${escapeHTML(article.title)}
      </h3>

      <time class="news-detail-date">
        ${escapeHTML(
          formatDate(article.published_at || article.created_at)
        )}
      </time>

      ${
        article.excerpt
          ? `<p class="news-detail-excerpt">${escapeHTML(article.excerpt)}</p>`
          : ""
      }

      <div class="news-detail-content">
        ${
          article.content
            ? sanitizeNewsHTML(article.content)
            : "<p>Konten belum tersedia.</p>"
        }
      </div>

      ${adminActions}
    `;

    $$(".news-item", elements.list || document).forEach(card => {
      card.classList.toggle(
        "selected",
        card.dataset.newsCard === id
      );
    });
  }

  /* =======================================================
     5. RENDER DAFTAR DAN PUBLIKASI UNGGULAN
     ======================================================= */

  function renderList() {
    if (!elements.list) return;

    const articles = getFilteredArticles();

    if (elements.count) {
      elements.count.textContent =
        `${articles.length} publikasi ditampilkan`;
    }

    if (!articles.length) {
      showListMessage(
        state.articles.length
          ? "Informasi tidak ditemukan"
          : "Belum ada publikasi",
        state.articles.length
          ? "Coba ubah kata pencarian atau kategori."
          : "Berita dan pengumuman akan muncul setelah diterbitkan."
      );

      showDetailPlaceholder();
      state.selectedId = null;
      return;
    }

    const featured = articles.find(
      article => article.is_featured
    );

    const ordered = featured
      ? [
          featured,
          ...articles.filter(item => item.id !== featured.id)
        ]
      : articles;

    elements.list.innerHTML = ordered.map((article, index) => {
      const cover = article.cover_url
        ? `
          <img
            src="${escapeHTML(article.cover_url)}"
            alt=""
            loading="lazy"
            referrerpolicy="no-referrer"
          >
        `
        : `<span aria-hidden="true">✦</span>`;

      const excerpt = article.excerpt ||
        plainTextFromHTML(article.content).slice(0, 180);

      return `
        <article
          class="news-item ${article.is_featured ? "news-item-featured" : ""}"
          data-news-card="${escapeHTML(article.id)}"
        >
          <div class="news-thumb">
            ${cover}
          </div>

          <div class="news-item-body">
            <div class="news-meta">
              <span class="news-category">
                ${escapeHTML(categoryName(article.category))}
              </span>

              ${
                article.is_featured
                  ? `<span class="news-featured-label">✦ Unggulan</span>`
                  : ""
              }

              <time>
                ${escapeHTML(
                  formatDate(article.published_at || article.created_at)
                )}
              </time>
            </div>

            <h4>${escapeHTML(article.title)}</h4>

            <p>${escapeHTML(excerpt)}</p>

            <button
              type="button"
              class="news-read-button"
              data-news-open="${escapeHTML(article.id)}"
            >
              Baca selengkapnya →
            </button>
          </div>
        </article>
      `;
    }).join("");

    const selectedStillExists = ordered.some(
      article => article.id === state.selectedId
    );

    if (selectedStillExists) {
      renderDetail(state.selectedId);
    } else {
      renderDetail(ordered[0].id);
    }
  }

  /* =======================================================
     6. PEMERIKSAAN ROLE
     ======================================================= */

  async function checkAccess() {
    const { data, error } =
      await state.supabase.auth.getUser();

    if (error) throw error;

    if (!data?.user) {
      state.user = null;
      state.roleNames = [];
      state.isAdmin = false;
      state.isSuperAdmin = false;
      return;
    }

    state.user = data.user;

    const { data: roleRows, error: roleError } =
      await state.supabase
        .from("user_roles")
        .select("roles(name)")
        .eq("user_id", state.user.id);

    if (roleError) throw roleError;

    const roleNames = [];

    (roleRows || []).forEach(row => {
      const relation = row.roles;

      if (Array.isArray(relation)) {
        relation.forEach(role => {
          if (role?.name) {
            roleNames.push(normalize(role.name));
          }
        });
      } else if (relation?.name) {
        roleNames.push(normalize(relation.name));
      }
    });

    state.roleNames = [...new Set(roleNames)];

    state.isSuperAdmin =
      state.roleNames.includes("super_admin");

    state.isAdmin =
      state.isSuperAdmin ||
      state.roleNames.includes("admin");

    // Mentor tidak otomatis memperoleh hak Admin berita.
  }

  /* =======================================================
     7. MEMUAT PUBLIKASI TERBIT
     ======================================================= */

  async function loadNews() {
    if (!state.supabase || state.loading) return;

    state.loading = true;

    showListMessage(
      "Memuat publikasi…",
      "Mohon tunggu sebentar."
    );

    try {
      const { data, error } = await state.supabase
        .from(CONFIG.table)
        .select(`
          id,
          title,
          slug,
          excerpt,
          content,
          category,
          cover_url,
          status,
          is_featured,
          published_at,
          created_at,
          updated_at
        `)
        .eq("status", "published")
        .order("published_at", {
          ascending: false,
          nullsFirst: false
        })
        .order("created_at", {
          ascending: false
        })
        .limit(CONFIG.pageSize);

      if (error) throw error;

      state.articles = Array.isArray(data) ? data : [];

      renderList();

      log("Publikasi berhasil dimuat:", state.articles.length);

    } catch (error) {
      errorLog("Load publikasi:", error);

      showListMessage(
        "Publikasi belum dapat dimuat",
        error.message ||
          "Periksa koneksi Supabase dan kebijakan akses."
      );

    } finally {
      state.loading = false;
    }
  }

  /* =======================================================
     8. STYLE PANEL ADMIN DAN EDITOR
     ======================================================= */

  function installAdminStyles() {
    if ($("#tarbiyah-news-admin-styles")) return;

    const style = document.createElement("style");
    style.id = "tarbiyah-news-admin-styles";

    style.textContent = `
      .news-admin-tools {
        margin:0 0 18px;
        padding:17px;
        border:1px solid var(--border-color);
        border-radius:17px;
        background:var(--bg-secondary);
      }

      .news-admin-tools h3 {
        margin:0 0 7px;
        color:var(--text-primary);
        font-size:14px;
      }

      .news-admin-tools p {
        color:var(--text-secondary);
        font-size:11px;
        line-height:1.7;
      }

      .news-admin-button {
        display:inline-flex;
        align-items:center;
        justify-content:center;
        min-height:36px;
        border:1px solid var(--border-color);
        border-radius:10px;
        padding:8px 12px;
        background:var(--bg-tertiary);
        color:var(--text-primary);
        font:600 12px/1.3 inherit;
        cursor:pointer;
        transition:.2s;
      }

      .news-admin-button:hover {
        border-color:var(--color-primary,#36b58a);
        transform:translateY(-1px);
      }

      .news-admin-button:disabled {
        opacity:.55;
        cursor:not-allowed;
        transform:none;
      }

      .news-admin-button.primary {
        background:var(--color-primary,#36b58a);
        border-color:var(--color-primary,#36b58a);
        color:#fff;
      }

      .news-admin-button.danger {
        color:#d94b4b;
      }

      .news-admin-form {
        display:grid;
        gap:13px;
        margin-top:15px;
        padding-top:15px;
        border-top:1px solid var(--border-color);
      }

      .news-admin-form label {
        display:grid;
        gap:7px;
        color:var(--text-secondary);
        font-size:11px;
        font-weight:700;
      }

      .news-admin-form input:not([type="checkbox"]),
      .news-admin-form textarea,
      .news-admin-form select {
        width:100%;
        min-width:0;
        min-height:40px;
        padding:10px 12px;
        border:1px solid var(--border-color);
        border-radius:9px;
        background:var(--bg-primary);
        color:var(--text-primary);
        font:inherit;
        font-size:12px;
      }

      .news-admin-form textarea {
        min-height:110px;
        resize:vertical;
      }

      .news-admin-form input:focus,
      .news-admin-form textarea:focus,
      .news-admin-form select:focus {
        outline:2px solid rgba(54,181,138,.2);
        border-color:var(--color-primary,#36b58a);
      }

      .news-admin-row {
        display:grid;
        grid-template-columns:1fr 1fr;
        gap:11px;
      }

      .news-admin-form-actions {
        display:flex;
        flex-wrap:wrap;
        gap:8px;
      }

      .news-admin-detail-actions {
        margin-top:18px;
        padding-top:13px;
        border-top:1px solid var(--border-color);
      }

      .news-detail-cover {
        display:block;
        width:100%;
        max-height:280px;
        object-fit:cover;
        border-radius:14px;
        margin-bottom:15px;
      }

      .news-detail-title {
        margin:12px 0 0;
        color:var(--text-primary);
        font:700 19px/1.45 var(--font-heading,Poppins,sans-serif);
      }

      .news-detail-excerpt {
        margin:13px 0;
        font-weight:600;
        color:var(--text-secondary);
      }

      .news-featured-label {
        display:inline-flex;
        align-items:center;
        gap:4px;
        margin:0 5px 5px 0;
        color:#b78a2c;
        font-size:10px;
        font-weight:800;
      }

      .news-detail-content {
        color:var(--text-primary);
        line-height:1.85;
        overflow-wrap:anywhere;
        white-space:normal;
      }

      .news-detail-content p {
        margin:0 0 14px;
      }

      .news-detail-content h1,
      .news-detail-content h2,
      .news-detail-content h3 {
        margin:1.3em 0 .6em;
        line-height:1.4;
      }

      .news-detail-content blockquote {
        margin:18px 0;
        padding:12px 16px;
        border-left:4px solid var(--color-primary,#267a78);
        border-radius:0 10px 10px 0;
        background:rgba(54,181,138,.08);
      }

      .news-detail-content img {
        display:block;
        max-width:100%;
        height:auto;
        margin:17px auto;
        border-radius:11px;
      }

      .news-detail-content iframe {
        display:block;
        width:100%;
        max-width:100%;
        aspect-ratio:16/9;
        min-height:200px;
        margin:17px auto;
        border:0;
        border-radius:12px;
        background:#000;
      }

      .news-detail-content a {
        color:var(--color-primary,#267a78);
        text-decoration:underline;
        overflow-wrap:anywhere;
      }

      .news-detail-content hr {
        margin:24px 0;
        border:0;
        border-top:1px solid var(--border-color);
      }

      .news-rich-editor {
        overflow:hidden;
        border:1px solid var(--border-color);
        border-radius:12px;
        background:var(--bg-primary);
      }

      .news-editor-toolbar {
        display:flex;
        flex-wrap:wrap;
        gap:6px;
        padding:9px;
        border-bottom:1px solid var(--border-color);
        background:rgba(54,181,138,.07);
      }

      .news-editor-toolbar button {
        min-width:35px;
        min-height:35px;
        padding:7px 10px;
        border:1px solid var(--border-color);
        border-radius:8px;
        background:var(--bg-secondary);
        color:var(--text-primary);
        font-size:11px;
        font-weight:700;
        cursor:pointer;
      }

      .news-editor-toolbar button:hover {
        background:var(--color-primary,#267a78);
        color:#fff;
      }

      .news-rich-content {
        min-height:260px;
        padding:17px;
        outline:none;
        color:var(--text-primary);
        font-size:13px;
        line-height:1.8;
        overflow-wrap:anywhere;
      }

      .news-rich-content:empty::before {
        content:attr(data-placeholder);
        color:var(--text-secondary);
        opacity:.7;
        pointer-events:none;
      }

      .news-rich-content img {
        display:block;
        max-width:100%;
        height:auto;
        margin:15px auto;
        border-radius:10px;
      }

      .news-rich-content iframe {
        display:block;
        width:100%;
        aspect-ratio:16/9;
        min-height:200px;
        margin:15px auto;
        border:0;
        border-radius:10px;
      }

      .news-rich-content blockquote {
        margin:15px 0;
        padding:12px 15px;
        border-left:4px solid var(--color-primary,#267a78);
        background:rgba(54,181,138,.08);
      }

      .news-rich-content a {
        color:var(--color-primary,#267a78);
        text-decoration:underline;
      }

      .news-editor-hint,
      .news-admin-note {
        padding:9px 12px;
        border-top:1px solid var(--border-color);
        color:var(--text-secondary);
        font-size:10px;
        line-height:1.7;
      }

      .news-admin-list {
        display:grid;
        gap:8px;
        margin-top:13px;
      }

      .news-admin-row-item {
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:10px;
        padding:11px;
        border:1px solid var(--border-color);
        border-radius:11px;
        background:var(--bg-primary);
      }

      .news-admin-row-item strong {
        display:block;
        color:var(--text-primary);
        font-size:11px;
        overflow-wrap:anywhere;
      }

      .news-admin-row-item small {
        color:var(--text-secondary);
        font-size:10px;
      }

      .news-admin-note {
        border:1px dashed var(--border-color);
        border-radius:9px;
      }

      .news-item.selected {
        border-color:var(--color-primary,#36b58a);
        box-shadow:0 0 0 2px rgba(54,181,138,.12);
      }

      @media(max-width:520px) {
        .news-admin-row {
          grid-template-columns:1fr;
        }

        .news-rich-content {
          min-height:220px;
          padding:13px;
        }

        .news-editor-toolbar {
          gap:5px;
        }

        .news-editor-toolbar button {
          min-width:32px;
          padding:6px 8px;
        }

        .news-admin-row-item {
          align-items:flex-start;
          flex-direction:column;
        }
      }
    `;

    document.head.appendChild(style);
  }

  /* =======================================================
     9. PANEL ADMIN
     ======================================================= */

  function renderAdminPanel() {
    if (!state.isAdmin || !elements.list) return;

    if ($("[data-news-admin-panel]")) return;

    installAdminStyles();

    const panel = document.createElement("section");

    panel.className = "news-admin-tools";
    panel.dataset.newsAdminPanel = "";

    panel.innerHTML = `
      <h3>Kelola Berita & Pengumuman</h3>

      <p>
        Buat publikasi, perbarui isi berita, dan kelola status
        penerbitan sesuai hak akses akun Anda.
      </p>

      <button
        type="button"
        class="news-admin-button primary"
        data-news-create
      >
        ＋ Buat publikasi baru
      </button>

      <div data-news-admin-form-host></div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:13px">
        <button
          type="button"
          class="news-admin-button"
          data-news-refresh
        >
          ↻ Perbarui daftar
        </button>

        <button
          type="button"
          class="news-admin-button"
          data-news-manage-all
        >
          Kelola semua status
        </button>
      </div>

      <div data-news-admin-all></div>
    `;

    elements.list.parentElement.insertBefore(
      panel,
      elements.list
    );
  }

  /* =======================================================
     10. MEMUAT SEMUA STATUS UNTUK ADMIN
     ======================================================= */

  async function loadAllForAdmin() {
    if (!state.isAdmin) return;

    const host = $("[data-news-admin-all]");

    if (!host) return;

    host.innerHTML = `
      <div class="news-empty">
        Memuat draf, publikasi terbit, dan arsip…
      </div>
    `;

    try {
      const { data, error } = await state.supabase
        .from(CONFIG.table)
        .select(`
          id,
          title,
          slug,
          excerpt,
          content,
          category,
          cover_url,
          status,
          is_featured,
          published_at,
          created_at,
          updated_at
        `)
        .order("updated_at", { ascending: false })
        .limit(CONFIG.adminPageSize);

      if (error) throw error;

      state.adminArticles = data || [];

      if (!state.adminArticles.length) {
        host.innerHTML = `
          <div class="news-empty">
            Belum ada data publikasi.
          </div>
        `;
        return;
      }

      host.innerHTML = `
        <div class="news-admin-list">
          ${state.adminArticles.map(row => `
            <div class="news-admin-row-item">
              <div style="min-width:0">
                <strong>${escapeHTML(row.title)}</strong>
                <small>
                  ${escapeHTML(categoryName(row.category))}
                  · ${escapeHTML(statusName(row.status))}
                  ${row.is_featured ? " · Unggulan" : ""}
                </small>
              </div>

              <button
                type="button"
                class="news-admin-button"
                data-news-admin-edit="${escapeHTML(row.id)}"
              >
                Kelola
              </button>
            </div>
          `).join("")}
        </div>
      `;

    } catch (error) {
      errorLog("Daftar admin:", error);

      host.innerHTML = `
        <div class="news-empty">
          ${escapeHTML(error.message || "Gagal memuat data admin.")}
        </div>
      `;
    }
  }

  /* =======================================================
     11. RICH TEXT EDITOR
     ======================================================= */

  function bindNewsEditor(form) {
    const editor = $("[data-news-rich-content]", form);
    const hidden = $('textarea[name="content"]', form);
    const toolbar = $("[data-news-editor-toolbar]", form);

    if (!editor || !hidden || !toolbar) return;

    let savedRange = null;

    function saveSelection() {
      const selection = window.getSelection();

      if (
        selection &&
        selection.rangeCount &&
        editor.contains(selection.anchorNode)
      ) {
        savedRange = selection.getRangeAt(0).cloneRange();
      }
    }

    function restoreSelection() {
      editor.focus();

      if (!savedRange) return;

      try {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(savedRange);
      } catch (_) {
        savedRange = null;
      }
    }

    function sync() {
      hidden.value = sanitizeNewsHTML(editor.innerHTML);
    }

    function insertNode(node) {
      restoreSelection();

      const selection = window.getSelection();

      if (savedRange) {
        savedRange.deleteContents();
        savedRange.insertNode(node);

        const range = document.createRange();
        range.setStartAfter(node);
        range.collapse(true);

        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
      } else {
        editor.appendChild(node);
      }

      sync();
    }

    editor.innerHTML = sanitizeNewsHTML(editor.innerHTML);
    sync();

    editor.addEventListener("keyup", saveSelection);
    editor.addEventListener("mouseup", saveSelection);

    editor.addEventListener("input", () => {
      saveSelection();
      sync();
    });

    toolbar.addEventListener("mousedown", event => {
      if (event.target.closest("button")) {
        event.preventDefault();
      }
    });

    toolbar.addEventListener("click", event => {
      const button = event.target.closest("[data-news-command]");

      if (!button) return;

      const command = button.dataset.newsCommand;

      saveSelection();
      restoreSelection();

      if (command === "link") {
        const value = window.prompt("Masukkan URL tautan:");

        if (!value) return;

        const url = safeExternalURL(value, true);

        if (!url) {
          notify("URL tautan tidak valid.");
          return;
        }

        document.execCommand("createLink", false, url);

      } else if (command === "image") {
        const value = window.prompt(
          "Masukkan URL gambar HTTPS:"
        );

        if (!value) return;

        const url = safeExternalURL(value);

        if (!url) {
          notify("URL gambar harus menggunakan HTTP atau HTTPS.");
          return;
        }

        const image = document.createElement("img");
        image.src = url;
        image.alt = "Gambar berita";
        image.loading = "lazy";

        insertNode(image);
        return;

      } else if (command === "youtube") {
        const value = window.prompt(
          "Tempel URL video YouTube:"
        );

        if (!value) return;

        const embedURL = getYouTubeEmbedURL(value);

        if (!embedURL) {
          notify("URL video YouTube tidak valid.");
          return;
        }

        const frame = document.createElement("iframe");
        frame.src = embedURL;
        frame.title = "Video YouTube";
        frame.loading = "lazy";
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.allow =
          "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        frame.allowFullscreen = true;
        frame.setAttribute(
          "sandbox",
          "allow-scripts allow-same-origin allow-presentation allow-popups"
        );

        insertNode(frame);
        return;

      } else if (command === "separator") {
        document.execCommand("insertHorizontalRule", false, null);

      } else if (command === "heading") {
        document.execCommand("formatBlock", false, "H2");

      } else if (command === "subheading") {
        document.execCommand("formatBlock", false, "H3");

      } else if (command === "paragraph") {
        document.execCommand("formatBlock", false, "P");

      } else if (command === "quote") {
        document.execCommand("formatBlock", false, "BLOCKQUOTE");

      } else {
        document.execCommand(command, false, null);
      }

      sync();
      saveSelection();
    });

    editor.addEventListener("paste", () => {
      window.setTimeout(() => {
        editor.innerHTML = sanitizeNewsHTML(editor.innerHTML);
        sync();
      }, 0);
    });

    form.addEventListener("submit", sync);
  }

  /* =======================================================
     12. FORM EDITOR PUBLIKASI
     ======================================================= */

  function openEditor(id = null, existingData = null) {
    if (!state.isAdmin) return;

    const host = $("[data-news-admin-form-host]");

    if (!host) return;

    const article =
      existingData ||
      state.adminArticles.find(item => item.id === id) ||
      state.articles.find(item => item.id === id) ||
      null;

    const form = document.createElement("form");

    form.className = "news-admin-form";
    form.dataset.newsEditor = "";
    form.dataset.editId = article?.id || "";
    form.dataset.originalSlug = article?.slug || "";
    form.dataset.originalPublishedAt = article?.published_at || "";

    form.innerHTML = `
      <label>
        Judul publikasi
        <input
          name="title"
          type="text"
          maxlength="180"
          required
          value="${escapeHTML(article?.title || "")}"
          placeholder="Masukkan judul berita"
        >
      </label>

      <label>
        Ringkasan
        <textarea
          name="excerpt"
          maxlength="500"
          rows="2"
          placeholder="Ringkasan singkat publikasi"
        >${escapeHTML(article?.excerpt || "")}</textarea>
      </label>

      <label>
        Isi berita / pengumuman

        <div class="news-rich-editor">
          <div class="news-editor-toolbar" data-news-editor-toolbar>
            <button type="button" data-news-command="bold" title="Tebal"><strong>B</strong></button>
            <button type="button" data-news-command="italic" title="Miring"><em>I</em></button>
            <button type="button" data-news-command="underline" title="Garis bawah"><u>U</u></button>
            <button type="button" data-news-command="heading" title="Judul bagian">H2</button>
            <button type="button" data-news-command="subheading" title="Subjudul">H3</button>
            <button type="button" data-news-command="paragraph" title="Paragraf">P</button>
            <button type="button" data-news-command="insertUnorderedList" title="Bullet list">• List</button>
            <button type="button" data-news-command="insertOrderedList" title="Numbered list">1. List</button>
            <button type="button" data-news-command="quote" title="Kutipan">❝</button>
            <button type="button" data-news-command="link" title="Tambah tautan">🔗</button>
            <button type="button" data-news-command="image" title="Tambah gambar URL">🖼️</button>
            <button type="button" data-news-command="youtube" title="Sematkan YouTube">▶ Video</button>
            <button type="button" data-news-command="separator" title="Pemisah">—</button>
          </div>

          <div
            class="news-rich-content"
            data-news-rich-content
            contenteditable="true"
            role="textbox"
            aria-multiline="true"
            data-placeholder="Mulai menulis berita atau pengumuman..."
          >${sanitizeNewsHTML(article?.content || "")}</div>

          <textarea name="content" hidden required></textarea>

          <div class="news-editor-hint">
            Gunakan toolbar untuk memformat artikel, memasukkan tautan,
            gambar melalui URL, dan video YouTube.
          </div>
        </div>
      </label>

      <div class="news-admin-row">
        <label>
          Kategori
          <select name="category">
            ${CONFIG.categories.map(category => `
              <option
                value="${escapeHTML(category)}"
                ${
                  normalize(article?.category || "Berita") === normalize(category)
                    ? "selected"
                    : ""
                }
              >
                ${escapeHTML(category)}
              </option>
            `).join("")}
          </select>
        </label>

        <label>
          Status publikasi
          <select name="status">
            ${CONFIG.statuses.map(status => `
              <option
                value="${status}"
                ${(article?.status || "draft") === status ? "selected" : ""}
              >
                ${escapeHTML(statusName(status))}
              </option>
            `).join("")}
          </select>
        </label>
      </div>

      <label>
        URL gambar sampul
        <input
          name="cover_url"
          type="url"
          value="${escapeHTML(article?.cover_url || "")}"
          placeholder="https://alamat-gambar..."
        >
      </label>

      <label style="display:flex;align-items:center;gap:8px">
        <input
          name="is_featured"
          type="checkbox"
          style="width:auto;min-height:0"
          ${article?.is_featured ? "checked" : ""}
        >
        Jadikan publikasi unggulan
      </label>

      <div class="news-admin-form-actions">
        <button type="submit" class="news-admin-button primary">
          ${article ? "Simpan perubahan" : "Simpan publikasi"}
        </button>

        <button
          type="button"
          class="news-admin-button"
          data-news-cancel
        >
          Batal
        </button>

        ${
          article && article.status !== "archived"
            ? `
              <button
                type="button"
                class="news-admin-button"
                data-news-archive="${escapeHTML(article.id)}"
              >
                Arsipkan
              </button>
            `
            : ""
        }

        ${
          article && article.status === "archived"
            ? `
              <button
                type="button"
                class="news-admin-button"
                data-news-publish="${escapeHTML(article.id)}"
              >
                Terbitkan kembali
              </button>
            `
            : ""
        }

        ${
          article && state.isSuperAdmin
            ? `
              <button
                type="button"
                class="news-admin-button danger"
                data-news-delete="${escapeHTML(article.id)}"
              >
                Hapus permanen
              </button>
            `
            : ""
        }
      </div>

      <div class="news-admin-note">
        Gambar dalam artikel dapat dimasukkan melalui URL HTTPS.
        Upload langsung dari galeri perangkat belum diaktifkan karena
        bucket dan policy Storage khusus berita belum diverifikasi.
      </div>
    `;

    host.replaceChildren(form);

    bindNewsEditor(form);

    $('[name="title"]', form)?.focus();

    form.scrollIntoView({
      behavior: "smooth",
      block: "nearest"
    });
  }

  /* =======================================================
     13. BUKA EDITOR DRAF / ARSIP / TERBIT
     ======================================================= */

  async function openAdminEditor(id) {
    if (!state.isAdmin) return;

    try {
      const cached = state.adminArticles.find(
        item => item.id === id
      );

      if (cached) {
        openEditor(id, cached);
        return;
      }

      const { data, error } = await state.supabase
        .from(CONFIG.table)
        .select("*")
        .eq("id", id)
        .single();

      if (error) throw error;

      openEditor(id, data);

    } catch (error) {
      errorLog("Buka editor:", error);
      notify(error.message || "Data publikasi tidak dapat dibuka.");
    }
  }

  /* =======================================================
     14. SIMPAN PUBLIKASI
     ======================================================= */

  async function saveEditor(form) {
    if (!state.isAdmin || state.saving) return;

    if (!state.user?.id) {
      notify("Sesi pengguna tidak ditemukan. Silakan login kembali.");
      return;
    }

    const formData = new FormData(form);

    const title = clean(formData.get("title"));
    const content = sanitizeNewsHTML(formData.get("content"));

    const category = categoryName(
      formData.get("category")
    );

    const status = CONFIG.statuses.includes(
      formData.get("status")
    )
      ? formData.get("status")
      : "draft";

    const excerpt = clean(formData.get("excerpt"));
    const coverURL = clean(formData.get("cover_url"));

    if (!title || !plainTextFromHTML(content)) {
      notify("Judul dan isi publikasi wajib diisi.");
      return;
    }

    if (coverURL && !safeExternalURL(coverURL)) {
      notify("URL gambar sampul harus menggunakan HTTP atau HTTPS.");
      return;
    }

    const existingId = form.dataset.editId || null;
    const originalPublishedAt =
      form.dataset.originalPublishedAt || null;

    state.saving = true;

    const submit = $('button[type="submit"]', form);

    if (submit) {
      submit.disabled = true;
      submit.textContent = "Menyimpan...";
    }

    try {
      const slug = await createUniqueSlug(title, existingId);
      const now = new Date().toISOString();

      let publishedAt = originalPublishedAt;

      if (status === "published" && !publishedAt) {
        publishedAt = now;
      }

      const payload = {
        title,
        slug,
        excerpt: excerpt || null,
        content,
        category,
        cover_url: coverURL || null,
        status,
        is_featured: formData.get("is_featured") === "on",
        published_at: publishedAt,
        updated_by: state.user.id
      };

      let result;

      if (existingId) {
        result = await state.supabase
          .from(CONFIG.table)
          .update(payload)
          .eq("id", existingId);
      } else {
        payload.created_by = state.user.id;

        result = await state.supabase
          .from(CONFIG.table)
          .insert(payload);
      }

      if (result.error) throw result.error;

      notify(
        existingId
          ? "Perubahan publikasi berhasil disimpan."
          : "Publikasi berhasil dibuat."
      );

      $("[data-news-admin-form-host]")?.replaceChildren();

      await Promise.all([
        loadNews(),
        loadAllForAdmin()
      ]);

    } catch (error) {
      errorLog("Simpan publikasi:", error);

      notify(
        error.message ||
        "Publikasi gagal disimpan."
      );

    } finally {
      state.saving = false;

      if (submit) {
        submit.disabled = false;
        submit.textContent = existingId
          ? "Simpan perubahan"
          : "Simpan publikasi";
      }
    }
  }

  /* =======================================================
     15. PERUBAHAN STATUS PUBLIKASI
     ======================================================= */

  async function updateStatus(id, status) {
    if (!state.isAdmin || state.saving) return;

    if (!CONFIG.statuses.includes(status)) return;

    state.saving = true;

    try {
      const cached =
        state.adminArticles.find(item => item.id === id) ||
        state.articles.find(item => item.id === id);

      const payload = {
        status,
        updated_by: state.user.id
      };

      // Jangan menghapus tanggal terbit ketika mengarsipkan.
      if (status === "published" && !cached?.published_at) {
        payload.published_at = new Date().toISOString();
      }

      const { error } = await state.supabase
        .from(CONFIG.table)
        .update(payload)
        .eq("id", id);

      if (error) throw error;

      notify(
        `Status publikasi berhasil diubah menjadi ${statusName(status)}.`
      );

      $("[data-news-admin-form-host]")?.replaceChildren();

      await Promise.all([
        loadNews(),
        loadAllForAdmin()
      ]);

    } catch (error) {
      errorLog("Ubah status:", error);

      notify(
        error.message ||
        "Status publikasi gagal diperbarui."
      );

    } finally {
      state.saving = false;
    }
  }

  /* =======================================================
     16. HAPUS PUBLIKASI — SUPER ADMIN SAJA
     ======================================================= */

  async function deleteArticle(id) {
    if (!state.isSuperAdmin || state.saving) {
      notify("Hanya Super Admin yang dapat menghapus publikasi.");
      return;
    }

    const confirmed = window.confirm(
      "Hapus publikasi ini secara permanen? Tindakan ini tidak dapat dibatalkan."
    );

    if (!confirmed) return;

    state.saving = true;

    try {
      const { error } = await state.supabase
        .from(CONFIG.table)
        .delete()
        .eq("id", id);

      if (error) throw error;

      if (state.selectedId === id) {
        state.selectedId = null;
        showDetailPlaceholder();
      }

      notify("Publikasi berhasil dihapus.");

      $("[data-news-admin-form-host]")?.replaceChildren();

      await Promise.all([
        loadNews(),
        loadAllForAdmin()
      ]);

    } catch (error) {
      errorLog("Hapus publikasi:", error);

      notify(
        error.message ||
        "Penghapusan gagal. Periksa hak akses Super Admin."
      );

    } finally {
      state.saving = false;
    }
  }

  /* =======================================================
     17. EVENT LISTENERS
     ======================================================= */

  function bindEvents() {
    if (state.initialized) return;

    state.initialized = true;

    elements.form?.addEventListener("submit", event => {
      event.preventDefault();
    });

    elements.search?.addEventListener("input", renderList);

    elements.category?.addEventListener("change", () => {
      synchronizeCategory(elements.category.value);
      renderList();
    });

    elements.chips.forEach(button => {
      button.addEventListener("click", () => {
        synchronizeCategory(button.dataset.newsChip || "");
        renderList();
      });
    });

    document.addEventListener(
      "tarbiyah:news-filter-change",
      event => {
        const category = event.detail?.category;

        if (category !== undefined) {
          synchronizeCategory(category);
        }

        if (event.detail?.query !== undefined &&
            elements.search &&
            elements.search.value !== event.detail.query) {
          elements.search.value = event.detail.query;
        }

        renderList();
      }
    );

    document.addEventListener("click", event => {
      const target = event.target;

      if (!(target instanceof Element)) return;

      const openButton = target.closest("[data-news-open]");

      if (openButton) {
        renderDetail(openButton.dataset.newsOpen);
        return;
      }

      const editButton = target.closest("[data-news-edit]");

      if (editButton) {
        openAdminEditor(editButton.dataset.newsEdit);
        return;
      }

      const adminEditButton =
        target.closest("[data-news-admin-edit]");

      if (adminEditButton) {
        openAdminEditor(adminEditButton.dataset.newsAdminEdit);
        return;
      }

      if (target.closest("[data-news-create]")) {
        openEditor();
        return;
      }

      if (target.closest("[data-news-refresh]")) {
        loadNews();
        loadAllForAdmin();
        return;
      }

      if (target.closest("[data-news-manage-all]")) {
        loadAllForAdmin();
        return;
      }

      if (target.closest("[data-news-cancel]")) {
        $("[data-news-admin-form-host]")?.replaceChildren();
        return;
      }

      const archiveButton =
        target.closest("[data-news-archive]");

      if (archiveButton) {
        updateStatus(
          archiveButton.dataset.newsArchive,
          "archived"
        );
        return;
      }

      const publishButton =
        target.closest("[data-news-publish]");

      if (publishButton) {
        updateStatus(
          publishButton.dataset.newsPublish,
          "published"
        );
        return;
      }

      const deleteButton =
        target.closest("[data-news-delete]");

      if (deleteButton) {
        deleteArticle(deleteButton.dataset.newsDelete);
      }
    });

    document.addEventListener("submit", event => {
      const target = event.target;

      if (!(target instanceof HTMLFormElement)) return;

      if (!target.matches("[data-news-editor]")) return;

      event.preventDefault();
      saveEditor(target);
    });
  }

  /* =======================================================
     18. INISIALISASI MODUL
     ======================================================= */

  async function init() {
    const year = $("[data-current-year]");

    if (year) {
      year.textContent = String(new Date().getFullYear());
    }

    state.supabase =
      window.tarbiyahSupabase ||
      window.supabaseClient ||
      null;

    if (!state.supabase) {
      showListMessage(
        "Koneksi belum tersedia",
        "Objek window.tarbiyahSupabase tidak ditemukan. Periksa js/supabase-client.js."
      );

      errorLog("Supabase client tidak ditemukan.");
      return;
    }

    bindEvents();

    try {
      await checkAccess();
    } catch (error) {
      errorLog("Pemeriksaan akses:", error);

      showListMessage(
        "Pemeriksaan akun gagal",
        error.message ||
          "Tidak dapat memeriksa sesi dan hak akses akun."
      );

      return;
    }

    if (state.isAdmin) {
      renderAdminPanel();
    }

    await loadNews();

    window.TARBIYAH_NEWS = {
      version: "2.0.0",

      reload: loadNews,

      reloadAdmin: loadAllForAdmin,

      getItems() {
        return [...state.articles];
      },

      getSelectedId() {
        return state.selectedId;
      },

      getRole() {
        return {
          roles: [...state.roleNames],
          isAdmin: state.isAdmin,
          isSuperAdmin: state.isSuperAdmin
        };
      }
    };

    log("Modul siap.", {
      user: state.user?.id || null,
      roles: state.roleNames,
      isAdmin: state.isAdmin,
      isSuperAdmin: state.isSuperAdmin
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      init,
      { once: true }
    );
  } else {
    init();
  }

})();

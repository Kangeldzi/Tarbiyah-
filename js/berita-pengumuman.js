
/* =========================================================
   TARBIYAH — BERITA & PENGUMUMAN
   File: js/berita-pengumuman.js
   Backend: Supabase
   Table: public.news_articles

   Hak akses:
   - Admin       : membuat, membaca, mengedit, menerbitkan,
                   dan mengarsipkan publikasi.
   - Super Admin : seluruh hak Admin + menghapus publikasi.
   - Mentor      : tidak mendapatkan akses pengelolaan berita.
   - Anggota     : membaca publikasi yang telah diterbitkan.

   Storage upload belum diaktifkan sampai bucket dan policy
   Storage TARBIYAH diverifikasi.
   ========================================================= */

(() => {
  "use strict";

  /* =======================================================
     KONFIGURASI
     ======================================================= */

  const CONFIG = {
    table: "news_articles",
    categories: ["Pengumuman", "Kegiatan", "Berita", "Informasi"],
    statuses: ["draft", "published", "archived"],
    pageSize: 100
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    [...root.querySelectorAll(selector)];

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

  const state = {
    supabase: null,
    user: null,
    roleNames: [],
    isAdmin: false,
    isSuperAdmin: false,
    articles: [],
    selectedId: null,
    loading: false,
    saving: false,
    initialized: false
  };

  /* =======================================================
     UTILITAS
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
    const names = {
      draft: "Draf",
      published: "Terbit",
      archived: "Arsip"
    };

    return names[value] || value;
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

    if (!elements.toast) return;

    elements.toast.textContent = String(message || "");
    elements.toast.classList.add("show");

    clearTimeout(window.__tarbiyahNewsToastTimer);

    window.__tarbiyahNewsToastTimer = setTimeout(() => {
      elements.toast.classList.remove("show");
    }, 2600);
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

  function uniqueSlug(title, currentId = null) {
    const base = makeSlug(title);

    const duplicate = state.articles.some(article =>
      article.id !== currentId &&
      normalize(article.slug) === normalize(base)
    );

    return duplicate
      ? `${base}-${Date.now().toString(36)}`
      : base;
  }

  /* =======================================================
     FILTER DAN PENCARIAN
     ======================================================= */

  function getFilteredArticles() {
    const query = normalize(elements.search?.value);
    const category = normalize(elements.category?.value);

    return state.articles.filter(article => {
      const categoryMatch =
        !category ||
        normalize(article.category) === category;

      const searchable = normalize([
        article.title,
        article.excerpt,
        article.content,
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
      const active =
        normalize(button.dataset.newsChip) === selected;

      button.classList.toggle("active", active);
      button.setAttribute(
        "aria-pressed",
        active ? "true" : "false"
      );
    });
  }

  /* =======================================================
     RENDER DAFTAR PUBLIKASI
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
      return;
    }

    elements.list.innerHTML = articles.map(article => {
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

      return `
        <article
          class="news-item"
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

              <time>
                ${escapeHTML(
                  formatDate(article.published_at || article.created_at)
                )}
              </time>
            </div>

            <h4>${escapeHTML(article.title)}</h4>

            <p>
              ${escapeHTML(
                article.excerpt || article.content || ""
              )}
            </p>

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

    const selectedStillExists = articles.some(
      article => article.id === state.selectedId
    );

    if (selectedStillExists) {
      renderDetail(state.selectedId);
    } else {
      renderDetail(articles[0].id);
    }
  }

  /* =======================================================
     RENDER DETAIL PUBLIKASI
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
          src="${escapeHTML(article.cover_url)}"
          alt="${escapeHTML(article.title)}"
          loading="lazy"
          style="
            display:block;
            width:100%;
            max-height:230px;
            object-fit:cover;
            border-radius:13px;
            margin-bottom:14px;
          "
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

    elements.detail.innerHTML = `
      ${cover}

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

      <div class="news-detail-content">${escapeHTML(
        article.content || "Konten belum tersedia."
      )}</div>

      ${adminActions}
    `;
  }

  /* =======================================================
     PEMERIKSAAN ROLE
     ======================================================= */

  async function checkAccess() {
    const { data, error } =
      await state.supabase.auth.getUser();

    if (error) {
      console.warn("[TARBIYAH NEWS] Auth:", error.message);
      return;
    }

    if (!data?.user) return;

    state.user = data.user;

    const { data: roleRows, error: roleError } =
      await state.supabase
        .from("user_roles")
        .select("roles(name)")
        .eq("user_id", state.user.id);

    if (roleError) {
      console.warn(
        "[TARBIYAH NEWS] Pemeriksaan role gagal:",
        roleError.message
      );

      return;
    }

    const roleNames = [];

    (roleRows || []).forEach(row => {
      const relation = row.roles;

      if (Array.isArray(relation)) {
        relation.forEach(role => {
          if (role?.name) roleNames.push(normalize(role.name));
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
  }

  /* =======================================================
     MEMUAT PUBLIKASI DARI SUPABASE
     ======================================================= */

  async function loadNews() {
    if (!state.supabase || state.loading) return;

    state.loading = true;

    showListMessage(
      "Memuat publikasi…",
      "Mohon tunggu sebentar."
    );

    try {
      let query = state.supabase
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

      const { data, error } = await query;

      if (error) throw error;

      state.articles = Array.isArray(data) ? data : [];

      renderList();

      console.info(
        "[TARBIYAH NEWS] Publikasi dimuat:",
        state.articles.length
      );

    } catch (error) {
      console.error(
        "[TARBIYAH NEWS] Load error:",
        error
      );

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
     PANEL ADMIN
     ======================================================= */

  function installAdminStyles() {
    if ($("#tarbiyah-news-admin-styles")) return;

    const style = document.createElement("style");

    style.id = "tarbiyah-news-admin-styles";

    style.textContent = `
      .news-admin-tools {
        margin-bottom:18px;
        padding:16px;
        border:1px solid var(--border-color);
        border-radius:16px;
        background:var(--bg-secondary);
      }

      .news-admin-tools h3 {
        margin:0 0 8px;
        color:var(--text-primary);
        font-size:14px;
      }

      .news-admin-tools p {
        color:var(--text-secondary);
        font-size:11px;
        line-height:1.6;
      }

      .news-admin-button {
        display:inline-flex;
        align-items:center;
        justify-content:center;
        border:1px solid var(--border-color);
        border-radius:10px;
        padding:9px 12px;
        background:var(--bg-tertiary);
        color:var(--text-primary);
        font:600 12px inherit;
        cursor:pointer;
      }

      .news-admin-button:disabled {
        opacity:.55;
        cursor:not-allowed;
      }

      .news-admin-button.primary {
        background:var(--color-primary,#36b58a);
        border-color:var(--color-primary,#36b58a);
        color:#fff;
      }

      .news-admin-form {
        display:grid;
        gap:11px;
        margin-top:14px;
      }

      .news-admin-form label {
        display:grid;
        gap:6px;
        color:var(--text-secondary);
        font-size:11px;
        font-weight:700;
      }

      .news-admin-form input,
      .news-admin-form textarea,
      .news-admin-form select {
        width:100%;
        min-width:0;
        padding:10px 11px;
        border:1px solid var(--border-color);
        border-radius:9px;
        background:var(--bg-primary);
        color:var(--text-primary);
        font:inherit;
        font-size:12px;
      }

      .news-admin-form textarea {
        min-height:130px;
        resize:vertical;
      }

      .news-admin-form .news-admin-row {
        display:grid;
        grid-template-columns:1fr 1fr;
        gap:10px;
      }

      .news-admin-form-actions {
        display:flex;
        flex-wrap:wrap;
        gap:8px;
      }

      .news-admin-detail-actions {
        margin-top:18px;
        padding-top:12px;
        border-top:1px solid var(--border-color);
      }

      .news-detail-title {
        margin:12px 0 0;
        font:700 17px/1.45 var(--font-heading,Poppins,sans-serif);
      }

      .news-detail-excerpt {
        font-weight:600;
      }

      .news-admin-note {
        color:var(--text-secondary);
        font-size:10px;
        line-height:1.7;
      }

      @media(max-width:520px) {
        .news-admin-form .news-admin-row {
          grid-template-columns:1fr;
        }
      }
    `;

    document.head.appendChild(style);
  }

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
        Panel pengelolaan publikasi TARBIYAH.
        Hak akses mengikuti role akun Anda.
      </p>

      <button
        type="button"
        class="news-admin-button primary"
        data-news-create
      >
        ＋ Buat publikasi baru
      </button>

      <div data-news-admin-form-host></div>

      <div style="margin-top:12px">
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
     DAFTAR SEMUA STATUS UNTUK ADMIN
     ======================================================= */

  async function loadAllForAdmin() {
    if (!state.isAdmin) return;

    const host = $("[data-news-admin-all]");

    if (!host) return;

    host.innerHTML = `
      <div class="news-empty">
        Memuat daftar draf, terbit, dan arsip…
      </div>
    `;

    try {
      const { data, error } = await state.supabase
        .from(CONFIG.table)
        .select(`
          id,
          title,
          category,
          status,
          published_at,
          created_at
        `)
        .order("updated_at", { ascending: false })
        .limit(200);

      if (error) throw error;

      const rows = data || [];

      if (!rows.length) {
        host.innerHTML = `
          <div class="news-empty">
            Belum ada data publikasi.
          </div>
        `;
        return;
      }

      host.innerHTML = `
        <div style="display:grid;gap:8px;margin-top:12px">
          ${rows.map(row => `
            <div style="
              display:flex;
              align-items:center;
              justify-content:space-between;
              gap:10px;
              padding:10px;
              border:1px solid var(--border-color);
              border-radius:10px;
              background:var(--bg-primary)
            ">
              <div style="min-width:0">
                <strong style="
                  display:block;
                  color:var(--text-primary);
                  font-size:11px;
                  overflow-wrap:anywhere
                ">
                  ${escapeHTML(row.title)}
                </strong>

                <small style="
                  color:var(--text-secondary);
                  font-size:10px
                ">
                  ${escapeHTML(categoryName(row.category))}
                  ·
                  ${escapeHTML(statusName(row.status))}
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
      console.error(
        "[TARBIYAH NEWS] Admin list:",
        error
      );

      host.innerHTML = `
        <div class="news-empty">
          ${escapeHTML(error.message || "Gagal memuat data admin.")}
        </div>
      `;
    }
  }

  
/* =========================================================
   RICH TEXT EDITOR — BERITA & PENGUMUMAN
   Tidak menggunakan bucket Pembelajaran.
   ========================================================= */

const NEWS_ALLOWED_TAGS = new Set([
  "P", "BR", "H1", "H2", "H3",
  "STRONG", "B", "EM", "I", "U",
  "UL", "OL", "LI", "BLOCKQUOTE",
  "A", "IMG", "IFRAME", "HR", "DIV"
]);

function getNewsYouTubeEmbed(value) {
  try {
    const url = new URL(String(value || "").trim());
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    let id = null;

    if (host === "youtu.be") {
      id = url.pathname.split("/").filter(Boolean)[0] || null;
    }

    if (["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)) {
      if (url.pathname === "/watch") {
        id = url.searchParams.get("v");
      } else if (/^\/(embed|shorts|live)\//.test(url.pathname)) {
        id = url.pathname.split("/")[2];
      }
    }

    if (!/^[A-Za-z0-9_-]{11}$/.test(id || "")) return null;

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

      if (node.tagName === "IFRAME") {
        const safeURL = getNewsYouTubeEmbed(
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
        frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        frame.allowFullscreen = true;
        frame.setAttribute(
          "sandbox",
          "allow-scripts allow-same-origin allow-presentation allow-popups"
        );

        node.replaceWith(frame);
        return;
      }

      if (!NEWS_ALLOWED_TAGS.has(node.tagName)) {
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
          (node.tagName === "A" && ["href", "title"].includes(name)) ||
          (node.tagName === "IMG" && ["src", "alt", "title"].includes(name));

        if (!allowed) node.removeAttribute(attr.name);
      });

      if (node.tagName === "A") {
        const href = node.getAttribute("href") || "";

        try {
          const url = new URL(href, window.location.origin);

          if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
            node.removeAttribute("href");
          } else {
            node.setAttribute("target", "_blank");
            node.setAttribute("rel", "noopener noreferrer");
          }
        } catch (_) {
          node.removeAttribute("href");
        }
      }

      if (node.tagName === "IMG") {
        const src = node.getAttribute("src") || "";

        try {
          const url = new URL(src, window.location.origin);

          if (!["http:", "https:"].includes(url.protocol)) {
            node.remove();
            return;
          }

          node.setAttribute("loading", "lazy");
          node.setAttribute("referrerpolicy", "no-referrer");
        } catch (_) {
          node.remove();
          return;
        }
      }

      cleanNode(node);
    });
  }

  cleanNode(doc.body);
  return doc.body.innerHTML;
}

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

      try {
        const url = new URL(value);

        if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
          throw new Error("URL tidak diizinkan.");
        }

        document.execCommand("createLink", false, url.href);
      } catch (error) {
        notify(error.message || "URL tidak valid.");
        return;
      }
    } else if (command === "image") {
      const value = window.prompt(
        "Masukkan URL gambar (https://...):"
      );

      if (!value) return;

      try {
        const url = new URL(value);

        if (!["http:", "https:"].includes(url.protocol)) {
          throw new Error("URL gambar harus menggunakan HTTP atau HTTPS.");
        }

        const image = document.createElement("img");
        image.src = url.href;
        image.alt = "Gambar berita";
        image.loading = "lazy";

        insertNewsNode(image);
      } catch (error) {
        notify(error.message || "URL gambar tidak valid.");
        return;
      }
    } else if (command === "youtube") {
      const value = window.prompt(
        "Tempel URL video YouTube:"
      );

      if (!value) return;

      const embedURL = getNewsYouTubeEmbed(value);

      if (!embedURL) {
        notify("URL video YouTube tidak valid.");
        return;
      }

      const frame = document.createElement("iframe");
      frame.src = embedURL;
      frame.title = "Video YouTube";
      frame.loading = "lazy";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      frame.allowFullscreen = true;
      frame.setAttribute(
        "sandbox",
        "allow-scripts allow-same-origin allow-presentation allow-popups"
      );

      insertNewsNode(frame);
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

  function insertNewsNode(node) {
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

  editor.addEventListener("paste", () => {
    setTimeout(() => {
      editor.innerHTML = sanitizeNewsHTML(editor.innerHTML);
      sync();
    }, 0);
  });

  form.addEventListener("submit", sync);
}


/* =========================================================
   FORM EDITOR BERITA
   ========================================================= */

function openEditor(id = null, existingData = null) {
  if (!state.isAdmin) return;

  const host = $("[data-news-admin-form-host]");
  if (!host) return;

  const article =
    existingData ||
    state.articles.find(item => item.id === id) ||
    null;

  const form = document.createElement("form");

  form.className = "news-admin-form";
  form.dataset.newsEditor = "";
  form.dataset.editId = article?.id || "";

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
      <input
        name="excerpt"
        type="text"
        maxlength="500"
        value="${escapeHTML(article?.excerpt || "")}"
        placeholder="Ringkasan singkat publikasi"
      >
    </label>

    <label>
      Isi berita / pengumuman
      <div class="news-rich-editor">
        <div class="news-editor-toolbar" data-news-editor-toolbar>
          <button type="button" data-news-command="bold"><strong>B</strong></button>
          <button type="button" data-news-command="italic"><em>I</em></button>
          <button type="button" data-news-command="underline"><u>U</u></button>
          <button type="button" data-news-command="heading">H2</button>
          <button type="button" data-news-command="subheading">H3</button>
          <button type="button" data-news-command="paragraph">P</button>
          <button type="button" data-news-command="insertUnorderedList">• List</button>
          <button type="button" data-news-command="insertOrderedList">1. List</button>
          <button type="button" data-news-command="quote">❝</button>
          <button type="button" data-news-command="link">🔗</button>
          <button type="button" data-news-command="image">🖼️</button>
          <button type="button" data-news-command="youtube">▶ Video</button>
          <button type="button" data-news-command="separator">—</button>
        </div>

        <div
          class="news-rich-content"
          data-news-rich-content
          contenteditable="true"
          role="textbox"
          aria-multiline="true"
          data-placeholder="Mulai menulis berita atau pengumuman..."
        >${article?.content || ""}</div>

        <textarea name="content" hidden required></textarea>

        <div class="news-editor-hint">
          Gunakan toolbar untuk memformat artikel, memasukkan tautan,
          gambar dari URL, atau video YouTube.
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
              ${normalize(article?.category || "Berita") === normalize(category) ? "selected" : ""}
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
        style="width:auto"
        ${article?.is_featured ? "checked" : ""}
      >
      Jadikan publikasi unggulan
    </label>

    <div class="news-admin-form-actions">
      <button type="submit" class="news-admin-button primary">
        ${article ? "Simpan perubahan" : "Simpan publikasi"}
      </button>

      <button type="button" class="news-admin-button" data-news-cancel>
        Batal
      </button>

      ${
        article ? `
          <button
            type="button"
            class="news-admin-button"
            data-news-archive="${escapeHTML(article.id)}"
          >Arsipkan</button>
        ` : ""
      }

      ${
        article && state.isSuperAdmin ? `
          <button
            type="button"
            class="news-admin-button"
            data-news-delete="${escapeHTML(article.id)}"
          >Hapus permanen</button>
        ` : ""
      }
    </div>

    <div class="news-admin-note">
      Upload gambar langsung dari galeri belum diaktifkan.
      Bucket dan policy Storage berita harus disiapkan terlebih dahulu.
    </div>
  `;

  host.replaceChildren(form);
  bindNewsEditor(form);

  form.querySelector('[name="title"]')?.focus();

  form.scrollIntoView({
    behavior:"smooth",
    block:"nearest"
  });
}


  /* =======================================================
     SIMPAN PUBLIKASI
     ======================================================= */

  async function saveEditor(form) {
    if (!state.isAdmin || state.saving) return;

    if (!state.user?.id) {
      notify("Sesi pengguna tidak ditemukan. Silakan login kembali.");
      return;
    }

    const formData = new FormData(form);

    const title = clean(formData.get("title"));
    const content = clean(formData.get("content"));

    const category = categoryName(
      formData.get("category")
    );

    const status = CONFIG.statuses.includes(
      formData.get("status")
    )
      ? formData.get("status")
      : "draft";

    if (!title || !content) {
      notify("Judul dan isi publikasi wajib diisi.");
      return;
    }

    const existingId = form.dataset.editId || null;

    // Data edit tidak boleh bergantung pada daftar publikasi
   // karena draf dan arsip tidak ada di state.articles.
    const existing = null;

    const now = new Date().toISOString();

    const payload = {
      title,
      slug: uniqueSlug(title, existingId),
      excerpt: clean(formData.get("excerpt")) || null,
      content: sanitizeNewsHTML(formData.get("content")),
      category,
      cover_url: clean(formData.get("cover_url")) || null,
      status,
      is_featured: formData.get("is_featured") === "on",
      published_at:
    status === "published"
    ? (existing?.published_at || now)
    : null,
      updated_by: state.user.id
    };

    state.saving = true;

    const submit = $('button[type="submit"]', form);

    if (submit) {
      submit.disabled = true;
      submit.textContent = "Menyimpan...";
    }

    try {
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

      await loadNews();

      await loadAllForAdmin();

    } catch (error) {
      console.error(
        "[TARBIYAH NEWS] Save error:",
        error
      );

      notify(
        error.message ||
        "Publikasi gagal disimpan."
      );

    } finally {
      state.saving = false;

      if (submit) {
        submit.disabled = false;
      }
    }
  }

  /* =======================================================
     PERUBAHAN STATUS
     ======================================================= */

  async function updateStatus(id, status) {
    if (!state.isAdmin || state.saving) return;

    if (!CONFIG.statuses.includes(status)) return;

    state.saving = true;

    try {
      const { error } = await state.supabase
        .from(CONFIG.table)
        .update({
          status,
          updated_by: state.user.id,
          published_at:
            status === "published"
              ? new Date().toISOString()
              : null
        })
        .eq("id", id);

      if (error) throw error;

      notify(
        `Status publikasi berhasil diubah menjadi ${statusName(status)}.`
      );

      $("[data-news-admin-form-host]")?.replaceChildren();

      await loadNews();
      await loadAllForAdmin();

    } catch (error) {
      console.error(
        "[TARBIYAH NEWS] Status error:",
        error
      );

      notify(
        error.message ||
        "Status publikasi gagal diperbarui."
      );

    } finally {
      state.saving = false;
    }
  }

  /* =======================================================
     HAPUS PUBLIKASI
     Khusus Super Admin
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

      await loadNews();
      await loadAllForAdmin();

    } catch (error) {
      console.error(
        "[TARBIYAH NEWS] Delete error:",
        error
      );

      notify(
        error.message ||
        "Penghapusan gagal. Periksa hak akses Super Admin."
      );

    } finally {
      state.saving = false;
    }
  }

  /* =======================================================
     EVENT LISTENERS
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

    document.addEventListener("tarbiyah:news-filter-change", event => {
      const category = event.detail?.category;

      if (category !== undefined) {
        synchronizeCategory(category);
      }

      renderList();
    });

    document.addEventListener("click", event => {
      const openButton = event.target.closest("[data-news-open]");

      if (openButton) {
        renderDetail(openButton.dataset.newsOpen);
        return;
      }

      const editButton = event.target.closest("[data-news-edit]");

      if (editButton) {
        openEditor(editButton.dataset.newsEdit);
        return;
      }

      const adminEditButton =
        event.target.closest("[data-news-admin-edit]");

      if (adminEditButton) {
        openAdminEditor(adminEditButton.dataset.newsAdminEdit);
        return;
      }

      if (event.target.closest("[data-news-create]")) {
        openEditor();
        return;
      }

      if (event.target.closest("[data-news-refresh]")) {
        loadNews();
        loadAllForAdmin();
        return;
      }

      if (event.target.closest("[data-news-manage-all]")) {
        loadAllForAdmin();
        return;
      }

      if (event.target.closest("[data-news-cancel]")) {
        $("[data-news-admin-form-host]")?.replaceChildren();
        return;
      }

      const archiveButton =
        event.target.closest("[data-news-archive]");

      if (archiveButton) {
        updateStatus(
          archiveButton.dataset.newsArchive,
          "archived"
        );
        return;
      }

      const deleteButton =
        event.target.closest("[data-news-delete]");

      if (deleteButton) {
        deleteArticle(deleteButton.dataset.newsDelete);
      }
    });

    document.addEventListener("submit", event => {
      const form = event.target.closest("[data-news-editor]");

      if (!form) return;

      event.preventDefault();

      saveEditor(form);
    });
  }

  /* =======================================================
     EDITOR ADMIN UNTUK DRAF / ARSIP
     ======================================================= */

  async function openAdminEditor(id) {
    if (!state.isAdmin) return;

    try {
      const { data, error } = await state.supabase
        .from(CONFIG.table)
        .select("*")
        .eq("id", id)
        .single();

      if (error) throw error;

      openEditor(id, data);

    } catch (error) {
      console.error(
        "[TARBIYAH NEWS] Open editor:",
        error
      );

      notify(
        error.message ||
        "Data publikasi tidak dapat dibuka."
      );
    }
  }

  /* =======================================================
     INISIALISASI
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

      console.error(
        "[TARBIYAH NEWS] Supabase client tidak ditemukan."
      );

      return;
    }

    bindEvents();

    try {
      await checkAccess();
    } catch (error) {
      console.error(
        "[TARBIYAH NEWS] Access check:",
        error
      );
    }

    if (state.isAdmin) {
      renderAdminPanel();
    }

    await loadNews();

    window.TARBIYAH_NEWS = {
      reload: loadNews,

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

    console.info("[TARBIYAH NEWS] Modul siap.", {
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

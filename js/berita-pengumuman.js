
/* =========================================================
   TARBIYAH — BERITA & PENGUMUMAN
   File: js/berita-pengumuman.js
   Version: 3.0.3

   Backend:
   - public.news_articles
   - Storage: news-media (PRIVATE)

   Role:
   - Super Admin: seluruh hak termasuk hapus
   - Admin: buat, edit, upload, ubah status
   - Mentor: buat, edit, upload, ubah status
   - Anggota: membaca berita terbit

   Media:
   - Foto maksimal 5 MB
   - Video maksimal 100 MB
   - Signed URL 1 jam
   - Path unik, upsert false
   ========================================================= */

(() => {
  "use strict";

  if (window.TARBIYAH_NEWS?.version === "3.0.3") return;

  const CONFIG = {
    table: "news_articles",
    bucket: "news-media",
    pageSize: 100,
    adminPageSize: 200,
    signedUrlSeconds: 3600,
    imageMax: 5 * 1024 * 1024,
    videoMax: 100 * 1024 * 1024,

    imageTypes: [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif"
    ],

    videoTypes: [
      "video/mp4",
      "video/webm",
      "video/quicktime"
    ],

    categories: [
      "Pengumuman",
      "Kegiatan",
      "Berita",
      "Informasi"
    ],

    statuses: [
      "draft",
      "published",
      "archived"
    ]
  };

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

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

  const log = (...args) =>
    console.info("[TARBIYAH NEWS]", ...args);

  const errorLog = (...args) =>
    console.error("[TARBIYAH NEWS]", ...args);

  /* =====================================================
     1. UTILITAS
     ===================================================== */

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[c]);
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
    return ({
      draft: "Draf",
      published: "Terbit",
      archived: "Arsip"
    })[value] || value;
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
        <span class="news-empty-icon">▤</span>
        <strong>${escapeHTML(title)}</strong>
        <br>${escapeHTML(message)}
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
        <span class="detail-icon">▧</span>
        ${escapeHTML(message ||
          "Pilih salah satu publikasi untuk membaca informasi selengkapnya.")}
      </div>
    `;
  }

  function makeSlug(title) {
    return clean(title)
      .toLocaleLowerCase("id-ID")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 90) || `publikasi-${Date.now()}`;
  }

  async function createUniqueSlug(title, currentId = null) {
    const base = makeSlug(title);

    const { data, error } = await state.supabase
      .from(CONFIG.table)
      .select("id")
      .eq("slug", base)
      .limit(1);

    if (error) throw error;

    if (!(data || []).some(row => row.id !== currentId)) {
      return base;
    }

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

      return protocols.includes(url.protocol) ? url.href : null;
    } catch (_) {
      return null;
    }
  }

  function escapeAttribute(value) {
    return escapeHTML(value);
  }

  function fileExtension(file) {
    const name = file.name || "";
    const ext = name.includes(".")
      ? name.split(".").pop().toLowerCase()
      : "";

    const allowed = {
      "image/jpeg": ["jpg", "jpeg"],
      "image/png": ["png"],
      "image/webp": ["webp"],
      "image/gif": ["gif"],
      "video/mp4": ["mp4"],
      "video/webm": ["webm"],
      "video/quicktime": ["mov"]
    };

    const valid = allowed[file.type] || [];

    return valid.includes(ext) ? ext : valid[0] || null;
  }

  function isStoragePath(value) {
    return typeof value === "string" &&
      value.startsWith("news/") &&
      !value.includes("..") &&
      !value.startsWith("/") &&
      !value.includes("\\");
  }

  /* =====================================================
     2. STORAGE — UPLOAD DAN SIGNED URL
     ===================================================== */

  async function uploadMedia(file, articleId, kind) {
    if (!file || !articleId) {
      throw new Error("File atau ID publikasi tidak tersedia.");
    }

    const isImage = kind === "images";
    const allowedTypes = isImage
      ? CONFIG.imageTypes
      : CONFIG.videoTypes;

    const maxSize = isImage
      ? CONFIG.imageMax
      : CONFIG.videoMax;

    if (!allowedTypes.includes(file.type)) {
      throw new Error(
        isImage
          ? "Format foto tidak didukung."
          : "Format video tidak didukung."
      );
    }

    if (file.size > maxSize) {
      throw new Error(
        isImage
          ? "Ukuran foto maksimal 5 MB."
          : "Ukuran video maksimal 100 MB."
      );
    }

    const ext = fileExtension(file);

    if (!ext) {
      throw new Error("Ekstensi file tidak valid.");
    }

    const folder = isImage ? "images" : "videos";
    const path =
      `news/${articleId}/${folder}/${crypto.randomUUID()}.${ext}`;

    const { data, error } = await state.supabase.storage
      .from(CONFIG.bucket)
      .upload(path, file, {
        cacheControl: "3600",
        contentType: file.type,
        upsert: false
      });

    if (error) throw error;

    return data.path || path;
  }

  async function getSignedURL(path) {
    if (!isStoragePath(path)) return null;

    const { data, error } = await state.supabase.storage
      .from(CONFIG.bucket)
      .createSignedUrl(path, CONFIG.signedUrlSeconds);

    if (error) {
      errorLog("Signed URL:", error);
      return null;
    }

    return data?.signedUrl || null;
  }

  async function hydrateMedia(root) {
    if (!root) return;

    // Jalur media dapat tersimpan pada IMG, VIDEO, atau SOURCE.
    // Khusus video hasil upload editor, data-storage-path berada pada SOURCE.
    const nodes = $$('[data-storage-path]', root);

    for (const node of nodes) {
      const path = node.dataset.storagePath;

      if (!isStoragePath(path)) {
        node.removeAttribute('src');
        continue;
      }

      const url = await getSignedURL(path);
      if (!url) continue;

      if (node.tagName === 'IMG') {
        node.src = url;
        node.removeAttribute('data-storage-path');
        continue;
      }

      if (node.tagName === 'SOURCE') {
        node.src = url;
        const video = node.closest('video');
        if (video) video.load();
        node.removeAttribute('data-storage-path');
        continue;
      }

      if (node.tagName === 'VIDEO') {
        const source = $('source[data-storage-path], source', node);

        if (source) {
          // Bila path tersimpan pada VIDEO, terapkan ke SOURCE agar konsisten.
          source.src = url;
        } else {
          node.src = url;
        }

        node.load();
        node.removeAttribute('data-storage-path');
      }
    }
  }

  async function hydrateCover(root) {
    if (!root) return;

    const nodes = $$("[data-cover-storage-path]", root);

    for (const node of nodes) {
      const path = node.dataset.coverStoragePath;

      if (!isStoragePath(path)) continue;

      const url = await getSignedURL(path);

      if (url) node.src = url;
    }
  }

  /* =====================================================
     3. SANITASI HTML
     ===================================================== */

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

      if ([
        "youtube.com",
        "m.youtube.com",
        "youtube-nocookie.com"
      ].includes(host)) {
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

  const ALLOWED_TAGS = new Set([
    "P", "BR", "H1", "H2", "H3",
    "STRONG", "B", "EM", "I", "U",
    "UL", "OL", "LI", "BLOCKQUOTE",
    "A", "IMG", "VIDEO", "SOURCE",
    "IFRAME", "HR", "DIV"
  ]);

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

        if ([
          "SCRIPT", "STYLE", "OBJECT", "EMBED",
          "FORM", "INPUT", "BUTTON"
        ].includes(tag)) {
          node.remove();
          return;
        }

        if (tag === "IFRAME") {
          const url = getYouTubeEmbedURL(
            node.getAttribute("src")
          );

          if (!url) {
            node.remove();
            return;
          }

          const frame = doc.createElement("iframe");
          frame.src = url;
          frame.title = "Video YouTube";
          frame.loading = "lazy";
          frame.referrerPolicy = "strict-origin-when-cross-origin";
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

        if (tag === "IMG") {
          const path = node.getAttribute("data-storage-path");
          const src = node.getAttribute("src");

          if (path && isStoragePath(path)) {
            node.removeAttribute("src");
            node.setAttribute("data-storage-path", path);
          } else {
            const safe = safeExternalURL(src);

            if (!safe) {
              node.remove();
              return;
            }

            node.setAttribute("src", safe);
            node.removeAttribute("data-storage-path");
          }

          node.setAttribute("loading", "lazy");
          node.setAttribute("alt", node.getAttribute("alt") || "Gambar berita");

          [...node.attributes].forEach(attr => {
            if (![
              "src", "alt", "title", "loading",
              "data-storage-path"
            ].includes(attr.name.toLowerCase())) {
              node.removeAttribute(attr.name);
            }
          });

          return;
        }

        if (tag === "VIDEO") {
          const path = node.getAttribute("data-storage-path");

          if (path && isStoragePath(path)) {
            node.removeAttribute("src");
            node.setAttribute("data-storage-path", path);
          } else {
            const src = safeExternalURL(node.getAttribute("src"));

            if (src) node.setAttribute("src", src);
            else node.removeAttribute("src");
          }

          [...node.attributes].forEach(attr => {
            if (![
              "controls", "playsinline", "preload",
              "data-storage-path", "src"
            ].includes(attr.name.toLowerCase())) {
              node.removeAttribute(attr.name);
            }
          });

          node.setAttribute("controls", "");
          node.setAttribute("playsinline", "");
          cleanNode(node);
          return;
        }

        if (tag === "SOURCE") {
          const path = node.getAttribute("data-storage-path");
          const src = node.getAttribute("src");

          if (path && isStoragePath(path)) {
            node.removeAttribute("src");
            node.setAttribute("data-storage-path", path);
          } else {
            const safe = safeExternalURL(src);

            if (safe) node.setAttribute("src", safe);
            else node.removeAttribute("src");
          }

          [...node.attributes].forEach(attr => {
            if (![
              "src", "type", "data-storage-path"
            ].includes(attr.name.toLowerCase())) {
              node.removeAttribute(attr.name);
            }
          });

          return;
        }

        [...node.attributes].forEach(attr => {
          const name = attr.name.toLowerCase();

          const allowed =
            (tag === "A" && ["href", "title", "target", "rel"].includes(name));

          if (!allowed) node.removeAttribute(attr.name);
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

  /* =====================================================
     4. FILTER DAN PENCARIAN
     ===================================================== */

  function getFilteredArticles() {
    const query = normalize(elements.search?.value);
    const raw = normalize(elements.category?.value);

    const category = ["", "all", "semua"].includes(raw) ? "" : raw;

    return state.articles.filter(article => {
      const categoryMatch =
        !category || normalize(article.category) === category;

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
      const active =
        normalize(button.dataset.newsChip) === selected;

      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  /* =====================================================
     5. RENDER DETAIL
     ===================================================== */

  function renderDetail(id) {
    const article = state.articles.find(item => item.id === id);

    if (!article || !elements.detail) return;

  
    state.selectedId = id;

    let cover = "";

    if (article.cover_url) {
      if (isStoragePath(article.cover_url)) {
        cover = `
          <img
            class="news-detail-cover"
            data-cover-storage-path="${escapeAttribute(article.cover_url)}"
            alt="${escapeAttribute(article.title)}"
            loading="lazy"
          >
        `;
      } else {
        const url = safeExternalURL(article.cover_url);

        if (url) {
          cover = `
            <img
              class="news-detail-cover"
              src="${escapeAttribute(url)}"
              alt="${escapeAttribute(article.title)}"
              loading="lazy"
            >
          `;
        }
      }
    }

    const adminActions = state.isAdmin
      ? `
        <div class="news-admin-detail-actions">
          <button
            type="button"
            class="news-admin-button"
            data-news-edit="${escapeAttribute(article.id)}"
          >Edit publikasi</button>
        </div>
      `
      : "";

    elements.detail.innerHTML = `
      ${cover}

      ${article.is_featured
        ? `<span class="news-featured-label">✦ Publikasi unggulan</span>`
        : ""}

      <span class="news-category">
        ${escapeHTML(categoryName(article.category))}
      </span>

      <h3 class="news-detail-title">
        ${escapeHTML(article.title)}
      </h3>

      <time class="news-detail-date">
        ${escapeHTML(formatDate(article.published_at || article.created_at))}
      </time>

      ${article.excerpt
        ? `<p class="news-detail-excerpt">${escapeHTML(article.excerpt)}</p>`
        : ""}

      <div class="news-detail-content">
        ${article.content
          ? sanitizeNewsHTML(article.content)
          : "<p>Konten belum tersedia.</p>"}
      </div>

      ${adminActions}
    `;

    hydrateMedia(elements.detail);
    hydrateCover(elements.detail);

    $$(".news-item", elements.list || document).forEach(card => {
      card.classList.toggle(
        "selected",
        card.dataset.newsCard === id
      );
    });
  }

  /* =====================================================
     6. RENDER DAFTAR + THUMBNAIL VIDEO
     ===================================================== */

  function getArticleVideo(content) {
    if (!content) return null;

    const doc = new DOMParser().parseFromString(
      String(content),
      "text/html"
    );

    const video = doc.querySelector("video");

    if (video) {
      const source = video.querySelector("source");
      const rawPath =
        source?.getAttribute("data-storage-path") ||
        video.getAttribute("data-storage-path") ||
        "";
      const rawURL =
        source?.getAttribute("src") ||
        video.getAttribute("src") ||
        "";
      // Beberapa konten lama menyimpan path Storage pada atribut src.
      const storagePath = isStoragePath(rawPath)
        ? rawPath
        : (isStoragePath(rawURL) ? rawURL : "");
      const url = rawURL && !isStoragePath(rawURL)
        ? safeExternalURL(rawURL)
        : null;
      const rawPoster = video.getAttribute("poster") || "";
      const posterPath = isStoragePath(rawPoster) ? rawPoster : null;
      const poster = rawPoster && !posterPath
        ? safeExternalURL(rawPoster)
        : null;

      if (storagePath || url) {
        return {
          path: storagePath || null,
          url,
          poster,
          posterPath,
          type: source?.getAttribute("type") || "video/mp4"
        };
      }
    }

    // Video YouTube yang disisipkan melalui editor.
    const frame = doc.querySelector("iframe[src]");
    if (frame) {
      const embed = getYouTubeEmbedURL(frame.getAttribute("src"));
      const match = embed?.match(/\/embed\/([A-Za-z0-9_-]{11})/);
      if (match) {
        return {
          path: null,
          url: null,
          type: "youtube",
          thumbnail: `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg`
        };
      }
    }

    return null;
  }

  function installVideoThumbnailStyles() {
    if (document.getElementById("tarbiyah-news-video-styles")) return;

    const style = document.createElement("style");
    style.id = "tarbiyah-news-video-styles";
    style.textContent = `
      .news-thumb.news-thumb--video,.news-thumb.news-thumb-video{position:relative;isolation:isolate;background:#071b15;}
      .news-thumb.news-thumb--video>img,
      .news-thumb.news-thumb--video>video,
      .news-thumb.news-thumb-video>img,
      .news-thumb.news-thumb-video>video{display:block;width:100%;height:100%;min-height:125px;object-fit:cover;}
      .news-thumb.news-thumb--video>video,.news-thumb.news-thumb-video>video{background:#071b15;}
      .news-video-fallback{display:block;width:100%;height:100%;min-height:125px;background:radial-gradient(circle at center,rgba(54,181,138,.22),rgba(3,18,14,.98) 68%);}
      .news-thumb-play{position:absolute;inset:0;z-index:2;display:grid;place-items:center;width:100%;height:100%;padding:0;border:0;border-radius:inherit;background:linear-gradient(0deg,rgba(0,0,0,.28),rgba(0,0,0,.08));cursor:pointer;}
      .news-thumb-play span{display:grid;place-items:center;width:48px;height:48px;padding-left:4px;border:1px solid rgba(255,255,255,.75);border-radius:50%;color:#fff;background:rgba(0,0,0,.62);box-shadow:0 5px 20px rgba(0,0,0,.28);font-size:20px;transition:transform .2s,background .2s;}
      .news-thumb-play:hover span{transform:scale(1.1);background:var(--news-accent,#36b58a);}
      .news-thumb--video .news-thumb-play:focus-visible,.news-thumb-video .news-thumb-play:focus-visible{outline:3px solid var(--news-accent,#36b58a);outline-offset:-4px;}
      @media(max-width:700px){.news-thumb.news-thumb--video>img,.news-thumb.news-thumb--video>video,.news-thumb.news-thumb-video>img,.news-thumb.news-thumb-video>video,.news-video-fallback{min-height:105px;}}
    `;
    document.head.appendChild(style);
  }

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

    const featured = articles.find(item => item.is_featured);

    const ordered = featured
      ? [featured, ...articles.filter(item => item.id !== featured.id)]
      : articles;

    elements.list.innerHTML = ordered.map(article => {
      const videoInfo = getArticleVideo(article.content);
      let cover = `<span aria-hidden="true">✦</span>`;
      let hasCover = false;

      if (article.cover_url) {
        if (isStoragePath(article.cover_url)) {
          cover = `
            <img
              data-cover-storage-path="${escapeAttribute(article.cover_url)}"
              alt=""
              loading="lazy"
            >
          `;
          hasCover = true;
        } else {
          const url = safeExternalURL(article.cover_url);

          if (url) {
            cover = `
              <img
                src="${escapeAttribute(url)}"
                alt=""
                loading="lazy"
              >
            `;
            hasCover = true;
          }
        }
      }

      // Urutan media kartu:
      // 1) cover_url (foto thumbnail yang dipilih saat publikasi),
      // 2) thumbnail YouTube atau poster video bila tersedia,
      // 3) ikon Play bila video tidak memiliki thumbnail.
      if (videoInfo && !hasCover) {
        const thumbnailURL = videoInfo.thumbnail || videoInfo.poster;

        if (videoInfo.posterPath) {
          cover = `
            <img
              data-cover-storage-path="${escapeAttribute(videoInfo.posterPath)}"
              alt="Thumbnail video"
              loading="lazy"
            >
          `;
        } else if (thumbnailURL) {
          cover = `
            <img
              src="${escapeAttribute(thumbnailURL)}"
              alt="Thumbnail video"
              loading="lazy"
            >
          `;
        } else {
          cover = `
            <span class="news-video-fallback" aria-hidden="true"></span>
          `;
        }
      }

      const playButton = videoInfo
        ? `
          <button
            type="button"
            class="news-thumb-play"
            data-news-open="${escapeAttribute(article.id)}"
            aria-label="Buka publikasi video: ${escapeAttribute(article.title)}"
            title="Putar video"
          ><span aria-hidden="true">▶</span></button>
        `
        : "";

      const excerpt = article.excerpt ||
        plainTextFromHTML(article.content).slice(0, 180);

      return `
        <article
          class="news-item ${article.is_featured ? "news-item-featured" : ""}"
          data-news-card="${escapeAttribute(article.id)}"
        >
          <div class="news-thumb ${videoInfo ? "news-thumb--video news-thumb-video" : ""}">${cover}${playButton}</div>

          <div class="news-item-body">
            <div class="news-meta">
              <span class="news-category">
                ${escapeHTML(categoryName(article.category))}
              </span>

              ${article.is_featured
                ? `<span class="news-featured-label">✦ Unggulan</span>`
                : ""}

              <time>
                ${escapeHTML(formatDate(article.published_at || article.created_at))}
              </time>
            </div>

            <h4>${escapeHTML(article.title)}</h4>
            <p>${escapeHTML(excerpt)}</p>

            <button
              type="button"
              class="news-read-button"
              data-news-open="${escapeAttribute(article.id)}"
            >Baca selengkapnya →</button>
          </div>
        </article>
      `;
    }).join("");

    hydrateCover(elements.list);
    hydrateMedia(elements.list);

    const selected = ordered.some(item => item.id === state.selectedId)
      ? state.selectedId
      : ordered[0].id;

    renderDetail(selected);
  }

  /* =====================================================
     7. ROLE DAN AKSES
     ===================================================== */

  async function checkAccess() {
    const { data, error } = await state.supabase.auth.getUser();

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

    const names = [];

    (roleRows || []).forEach(row => {
      const relation = row.roles;

      if (Array.isArray(relation)) {
        relation.forEach(role => {
          if (role?.name) names.push(normalize(role.name));
        });
      } else if (relation?.name) {
        names.push(normalize(relation.name));
      }
    });

    state.roleNames = [...new Set(names)];

    state.isSuperAdmin =
      state.roleNames.includes("super_admin");

    state.isAdmin =
      state.isSuperAdmin ||
      state.roleNames.includes("admin") ||
      state.roleNames.includes("mentor");
  }

  /* =====================================================
     8. LOAD BERITA
     ===================================================== */

  async function loadNews() {
    if (!state.supabase || state.loading) return;

    state.loading = true;

    showListMessage("Memuat publikasi…", "Mohon tunggu sebentar.");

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
        .order("created_at", { ascending: false })
        .limit(CONFIG.pageSize);

      if (error) throw error;

      state.articles = Array.isArray(data) ? data : [];

      renderList();

      log("Publikasi berhasil dimuat:", state.articles.length);

    } catch (error) {
      errorLog("Load publikasi:", error);

      showListMessage(
        "Publikasi belum dapat dimuat",
        error.message || "Periksa koneksi Supabase dan kebijakan akses."
      );

    } finally {
      state.loading = false;
    }
  }

  /* =====================================================
     9. STYLE PANEL ADMIN
     ===================================================== */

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

      .news-detail-content video {
        display:block;
        width:100%;
        max-height:520px;
        margin:17px auto;
        border-radius:12px;
        background:#000;
      }

      .news-detail-content img {
        display:block;
        max-width:100%;
        height:auto;
        margin:17px auto;
        border-radius:11px;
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
      }

      .news-rich-content img,
      .news-rich-content video {
        display:block;
        max-width:100%;
        height:auto;
        margin:15px auto;
        border-radius:10px;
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

      .news-media-preview {
        display:flex;
        flex-wrap:wrap;
        gap:9px;
        margin-top:9px;
      }

      .news-media-preview img,
      .news-media-preview video {
        display:block;
        width:min(100%,260px);
        max-height:180px;
        object-fit:contain;
        border-radius:9px;
        background:#111;
      }

 
      .news-cover-preview {
        display:block;
        max-width:220px;
        max-height:150px;
        margin-top:8px;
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

  /* =====================================================
     10. PANEL ADMIN
     ===================================================== */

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
      >＋ Buat publikasi baru</button>

      <div data-news-admin-form-host></div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:13px">
        <button type="button" class="news-admin-button" data-news-refresh>
          ↻ Perbarui daftar
        </button>

        <button type="button" class="news-admin-button" data-news-manage-all>
          Kelola semua status
        </button>
      </div>

      <div data-news-admin-all></div>
    `;

    elements.list.parentElement.insertBefore(panel, elements.list);
  }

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
          id,title,slug,excerpt,content,category,cover_url,
          status,is_featured,published_at,created_at,updated_at
        `)
        .order("updated_at", { ascending: false })
        .limit(CONFIG.adminPageSize);

      if (error) throw error;

      state.adminArticles = data || [];

      if (!state.adminArticles.length) {
        host.innerHTML = `
          <div class="news-empty">Belum ada data publikasi.</div>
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
                data-news-admin-edit="${escapeAttribute(row.id)}"
              >Kelola</button>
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

  /* =====================================================
     11. RICH EDITOR DAN INPUT FILE
     ===================================================== */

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
      // Hidden field hanya untuk teks/markup aman. Media yang baru dipilih
      // tetap diproses dari editor.innerHTML saat submit agar marker dan blob
      // preview tidak terhapus sebelum diunggah ke Storage.
      hidden.value = sanitizeNewsHTML(editor.innerHTML);
    }

    function insertNode(node) {
      restoreSelection();

      if (savedRange) {
        savedRange.deleteContents();
        savedRange.insertNode(node);

        const range = document.createRange();
        range.setStartAfter(node);
        range.collapse(true);

        const selection = window.getSelection();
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

    editor.addEventListener("paste", () => {
      window.setTimeout(() => {
        editor.innerHTML = sanitizeNewsHTML(editor.innerHTML);
        sync();
      }, 0);
    });

    toolbar.addEventListener("mousedown", event => {
      if (event.target.closest("button")) event.preventDefault();
    });

    const imageInput = $('input[data-news-inline-image]', form);
    const videoInput = $('input[data-news-inline-video]', form);

    toolbar.addEventListener("click", event => {
      const button = event.target.closest("[data-news-command]");
      if (!button) return;

      const command = button.dataset.newsCommand;

      saveSelection();
      restoreSelection();

      if (command === "image") {
        saveSelection();
        imageInput?.click();
        return;
      }

      if (command === "video") {
        saveSelection();
        videoInput?.click();
        return;
      }

      if (command === "link") {
        const value = window.prompt("Masukkan URL tautan:");
        if (!value) return;

        const url = safeExternalURL(value, true);

        if (!url) {
          notify("URL tautan tidak valid.");
          return;
        }

        document.execCommand("createLink", false, url);

      } else if (command === "youtube") {
        const value = window.prompt("Tempel URL video YouTube:");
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

    function bindFileInput(input, kind) {
      if (!input) return;

      input.addEventListener("change", () => {
        const file = input.files?.[0];
        if (!file) return;

        const isImage = kind === "images";
        const types = isImage
          ? CONFIG.imageTypes
          : CONFIG.videoTypes;

        const max = isImage
          ? CONFIG.imageMax
          : CONFIG.videoMax;

        if (!types.includes(file.type)) {
          notify("Format file tidak didukung.");
          input.value = "";
          return;
        }

        if (file.size > max) {
          notify(isImage
            ? "Ukuran foto maksimal 5 MB."
            : "Ukuran video maksimal 100 MB."
          );
          input.value = "";
          return;
        }

        const marker = `__TARBIYAH_NEWS_${crypto.randomUUID()}__`;
        const url = URL.createObjectURL(file);

        const node = document.createElement(isImage ? "img" : "video");

        node.dataset.pendingMedia = marker;
        node.dataset.mediaKind = kind;
        node.dataset.fileName = file.name;
        node.dataset.fileType = file.type;
        node.src = url;
        node.setAttribute("data-preview-url", url);

        if (isImage) {
          node.alt = file.name || "Gambar berita";
          node.loading = "lazy";
        } else {
          node.controls = true;
          node.playsInline = true;
          node.preload = "metadata";
        }

        insertNode(node);

        pendingFiles.set(marker, file);

        input.value = "";
        notify(isImage
          ? "Foto ditambahkan ke isi berita."
          : "Video ditambahkan ke isi berita."
        );
      });
    }

    bindFileInput(imageInput, "images");
    bindFileInput(videoInput, "videos");

    form.addEventListener("submit", sync);
  }

  const pendingFiles = new Map();

  function releasePreviewURLs(root) {
    $$("[data-preview-url]", root).forEach(node => {
      URL.revokeObjectURL(node.dataset.previewUrl);
    });
  }

  async function uploadPendingEditorMedia(articleId, html) {
    const doc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    const pendingNodes = $$("[data-pending-media]", doc.body);

    for (const node of pendingNodes) {
      const marker = node.dataset.pendingMedia;
      const file = pendingFiles.get(marker);

      if (!file) {
        throw new Error("File sementara tidak ditemukan. Pilih ulang media.");
      }

      const kind = node.dataset.mediaKind;
      const path = await uploadMedia(file, articleId, kind);

      node.removeAttribute("src");
      node.removeAttribute("data-preview-url");
      node.removeAttribute("data-pending-media");
      node.removeAttribute("data-file-name");
      node.removeAttribute("data-file-type");

      node.setAttribute("data-storage-path", path);

      if (node.tagName === "VIDEO") {
        const source = doc.createElement("source");
        source.setAttribute("data-storage-path", path);
        source.type = file.type;

        node.removeAttribute("data-storage-path");
        node.replaceChildren(source);
        node.setAttribute("controls", "");
      }

      pendingFiles.delete(marker);
    }

    return sanitizeNewsHTML(doc.body.innerHTML);
  }

  /* =====================================================
     12. EDITOR PUBLIKASI
     ===================================================== */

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
    form.dataset.originalPublishedAt = article?.published_at || "";

    const coverIsStorage = isStoragePath(article?.cover_url);

    form.innerHTML = `
      <label>
        Judul publikasi
        <input
          name="title"
          type="text"
          maxlength="180"
          required
          value="${escapeAttribute(article?.title || "")}"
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
            <button type="button" data-news-command="bold">B</button>
            <button type="button" data-news-command="italic">I</button>
            <button type="button" data-news-command="underline">U</button>
            <button type="button" data-news-command="heading">H2</button>
            <button type="button" data-news-command="subheading">H3</button>
            <button type="button" data-news-command="paragraph">P</button>
            <button type="button" data-news-command="insertUnorderedList">• List</button>
            <button type="button" data-news-command="insertOrderedList">1. List</button>
            <button type="button" data-news-command="quote">❝</button>
            <button type="button" data-news-command="link">🔗 Tautan</button>
            <button type="button" data-news-command="image">🖼️ Foto</button>
            <button type="button" data-news-command="video">🎬 Video</button>
            <button type="button" data-news-command="youtube">▶ YouTube</button>
            <button type="button" data-news-command="separator">—</button>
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

          <input
            type="file"
            data-news-inline-image
            accept="image/jpeg,image/png,image/webp,image/gif"
            hidden
          >

          <input
            type="file"
            data-news-inline-video
            accept="video/mp4,video/webm,video/quicktime"
            hidden
          >

          <div class="news-editor-hint">
            Pilih foto atau video dari galeri perangkat melalui toolbar.
            Foto maksimal 5 MB dan video maksimal 100 MB.
          </div>
        </div>
      </label>

      <div class="news-admin-row">
        <label>
          Kategori
          <select name="category">
            ${CONFIG.categories.map(category => `
              <option
                value="${escapeAttribute(category)}"
                ${normalize(article?.category || "Berita") === normalize(category)
                  ? "selected" : ""}
              >${escapeHTML(category)}</option>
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
              >${escapeHTML(statusName(status))}</option>
            `).join("")}
          </select>
        </label>
      </div>

      <label>
        Gambar sampul
        <input
          type="file"
          name="cover_file"
          data-news-cover-file
          accept="image/jpeg,image/png,image/webp,image/gif"
        >
        <small>Foto sampul maksimal 5 MB.</small>
        <div data-news-cover-preview class="news-media-preview">
          ${coverIsStorage
            ? `<span>Gambar sampul tersimpan di Storage.</span>`
            : article?.cover_url
              ? `<img class="news-cover-preview" src="${escapeAttribute(safeExternalURL(article.cover_url) || "")}" alt="Sampul">`
              : ""}
        </div>
      </label>

      <label>
        URL gambar sampul eksternal (opsional)
        <input
          type="url"
          name="cover_url"
          value="${escapeAttribute(
            coverIsStorage ? "" : article?.cover_url || ""
          )}"
          placeholder="https://alamat-gambar..."
        >
        <small>Jika mengunggah foto dari perangkat, kolom URL ini tidak perlu diisi.</small>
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

        <button type="button" class="news-admin-button" data-news-cancel>
          Batal
        </button>

        ${article && article.status !== "archived" ? `
          <button
            type="button"
            class="news-admin-button"
            data-news-archive="${escapeAttribute(article.id)}"
          >Arsipkan</button>
        ` : ""}

        ${article && article.status === "archived" ? `
          <button
            type="button"
            class="news-admin-button"
            data-news-publish="${escapeAttribute(article.id)}"
          >Terbitkan kembali</button>
        ` : ""}

        ${article && state.isSuperAdmin ? `
          <button
            type="button"
            class="news-admin-button danger"
            data-news-delete="${escapeAttribute(article.id)}"
          >Hapus permanen</button>
        ` : ""}
      </div>

      <div class="news-admin-note">
        Media yang diunggah disimpan pada bucket privat news-media.
        Penghapusan publikasi tetap hanya dapat dilakukan Super Admin.
      </div>
    `;

    host.replaceChildren(form);

    bindNewsEditor(form);

    const coverInput = $("[data-news-cover-file]", form);
    const coverPreview = $("[data-news-cover-preview]", form);

    coverInput?.addEventListener("change", () => {
      const file = coverInput.files?.[0];
      if (!file) return;

      if (!CONFIG.imageTypes.includes(file.type)) {
        notify("Format foto sampul tidak didukung.");
        coverInput.value = "";
        return;
      }

      if (file.size > CONFIG.imageMax) {
        notify("Ukuran foto sampul maksimal 5 MB.");
        coverInput.value = "";
        return;
      }

      const oldPreview = $("img", coverPreview);
      if (oldPreview?.dataset.previewUrl) {
        URL.revokeObjectURL(oldPreview.dataset.previewUrl);
      }

      const url = URL.createObjectURL(file);

      coverPreview.innerHTML = `
        <img
          class="news-cover-preview"
          src="${escapeAttribute(url)}"
          data-preview-url="${escapeAttribute(url)}"
          alt="Preview sampul"
        >

  
      `;
    });

    if (coverIsStorage) {
      const preview = document.createElement("img");
      preview.className = "news-cover-preview";
      preview.alt = "Sampul saat ini";
      preview.dataset.coverStoragePath = article.cover_url;
      coverPreview.replaceChildren(preview);
      hydrateCover(coverPreview);
    }

    $('[name="title"]', form)?.focus();

    form.scrollIntoView({
      behavior: "smooth",
      block: "nearest"
    });
  }

  /* =====================================================
     13. BUKA EDITOR
     ===================================================== */

  async function openAdminEditor(id) {
    if (!state.isAdmin) return;

    try {
      const cached = state.adminArticles.find(item => item.id === id);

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

  /* =====================================================
     14. SIMPAN PUBLIKASI DAN MEDIA
     ===================================================== */

  async function saveEditor(form) {
    if (!state.isAdmin || state.saving) return;

    if (!state.user?.id) {
      notify("Sesi pengguna tidak ditemukan. Silakan login kembali.");
      return;
    }

    const formData = new FormData(form);

    const title = clean(formData.get("title"));
    const editor = $('[data-news-rich-content]', form);
    const rawContent = editor ? editor.innerHTML : String(formData.get('content') || '');
    const content = sanitizeNewsHTML(rawContent);
    const category = categoryName(formData.get("category"));

    const status = CONFIG.statuses.includes(formData.get("status"))
      ? formData.get("status")
      : "draft";

    const excerpt = clean(formData.get("excerpt"));
    const coverURL = clean(formData.get("cover_url"));
    const coverFile = formData.get("cover_file");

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

    if (coverFile?.size) {
      if (!CONFIG.imageTypes.includes(coverFile.type)) {
        notify("Format foto sampul tidak didukung.");
        return;
      }

      if (coverFile.size > CONFIG.imageMax) {
        notify("Ukuran foto sampul maksimal 5 MB.");
        return;
      }
    }

    state.saving = true;

    const submit = $('button[type="submit"]', form);

    if (submit) {
      submit.disabled = true;
      submit.textContent = "Menyimpan...";
    }

    let createdArticleId = existingId;

    try {
      const slug = await createUniqueSlug(title, existingId);
      const now = new Date().toISOString();

      let publishedAt = originalPublishedAt;

      if (status === "published" && !publishedAt) {
        publishedAt = now;
      }

      /*
       * Untuk artikel baru, buat record terlebih dahulu agar
       * ID artikel tersedia sebagai folder Storage.
       */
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

      if (existingId) {
        // Jangan timpa isi artikel lama sebelum seluruh media baru selesai
        // diunggah. Jika upload gagal, konten lama tetap utuh di database.
        const { content: ignoredContent, ...metadataPayload } = payload;

        const { error } = await state.supabase
          .from(CONFIG.table)
          .update(metadataPayload)
          .eq("id", existingId);

        if (error) throw error;

      } else {
        payload.created_by = state.user.id;

        const { data, error } = await state.supabase
          .from(CONFIG.table)
          .insert(payload)
          .select("id")
          .single();

        if (error) throw error;

        createdArticleId = data.id;
      }

      /*
       * Upload media isi artikel.
       */
      const finalContent = await uploadPendingEditorMedia(
        createdArticleId,
        rawContent
      );

      /*
       * Upload sampul bila pengguna memilih file baru.
       */
      let finalCoverURL = coverURL || null;

      if (coverFile?.size) {
        finalCoverURL = await uploadMedia(
          coverFile,
          createdArticleId,
          "images"
        );
      } else if (!coverURL && existingId) {
        const current = state.adminArticles.find(
          item => item.id === existingId
        );

        if (current && isStoragePath(current.cover_url)) {
          finalCoverURL = current.cover_url;
        }
      }

      /*
       * Simpan path Storage dan HTML final.
       */
      const { error: finalError } = await state.supabase
        .from(CONFIG.table)
        .update({
          content: finalContent,
          cover_url: finalCoverURL,
          updated_by: state.user.id
        })
        .eq("id", createdArticleId);

      if (finalError) throw finalError;

      releasePreviewURLs(form);

      notify(existingId
        ? "Perubahan publikasi berhasil disimpan."
        : "Publikasi berhasil dibuat."
      );

      pendingFiles.clear();

      $("[data-news-admin-form-host]")?.replaceChildren();

      await Promise.all([
        loadNews(),
        loadAllForAdmin()
      ]);

    } catch (error) {
      errorLog("Simpan publikasi:", error);

      notify(
        error.message ||
        "Publikasi gagal disimpan. Periksa koneksi dan izin Storage."
      );

      /*
       * Jika artikel baru sudah dibuat tetapi upload gagal,
       * record tidak dihapus. Pengguna dapat membuka kembali
       * draf tersebut dan mengulang upload.
       */
      if (createdArticleId && !existingId) {
        try {
          await loadAllForAdmin();
        } catch (_) {}
      }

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

  /* =====================================================
     15. UBAH STATUS
     ===================================================== */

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
      notify(error.message || "Status publikasi gagal diperbarui.");

    } finally {
      state.saving = false;
    }
  }

   
  /* =====================================================
     15A. MODAL KONFIRMASI HAPUS PERMANEN
     ===================================================== */

  function ensureDeleteModal() {
    if (document.getElementById("newsDeleteConfirm")) return;

    if (!document.getElementById("news-delete-confirm-style")) {
      const style = document.createElement("style");
      style.id = "news-delete-confirm-style";

      style.textContent = `
        .news-delete-confirm {
          position:fixed;
          inset:0;
          z-index:9999;
          display:none;
          align-items:center;
          justify-content:center;
          padding:18px;
          background:rgba(2,12,9,.72);
          backdrop-filter:blur(7px);
        }

        .news-delete-confirm.open {
          display:flex;
          animation:newsDeleteFade .2s ease;
        }

        .news-delete-dialog {
          width:min(100%,390px);
          padding:27px 23px 22px;
          border:1px solid var(--border-color);
          border-radius:22px;
          background:var(--bg-secondary);
          color:var(--text-primary);
          text-align:center;
          box-shadow:0 24px 70px rgba(0,0,0,.32);
          animation:newsDeletePop .24s ease;
        }

        .news-delete-warning-icon {
          display:grid;
          place-items:center;
          width: seventy;
          width:72px;
          height:72px;
          margin:0 auto 17px;
          border:1px solid rgba(239,68,68,.2);
          border-radius:50%;
          background:rgba(239,68,68,.12);
          font-size:35px;
          animation:newsDeletePulse 1.8s ease-in-out infinite;
        }

        .news-delete-dialog h3 {
          margin:0 0 10px;
          color:var(--text-primary);
          font:800 19px/1.35 var(--font-heading,Poppins,sans-serif);
        }

        .news-delete-description {
          margin:0 auto 15px;
          max-width:310px;
          color:var(--text-secondary);
          font-size:12px;
          line-height:1.8;
        }

        .news-delete-identity {
          margin:0 0 19px;
          padding:12px 14px;
          border:1px solid rgba(239,68,68,.2);
          border-radius:12px;
          background:rgba(239,68,68,.07);
          color:var(--text-primary);
          font-size:12px;
          font-weight:700;
          line-height:1.6;
          overflow-wrap:anywhere;
        }

        .news-delete-warning-text {
          margin:0 0 19px;
          color:#ef7777;
          font-size:11px;
          line-height:1.7;
        }

        .news-delete-actions {
          display:flex;
          gap:10px;
        }

        .news-delete-actions button {
          flex:1;
          min-height:44px;
          border:1px solid var(--border-color);
          border-radius:11px;
          font:700 12px inherit;
          cursor:pointer;
          transition:.2s ease;
        }

        .news-delete-cancel {
          color:var(--text-primary);
          background:var(--bg-tertiary);
        }

        .news-delete-confirm-button {
          border-color:#dc2626 !important;
          color:#fff;
          background:#dc2626;
        }

        .news-delete-confirm-button:hover {
          background:#b91c1c;
          transform:translateY(-1px);
        }

        .news-delete-actions button:disabled {
          opacity:.6;
          cursor:not-allowed;
          transform:none;
        }

        @keyframes newsDeleteFade {
          from { opacity:0; }
          to { opacity:1; }
        }

        @keyframes newsDeletePop {
          from { opacity:0; transform:translateY(12px) scale(.97); }
          to { opacity:1; transform:translateY(0) scale(1); }
        }

        @keyframes newsDeletePulse {
          0%,100% { transform:scale(1); }
          50% { transform:scale(1.06); }
        }

        @media(max-width:420px) {
          .news-delete-dialog {
            padding:24px 17px 18px;
            border-radius:19px;
          }
        }

        @media(prefers-reduced-motion:reduce) {
          .news-delete-confirm,
          .news-delete-dialog,
          .news-delete-warning-icon {
            animation:none !important;
          }
        }
      `;

      document.head.appendChild(style);
    }

    const modal = document.createElement("div");
    modal.id = "newsDeleteConfirm";
    modal.className = "news-delete-confirm";
    modal.setAttribute("aria-hidden", "true");

    modal.innerHTML = `
      <div
        class="news-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="newsDeleteTitle"
        aria-describedby="newsDeleteDescription"
      >
        <div class="news-delete-warning-icon" aria-hidden="true">⚠️</div>

        <h3 id="newsDeleteTitle">Hapus Permanen?</h3>

        <p
          class="news-delete-description"
          id="newsDeleteDescription"
        >
          Apakah Anda yakin ingin menghapus publikasi ini secara permanen?
        </p>

        <div class="news-delete-identity" id="newsDeleteIdentity">
          Nama publikasi
        </div>

        <p class="news-delete-warning-text">
          Perhatian! Data yang telah dihapus tidak dapat dipulihkan kembali.
        </p>

        <div class="news-delete-actions">
          <button
            type="button"
            class="news-delete-cancel"
            data-news-delete-action="cancel"
          >Batal</button>

          <button
            type="button"
            class="news-delete-confirm-button"
            data-news-delete-action="confirm"
          >Ya, Hapus Permanen</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
  }

  let pendingDeleteArticleId = null;

  function closeNewsDeleteModal() {
    const modal = document.getElementById("newsDeleteConfirm");
    if (!modal) return;

    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    pendingDeleteArticleId = null;
  }

  function openNewsDeleteModal(id) {
    const article =
      state.adminArticles.find(item => item.id === id) ||
      state.articles.find(item => item.id === id);

    if (!article) {
      notify("Data publikasi tidak ditemukan.");
      return;
    }

    ensureDeleteModal();

    pendingDeleteArticleId = id;

    const identity = document.getElementById("newsDeleteIdentity");
    if (identity) identity.textContent = article.title || "(Tanpa judul)";

    const modal = document.getElementById("newsDeleteConfirm");
    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";

    modal.querySelector('[data-news-delete-action="cancel"]')?.focus();
  }

  /* =====================================================
     16. HAPUS PUBLIKASI — SUPER ADMIN SAJA
     ===================================================== */
   
  function deleteArticle(id) {
    if (!state.isSuperAdmin || state.saving) {
      notify("Hanya Super Admin yang dapat menghapus publikasi.");
      return;
    }

    openNewsDeleteModal(id);
  }

  async function confirmDeleteArticle() {
    const id = pendingDeleteArticleId;

    if (!id) {
      closeNewsDeleteModal();
      return;
    }

    if (!state.isSuperAdmin || state.saving) {
      closeNewsDeleteModal();
      notify("Hanya Super Admin yang dapat menghapus publikasi.");
      return;
    }

    const modal = document.getElementById("newsDeleteConfirm");
    const confirmButton = modal?.querySelector(
      '[data-news-delete-action="confirm"]'
    );

    state.saving = true;

    if (confirmButton) {
      confirmButton.disabled = true;
      confirmButton.textContent = "Menghapus...";
    }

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

      closeNewsDeleteModal();

      notify("Publikasi berhasil dihapus.");

      $("[data-news-admin-form-host]")?.replaceChildren();

      await Promise.all([
        loadNews(),
        loadAllForAdmin()
      ]);

    } catch (error) {
      errorLog("Hapus publikasi:", error);

      closeNewsDeleteModal();

      notify(
        error.message ||
        "Penghapusan gagal. Periksa hak akses Super Admin."
      );

    } finally {
      state.saving = false;

      if (confirmButton) {
        confirmButton.disabled = false;
        confirmButton.textContent = "Ya, Hapus Permanen";
      }
    }
  }


  /* =====================================================
     17. EVENT LISTENERS
     ===================================================== */

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

 
    // -----------------------------------------------------
    // MODAL KONFIRMASI HAPUS PERMANEN
    // -----------------------------------------------------

    ensureDeleteModal();

    const deleteModal = document.getElementById("newsDeleteConfirm");

    deleteModal?.addEventListener("click", event => {
      if (event.target === deleteModal) {
        closeNewsDeleteModal();
        return;
      }

      const button = event.target.closest(
        "[data-news-delete-action]"
      );

      if (!button || button.disabled) return;

      const action = button.dataset.newsDeleteAction;

      if (action === "cancel") {
        closeNewsDeleteModal();
        return;
      }

      if (action === "confirm") {
        confirmDeleteArticle();
      }
    });

    document.addEventListener("keydown", event => {
      if (
        event.key === "Escape" &&
        deleteModal?.classList.contains("open")
      ) {
        closeNewsDeleteModal();
      }
    });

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

        if (
          event.detail?.query !== undefined &&
          elements.search &&
          elements.search.value !== event.detail.query
        ) {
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

      const adminEditButton = target.closest("[data-news-admin-edit]");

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
        const form = $("[data-news-editor]");
        if (form) releasePreviewURLs(form);

        pendingFiles.clear();
        $("[data-news-admin-form-host]")?.replaceChildren();
        return;
      }

      const archiveButton = target.closest("[data-news-archive]");

      if (archiveButton) {
        updateStatus(
          archiveButton.dataset.newsArchive,
          "archived"
        );
        return;
      }

      const publishButton = target.closest("[data-news-publish]");

      if (publishButton) {
        updateStatus(
          publishButton.dataset.newsPublish,
          "published"
        );
        return;
      }

      const deleteButton = target.closest("[data-news-delete]");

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

  /* =====================================================
     18. INISIALISASI
     ===================================================== */

  async function init() {
    const year = $("[data-current-year]");

    if (year) {
      year.textContent = String(new Date().getFullYear());
    }

    installVideoThumbnailStyles();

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
      version: "3.0.3",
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
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

})();

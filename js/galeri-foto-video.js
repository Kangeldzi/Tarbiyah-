
/* ============================================================
   TARBIYAH — GALERI FOTO & VIDEO v2.1.0

   FITUR:
   1. Upload foto dan video langsung ke Galeri.
   2. Import media dari Pembelajaran dan Berita.
   3. Media sumber hanya direferensikan, tidak disalin.
   4. Filter Terbit, Draf, Arsip, dan Semua.
   5. Edit metadata, arsipkan, dan terbitkan kembali.
   6. Hapus metadata hanya untuk Super Admin.
   7. Admin dan Mentor memiliki hak pengelolaan yang sama.
   8. Anggota hanya dapat melihat media Terbit.

   CATATAN:
   Penghapusan metadata Galeri tidak menghapus file sumber.
============================================================ */

(() => {
  "use strict";

  const VERSION = "2.1.0";

  // Mencegah inisialisasi berulang pada versi yang sama.
  if (window.TARBIYAH_GALLERY?.version === VERSION) {
    return;
  }

  const CFG = {
    version: VERSION,

    table: "gallery_items",
    bucket: "gallery-media",

    learningTable: "learning_materials",
    learningBucket: "learning-materials",

    newsTable: "news_articles",
    newsBucket: "news-media",

    signedUrlSeconds: 3600,
    pageSize: 300,
    sourcePageSize: 300,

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
      "Kegiatan",
      "Kajian",
      "Dokumentasi",
      "Pengumuman",
      "Lainnya"
    ],

    statuses: [
      "draft",
      "published",
      "archived"
    ]
  };

  const $ = (selector, root = document) =>
    root?.querySelector(selector) || null;

  const $$ = (selector, root = document) =>
    root ? [...root.querySelectorAll(selector)] : [];

  const clean = value =>
    String(value ?? "").trim();

  const norm = value =>
    clean(value).toLocaleLowerCase("id-ID");

  const esc = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);

  const statusLabel = value => ({
    draft: "Draf",
    published: "Terbit",
    archived: "Arsip"
  })[value] || value;

  const formatDate = value => {
    const date = new Date(value);

    if (!value || Number.isNaN(date.getTime())) {
      return "Tanggal tidak tersedia";
    }

    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Jakarta"
    }).format(date);
  };

  const notify = (message, bad = false) => {
    if (!el.toast) {
      console[bad ? "error" : "info"](
        "[TARBIYAH GALERI]",
        message
      );
      return;
    }

    el.toast.textContent = String(message || "");
    el.toast.style.background = bad
      ? "#8f3030"
      : "#173d32";

    el.toast.classList.add("show");

    clearTimeout(window.__tarbiyahGalleryToast);

    window.__tarbiyahGalleryToast = setTimeout(() => {
      el.toast?.classList.remove("show");
    }, 3200);
  };

  const showMessage = (message, bad = false) => {
    if (!el.message) return;

    el.message.textContent = message;

    el.message.style.color = bad
      ? "#d65a5a"
      : "var(--text-secondary)";
  };

  // ==========================================================
  // STATE
  // ==========================================================

  const state = {
    client: null,
    user: null,

    roles: [],

    isAdmin: false,
    isSuperAdmin: false,

    // Admin dan Mentor boleh posting serta import.
    canPublish: false,

    items: [],
    status: "published",

    loading: false,
    uploading: false,

    urls: new Map(),

    sourceRows: [],
    sourceModule: "learning",
    sourceLoading: false,

    existingSourceKeys: new Set()
  };

  // ==========================================================
  // DOM ELEMENTS
  // ==========================================================

  const el = {
    grid: $("#galleryGrid"),
    count: $("#galleryCount"),

    search: $("#gallerySearch"),
    category: $("#galleryCategory"),
    type: $("#galleryType"),

    admin: $("#galleryAdmin"),
    tabs: $("#galleryAdminFilters"),

    form: $("#galleryUploadForm"),
    title: $("#galleryTitle"),
    description: $("#galleryDescription"),
    uploadCategory: $("#galleryUploadCategory"),
    uploadStatus: $("#galleryUploadStatus"),
    files: $("#galleryFiles"),
    featured: $("#galleryFeatured"),
    preview: $("#galleryUploadPreview"),

    uploadButton: $("#galleryUploadButton"),
    refresh: $("#galleryRefresh"),

    message: $("#galleryFormMessage"),
    role: $("#galleryRole"),

    lightbox: $("#galleryLightbox"),
    lightboxContent: $("#galleryLightboxContent"),
    lightboxCaption: $("#galleryLightboxCaption"),

    toast: $("#galleryToast"),

    sourcePanel: $("#gallerySourcePanel"),
    sourceGrid: $("#gallerySourceGrid"),
    sourceCount: $("#gallerySourceCount"),
    sourceAdd: $("#gallerySourceAdd"),
    sourceRefresh: $("#gallerySourceRefresh")
  };

  // ==========================================================
  // SUPABASE CLIENT
  // ==========================================================

  function getClient() {
    if (window.tarbiyahSupabase) {
      return window.tarbiyahSupabase;
    }

    if (
      window.supabase?.createClient &&
      window.TARBIYAH_CONFIG?.url &&
      window.TARBIYAH_CONFIG?.anonKey
    ) {
      return window.supabase.createClient(
        window.TARBIYAH_CONFIG.url,
        window.TARBIYAH_CONFIG.anonKey
      );
    }

    throw new Error(
      "Supabase client TARBIYAH belum tersedia."
    );
  }

  // ==========================================================
  // ROLE DAN HAK AKSES
  // ==========================================================

  async function loadIdentity() {
    const {
      data,
      error
    } = await state.client.auth.getUser();

    if (error) throw error;

    if (!data?.user) {
      throw new Error(
        "Sesi login tidak ditemukan. Silakan masuk kembali."
      );
    }

    state.user = data.user;

    const {
      data: rows,
      error: roleError
    } = await state.client
      .from("user_roles")
      .select("roles(name)")
      .eq("user_id", state.user.id);

    if (roleError) throw roleError;

    const roles = [];

    (rows || []).forEach(row => {
      const relations = Array.isArray(row.roles)
        ? row.roles
        : [row.roles];

      relations.forEach(relation => {
        if (!relation?.name) return;

        let role = norm(relation.name)
          .replace(/[\s-]+/g, "_");

        // Menyamakan beberapa variasi penamaan role.
        if (role === "superadmin") {
          role = "super_admin";
        }

        roles.push(role);
      });
    });

    state.roles = [...new Set(roles)];

    // Super Admin.
    state.isSuperAdmin =
      state.roles.includes("super_admin");

    // Admin dan Mentor sama-sama pengelola Galeri.
    state.isAdmin =
      state.isSuperAdmin ||
      state.roles.includes("admin") ||
      state.roles.includes("mentor");

    // Hak posting dan import untuk ketiga role pengelola.
    state.canPublish = state.isAdmin;

    // Pengaturan tampilan berdasarkan hak akses.
    if (el.admin) {
      el.admin.hidden = !state.canPublish;
    }

    if (el.tabs) {
      el.tabs.hidden = !state.isAdmin;
    }

    if (el.sourcePanel) {
      el.sourcePanel.hidden = !state.canPublish;
    }

    if (el.role) {
      if (state.isSuperAdmin) {
        el.role.textContent = "SUPER ADMIN";
      } else if (state.roles.includes("admin")) {
        el.role.textContent = "ADMIN";
      } else if (state.roles.includes("mentor")) {
        el.role.textContent = "MENTOR";
      } else {
        el.role.textContent = "ANGGOTA";
      }
    }

    document.body.classList.remove("auth-pending");

    console.info(
      "[TARBIYAH GALERI] Identitas:",
      state.roles,
      {
        canManage: state.isAdmin,
        canPublish: state.canPublish,
        canDelete: state.isSuperAdmin
      }
    );
  }

  // ==========================================================
  // VALIDASI URL DAN STORAGE PATH
  // ==========================================================

  function safeExternal(value) {
    try {
      const url = new URL(
        String(value || "").trim(),
        document.baseURI
      );

      return ["http:", "https:"].includes(url.protocol)
        ? url.href
        : null;
    } catch (_) {
      return null;
    }
  }

  function isSafePath(bucket, path) {
    if (
      typeof path !== "string" ||
      !path ||
      path.startsWith("/") ||
      path.includes("..") ||
      path.includes("\\")
    ) {
      return false;
    }

    if (bucket === CFG.bucket) {
      return /^gallery\/[^/]+\/[^/]+$/.test(path);
    }

    if (bucket === CFG.learningBucket) {
      return /^materials\/[^/]+\/(?:images|thumbnails|videos|files)\/[^/]+$/i.test(path);
    }

    if (bucket === CFG.newsBucket) {
      return /^news\/[^/]+\/(?:images|videos)\/[^/]+$/i.test(path);
    }

    return false;
  }

  async function signedURL(bucket, path) {
    if (bucket === "external") {
      return safeExternal(path);
    }

    if (!isSafePath(bucket, path)) {
      return null;
    }

    const key = `${bucket}:${path}`;
    const cached = state.urls.get(key);

    if (
      cached &&
      cached.expires > Date.now() + 30000
    ) {
      return cached.url;
    }

    const {
      data,
      error
    } = await state.client.storage
      .from(bucket)
      .createSignedUrl(
        path,
        CFG.signedUrlSeconds
      );

    if (error) {
      console.error(
        "[TARBIYAH GALERI] Signed URL gagal:",
        bucket,
        path,
        error
      );

      return null;
    }

    const url = data?.signedUrl || null;

    if (url) {
      state.urls.set(key, {
        url,
        expires:
          Date.now() + CFG.signedUrlSeconds * 1000
      });
    }

    return url;
  }

  // ==========================================================
  // VALIDASI DAN UPLOAD FILE
  // ==========================================================

  function fileExtension(file) {
    const ext = clean(file.name)
      .split(".")
      .pop()
      .toLowerCase();

    const map = {
      "image/jpeg": ["jpg", "jpeg"],
      "image/png": ["png"],
      "image/webp": ["webp"],
      "image/gif": ["gif"],

      "video/mp4": ["mp4"],
      "video/webm": ["webm"],
      "video/quicktime": ["mov"]
    };

    return (map[file.type] || []).includes(ext)
      ? ext
      : (map[file.type] || [])[0] || null;
  }

  function validateFile(file) {
    if (CFG.imageTypes.includes(file.type)) {
      return "photo";
    }

    if (CFG.videoTypes.includes(file.type)) {
      return "video";
    }

    throw new Error(
      `Format file ${file.name} tidak didukung.`
    );
  }

  async function uploadFile(file, id) {
    const mediaType = validateFile(file);
    const ext = fileExtension(file);

    if (!ext) {
      throw new Error(
        "Ekstensi file tidak valid."
      );
    }

    const path =
      `gallery/${id}/${crypto.randomUUID()}.${ext}`;

    const {
      data,
      error
    } = await state.client.storage
      .from(CFG.bucket)
      .upload(path, file, {
        cacheControl: "3600",
        contentType: file.type,
        upsert: false
      });

    if (error) throw error;

    return {
      path: data?.path || path,
      mediaType
    };
  }

  // ==========================================================
  // MEMUAT DATA GALERI
  // ==========================================================

  async function loadItems() {
    if (state.loading || !state.client) return;

    state.loading = true;

    if (el.grid) {
      el.grid.innerHTML =
        '<div class="gallery-state">Memuat dokumentasi Galeri…</div>';
    }

    try {
      let query = state.client
        .from(CFG.table)
        .select("*")
        .order("is_featured", {
          ascending: false
        })
        .order("sort_order", {
          ascending: true
        })
        .order("created_at", {
          ascending: false
        })
        .limit(CFG.pageSize);

      // Anggota hanya dapat membaca media Terbit.
      if (!state.isAdmin) {
        query = query.eq("status", "published");
      } else if (state.status !== "all") {
        query = query.eq("status", state.status);
      }

      const {
        data,
        error
      } = await query;

      if (error) throw error;

      state.items = Array.isArray(data)
        ? data
        : [];

      await render();

      console.info(
        "[TARBIYAH GALERI] Media dimuat:",
        state.items.length
      );
    } catch (error) {
      console.error(
        "[TARBIYAH GALERI] Load:",
        error
      );

      if (el.grid) {
        el.grid.innerHTML = `
          <div class="gallery-state">
            Galeri belum dapat dimuat.<br>
            ${esc(
              error.message ||
              "Periksa koneksi dan RLS."
            )}
          </div>
        `;
      }

      if (el.count) {
        el.count.textContent = "Gagal memuat";
      }
    } finally {
      state.loading = false;
    }
  }

  // ==========================================================
  // FILTER GALERI
  // ==========================================================

  function filteredItems() {
    const query = norm(el.search?.value);
    const category = norm(el.category?.value);
    const type = el.type?.value;

    return state.items.filter(item =>
      (!category ||
        norm(item.category) === category) &&

      (!type ||
        item.media_type === type) &&

      (
        !query ||
        norm([
          item.title,
          item.description,
          item.category,
          item.source_module
        ].join(" ")).includes(query)
      )
    );
  }

  function sourceLabel(item) {
    if (item.source_module === "learning") {
      return "Pembelajaran";
    }

    if (item.source_module === "news") {
      return "Berita & Pengumuman";
    }

    return "Upload Galeri";
  }

  // ==========================================================
  // RENDER GALERI
  // ==========================================================

  async function render() {
    if (!el.grid) return;

    const items = filteredItems();

    if (el.count) {
      el.count.textContent =
        `${items.length} media`;
    }

    if (!items.length) {
      el.grid.innerHTML = `
        <div class="gallery-state">
          ${
            state.isAdmin &&
            state.status !== "published"
              ? "Belum ada media pada daftar ini."
              : "Belum ada dokumentasi yang diterbitkan."
          }
        </div>
      `;

      return;
    }

    el.grid.innerHTML = items.map(item => `
      <article
        class="gallery-card"
        data-gallery-card="${esc(item.id)}"
      >
        <div
          class="gallery-media"
          data-gallery-open="${esc(item.id)}"
        >
          <span class="gallery-media-placeholder">
            ${
              item.media_type === "video"
                ? "▶"
                : "▧"
            }
          </span>

          ${
            item.is_featured
              ? '<span class="gallery-featured">✦ UNGGULAN</span>'
              : ""
          }

          ${
            item.media_type === "video"
              ? '<span class="gallery-play">▶ Video</span>'
              : ""
          }
        </div>

        <div class="gallery-card-body">
          <div class="gallery-card-meta">
            <span class="gallery-category">
              ${esc(item.category)}
            </span>

            <time>
              ${esc(formatDate(item.created_at))}
            </time>
          </div>

          <h3>${esc(item.title)}</h3>

          <p>
            ${esc(
              item.description ||
              "Dokumentasi TARBIYAH."
            )}
          </p>

          <span class="gallery-origin">
            ${esc(sourceLabel(item))}
          </span>

          ${
            state.isAdmin
              ? `
                <span class="gallery-status">
                  ${esc(statusLabel(item.status))}
                </span>

                <div class="gallery-card-actions">
                  <button
                    type="button"
                    data-gallery-edit="${esc(item.id)}"
                  >Edit</button>

                  ${
                    item.status !== "published"
                      ? `
                        <button
                          type="button"
                          data-gallery-publish="${esc(item.id)}"
                        >Terbitkan</button>
                      `
                      : `
                        <button
                          type="button"
                          data-gallery-archive="${esc(item.id)}"
                        >Arsipkan</button>
                      `
                  }

                  ${
                    state.isSuperAdmin
                      ? `
                        <button
                          type="button"
                          class="danger"
                          data-gallery-delete="${esc(item.id)}"
                        >Hapus metadata</button>
                      `
                      : ""
                  }
                </div>
              `
              : ""
          }
        </div>
      </article>
    `).join("");

    await Promise.all(items.map(async item => {
      const url = await signedURL(
        item.storage_bucket,
        item.storage_path
      );

      if (!url) return;

      const card = $(
        `[data-gallery-card="${CSS.escape(String(item.id))}"]`,
        el.grid
      );

      const media = card?.querySelector(
        ".gallery-media"
      );

      if (!media) return;

      let node;

      if (item.media_type === "video") {
        node = document.createElement("video");

        node.src = url;
        node.muted = true;
        node.playsInline = true;
        node.preload = "metadata";
      } else {
        node = document.createElement("img");

        node.src = url;
        node.alt = item.title || "Foto Galeri";
        node.loading = "lazy";
      }

      media.querySelector(
        ".gallery-media-placeholder"
      )?.remove();

      media.prepend(node);
    }));
  }

  // ==========================================================
  // YOUTUBE
  // ==========================================================

  function youtubeEmbed(value) {
    try {
      const url = new URL(value);

      const host = url.hostname
        .toLowerCase()
        .replace(/^www\./, "");

      let id = null;

      if (host === "youtu.be") {
        id = url.pathname
          .split("/")
          .filter(Boolean)[0];
      } else if (
        [
          "youtube.com",
          "m.youtube.com",
          "youtube-nocookie.com"
        ].includes(host)
      ) {
        if (url.pathname === "/watch") {
          id = url.searchParams.get("v");
        } else if (
          /^\/(embed|shorts|live)\//.test(url.pathname)
        ) {
          id = url.pathname.split("/")[2];
        }
      }

      return /^[A-Za-z0-9_-]{11}$/.test(id || "")
        ? `https://www.youtube-nocookie.com/embed/${id}`
        : null;
    } catch (_) {
      return null;
    }
  }

  // ==========================================================
  // LIGHTBOX
  // ==========================================================

  async function openLightbox(id) {
    if (
      !el.lightbox ||
      !el.lightboxContent ||
      !el.lightboxCaption
    ) {
      return;
    }

    const item = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!item) return;

    const url = await signedURL(
      item.storage_bucket,
      item.storage_path
    );

    if (!url) {
      notify(
        "Media tidak dapat dibuka. Periksa akses bucket sumber.",
        true
      );

      return;
    }

    el.lightboxContent.innerHTML = "";

    let node;

    if (
      item.media_type === "video" &&
      item.storage_bucket === "external" &&
      youtubeEmbed(url)
    ) {
      node = document.createElement("iframe");

      node.src = youtubeEmbed(url);
      node.title = item.title || "Video";

      node.allow =
        "accelerometer; autoplay; encrypted-media; picture-in-picture";

      node.allowFullscreen = true;
    } else if (item.media_type === "video") {
      node = document.createElement("video");

      node.src = url;
      node.controls = true;
      node.autoplay = true;
      node.playsInline = true;
    } else {
      node = document.createElement("img");

      node.src = url;
      node.alt = item.title || "Foto";
    }

    el.lightboxContent.append(node);

    el.lightboxCaption.textContent =
      `${item.title || ""} · ${sourceLabel(item)}`;

    el.lightbox.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    if (!el.lightbox) return;

    el.lightbox.hidden = true;

    if (el.lightboxContent) {
      el.lightboxContent.innerHTML = "";
    }

    document.body.style.overflow = "";
  }

  // ==========================================================
  // UPLOAD MEDIA BARU
  // Super Admin, Admin, dan Mentor.
  // ==========================================================

  async function saveUpload(event) {
    event?.preventDefault();

    if (!state.canPublish || state.uploading) {
      return;
    }

    if (
      !el.files ||
      !el.uploadStatus ||
      !el.uploadCategory
    ) {
      notify(
        "Form upload belum tersedia dengan lengkap.",
        true
      );

      return;
    }

    const files = [...(el.files.files || [])];

    if (!files.length) {
      showMessage(
        "Pilih minimal satu foto atau video.",
        true
      );

      return;
    }

    state.uploading = true;

    if (el.uploadButton) {
      el.uploadButton.disabled = true;
    }

    if (el.refresh) {
      el.refresh.disabled = true;
    }

    showMessage(
      `Menyiapkan ${files.length} file…`
    );

    let success = 0;
    const failures = [];

    try {
      for (const file of files) {
        let uploaded = null;

        try {
          const id = crypto.randomUUID();

          uploaded = await uploadFile(file, id);

          const status = el.uploadStatus.value;

          if (!CFG.statuses.includes(status)) {
            throw new Error(
              "Status publikasi tidak valid."
            );
          }

          const payload = {
            id,

            title:
              clean(el.title?.value) ||
              file.name.replace(/\.[^.]+$/, ""),

            description:
              clean(el.description?.value) || null,

            category: el.uploadCategory.value,

            media_type: uploaded.mediaType,

            storage_bucket: CFG.bucket,
            storage_path: uploaded.path,

            source_module: "gallery",
            source_record_id: null,

            thumbnail_bucket: null,
            thumbnail_path: null,

            status,

            is_featured:
              Boolean(el.featured?.checked),

            sort_order: 0,

            uploaded_by: state.user.id,

            published_by:
              status === "published"
                ? state.user.id
                : null,

            published_at:
              status === "published"
                ? new Date().toISOString()
                : null
          };

          const {
            error
          } = await state.client
            .from(CFG.table)
            .insert(payload);

          if (error) throw error;

          success++;
        } catch (error) {
          failures.push(
            `${file.name}: ${error.message || "gagal"}`
          );

          /*
           * Penghapusan file Storage hanya dilakukan
           * oleh Super Admin.
           *
           * Admin dan Mentor tidak diberi hak DELETE.
           * Karena itu, file yang sudah ter-upload tetapi
           * gagal disimpan sebagai metadata tidak dihapus
           * secara otomatis oleh role tersebut.
           */
          if (
            uploaded?.path &&
            state.isSuperAdmin
          ) {
            const {
              error: cleanupError
            } = await state.client.storage
              .from(CFG.bucket)
              .remove([uploaded.path]);

            if (cleanupError) {
              console.warn(
                "[TARBIYAH GALERI] Cleanup gagal:",
                cleanupError
              );
            }
          } else if (uploaded?.path) {
            console.warn(
              "[TARBIYAH GALERI] File ter-upload tetapi metadata gagal disimpan. Perlu pemeriksaan Super Admin:",
              uploaded.path
            );
          }
        }
      }

      if (success > 0) {
        el.form?.reset();

        if (el.preview) {
          el.preview.textContent = "";
        }

        await loadItems();
      }

      const message =
        `${success} dari ${files.length} file berhasil disimpan.`;

      showMessage(
        failures.length
          ? `${message} ${failures.join(" | ")}`
          : message,
        failures.length > 0
      );

      notify(
        message,
        failures.length > 0
      );
    } finally {
      state.uploading = false;

      if (el.uploadButton) {
        el.uploadButton.disabled = false;
      }

      if (el.refresh) {
        el.refresh.disabled = false;
      }
    }
  }

  // ==========================================================
  // EDIT METADATA
  // Super Admin, Admin, dan Mentor.
  // ==========================================================

  function editItem(id) {
    if (!state.isAdmin) return;

    const item = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!item) return;

    const title = prompt(
      "Ubah judul media:",
      item.title || ""
    );

    if (title === null) return;

    const description = prompt(
      "Ubah deskripsi:",
      item.description || ""
    );

    if (description === null) return;

    const category = prompt(
      "Kategori (Kegiatan, Kajian, Dokumentasi, Pengumuman, Lainnya):",
      item.category || "Kegiatan"
    );

    if (category === null) return;

    if (!CFG.categories.includes(category.trim())) {
      notify(
        "Kategori tidak sesuai pilihan.",
        true
      );

      return;
    }

    updateItem(id, {
      title: clean(title),
      description: clean(description) || null,
      category: category.trim()
    });
  }

  async function updateItem(id, patch) {
    if (!state.isAdmin) return;

    try {
      const {
        data,
        error
      } = await state.client
        .from(CFG.table)
        .update({
          ...patch,
          updated_at: new Date().toISOString()
        })
        .eq("id", id)
        .select("id")
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        throw new Error(
          "Tidak ada metadata yang diperbarui. Periksa policy UPDATE."
        );
      }

      notify(
        "Metadata Galeri berhasil diperbarui."
      );

      await loadItems();
    } catch (error) {
      console.error(
        "[TARBIYAH GALERI] Update:",
        error
      );

      notify(
        error.message ||
        "Perubahan gagal disimpan.",
        true
      );
    }
  }

  // ==========================================================
  // ARSIPKAN / TERBITKAN KEMBALI
  // Super Admin, Admin, dan Mentor.
  // ==========================================================

  async function setStatus(id, status) {
    if (!state.isAdmin) return;

    if (!CFG.statuses.includes(status)) {
      notify(
        "Status media tidak valid.",
        true
      );

      return;
    }

    const item = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!item) return;

    const patch = {
      status,
      updated_at: new Date().toISOString()
    };

    if (status === "published") {
      patch.published_by = state.user.id;
      patch.published_at = new Date().toISOString();
    }

    if (!confirm(
      `Ubah status media "${item.title}" menjadi ${statusLabel(status)}?`
    )) {
      return;
    }

    await updateItem(id, patch);
  }

  // ==========================================================
  // HAPUS METADATA
  // KHUSUS SUPER ADMIN.
  // Tidak menghapus file Storage.
  // ==========================================================

  async function deleteMetadata(id) {
    if (!state.isSuperAdmin) {
      notify(
        "Hanya Super Admin yang dapat menghapus metadata.",
        true
      );

      return;
    }

    const item = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!item) return;

    if (!confirm(
      `Hapus metadata "${item.title}" dari Galeri?\n\n` +
      "File asli di Storage sumber TIDAK akan dihapus."
    )) {
      return;
    }

    try {
      const {
        error
      } = await state.client
        .from(CFG.table)
        .delete()
        .eq("id", id);

      if (error) throw error;

      notify(
        "Metadata dihapus. File asli tetap aman."
      );

      await loadItems();
    } catch (error) {
      console.error(
        "[TARBIYAH GALERI] Delete:",
        error
      );

      notify(
        error.message ||
        "Gagal menghapus metadata.",
        true
      );
    }
  }

  // ==========================================================
  // MEDIA SUMBER: PEMBELAJARAN DAN BERITA
  // ==========================================================

  function mediaCandidate({
    module,
    recordId,
    title,
    description,
    category,
    bucket,
    path,
    type,
    sourceDate
  }) {
    const external =
      bucket === "external"
        ? safeExternal(path)
        : null;

    if (
      bucket === "external" &&
      !external
    ) {
      return null;
    }

    if (
      bucket !== "external" &&
      !isSafePath(bucket, path)
    ) {
      return null;
    }

    return {
      key:
        `${module}|${recordId}|${bucket}|${path}`,

      source_module: module,
      source_record_id: recordId,

      title:
        clean(title) || "Dokumentasi",

      description:
        clean(description) || null,

      category:
        mapCategory(category, module),

      storage_bucket: bucket,
      storage_path: path,

      media_type: type,

      source_date: sourceDate || null
    };
  }

  function mapCategory(value, module) {
    const category = norm(value);

    if (
      category.includes("kajian") ||
      category.includes("tauhid") ||
      category.includes("akidah")
    ) {
      return "Kajian";
    }

    if (
      category.includes("pengumuman") ||
      category.includes("informasi")
    ) {
      return "Pengumuman";
    }

    if (
      category.includes("kegiatan") ||
      category.includes("berita")
    ) {
      return "Kegiatan";
    }

    return module === "learning"
      ? "Kajian"
      : "Dokumentasi";
  }

  // ----------------------------------------------------------
  // Ambil foto/video dari HTML konten sumber.
  // ----------------------------------------------------------

  function extractHTMLMedia(html, options) {
    const output = [];

    const doc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    const {
      module,
      record,
      bucket
    } = options;

    const add = (path, type) => {
      const storageBucket =
        path && /^https?:\/\//i.test(path)
          ? "external"
          : bucket;

      const candidate = mediaCandidate({
        module,

        recordId: record.id,
        title: record.title,

        description:
          record.description ||
          record.excerpt,

        category: record.category,

        bucket: storageBucket,
        path,
        type,

        sourceDate:
          record.published_at ||
          record.created_at
      });

      if (candidate) {
        output.push(candidate);
      }
    };

    doc.querySelectorAll("img").forEach(node => {
      const path =
        node.getAttribute("data-storage-path") ||
        node.getAttribute("src");

      if (path) {
        add(path, "photo");
      }
    });

    doc.querySelectorAll("video").forEach(video => {
      const path =
        video.getAttribute("data-storage-path") ||
        video.getAttribute("src") ||
        video.querySelector("source")
          ?.getAttribute("data-storage-path") ||
        video.querySelector("source")
          ?.getAttribute("src");

      if (path) {
        add(path, "video");
      }
    });

    doc.querySelectorAll(
      "source[data-storage-path], source[src]"
    ).forEach(source => {
      if (source.closest("video")) return;

      const path =
        source.getAttribute("data-storage-path") ||
        source.getAttribute("src");

      if (path) {
        add(path, "video");
      }
    });

    return output;
  }

  // ----------------------------------------------------------
  // Ambil media dari Pembelajaran.
  // ----------------------------------------------------------

  function collectLearning(row) {
    const output = [];

    const base = {
      module: "learning",
      record: row,
      bucket: CFG.learningBucket
    };

    const type = norm(
      row.material_type || row.type
    );

    const file = clean(row.file_url);

    if (type === "video" && file) {
      const external = safeExternal(file);

      const candidate = mediaCandidate({
        module: "learning",
        recordId: row.id,

        title: row.title,
        description: row.description,
        category: row.category,

        bucket: external
          ? "external"
          : CFG.learningBucket,

        path: file,
        type: "video",

        sourceDate: row.created_at
      });

      if (candidate) {
        output.push(candidate);
      }
    }

    const thumbnail = clean(row.thumbnail_url);

    if (thumbnail) {
      const thumbnailBucket = isSafePath(
        CFG.learningBucket,
        thumbnail
      )
        ? CFG.learningBucket
        : "external";

      const candidate = mediaCandidate({
        module: "learning",
        recordId: row.id,

        title: row.title,
        description: row.description,
        category: row.category,

        bucket: thumbnailBucket,
        path: thumbnail,
        type: "photo",

        sourceDate: row.created_at
      });

      if (candidate) {
        output.push(candidate);
      }
    }

    output.push(
      ...extractHTMLMedia(row.content, base)
    );

    return output;
  }

  // ----------------------------------------------------------
  // Ambil media dari Berita.
  // ----------------------------------------------------------

  function collectNews(row) {
    const output = [];

    const cover = clean(row.cover_url);

    if (cover) {
      const isExternal =
        !!safeExternal(cover);

      const candidate = mediaCandidate({
        module: "news",
        recordId: row.id,

        title: row.title,
        description: row.excerpt,
        category: row.category,

        bucket: isExternal
          ? "external"
          : CFG.newsBucket,

        path: cover,
        type: "photo",

        sourceDate:
          row.published_at ||
          row.created_at
      });

      if (candidate) {
        output.push(candidate);
      }
    }

    output.push(
      ...extractHTMLMedia(row.content, {
        module: "news",
        record: row,
        bucket: CFG.newsBucket
      })
    );

    return output;
  }

  // ==========================================================
  // MEMUAT MEDIA SUMBER
  // Super Admin, Admin, dan Mentor.
  // ==========================================================

  async function loadSourceMedia() {
    if (
      !state.canPublish ||
      state.sourceLoading
    ) {
      return;
    }

    if (
      !el.sourceGrid ||
      !el.sourceCount
    ) {
      return;
    }

    state.sourceLoading = true;

    el.sourceGrid.innerHTML =
      '<div class="gallery-state">Mengambil media sumber…</div>';

    el.sourceCount.textContent = "Memuat…";

    try {
      let rows = [];
      const candidates = [];

      if (state.sourceModule === "learning") {
        const {
          data,
          error
        } = await state.client
          .from(CFG.learningTable)
          .select("*")
          .order("created_at", {
            ascending: false
          })
          .limit(CFG.sourcePageSize);

        if (error) throw error;

        rows = data || [];

        rows.forEach(row => {
          candidates.push(
            ...collectLearning(row)
          );
        });
      } else if (state.sourceModule === "news") {
        const {
          data,
          error
        } = await state.client
          .from(CFG.newsTable)
          .select("*")
          .order("created_at", {
            ascending: false
          })
          .limit(CFG.sourcePageSize);

        if (error) throw error;

        rows = data || [];

        rows.forEach(row => {
          candidates.push(
            ...collectNews(row)
          );
        });
      }

      // Hilangkan media sumber yang duplikat.
      const unique = new Map();

      candidates.forEach(candidate => {
        unique.set(candidate.key, candidate);
      });

      state.sourceRows = [
        ...unique.values()
      ];

      // Periksa media yang sudah pernah diimport.
      const {
        data: linked,
        error: linkedError
      } = await state.client
        .from(CFG.table)
        .select(
          "source_module,source_record_id,storage_bucket,storage_path"
        )
        .not(
          "source_record_id",
          "is",
          null
        )
        .limit(1000);

      if (linkedError) throw linkedError;

      state.existingSourceKeys = new Set(
        (linked || []).map(item =>
          `${item.source_module}|${item.source_record_id}|${item.storage_bucket}|${item.storage_path}`
        )
      );

      if (!state.sourceRows.length) {
        el.sourceGrid.innerHTML = `
          <div class="gallery-state">
            Belum ditemukan foto/video pada modul sumber ini.
          </div>
        `;
      } else {
        await renderSourceRows();
      }

      el.sourceCount.textContent =
        `${state.sourceRows.length} media ditemukan dari ${rows.length} data`;
    } catch (error) {
      console.error(
        "[TARBIYAH GALERI] Sumber media:",
        error
      );

      el.sourceGrid.innerHTML = `
        <div class="gallery-state">
          Media sumber gagal dimuat.<br>
          ${esc(
            error.message ||
            "Periksa akses tabel sumber."
          )}
        </div>
      `;

      el.sourceCount.textContent =
        "Gagal memuat";
    } finally {
      state.sourceLoading = false;
    }
  }

  // ==========================================================
  // RENDER PILIHAN MEDIA SUMBER
  // ==========================================================

  async function renderSourceRows() {
    if (!el.sourceGrid) return;

    const existing = state.existingSourceKeys;

    el.sourceGrid.innerHTML =
      state.sourceRows.map((row, index) => {
        const imported = existing.has(row.key);

        return `
          <label class="gallery-source-card ${
            imported ? "is-imported" : ""
          }">
            <input
              type="checkbox"
              value="${index}"
              ${imported ? "disabled" : ""}
            >

            <span class="gallery-source-icon">
              ${row.media_type === "video" ? "▶" : "▧"}
            </span>

            <span class="gallery-source-info">
              <strong>${esc(row.title)}</strong>

              <small>
                ${
                  row.media_type === "video"
                    ? "Video"
                    : "Foto"
                }

                · ${esc(row.category)}

                · ${
                  esc(
                    row.source_module === "learning"
                      ? "Pembelajaran"
                      : "Berita & Pengumuman"
                  )
                }
              </small>

              ${
                imported
                  ? "<em>Sudah ada di Galeri</em>"
                  : ""
              }
            </span>
          </label>
        `;
      }).join("");

    await Promise.all(
      state.sourceRows.map(async (row, index) => {
        const input = $(
          `.gallery-source-card input[value="${index}"]`,
          el.sourceGrid
        );

        const card = input?.closest(
          ".gallery-source-card"
        );

        if (!card) return;

        const url = await signedURL(
          row.storage_bucket,
          row.storage_path
        );

        if (!url) return;

        const icon = card.querySelector(
          ".gallery-source-icon"
        );

        if (!icon) return;

        if (row.media_type === "video") {
          const videoIcon =
            document.createElement("span");

          videoIcon.textContent = "▶";

          icon.replaceChildren(videoIcon);
        } else {
          const image =
            document.createElement("img");

          image.src = url;
          image.alt = "";
          image.loading = "lazy";

          icon.replaceChildren(image);
        }
      })
    );
  }

  // ==========================================================
  // IMPORT MEDIA SUMBER KE GALERI
  // Super Admin, Admin, dan Mentor.
  // ==========================================================

  async function addSourceMedia() {
    if (!state.canPublish) return;

    if (!el.sourceGrid || !el.sourceAdd) {
      return;
    }

    const selected = $$(
      ".gallery-source-card input:checked",
      el.sourceGrid
    )
      .map(input =>
        state.sourceRows[Number(input.value)]
      )
      .filter(Boolean);

    if (!selected.length) {
      notify(
        "Pilih minimal satu media sumber.",
        true
      );

      return;
    }

    el.sourceAdd.disabled = true;

    let success = 0;
    let skipped = 0;

    const failures = [];

    const status = el.uploadStatus?.value ||
      "draft";

    try {
      if (!CFG.statuses.includes(status)) {
        throw new Error(
          "Status publikasi tidak valid."
        );
      }

      for (const row of selected) {
        try {
          // Pemeriksaan ulang agar tidak terjadi duplikasi.
          const {
            data: found,
            error: findError
          } = await state.client
            .from(CFG.table)
            .select("id")
            .eq(
              "source_module",
              row.source_module
            )
            .eq(
              "source_record_id",
              row.source_record_id
            )
            .eq(
              "storage_bucket",
              row.storage_bucket
            )
            .eq(
              "storage_path",
              row.storage_path
            )
            .limit(1);

          if (findError) throw findError;

          if (found?.length) {
            skipped++;
            state.existingSourceKeys.add(row.key);
            continue;
          }

          const payload = {
            id: crypto.randomUUID(),

            title: row.title,
            description: row.description,
            category: row.category,

            media_type: row.media_type,

            storage_bucket: row.storage_bucket,
            storage_path: row.storage_path,

            source_module: row.source_module,
            source_record_id: row.source_record_id,

            thumbnail_bucket: null,
            thumbnail_path: null,

            status,

            is_featured: false,
            sort_order: 0,

            uploaded_by: state.user.id,

            published_by:
              status === "published"
                ? state.user.id
                : null,

            published_at:
              status === "published"
                ? new Date().toISOString()
                : null
          };

          const {
            error
          } = await state.client
            .from(CFG.table)
            .insert(payload);

          if (error) throw error;

          success++;

          state.existingSourceKeys.add(row.key);
        } catch (error) {
          failures.push(
            error.message ||
            "Gagal menambahkan media."
          );
        }
      }

      await loadItems();
      await renderSourceRows();

      const message =
        `${success} media baru berhasil ditambahkan ke Galeri.` +
        (skipped
          ? ` ${skipped} media dilewati karena sudah ada.`
          : "");

      notify(
        message,
        failures.length > 0
      );

      showMessage(
        failures.length
          ? `${message} ${failures.join(" | ")}`
          : message,
        failures.length > 0
      );
    } catch (error) {
      console.error(
        "[TARBIYAH GALERI] Import:",
        error
      );

      notify(
        error.message ||
        "Import media gagal.",
        true
      );
    } finally {
      el.sourceAdd.disabled = false;
    }
  }

  // ==========================================================
  // EVENT LISTENERS
  // ==========================================================

  function bindEvents() {
    // Form upload.
    el.form?.addEventListener(
      "submit",
      saveUpload
    );

    // Refresh Galeri.
    el.refresh?.addEventListener(
      "click",
      loadItems
    );

    // Filter Galeri.
    [
      el.search,
      el.category,
      el.type
    ].filter(Boolean).forEach(input => {
      input.addEventListener(
        input === el.search
          ? "input"
          : "change",
        render
      );
    });

    // Preview nama file yang dipilih.
    el.files?.addEventListener(
      "change",
      () => {
        const files = [...(el.files.files || [])];

        if (!el.preview) return;

        el.preview.textContent = files.length
          ? files.map(file =>
              `${file.name} (${(
                file.size / 1048576
              ).toFixed(2)} MB)`
            ).join(" • ")
          : "";
      }
    );

    // Filter status Draf, Terbit, Arsip, Semua.
    el.tabs?.addEventListener(
      "click",
      async event => {
        const button = event.target.closest(
          "[data-gallery-status]"
        );

        if (!button || !state.isAdmin) return;

        const status =
          button.dataset.galleryStatus;

        if (
          status !== "all" &&
          !CFG.statuses.includes(status)
        ) {
          return;
        }

        state.status = status;

        el.tabs
          .querySelectorAll("button")
          .forEach(item => {
            item.classList.toggle(
              "active",
              item === button
            );
          });

        await loadItems();
      }
    );

    // Aksi kartu Galeri.
    el.grid?.addEventListener(
      "click",
      event => {
        const target = event.target.closest(
          "[data-gallery-open]," +
          "[data-gallery-edit]," +
          "[data-gallery-publish]," +
          "[data-gallery-archive]," +
          "[data-gallery-delete]"
        );

        if (!target) return;

        if (target.dataset.galleryOpen) {
          openLightbox(
            target.dataset.galleryOpen
          );

        } else if (target.dataset.galleryEdit) {
          if (!state.isAdmin) return;

          editItem(
            target.dataset.galleryEdit
          );

        } else if (target.dataset.galleryPublish) {
          if (!state.isAdmin) return;

          setStatus(
            target.dataset.galleryPublish,
            "published"
          );

        } else if (target.dataset.galleryArchive) {
          if (!state.isAdmin) return;

          setStatus(
            target.dataset.galleryArchive,
            "archived"
          );

        } else if (target.dataset.galleryDelete) {
          if (!state.isSuperAdmin) return;

          deleteMetadata(
            target.dataset.galleryDelete
          );
        }
      }
    );

    // Pilihan sumber Pembelajaran / Berita.
    el.sourcePanel?.addEventListener(
      "click",
      async event => {
        const button = event.target.closest(
          "[data-gallery-source]"
        );

        if (!button || !state.canPublish) {
          return;
        }

        const module =
          button.dataset.gallerySource;

        if (
          !["learning", "news"].includes(module)
        ) {
          return;
        }

        state.sourceModule = module;

        el.sourcePanel
          .querySelectorAll("[data-gallery-source]")
          .forEach(item => {
            item.classList.toggle(
              "active",
              item === button
            );
          });

        await loadSourceMedia();
      }
    );

    // Tambahkan media sumber.
    el.sourceAdd?.addEventListener(
      "click",
      addSourceMedia
    );

    // Refresh media sumber.
    el.sourceRefresh?.addEventListener(
      "click",
      loadSourceMedia
    );

    // Tutup lightbox.
    $("#galleryLightboxClose")?.addEventListener(
      "click",
      closeLightbox
    );

    el.lightbox?.addEventListener(
      "click",
      event => {
        if (event.target === el.lightbox) {
          closeLightbox();
        }
      }
    );

    // Tombol Escape untuk menutup lightbox.
    document.addEventListener(
      "keydown",
      event => {
        if (
          event.key === "Escape" &&
          el.lightbox &&
          !el.lightbox.hidden
        ) {
          closeLightbox();
        }
      }
    );
  }

  // ==========================================================
  // INITIALIZATION
  // ==========================================================

  async function initialize() {
    try {
      if (!el.grid) {
        throw new Error(
          "Elemen #galleryGrid tidak ditemukan pada halaman."
        );
      }

      state.client = getClient();

      await loadIdentity();

      bindEvents();

      await loadItems();

      // Hanya pengelola Galeri yang mengambil media sumber.
      if (state.canPublish) {
        await loadSourceMedia();
      }

      console.info(
        `[TARBIYAH GALERI] v${VERSION} siap.`,
        state.roles
      );
    } catch (error) {
      console.error(
        "[TARBIYAH GALERI] Inisialisasi:",
        error
      );

      if (el.grid) {
        el.grid.innerHTML = `
          <div class="gallery-state">
            Galeri tidak dapat diinisialisasi.<br>
            ${esc(
              error.message ||
              "Periksa autentikasi dan konfigurasi."
            )}
          </div>
        `;
      }

      notify(
        error.message ||
        "Modul Galeri gagal dimuat.",
        true
      );
    }
  }

  // ==========================================================
  // FOOTER YEAR
  // ==========================================================

  const year = $("#galleryYear");

  if (year) {
    year.textContent =
      new Date().getFullYear();
  }

  // ==========================================================
  // PUBLIC API
  // ==========================================================

  window.TARBIYAH_GALLERY = {
    version: VERSION,

    refresh: loadItems,

    refreshSources: loadSourceMedia,

    getAccess() {
      return {
        roles: [...state.roles],

        isSuperAdmin: state.isSuperAdmin,
        isAdmin: state.isAdmin,

        canPublish: state.canPublish,

        canDelete: state.isSuperAdmin
      };
    }
  };

  // ==========================================================
  // START
  // ==========================================================

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      initialize,
      { once: true }
    );
  } else {
    initialize();
  }

})();

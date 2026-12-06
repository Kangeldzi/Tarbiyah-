/* ============================================================
   TARBIYAH — GALERI FOTO & VIDEO v2.0.0
   Integrasi media sumber: learning_materials + news_articles.
   Media sumber direferensikan, tidak disalin ke gallery-media.
   Penghapusan metadata galeri tidak menghapus file sumber.
============================================================ */
(() => {
  "use strict";

  if (window.TARBIYAH_GALLERY?.version === "2.0.0") return;

  const CFG = {
    version: "2.0.0",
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
    ]
  };

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  const state = {
    client: null,
    user: null,
    roles: [],
    isAdmin: false,
    isSuperAdmin: false,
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

  const clean = v => String(v ?? "").trim();
  const norm = v => clean(v).toLocaleLowerCase("id-ID");

  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);

  const statusLabel = v => ({
    draft: "Draf",
    published: "Terbit",
    archived: "Arsip"
  })[v] || v;

  const formatDate = v => {
    const d = new Date(v);

    return !v || Number.isNaN(d.getTime())
      ? "Tanggal tidak tersedia"
      : new Intl.DateTimeFormat("id-ID", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Jakarta"
        }).format(d);
  };

  const notify = (msg, bad = false) => {
    if (!el.toast) return;

    el.toast.textContent = String(msg || "");
    el.toast.style.background = bad ? "#8f3030" : "#173d32";
    el.toast.classList.add("show");

    clearTimeout(window.__tarbiyahGalleryToast);

    window.__tarbiyahGalleryToast = setTimeout(
      () => el.toast.classList.remove("show"),
      3200
    );
  };

  const showMessage = (msg, bad = false) => {
    if (!el.message) return;

    el.message.textContent = msg;
    el.message.style.color = bad
      ? "#d65a5a"
      : "var(--text-secondary)";
  };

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

  async function loadIdentity() {
    const { data, error } = await state.client.auth.getUser();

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

    (rows || []).forEach(r => {
      const rel = Array.isArray(r.roles)
        ? r.roles
        : [r.roles];

      rel.forEach(x => {
        if (x?.name) {
          roles.push(
            norm(x.name).replace(/\s+/g, "_")
          );
        }
      });
    });

    state.roles = [...new Set(roles)];

    state.isSuperAdmin =
      state.roles.includes("super_admin");

    state.isAdmin =
      state.isSuperAdmin ||
      state.roles.includes("admin");

    if (el.admin) el.admin.hidden = !state.isAdmin;
    if (el.tabs) el.tabs.hidden = !state.isAdmin;

    if (el.role) {
      el.role.textContent = state.isSuperAdmin
        ? "SUPER ADMIN"
        : state.isAdmin
          ? "ADMIN"
          : state.roles.join(", ").toUpperCase();
    }

    document.body.classList.remove("auth-pending");
  }

  function safeExternal(value) {
    try {
      const u = new URL(
        String(value || "").trim(),
        document.baseURI
      );

      return ["http:", "https:"].includes(u.protocol)
        ? u.href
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

    if (!isSafePath(bucket, path)) return null;

    const key = `${bucket}:${path}`;
    const cached = state.urls.get(key);

    if (cached && cached.expires > Date.now() + 30000) {
      return cached.url;
    }

    const {
      data,
      error
    } = await state.client.storage
      .from(bucket)
      .createSignedUrl(path, CFG.signedUrlSeconds);

    if (error) {
      console.error(
        "[TARBIYAH GALERI] Signed URL gagal",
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
        expires: Date.now() + CFG.signedUrlSeconds * 1000
      });
    }

    return url;
  }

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
    if (CFG.imageTypes.includes(file.type)) return "photo";
    if (CFG.videoTypes.includes(file.type)) return "video";

    throw new Error(
      `Format file ${file.name} tidak didukung.`
    );
  }

  async function uploadFile(file, id) {
    const mediaType = validateFile(file);
    const ext = fileExtension(file);

    if (!ext) {
      throw new Error("Ekstensi file tidak valid.");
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

  async function loadItems() {
    if (state.loading) return;

    state.loading = true;

    if (el.grid) {
      el.grid.innerHTML =
        '<div class="gallery-state">Memuat dokumentasi Galeri…</div>';
    }

    try {
      let q = state.client
        .from(CFG.table)
        .select("*")
        .order("is_featured", { ascending: false })
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(CFG.pageSize);

      if (!state.isAdmin) {
        q = q.eq("status", "published");
      } else if (state.status !== "all") {
        q = q.eq("status", state.status);
      }

      const { data, error } = await q;

      if (error) throw error;

      state.items = Array.isArray(data) ? data : [];

      await render();

      console.info(
        "[TARBIYAH GALERI] Media dimuat:",
        state.items.length
      );
    } catch (error) {
      console.error("[TARBIYAH GALERI] Load:", error);

      if (el.grid) {
        el.grid.innerHTML = `
          <div class="gallery-state">
            Galeri belum dapat dimuat.<br>
            ${esc(error.message || "Periksa koneksi dan RLS.")}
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

  function filteredItems() {
    const q = norm(el.search?.value);
    const cat = norm(el.category?.value);
    const type = el.type?.value;

    return state.items.filter(i =>
      (!cat || norm(i.category) === cat) &&
      (!type || i.media_type === type) &&
      (
        !q ||
        norm([
          i.title,
          i.description,
          i.category,
          i.source_module
        ].join(" ")).includes(q)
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

  async function render() {
    const items = filteredItems();

    if (el.count) {
      el.count.textContent = `${items.length} media`;
    }

    if (!items.length) {
      el.grid.innerHTML = `
        <div class="gallery-state">
          ${
            state.isAdmin && state.status !== "published"
              ? "Belum ada media pada daftar ini."
              : "Belum ada dokumentasi yang diterbitkan."
          }
        </div>
      `;
      return;
    }

    el.grid.innerHTML = items.map(i => `
      <article
        class="gallery-card"
        data-gallery-card="${esc(i.id)}"
      >
        <div
          class="gallery-media"
          data-gallery-open="${esc(i.id)}"
        >
          <span class="gallery-media-placeholder">
            ${i.media_type === "video" ? "▶" : "▧"}
          </span>

          ${
            i.is_featured
              ? '<span class="gallery-featured">✦ UNGGULAN</span>'
              : ""
          }

          ${
            i.media_type === "video"
              ? '<span class="gallery-play">▶ Video</span>'
              : ""
          }
        </div>

        <div class="gallery-card-body">
          <div class="gallery-card-meta">
            <span class="gallery-category">
              ${esc(i.category)}
            </span>
            <time>${esc(formatDate(i.created_at))}</time>
          </div>

          <h3>${esc(i.title)}</h3>

          <p>
            ${esc(i.description || "Dokumentasi TARBIYAH.")}
          </p>

          <span class="gallery-origin">
            ${esc(sourceLabel(i))}
          </span>

          ${
            state.isAdmin
              ? `
                <span class="gallery-status">
                  ${esc(statusLabel(i.status))}
                </span>

                <div class="gallery-card-actions">
                  <button
                    type="button"
                    data-gallery-edit="${esc(i.id)}"
                  >Edit</button>

                  ${
                    i.status !== "published"
                      ? `
                        <button
                          type="button"
                          data-gallery-publish="${esc(i.id)}"
                        >Terbitkan</button>
                      `
                      : `
                        <button
                          type="button"
                          data-gallery-archive="${esc(i.id)}"
                        >Arsipkan</button>
                      `
                  }

                  ${
                    state.isSuperAdmin
                      ? `
                        <button
                          type="button"
                          class="danger"
                          data-gallery-delete="${esc(i.id)}"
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

    await Promise.all(items.map(async i => {
      const url = await signedURL(
        i.storage_bucket,
        i.storage_path
      );

      if (!url) return;

      const card = $(
        `[data-gallery-card="${CSS.escape(String(i.id))}"]`
      );

      const media = card?.querySelector(".gallery-media");

      if (!media) return;

      let node;

      if (i.media_type === "video") {
        node = document.createElement("video");
        node.src = url;
        node.muted = true;
        node.playsInline = true;
        node.preload = "metadata";
      } else {
        node = document.createElement("img");
        node.src = url;
        node.alt = i.title || "Foto Galeri";
        node.loading = "lazy";
      }

      media.querySelector(
        ".gallery-media-placeholder"
      )?.remove();

      media.prepend(node);
    }));
  }

  function youtubeEmbed(value) {
    try {
      const u = new URL(value);
      const h = u.hostname.toLowerCase().replace(/^www\./, "");

      let id = null;

      if (h === "youtu.be") {
        id = u.pathname.split("/").filter(Boolean)[0];
      } else if (
        [
          "youtube.com",
          "m.youtube.com",
          "youtube-nocookie.com"
        ].includes(h)
      ) {
        if (u.pathname === "/watch") {
          id = u.searchParams.get("v");
        } else if (/^\/(embed|shorts|live)\//.test(u.pathname)) {
          id = u.pathname.split("/")[2];
        }
      }

      return /^[A-Za-z0-9_-]{11}$/.test(id || "")
        ? `https://www.youtube-nocookie.com/embed/${id}`
        : null;
    } catch (_) {
      return null;
    }
  }

  async function openLightbox(id) {
    const i = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!i) return;

    const url = await signedURL(
      i.storage_bucket,
      i.storage_path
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
      i.media_type === "video" &&
      i.storage_bucket === "external" &&
      youtubeEmbed(url)
    ) {
      node = document.createElement("iframe");
      node.src = youtubeEmbed(url);
      node.title = i.title || "Video";
      node.allow =
        "accelerometer; autoplay; encrypted-media; picture-in-picture";
      node.allowFullscreen = true;
    } else if (i.media_type === "video") {
      node = document.createElement("video");
      node.src = url;
      node.controls = true;
      node.autoplay = true;
      node.playsInline = true;
    } else {
      node = document.createElement("img");
      node.src = url;
      node.alt = i.title || "Foto";
    }

    el.lightboxContent.append(node);

    el.lightboxCaption.textContent =
      `${i.title || ""} · ${sourceLabel(i)}`;

    el.lightbox.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    el.lightbox.hidden = true;
    el.lightboxContent.innerHTML = "";
    document.body.style.overflow = "";
  }

  async function saveUpload(event) {
    event.preventDefault();

    if (!state.isAdmin || state.uploading) return;

    const files = [...(el.files.files || [])];

    if (!files.length) {
      showMessage(
        "Pilih minimal satu foto atau video.",
        true
      );
      return;
    }

    state.uploading = true;
    el.uploadButton.disabled = true;
    el.refresh.disabled = true;

    showMessage(`Menyiapkan ${files.length} file…`);

    let ok = 0;
    const fail = [];

    try {
      for (const file of files) {
        let up = null;

        try {
          const id = crypto.randomUUID();

          up = await uploadFile(file, id);

          const status = el.uploadStatus.value;

          const payload = {
            id,
            title:
              clean(el.title.value) ||
              file.name.replace(/\.[^.]+$/, ""),
            description:
              clean(el.description.value) || null,
            category: el.uploadCategory.value,
            media_type: up.mediaType,
            storage_bucket: CFG.bucket,
            storage_path: up.path,
            source_module: "gallery",
            source_record_id: null,
            thumbnail_bucket: null,
            thumbnail_path: null,
            status,
            is_featured: el.featured.checked,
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

          const { error } = await state.client
            .from(CFG.table)
            .insert(payload);

          if (error) throw error;

          ok++;
        } catch (e) {
          fail.push(
            `${file.name}: ${e.message || "gagal"}`
          );

          if (up?.path) {
            const { error } = await state.client
              .storage
              .from(CFG.bucket)
              .remove([up.path]);

            if (error) {
              console.warn("Cleanup gagal", error);
            }
          }
        }
      }

      if (ok) {
        el.form.reset();
        el.preview.textContent = "";
        await loadItems();
      }

      const msg =
        `${ok} dari ${files.length} file berhasil disimpan.`;

      showMessage(
        fail.length
          ? `${msg} ${fail.join(" | ")}`
          : msg,
        fail.length > 0
      );

      notify(msg, fail.length > 0);
    } finally {
      state.uploading = false;
      el.uploadButton.disabled = false;
      el.refresh.disabled = false;
    }
  }

  function editItem(id) {
    const i = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!i || !state.isAdmin) return;

    const title = prompt(
      "Ubah judul media:",
      i.title || ""
    );

    if (title === null) return;

    const desc = prompt(
      "Ubah deskripsi:",
      i.description || ""
    );

    if (desc === null) return;

    const cat = prompt(
      "Kategori (Kegiatan, Kajian, Dokumentasi, Pengumuman, Lainnya):",
      i.category || "Kegiatan"
    );

    if (cat === null) return;

    if (!CFG.categories.includes(cat.trim())) {
      notify("Kategori tidak sesuai pilihan.", true);
      return;
    }

    updateItem(id, {
      title: clean(title),
      description: clean(desc) || null,
      category: cat.trim()
    });
  }

  async function updateItem(id, patch) {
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

      notify("Metadata galeri berhasil diperbarui.");
      await loadItems();
    } catch (e) {
      console.error(e);
      notify(
        e.message || "Perubahan gagal disimpan.",
        true
      );
    }
  }

  async function setStatus(id, status) {
    if (!state.isAdmin) return;

    const patch = { status };

    if (status === "published") {
      patch.published_by = state.user.id;
      patch.published_at = new Date().toISOString();
    }

    if (!confirm(
      `Ubah status media menjadi ${statusLabel(status)}?`
    )) {
      return;
    }

    await updateItem(id, patch);
  }

  async function deleteMetadata(id) {
    if (!state.isSuperAdmin) return;

    const i = state.items.find(
      x => String(x.id) === String(id)
    );

    if (!i) return;

    if (!confirm(
      `Hapus metadata "${i.title}" dari Galeri?\n\n` +
      "File asli di Storage sumber TIDAK akan dihapus."
    )) {
      return;
    }

    try {
      const { error } = await state.client
        .from(CFG.table)
        .delete()
        .eq("id", id);

      if (error) throw error;

      notify(
        "Metadata dihapus. File asli tetap aman."
      );

      await loadItems();
    } catch (e) {
      notify(
        e.message || "Gagal menghapus metadata.",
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

    if (bucket === "external" && !external) {
      return null;
    }

    if (
      bucket !== "external" &&
      !isSafePath(bucket, path)
    ) {
      return null;
    }

    return {
      key: `${module}|${recordId}|${bucket}|${path}`,
      source_module: module,
      source_record_id: recordId,
      title: clean(title) || "Dokumentasi",
      description: clean(description) || null,
      category: mapCategory(category, module),
      storage_bucket: bucket,
      storage_path: path,
      media_type: type,
      source_date: sourceDate || null
    };
  }

  function mapCategory(value, module) {
    const v = norm(value);

    if (
      v.includes("kajian") ||
      v.includes("tauhid") ||
      v.includes("akidah")
    ) {
      return "Kajian";
    }

    if (
      v.includes("pengumuman") ||
      v.includes("informasi")
    ) {
      return "Pengumuman";
    }

    if (
      v.includes("kegiatan") ||
      v.includes("berita")
    ) {
      return "Kegiatan";
    }

    return module === "learning"
      ? "Kajian"
      : "Dokumentasi";
  }

  function extractHTMLMedia(html, opts) {
    const out = [];

    const doc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    const {
      module,
      record,
      bucket
    } = opts;

    const add = (path, type) => {
      const b =
        path && /^https?:\/\//i.test(path)
          ? "external"
          : bucket;

      const x = mediaCandidate({
        module,
        recordId: record.id,
        title: record.title,
        description:
          record.description || record.excerpt,
        category: record.category,
        bucket: b,
        path,
        type,
        sourceDate:
          record.published_at || record.created_at
      });

      if (x) out.push(x);
    };

    doc.querySelectorAll("img").forEach(n => {
      const p =
        n.getAttribute("data-storage-path") ||
        n.getAttribute("src");

      if (p) add(p, "photo");
    });

    doc.querySelectorAll("video").forEach(v => {
      const p =
        v.getAttribute("data-storage-path") ||
        v.getAttribute("src") ||
        v.querySelector("source")
          ?.getAttribute("data-storage-path") ||
        v.querySelector("source")
          ?.getAttribute("src");

      if (p) add(p, "video");
    });

    doc.querySelectorAll(
      "source[data-storage-path],source[src]"
    ).forEach(s => {
      if (s.closest("video")) return;

      const p =
        s.getAttribute("data-storage-path") ||
        s.getAttribute("src");

      if (p) add(p, "video");
    });

    return out;
  }

  function collectLearning(row) {
    const out = [];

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
      const ext = safeExternal(file);

      const candidate = mediaCandidate({
        module: "learning",
        recordId: row.id,
        title: row.title,
        description: row.description,
        category: row.category,
        bucket: ext
          ? "external"
          : CFG.learningBucket,
        path: file,
        type: "video",
        sourceDate: row.created_at
      });

      if (candidate) out.push(candidate);
    }

    const thumb = clean(row.thumbnail_url);

    if (thumb) {
      const thumbBucket = isSafePath(
        CFG.learningBucket,
        thumb
      )
        ? CFG.learningBucket
        : "external";

      const candidate = mediaCandidate({
        module: "learning",
        recordId: row.id,
        title: row.title,
        description: row.description,
        category: row.category,
        bucket: thumbBucket,
        path: thumb,
        type: "photo",
        sourceDate: row.created_at
      });

      if (candidate) out.push(candidate);
    }

    out.push(
      ...extractHTMLMedia(row.content, base)
    );

    return out;
  }

  function collectNews(row) {
    const out = [];
    const cover = clean(row.cover_url);

    if (cover) {
      const isExternal = !!safeExternal(cover);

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
          row.published_at || row.created_at
      });

      if (candidate) out.push(candidate);
    }

    out.push(
      ...extractHTMLMedia(row.content, {
        module: "news",
        record: row,
        bucket: CFG.newsBucket
      })
    );

    return out;
  }

  async function loadSourceMedia() {
    if (!state.isAdmin || state.sourceLoading) return;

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
          .order("created_at", { ascending: false })
          .limit(CFG.sourcePageSize);

        if (error) throw error;

        rows = data || [];

        rows.forEach(r => {
          candidates.push(...collectLearning(r));
        });
      } else {
        const {
          data,
          error
        } = await state.client
          .from(CFG.newsTable)
          .select("*")
          .order("created_at", { ascending: false })
          .limit(CFG.sourcePageSize);

        if (error) throw error;

        rows = data || [];

        rows.forEach(r => {
          candidates.push(...collectNews(r));
        });
      }

      const unique = new Map();

      candidates.forEach(c => {
        unique.set(c.key, c);
      });

      state.sourceRows = [...unique.values()];

      const {
        data: linked,
        error: linkedError
      } = await state.client
        .from(CFG.table)
        .select(
          "source_module,source_record_id,storage_bucket,storage_path"
        )
        .not("source_record_id", "is", null)
        .limit(1000);

      if (linkedError) throw linkedError;

      state.existingSourceKeys = new Set(
        (linked || []).map(i =>
          `${i.source_module}|${i.source_record_id}|${i.storage_bucket}|${i.storage_path}`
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
    } catch (e) {
      console.error(
        "[TARBIYAH GALERI] Sumber media:",
        e
      );

      el.sourceGrid.innerHTML = `
        <div class="gallery-state">
          Media sumber gagal dimuat.<br>
          ${esc(e.message || "Periksa akses tabel sumber.")}
        </div>
      `;

      el.sourceCount.textContent = "Gagal memuat";
    } finally {
      state.sourceLoading = false;
    }
  }

  async function renderSourceRows() {
    const existing = state.existingSourceKeys;

    el.sourceGrid.innerHTML = state.sourceRows
      .map((r, index) => {
        const imported = existing.has(r.key);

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
              ${r.media_type === "video" ? "▶" : "▧"}
            </span>

            <span class="gallery-source-info">
              <strong>${esc(r.title)}</strong>

              <small>
                ${
                  r.media_type === "video"
                    ? "Video"
                    : "Foto"
                }
                · ${esc(r.category)}
                · ${
                  esc(
                    r.source_module === "learning"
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
      })
      .join("");

    await Promise.all(
      state.sourceRows.map(async (r, index) => {
        const card = $(
          `.gallery-source-card input[value="${index}"]`,
          el.sourceGrid
        )?.closest(".gallery-source-card");

        if (!card) return;

        const url = await signedURL(
          r.storage_bucket,
          r.storage_path
        );

        if (!url) return;

        const icon = card.querySelector(
          ".gallery-source-icon"
        );

        if (r.media_type === "video") {
          const v = document.createElement("span");
          v.textContent = "▶";
          icon.replaceChildren(v);
        } else {
          const img = document.createElement("img");
          img.src = url;
          img.alt = "";
          icon.replaceChildren(img);
        }
      })
    );
  }

  async function addSourceMedia() {
    if (!state.isAdmin) return;

    const selected = $$(".gallery-source-card input:checked", el.sourceGrid)
      .map(x => state.sourceRows[Number(x.value)])
      .filter(Boolean);

    if (!selected.length) {
      notify("Pilih minimal satu media sumber.", true);
      return;
    }

    el.sourceAdd.disabled = true;

    let ok = 0;
    const fail = [];
    const status = el.uploadStatus.value;

    try {
      for (const r of selected) {
        try {
          const {
            data: found,
            error: findError
          } = await state.client
            .from(CFG.table)
            .select("id")
            .eq("source_module", r.source_module)
            .eq("source_record_id", r.source_record_id)
            .eq("storage_bucket", r.storage_bucket)
            .eq("storage_path", r.storage_path)
            .limit(1);

          if (findError) throw findError;

          if (found?.length) continue;

          const payload = {
            id: crypto.randomUUID(),
            title: r.title,
            description: r.description,
            category: r.category,
            media_type: r.media_type,
            storage_bucket: r.storage_bucket,
            storage_path: r.storage_path,
            source_module: r.source_module,
            source_record_id: r.source_record_id,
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

          const { error } = await state.client
            .from(CFG.table)
            .insert(payload);

          if (error) throw error;

          ok++;
          state.existingSourceKeys.add(r.key);
        } catch (e) {
          fail.push(e.message || "gagal ditambahkan");
        }
      }

      await loadItems();
      await renderSourceRows();

      const msg =
        `${ok} media baru berhasil ditambahkan ke Galeri.`;

      notify(msg, fail.length > 0);

      showMessage(
        fail.length
          ? `${msg} ${fail.join(" | ")}`
          : msg,
        fail.length > 0
      );
    } finally {
      el.sourceAdd.disabled = false;
    }
  }

  function bindEvents() {
    el.form.addEventListener("submit", saveUpload);

    el.refresh.addEventListener("click", loadItems);

    [el.search, el.category, el.type].forEach(input => {
      input.addEventListener(
        input === el.search ? "input" : "change",
        render
      );
    });

    el.files.addEventListener("change", () => {
      const f = [...el.files.files];

      el.preview.textContent = f.length
        ? f.map(x =>
            `${x.name} (${(x.size / 1048576).toFixed(2)} MB)`
          ).join(" • ")
        : "";
    });

    el.tabs
      .querySelectorAll("[data-gallery-status]")
      .forEach(b => {
        b.addEventListener("click", async () => {
          state.status = b.dataset.galleryStatus;

          el.tabs
            .querySelectorAll("button")
            .forEach(x => {
              x.classList.toggle("active", x === b);
            });

          await loadItems();
        });
      });

    el.grid.addEventListener("click", e => {
      const t = e.target.closest(
        "[data-gallery-open],[data-gallery-edit],[data-gallery-publish],[data-gallery-archive],[data-gallery-delete]"
      );

      if (!t) return;

      if (t.dataset.galleryOpen) {
        openLightbox(t.dataset.galleryOpen);
      } else if (t.dataset.galleryEdit) {
        editItem(t.dataset.galleryEdit);
      } else if (t.dataset.galleryPublish) {
        setStatus(t.dataset.galleryPublish, "published");
      } else if (t.dataset.galleryArchive) {
        setStatus(t.dataset.galleryArchive, "archived");
      } else if (t.dataset.galleryDelete) {
        deleteMetadata(t.dataset.galleryDelete);
      }
    });

    el.sourcePanel
      .querySelectorAll("[data-gallery-source]")
      .forEach(b => {
        b.addEventListener("click", async () => {
          state.sourceModule = b.dataset.gallerySource;

          el.sourcePanel
            .querySelectorAll("[data-gallery-source]")
            .forEach(x => {
              x.classList.toggle("active", x === b);
            });

          await loadSourceMedia();
        });
      });

    el.sourceAdd.addEventListener(
      "click",
      addSourceMedia
    );

    el.sourceRefresh.addEventListener(
      "click",
      loadSourceMedia
    );

    $("#galleryLightboxClose").addEventListener(
      "click",
      closeLightbox
    );

    el.lightbox.addEventListener("click", e => {
      if (e.target === el.lightbox) {
        closeLightbox();
      }
    });

    document.addEventListener("keydown", e => {
      if (
        e.key === "Escape" &&
        !el.lightbox.hidden
      ) {
        closeLightbox();
      }
    });
  }

  async function initialize() {
    try {
      state.client = getClient();

      await loadIdentity();

      bindEvents();

      await loadItems();

      if (state.isAdmin) {
        await loadSourceMedia();
      }

      console.info(
        "[TARBIYAH GALERI] v2.0.0 siap",
        state.roles
      );
    } catch (e) {
      console.error(
        "[TARBIYAH GALERI] Inisialisasi:",
        e
      );

      if (el.grid) {
        el.grid.innerHTML = `
          <div class="gallery-state">
            Galeri tidak dapat diinisialisasi.<br>
            ${esc(e.message || "Periksa autentikasi dan konfigurasi.")}
          </div>
        `;
      }

      notify(
        e.message || "Modul Galeri gagal dimuat.",
        true
      );
    }
  }

  if ($("#galleryYear")) {
    $("#galleryYear").textContent =
      new Date().getFullYear();
  }

  window.TARBIYAH_GALLERY = {
    version: CFG.version,
    refresh: loadItems,
    refreshSources: loadSourceMedia
  };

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

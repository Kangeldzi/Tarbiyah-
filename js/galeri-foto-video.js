
/* ============================================================
   TARBIYAH — GALERI FOTO & VIDEO
   Tabel   : public.gallery_items
   Bucket  : gallery-media (PRIVATE)
   Role    : Super Admin / Admin mengelola; Anggota membaca terbit
   Penting : menghapus metadata TIDAK menghapus objek Storage.
============================================================ */
(() => {
  "use strict";
  if (window.TARBIYAH_GALLERY?.version === "1.0.0") return;

  const CFG = {
    version: "1.0.0",
    table: "gallery_items",
    bucket: "gallery-media",
    signedUrlSeconds: 3600,
    pageSize: 300,
    imageTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
    videoTypes: ["video/mp4", "video/webm", "video/quicktime"],
    categories: ["Kegiatan", "Kajian", "Dokumentasi", "Pengumuman", "Lainnya"]
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const state = {
    client: null, user: null, roles: [], isAdmin: false, isSuperAdmin: false,
    items: [], status: "published", loading: false, uploading: false,
    urls: new Map(), selectedItem: null
  };

  const el = {
    grid: $("#galleryGrid"), count: $("#galleryCount"), search: $("#gallerySearch"),
    category: $("#galleryCategory"), type: $("#galleryType"), admin: $("#galleryAdmin"),
    tabs: $("#galleryAdminFilters"), form: $("#galleryUploadForm"),
    title: $("#galleryTitle"), description: $("#galleryDescription"),
    uploadCategory: $("#galleryUploadCategory"), uploadStatus: $("#galleryUploadStatus"),
    files: $("#galleryFiles"), featured: $("#galleryFeatured"),
    preview: $("#galleryUploadPreview"), uploadButton: $("#galleryUploadButton"),
    refresh: $("#galleryRefresh"), message: $("#galleryFormMessage"),
    role: $("#galleryRole"), lightbox: $("#galleryLightbox"),
    lightboxContent: $("#galleryLightboxContent"), lightboxCaption: $("#galleryLightboxCaption"),
    toast: $("#galleryToast")
  };

  const log = (...args) => console.info("[TARBIYAH GALERI]", ...args);
  const errlog = (...args) => console.error("[TARBIYAH GALERI]", ...args);
  const clean = value => String(value ?? "").trim();
  const norm = value => clean(value).toLocaleLowerCase("id-ID");
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[c]);
  const statusLabel = value => ({draft:"Draf",published:"Terbit",archived:"Arsip"})[value] || value;
  const mediaLabel = value => value === "photo" ? "Foto" : value === "video" ? "Video" : "Dokumen";
  const formatDate = value => {
    if (!value) return "Tanggal tidak tersedia";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "Tanggal tidak valid" :
      new Intl.DateTimeFormat("id-ID",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Jakarta"}).format(d);
  };

  function notify(message, isError = false) {
    if (!el.toast) return;
    el.toast.textContent = String(message || "");
    el.toast.style.background = isError ? "#8f3030" : "#173d32";
    el.toast.classList.add("show");
    clearTimeout(window.__tarbiyahGalleryToast);
    window.__tarbiyahGalleryToast = setTimeout(() => el.toast.classList.remove("show"), 3000);
  }

  function showMessage(message, isError = false) {
    if (el.message) {
      el.message.textContent = message;
      el.message.style.color = isError ? "#d65a5a" : "var(--text-secondary)";
    }
  }

  function getClient() {
    if (window.TARBIYAH_BACKEND_READY && window.tarbiyahSupabase) return window.tarbiyahSupabase;
    if (window.tarbiyahSupabase) return window.tarbiyahSupabase;
    if (window.supabase?.createClient && window.TARBIYAH_CONFIG?.url && window.TARBIYAH_CONFIG?.anonKey) {
      return window.supabase.createClient(window.TARBIYAH_CONFIG.url, window.TARBIYAH_CONFIG.anonKey);
    }
    throw new Error("Supabase client TARBIYAH belum tersedia. Periksa config.js dan supabase-client.js.");
  }

  async function loadIdentity() {
    const {data, error} = await state.client.auth.getUser();
    if (error) throw error;
    if (!data?.user) throw new Error("Sesi login tidak ditemukan. Silakan masuk kembali.");
    state.user = data.user;

    const {data: rows, error: roleError} = await state.client
      .from("user_roles").select("roles(name)").eq("user_id", state.user.id);
    if (roleError) throw roleError;

    const roles = [];
    (rows || []).forEach(row => {
      const rel = row.roles;
      (Array.isArray(rel) ? rel : [rel]).forEach(role => {
        if (role?.name) roles.push(norm(role.name).replace(/\s+/g, "_"));
      });
    });
    state.roles = [...new Set(roles)];
    state.isSuperAdmin = state.roles.includes("super_admin");
    state.isAdmin = state.isSuperAdmin || state.roles.includes("admin");

    // Mentor dan Anggota memang tidak mendapat hak pengelolaan Galeri.
    el.admin.hidden = !state.isAdmin;
    el.tabs.hidden = !state.isAdmin;
    if (state.isAdmin) el.role.textContent = state.isSuperAdmin ? "SUPER ADMIN" : "ADMIN";
    document.body.classList.remove("auth-pending");
  }

  function isSafeStoragePath(path) {
    return typeof path === "string" &&
      path.startsWith("gallery/") &&
      !path.includes("..") && !path.startsWith("/") && !path.includes("\\");
  }

  async function signedURL(bucket, path) {
    if (!bucket || !isSafeStoragePath(path)) return null;
    const key = `${bucket}:${path}`;
    const cached = state.urls.get(key);
    if (cached && cached.expires > Date.now() + 30000) return cached.url;
    const {data, error} = await state.client.storage.from(bucket)
      .createSignedUrl(path, CFG.signedUrlSeconds);
    if (error) {
      errlog("Signed URL gagal:", error);
      return null;
    }
    const url = data?.signedUrl || null;
    if (url) state.urls.set(key, {url, expires: Date.now() + CFG.signedUrlSeconds * 1000});
    return url;
  }

  function fileExtension(file) {
    const ext = clean(file.name).split(".").pop().toLowerCase();
    const allowed = {
      "image/jpeg":["jpg","jpeg"], "image/png":["png"],
      "image/webp":["webp"], "image/gif":["gif"],
      "video/mp4":["mp4"], "video/webm":["webm"],
      "video/quicktime":["mov"]
    };
    return (allowed[file.type] || []).includes(ext) ? ext : (allowed[file.type] || [])[0] || null;
  }

  function validateFile(file) {
    if (CFG.imageTypes.includes(file.type)) return "photo";
    if (CFG.videoTypes.includes(file.type)) return "video";
    throw new Error(`Format file "${file.name}" tidak didukung.`);
  }

  async function uploadFile(file, itemId) {
    const mediaType = validateFile(file);
    const ext = fileExtension(file);
    if (!ext) throw new Error(`Ekstensi file "${file.name}" tidak valid.`);
    const path = `gallery/${itemId}/${crypto.randomUUID()}.${ext}`;
    const {data, error} = await state.client.storage.from(CFG.bucket).upload(path, file, {
      cacheControl: "3600", contentType: file.type, upsert: false
    });
    if (error) throw error;
    return {path: data?.path || path, mediaType};
  }

  async function loadItems() {
    if (state.loading) return;
    state.loading = true;
    el.grid.innerHTML = '<div class="gallery-state">Memuat dokumentasi Galeri…</div>';
    try {
      let query = state.client.from(CFG.table).select("*")
        .order("is_featured", {ascending:false})
        .order("sort_order", {ascending:true})
        .order("created_at", {ascending:false})
        .limit(CFG.pageSize);

      if (!state.isAdmin) query = query.eq("status", "published");
      else if (state.status !== "all") query = query.eq("status", state.status);

      const {data, error} = await query;
      if (error) throw error;
      state.items = Array.isArray(data) ? data : [];
      render();
      log("Data galeri dimuat:", state.items.length);
    } catch (error) {
      errlog("Load galeri:", error);
      el.grid.innerHTML = `<div class="gallery-state">Galeri belum dapat dimuat.<br>${esc(error.message || "Periksa koneksi dan kebijakan RLS.")}</div>`;
      el.count.textContent = "Gagal memuat";
    } finally {
      state.loading = false;
    }
  }

  function filteredItems() {
    const q = norm(el.search.value);
    const category = norm(el.category.value);
    const type = el.type.value;
    return state.items.filter(item => {
      if (category && norm(item.category) !== category) return false;
      if (type && item.media_type !== type) return false;
      const haystack = norm([item.title,item.description,item.category].join(" "));
      return !q || haystack.includes(q);
    });
  }

  async function render() {
    const items = filteredItems();
    el.count.textContent = `${items.length} media`;
    if (!items.length) {
      el.grid.innerHTML = `<div class="gallery-state">${state.isAdmin && state.status !== "published" ? "Belum ada media pada daftar ini." : "Belum ada dokumentasi yang diterbitkan."}</div>`;
      return;
    }

    el.grid.innerHTML = items.map(item => {
      const icon = item.media_type === "video" ? "▶" : item.media_type === "photo" ? "▧" : "▤";
      return `<article class="gallery-card" data-gallery-card="${esc(item.id)}">
        <div class="gallery-media" data-gallery-open="${esc(item.id)}">
          <span class="gallery-media-placeholder">${icon}</span>
          ${item.is_featured ? '<span class="gallery-featured">✦ UNGGULAN</span>' : ""}
          ${item.media_type === "video" ? '<span class="gallery-play">▶ Video</span>' : ""}
        </div>
        <div class="gallery-card-body">
          <div class="gallery-card-meta"><span class="gallery-category">${esc(item.category)}</span><time>${esc(formatDate(item.created_at))}</time></div>
          <h3>${esc(item.title)}</h3>
          <p>${esc(item.description || "Dokumentasi kegiatan TARBIYAH.")}</p>
          ${state.isAdmin ? `<span class="gallery-status">${esc(statusLabel(item.status))}</span>
          <div class="gallery-card-actions">
            <button type="button" data-gallery-edit="${esc(item.id)}">Edit</button>
            ${item.status !== "published" ? `<button type="button" data-gallery-publish="${esc(item.id)}">Terbitkan</button>` : `<button type="button" data-gallery-archive="${esc(item.id)}">Arsipkan</button>`}
            ${state.isSuperAdmin ? `<button type="button" class="danger" data-gallery-delete="${esc(item.id)}">Hapus metadata</button>` : ""}
          </div>` : ""}
        </div>
      </article>`;
    }).join("");

    await Promise.all(items.map(async item => {
      const url = await signedURL(item.storage_bucket, item.storage_path);
      if (!url) return;
      const card = $(`[data-gallery-card="${CSS.escape(String(item.id))}"]`);
      const media = card?.querySelector(".gallery-media");
      if (!media) return;
      const node = item.media_type === "video"
        ? Object.assign(document.createElement("video"), {src:url, muted:true, playsInline:true, preload:"metadata"})
        : Object.assign(document.createElement("img"), {src:url, alt:item.title, loading:"lazy"});
      media.querySelector(".gallery-media-placeholder")?.remove();
      media.prepend(node);
    }));
  }

  async function openLightbox(id) {
    const item = state.items.find(row => String(row.id) === String(id));
    if (!item) return;
    const url = await signedURL(item.storage_bucket, item.storage_path);
    if (!url) { notify("Media tidak dapat dibuka. Periksa akses Storage.", true); return; }
    el.lightboxContent.innerHTML = "";
    const node = item.media_type === "video"
      ? Object.assign(document.createElement("video"), {src:url, controls:true, autoplay:true, playsInline:true})
      : Object.assign(document.createElement("img"), {src:url, alt:item.title});
    el.lightboxContent.append(node);
    el.lightboxCaption.textContent = item.title || "";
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
    if (!files.length) { showMessage("Pilih minimal satu foto atau video.", true); return; }

    state.uploading = true;
    el.uploadButton.disabled = true;
    el.refresh.disabled = true;
    showMessage(`Menyiapkan ${files.length} file…`);
    let success = 0, failures = [];

    try {
      for (const file of files) {
        let uploaded = null;
        try {
          const id = crypto.randomUUID();
          uploaded = await uploadFile(file, id);
          const status = el.uploadStatus.value;
          const payload = {
            id,
            title: clean(el.title.value) || file.name.replace(/\.[^.]+$/, ""),
            description: clean(el.description.value) || null,
            category: el.uploadCategory.value,
            media_type: uploaded.mediaType,
            storage_bucket: CFG.bucket,
            storage_path: uploaded.path,
            source_module: "gallery",
            source_record_id: null,
            thumbnail_bucket: null,
            thumbnail_path: null,
            status,
            is_featured: el.featured.checked,
            sort_order: 0,
            uploaded_by: state.user.id,
            published_by: status === "published" ? state.user.id : null,
            published_at: status === "published" ? new Date().toISOString() : null
          };
          const {error} = await state.client.from(CFG.table).insert(payload);
          if (error) throw error;
          success++;
        } catch (error) {
          failures.push(`${file.name}: ${error.message || "gagal diunggah"}`);
          // Jika metadata gagal dibuat, bersihkan objek yatim yang baru diunggah.
          if (uploaded?.path) {
            const {error: cleanupError} = await state.client.storage.from(CFG.bucket).remove([uploaded.path]);
            if (cleanupError) errlog("Pembersihan upload gagal:", cleanupError);
          }
        }
      }

      if (success) {
        el.form.reset();
        el.preview.textContent = "";
        await loadItems();
      }
      const summary = `${success} dari ${files.length} file berhasil disimpan.`;
      showMessage(failures.length ? `${summary} ${failures.join(" | ")}` : summary, failures.length > 0);
      notify(summary, failures.length > 0);
    } finally {
      state.uploading = false;
      el.uploadButton.disabled = false;
      el.refresh.disabled = false;
    }
  }

  function editItem(id) {
    const item = state.items.find(row => String(row.id) === String(id));
    if (!item || !state.isAdmin) return;
    const title = prompt("Ubah judul media:", item.title || "");
    if (title === null) return;
    const description = prompt("Ubah deskripsi:", item.description || "");
    if (description === null) return;
    const category = prompt("Kategori (Kegiatan, Kajian, Dokumentasi, Pengumuman, Lainnya):", item.category || "Kegiatan");
    if (category === null) return;
    if (!CFG.categories.includes(category.trim())) { notify("Kategori tidak sesuai pilihan.", true); return; }
    updateItem(id, {title:clean(title), description:clean(description)||null, category});
  }

  async function updateItem(id, patch) {
    try {
      const {data, error} = await state.client.from(CFG.table).update({...patch, updated_at:new Date().toISOString()})
        .eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Tidak ada metadata yang diperbarui. Periksa policy UPDATE.");
      notify("Metadata galeri berhasil diperbarui.");
      await loadItems();
    } catch (error) {
      errlog("Update metadata:", error);
      notify(error.message || "Perubahan gagal disimpan.", true);
    }
  }

  async function setStatus(id, status) {
    if (!state.isAdmin) return;
    const patch = {status};
    if (status === "published") {
      patch.published_by = state.user.id;
      patch.published_at = new Date().toISOString();
    }
    if (!confirm(`Ubah status media menjadi ${statusLabel(status)}?`)) return;
    await updateItem(id, patch);
  }

  async function deleteMetadata(id) {
    if (!state.isSuperAdmin) return;
    const item = state.items.find(row => String(row.id) === String(id));
    if (!item) return;
    if (!confirm(`Hapus metadata "${item.title}" secara permanen?\n\nFile di Storage TIDAK akan dihapus dan tetap tersimpan.`)) return;
    try {
      const {error} = await state.client.from(CFG.table).delete().eq("id", id);
      if (error) throw error;
      notify("Metadata berhasil dihapus. File Storage tetap dipertahankan.");
      await loadItems();
    } catch (error) {
      errlog("Delete metadata:", error);
      notify(error.message || "Metadata gagal dihapus.", true);
    }
  }

  function bindEvents() {
    el.form.addEventListener("submit", saveUpload);
    el.refresh.addEventListener("click", loadItems);
    [el.search, el.category, el.type].forEach(input => {
      input.addEventListener(input === el.search ? "input" : "change", render);
    });
    el.files.addEventListener("change", () => {
      const files = [...el.files.files];
      el.preview.textContent = files.length ? files.map(f => `${f.name} (${(f.size/1048576).toFixed(2)} MB)`).join(" • ") : "";
    });
    el.tabs.querySelectorAll("[data-gallery-status]").forEach(button => button.addEventListener("click", async () => {
      state.status = button.dataset.galleryStatus;
      el.tabs.querySelectorAll("button").forEach(b => b.classList.toggle("active", b === button));
      await loadItems();
    }));
    el.grid.addEventListener("click", event => {
      const target = event.target.closest("[data-gallery-open],[data-gallery-edit],[data-gallery-publish],[data-gallery-archive],[data-gallery-delete]");
      if (!target) return;
      if (target.dataset.galleryOpen) openLightbox(target.dataset.galleryOpen);
      else if (target.dataset.galleryEdit) editItem(target.dataset.galleryEdit);
      else if (target.dataset.galleryPublish) setStatus(target.dataset.galleryPublish, "published");
      else if (target.dataset.galleryArchive) setStatus(target.dataset.galleryArchive, "archived");
      else if (target.dataset.galleryDelete) deleteMetadata(target.dataset.galleryDelete);
    });
    $("#galleryLightboxClose").addEventListener("click", closeLightbox);
    el.lightbox.addEventListener("click", event => { if (event.target === el.lightbox) closeLightbox(); });
    document.addEventListener("keydown", event => { if (event.key === "Escape" && !el.lightbox.hidden) closeLightbox(); });
  }

  async function initialize() {
    try {
      state.client = getClient();
      await loadIdentity();
      bindEvents();
      await loadItems();
      log("Modul Galeri siap.", {roles:state.roles, userId:state.user.id});
    } catch (error) {
      errlog("Inisialisasi gagal:", error);
      el.grid.innerHTML = `<div class="gallery-state">Galeri tidak dapat diinisialisasi.<br>${esc(error.message || "Periksa autentikasi dan konfigurasi.")}</div>`;
      notify(error.message || "Modul Galeri gagal dimuat.", true);
    }
  }

  $("#galleryYear").textContent = new Date().getFullYear();
  window.TARBIYAH_GALLERY = {version:CFG.version, refresh:loadItems};
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, {once:true});
  else initialize();
})();

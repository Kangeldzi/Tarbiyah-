
/* =========================================================
   TARBIYAH — PEMBELAJARAN ADMIN
   Versi: 1.0.0
   Fitur:
   - CRUD Program Pembelajaran
   - CRUD Materi Pembelajaran
   - Pengaturan status Draft/Published/Archived
   - Hak akses Super Admin, Admin, dan Mentor
   ========================================================= */

(() => {
  "use strict";

  const VERSION = "1.0.0";
  const TABLE_PROGRAM = "learning_programs";
  const TABLE_MATERIAL = "learning_materials";

  const ROLE_ADMIN = ["super_admin", "admin", "mentor"];
  const ROLE_DELETE = ["super_admin", "admin"];

  const CATEGORIES = [
    ["akidah", "Akidah"],
    ["ibadah", "Ibadah"],
    ["quran", "Al-Qur'an"],
    ["hadis", "Hadis"],
    ["akhlak", "Akhlak"],
    ["sejarah", "Sejarah Islam"],
    ["umum", "Umum"]
  ];

  const STATUSES = [
    ["draft", "Draft"],
    ["published", "Published"],
    ["archived", "Archived"]
  ];

  let db = null;
  let currentUser = null;
  let currentRoles = [];
  let programs = [];
  let materials = [];
  let initialized = false;

  const log = (...args) =>
    console.log("[TARBIYAH PEMBELAJARAN ADMIN]", ...args);

  const errorLog = (...args) =>
    console.error("[TARBIYAH PEMBELAJARAN ADMIN]", ...args);

  const escapeHTML = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);

  const hasRole = (roles) =>
    currentRoles.some(role => roles.includes(role));

  const canManage = () => hasRole(ROLE_ADMIN);
  const canDelete = () => hasRole(ROLE_DELETE);

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function waitForClient() {
    for (let i = 0; i < 50; i++) {
      if (window.tarbiyahSupabase) {
        db = window.tarbiyahSupabase;
        return db;
      }
      await wait(200);
    }
    throw new Error("Supabase client tidak ditemukan.");
  }

  async function loadIdentity() {
    const { data, error } = await db.auth.getUser();

    if (error) throw error;
    if (!data?.user) throw new Error("Pengguna belum login.");

    currentUser = data.user;

    const { data: userRoleRows, error: roleError } = await db
      .from("user_roles")
      .select("role_id")
      .eq("user_id", currentUser.id);

    if (roleError) throw roleError;

    const roleIds = (userRoleRows || [])
      .map(row => row.role_id)
      .filter(Boolean);

    if (!roleIds.length) {
      currentRoles = [];
      return;
    }

    const { data: roleRows, error: rolesError } = await db
      .from("roles")
      .select("id,name")
      .in("id", roleIds);

    if (rolesError) throw rolesError;

    currentRoles = (roleRows || [])
      .map(row => String(row.name || "").toLowerCase());

    log("Role pengguna:", currentRoles);
  }

  function categoryOptions(selected = "umum") {
    return CATEGORIES.map(([value, label]) =>
      `<option value="${value}" ${value === selected ? "selected" : ""}>
        ${label}
      </option>`
    ).join("");
  }

  function statusOptions(selected = "draft") {
    return STATUSES.map(([value, label]) =>
      `<option value="${value}" ${value === selected ? "selected" : ""}>
        ${label}
      </option>`
    ).join("");
  }

  function programOptions(selected = "") {
    return programs.map(item =>
      `<option value="${escapeHTML(item.id)}"
        ${item.id === selected ? "selected" : ""}>
        ${escapeHTML(item.title)}
      </option>`
    ).join("");
  }

  function injectStyles() {
    if (document.getElementById("tarbiyah-learning-admin-style")) return;

    const style = document.createElement("style");
    style.id = "tarbiyah-learning-admin-style";

    style.textContent = `
      .tl-admin {
        margin: 24px 0;
        padding: 20px;
        border: 1px solid var(--border-color, #dce8e5);
        border-radius: 18px;
        background: var(--card-bg, #fff);
        color: var(--text-color, #183b37);
      }

      .tl-admin-header {
        display:flex;
        align-items:center;
        justify-content:space-between;
        flex-wrap:wrap;
        gap:12px;
        margin-bottom:18px;
      }

      .tl-admin-header h3 {
        margin:0;
        font-size:18px;
      }

      .tl-admin-actions {
        display:flex;
        flex-wrap:wrap;
        gap:8px;
      }

      .tl-admin button {
        cursor:pointer;
        border:0;
        border-radius:10px;
        padding:10px 14px;
        font-weight:600;
        font-size:13px;
      }

      .tl-btn-primary {
        background:#267a78;
        color:#fff;
      }

      .tl-btn-secondary {
        background:#e8f2f0;
        color:#245e59;
      }

      .tl-btn-danger {
        background:#fff0ef;
        color:#b42318;
      }

      .tl-admin-tabs {
        display:flex;
        flex-wrap:wrap;
        gap:8px;
        margin-bottom:16px;
      }

      .tl-admin-tab {
        background:#edf3f2;
        color:#345b56;
      }

      .tl-admin-tab.active {
        background:#267a78;
        color:#fff;
      }

      .tl-admin-list {
        display:grid;
        gap:10px;
      }

      .tl-admin-item {
        display:flex;
        justify-content:space-between;
        align-items:center;
        flex-wrap:wrap;
        gap:12px;
        padding:13px;
        border:1px solid var(--border-color, #e1eae7);
        border-radius:12px;
      }

      .tl-admin-item strong {
        display:block;
        margin-bottom:5px;
      }

      .tl-admin-meta {
        font-size:12px;
        opacity:.72;
      }

      .tl-admin-item-actions {
        display:flex;
        gap:6px;
        flex-wrap:wrap;
      }

      .tl-admin-empty {
        padding:20px;
        text-align:center;
        opacity:.7;
      }

      .tl-admin-modal {
        position:fixed;
        inset:0;
        z-index:99999;
        display:none;
        align-items:center;
        justify-content:center;
        padding:16px;
        background:rgba(0,0,0,.58);
      }

      .tl-admin-modal.open {
        display:flex;
      }

      .tl-admin-dialog {
        width:min(100%,560px);
        max-height:90vh;
        overflow:auto;
        padding:22px;
        border-radius:18px;
        background:var(--card-bg, #fff);
        color:var(--text-color, #183b37);
        box-shadow:0 20px 60px rgba(0,0,0,.2);
      }

      .tl-admin-dialog h3 {
        margin:0 0 18px;
      }

      .tl-admin-field {
        display:grid;
        gap:6px;
        margin-bottom:14px;
      }

      .tl-admin-field label {
        font-size:13px;
        font-weight:600;
      }

      .tl-admin-field input,
      .tl-admin-field select,
      .tl-admin-field textarea {
        width:100%;
        box-sizing:border-box;
        padding:11px 12px;
        border:1px solid var(--border-color, #d7e2df);
        border-radius:9px;
        background:var(--input-bg, #fff);
        color:inherit;
        font:inherit;
      }

      .tl-admin-field textarea {
        min-height:105px;
        resize:vertical;
      }

      .tl-admin-form-actions {
        display:flex;
        justify-content:flex-end;
        gap:8px;
        margin-top:20px;
      }

      .tl-admin-message {
        margin:10px 0;
        font-size:13px;
      }

      .tl-admin-message.error {
        color:#c62828;
      }

      .tl-admin-message.success {
        color:#16834a;
      }

      @media(max-width:600px) {
        .tl-admin { padding:15px; }
        .tl-admin-item { align-items:flex-start; }
        .tl-admin-item-actions { width:100%; }
      }
    `;

    document.head.appendChild(style);
  }

  function createPanel() {
    if (document.getElementById("tlAdminPanel")) return;

    const panel = document.createElement("section");
    panel.id = "tlAdminPanel";
    panel.className = "tl-admin";

    panel.innerHTML = `
      <div class="tl-admin-header">
        <div>
          <h3>Pengelolaan Pembelajaran</h3>
          <small>Kelola program dan materi pembelajaran</small>
        </div>
        <div class="tl-admin-actions">
          <button class="tl-btn-primary" data-action="add-program">
            + Program
          </button>
          <button class="tl-btn-primary" data-action="add-material">
            + Materi
          </button>
        </div>
      </div>

      <div class="tl-admin-tabs">
        <button class="tl-admin-tab active" data-tab="program">
          Program
        </button>
        <button class="tl-admin-tab" data-tab="material">
          Materi
        </button>
      </div>

      <div id="tlAdminList" class="tl-admin-list">
        <div class="tl-admin-empty">Memuat data...</div>
      </div>
    `;

    const target =
      document.querySelector("[data-learning-content]") ||
      document.querySelector("main") ||
      document.body;

    target.prepend(panel);

    const modal = document.createElement("div");
    modal.id = "tlAdminModal";
    modal.className = "tl-admin-modal";

    modal.innerHTML = `
      <div class="tl-admin-dialog" role="dialog" aria-modal="true">
        <div id="tlAdminFormContainer"></div>
      </div>
    `;

    document.body.appendChild(modal);
  }

  let activeTab = "program";

  function renderList() {
    const list = document.getElementById("tlAdminList");
    if (!list) return;

    const rows = activeTab === "program" ? programs : materials;

    if (!rows.length) {
      list.innerHTML = `
        <div class="tl-admin-empty">
          Belum ada ${activeTab === "program" ? "program" : "materi"}.
        </div>`;
      return;
    }

    list.innerHTML = rows.map(item => {
      const title = escapeHTML(item.title);
      const status = escapeHTML(item.status || "draft");
      const category = escapeHTML(item.category || "umum");

      const linkedProgram = activeTab === "material"
        ? programs.find(p => p.id === item.program_id)
        : null;

      const programLabel = linkedProgram
        ? `<div class="tl-admin-meta">Program: ${escapeHTML(linkedProgram.title)}</div>`
        : "";

      return `
        <article class="tl-admin-item">
          <div>
            <strong>${title}</strong>
            <div class="tl-admin-meta">
              ${category} · ${status}
            </div>
            ${programLabel}
          </div>

          <div class="tl-admin-item-actions">
            <button class="tl-btn-secondary"
              data-action="edit-${activeTab}"
              data-id="${escapeHTML(item.id)}">
              Edit
            </button>

            ${canDelete() ? `
              <button class="tl-btn-danger"
                data-action="delete-${activeTab}"
                data-id="${escapeHTML(item.id)}">
                Hapus
              </button>` : ""}
          </div>
        </article>`;
    }).join("");
  }

  async function loadData() {
    const [programResult, materialResult] = await Promise.all([
      db.from(TABLE_PROGRAM)
        .select("*")
        .order("created_at", { ascending: false }),

      db.from(TABLE_MATERIAL)
        .select("*")
        .order("created_at", { ascending: false })
    ]);

    if (programResult.error) throw programResult.error;
    if (materialResult.error) throw materialResult.error;

    programs = programResult.data || [];
    materials = materialResult.data || [];

    renderList();

    if (window.TARBIYAH_LEARNING?.refresh) {
      await window.TARBIYAH_LEARNING.refresh();
    }

    log("Data pengelolaan berhasil dimuat.", {
      programs: programs.length,
      materials: materials.length
    });
  }

  function openModal(title, content) {
    const modal = document.getElementById("tlAdminModal");
    const container = document.getElementById("tlAdminFormContainer");

    if (!modal || !container) return;

    container.innerHTML = `
      <h3>${escapeHTML(title)}</h3>
      ${content}
    `;

    modal.classList.add("open");
  }

  function closeModal() {
    document.getElementById("tlAdminModal")?.classList.remove("open");
  }

  function showMessage(message, type = "error") {
    const old = document.getElementById("tlAdminMessage");
    if (old) old.remove();

    const box = document.createElement("div");
    box.id = "tlAdminMessage";
    box.className = `tl-admin-message ${type}`;
    box.textContent = message;

    document.getElementById("tlAdminFormContainer")
      ?.prepend(box);
  }

  function openProgramForm(item = null) {
    const editing = Boolean(item);

    openModal(
      editing ? "Edit Program Pembelajaran" : "Tambah Program Pembelajaran",
      `
      <form id="tlProgramForm">
        <div class="tl-admin-field">
          <label>Nama Program</label>
          <input name="title" required maxlength="180"
            value="${escapeHTML(item?.title || "")}"
            placeholder="Contoh: Dasar-Dasar Akidah Islam">
        </div>

        <div class="tl-admin-field">
          <label>Deskripsi</label>
          <textarea name="description"
            placeholder="Deskripsi program...">${escapeHTML(item?.description || "")}</textarea>
        </div>

        <div class="tl-admin-field">
          <label>Kategori</label>
          <select name="category">
            ${categoryOptions(item?.category || "umum")}
          </select>
        </div>

        <div class="tl-admin-field">
          <label>URL Gambar Sampul (opsional)</label>
          <input name="cover_url" type="url"
            value="${escapeHTML(item?.cover_url || "")}"
            placeholder="https://...">
        </div>

        <div class="tl-admin-field">
          <label>Status</label>
          <select name="status">
            ${statusOptions(item?.status || "draft")}
          </select>
        </div>

        <div class="tl-admin-form-actions">
          <button type="button" class="tl-btn-secondary"
            data-action="close-modal">Batal</button>
          <button type="submit" class="tl-btn-primary">
            Simpan Program
          </button>
        </div>
      </form>`
    );

    document.getElementById("tlProgramForm")
      ?.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const values = Object.fromEntries(new FormData(form));

        const payload = {
          title: values.title.trim(),
          description: values.description.trim() || null,
          category: values.category,
          cover_url: values.cover_url.trim() || null,
          status: values.status,
          updated_by: currentUser.id
        };

        if (!editing) payload.created_by = currentUser.id;

        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        button.textContent = "Menyimpan...";

        try {
          const result = editing
            ? await db.from(TABLE_PROGRAM)
                .update(payload).eq("id", item.id)
            : await db.from(TABLE_PROGRAM).insert(payload);

          if (result.error) throw result.error;

          closeModal();
          await loadData();
          log("Program berhasil disimpan.");
        } catch (error) {
          errorLog(error);
          showMessage(error.message || "Gagal menyimpan program.");
          button.disabled = false;
          button.textContent = "Simpan Program";
        }
      });
  }

  function openMaterialForm(item = null) {
    if (!programs.length) {
      alert("Buat program pembelajaran terlebih dahulu.");
      return;
    }

    const editing = Boolean(item);

    openModal(
      editing ? "Edit Materi Pembelajaran" : "Tambah Materi Pembelajaran",
      `
      <form id="tlMaterialForm">
        <div class="tl-admin-field">
          <label>Program Pembelajaran</label>
          <select name="program_id" required>
            <option value="">Pilih program</option>
            ${programOptions(item?.program_id || "")}
          </select>
        </div>

        <div class="tl-admin-field">
          <label>Judul Materi</label>
          <input name="title" required maxlength="180"
            value="${escapeHTML(item?.title || "")}"
            placeholder="Judul materi">
        </div>

        <div class="tl-admin-field">
          <label>Deskripsi</label>
          <textarea name="description">${escapeHTML(item?.description || "")}</textarea>
        </div>

        <div class="tl-admin-field">
          <label>Kategori</label>
          <select name="category">
            ${categoryOptions(item?.category || "umum")}
          </select>
        </div>

        <div class="tl-admin-field">
          <label>Jenis Materi</label>
          <select name="material_type">
            ${[
              ["article", "Artikel"],
              ["pdf", "Dokumen PDF"],
              ["video", "Video"],
              ["audio", "Audio"],
              ["link", "Tautan"],
              ["presentation", "Presentasi"]
            ].map(([value, label]) =>
              `<option value="${value}"
                ${value === (item?.material_type || "article") ? "selected" : ""}>
                ${label}
              </option>`
            ).join("")}
          </select>
        </div>

        <div class="tl-admin-field">
          <label>Konten Materi</label>
          <textarea name="content"
            placeholder="Isi materi atau keterangan...">${escapeHTML(item?.content || "")}</textarea>
        </div>

        <div class="tl-admin-field">
          <label>URL File / Video / Tautan (opsional)</label>
          <input name="file_url" type="url"
            value="${escapeHTML(item?.file_url || "")}"
            placeholder="https://...">
        </div>

        <div class="tl-admin-field">
          <label>URL Thumbnail (opsional)</label>
          <input name="thumbnail_url" type="url"
            value="${escapeHTML(item?.thumbnail_url || "")}"
            placeholder="https://...">
        </div>

        <div class="tl-admin-field">
          <label>Status</label>
          <select name="status">
            ${statusOptions(item?.status || "draft")}
          </select>
        </div>

        <div class="tl-admin-form-actions">
          <button type="button" class="tl-btn-secondary"
            data-action="close-modal">Batal</button>
          <button type="submit" class="tl-btn-primary">
            Simpan Materi
          </button>
        </div>
      </form>`
    );

    document.getElementById("tlMaterialForm")
      ?.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const values = Object.fromEntries(new FormData(form));

        const payload = {
          program_id: values.program_id,
          title: values.title.trim(),
          description: values.description.trim() || null,
          category: values.category,
          material_type: values.material_type,
          content: values.content.trim() || null,
          file_url: values.file_url.trim() || null,
          thumbnail_url: values.thumbnail_url.trim() || null,
          status: values.status,
          updated_by: currentUser.id
        };

        if (!editing) payload.created_by = currentUser.id;

        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        button.textContent = "Menyimpan...";

        try {
          const result = editing
            ? await db.from(TABLE_MATERIAL)
                .update(payload).eq("id", item.id)
            : await db.from(TABLE_MATERIAL).insert(payload);

          if (result.error) throw result.error;

          closeModal();
          await loadData();
          log("Materi berhasil disimpan.");
        } catch (error) {
          errorLog(error);
          showMessage(error.message || "Gagal menyimpan materi.");
          button.disabled = false;
          button.textContent = "Simpan Materi";
        }
      });
  }

  async function deleteItem(table, item, label) {
    if (!canDelete()) {
      alert("Anda tidak memiliki izin menghapus.");
      return;
    }

    const confirmed = confirm(
      `Yakin ingin menghapus ${label} "${item.title}"?`
    );

    if (!confirmed) return;

    try {
      const { error } = await db
        .from(table)
        .delete()
        .eq("id", item.id);

      if (error) throw error;

      await loadData();
      log(`${label} berhasil dihapus.`);
    } catch (error) {
      errorLog(error);
      alert(
        error.message ||
        `Gagal menghapus ${label}. Periksa relasi data dan izin RLS.`
      );
    }
  }

  function bindEvents() {
    const panel = document.getElementById("tlAdminPanel");
    const modal = document.getElementById("tlAdminModal");

    panel?.addEventListener("click", event => {
      const button = event.target.closest("button[data-action], button[data-tab]");
      if (!button) return;

      const tab = button.dataset.tab;
      const action = button.dataset.action;
      const id = button.dataset.id;

      if (tab) {
        activeTab = tab;
        panel.querySelectorAll("[data-tab]").forEach(element =>
          element.classList.toggle("active", element.dataset.tab === tab)
        );
        renderList();
        return;
      }

      if (action === "add-program") openProgramForm();
      if (action === "add-material") openMaterialForm();

      if (action === "edit-program") {
        const item = programs.find(row => row.id === id);
        if (item) openProgramForm(item);
      }

      if (action === "edit-material") {
        const item = materials.find(row => row.id === id);
        if (item) openMaterialForm(item);
      }

      if (action === "delete-program") {
        const item = programs.find(row => row.id === id);
        if (item) deleteItem(TABLE_PROGRAM, item, "program");
      }

      if (action === "delete-material") {
        const item = materials.find(row => row.id === id);
        if (item) deleteItem(TABLE_MATERIAL, item, "materi");
      }
    });

    modal?.addEventListener("click", event => {
      if (
        event.target === modal ||
        event.target.closest('[data-action="close-modal"]')
      ) {
        closeModal();
      }
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeModal();
    });
  }

  async function init() {
    if (initialized) return;
    initialized = true;

    try {
      await waitForClient();
      await loadIdentity();

      if (!canManage()) {
        log("Panel tidak ditampilkan. Role tidak memiliki akses pengelolaan.");
        return;
      }

      injectStyles();
      createPanel();
      bindEvents();
      await loadData();

      log(`Modul aktif. Versi ${VERSION}`);
    } catch (error) {
      initialized = false;
      errorLog("Inisialisasi gagal:", error);
      console.error(error);
    }
  }

  window.TARBIYAH_LEARNING_ADMIN = {
    init,
    refresh: loadData,
    getRoles: () => [...currentRoles]
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();

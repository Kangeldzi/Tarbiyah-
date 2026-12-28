/* =========================================================
   TARBIYAH — PEMBELAJARAN ADMIN
   Versi: 1.2.0
   Fitur:
   - CRUD Program Pembelajaran
   - CRUD Materi Pembelajaran
   - Pengaturan status Draft/Published/Archived
   - Hak akses Super Admin, Admin, dan Mentor
   ========================================================= */

(() => {
  "use strict";

  const VERSION = "1.2.0";
  const TABLE_PROGRAM = "learning_programs";
  const TABLE_MATERIAL = "learning_materials";

  const ROLE_FULL_ADMIN = ["super_admin", "admin"];
const ROLE_MENTOR = ["mentor"];

const ROLE_CONTENT_MANAGER = [
  ...ROLE_FULL_ADMIN,
  ...ROLE_MENTOR
];
   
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

    // Hak pengelolaan penuh untuk Super Admin, Admin, dan Mentor.
  const canManagePrograms = () =>
    hasRole(ROLE_CONTENT_MANAGER);

  const canManageMaterials = () =>
    hasRole(ROLE_CONTENT_MANAGER);

  const canManage = () =>
    canManagePrograms() || canManageMaterials();

  const canDelete = () =>
    hasRole(ROLE_CONTENT_MANAGER);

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
      .map(row =>
        String(row.name || "")
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, "_")
      )
      .filter(Boolean);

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
        display: flex;
        align-items: center;
        justify-content: flex-end;
        flex-wrap: wrap;
        gap: 10px;
      }

      /* Sistem tombol Admin */
      .tl-admin button {
        min-height: 42px;
        padding: 10px 16px;
        border: 1px solid transparent;
        border-radius: 11px;
        font-family: inherit;
        font-size: 13px;
        font-weight: 700;
        line-height: 1.2;
        letter-spacing: .01em;
        cursor: pointer;
        transition:
          background .2s ease,
          color .2s ease,
          border-color .2s ease,
          box-shadow .2s ease,
          transform .2s ease;
        -webkit-tap-highlight-color: transparent;
      }

      .tl-admin button:focus-visible {
        outline: 3px solid rgba(54,181,138,.35);
        outline-offset: 3px;
      }

      .tl-admin button:disabled {
        opacity: .6;
        cursor: not-allowed;
        transform: none;
        box-shadow: none;
      }

      /* + Program dan + Materi */
      .tl-admin .tl-admin-actions .tl-btn-primary {
        min-height: 44px;
        padding: 11px 18px;
        border: 1px solid #2b9278;
        border-radius: 12px;
        background: linear-gradient(135deg, #278b70, #176b5c);
        color: #fff;
        box-shadow: 0 5px 14px rgba(23,107,92,.18);
      }

      .tl-admin .tl-admin-actions .tl-btn-primary:hover {
        background: linear-gradient(135deg, #32a486, #207b68);
        border-color: #42b996;
        box-shadow: 0 7px 18px rgba(23,107,92,.25);
        transform: translateY(-2px);
      }

      .tl-admin .tl-admin-actions .tl-btn-primary:active {
        transform: translateY(0) scale(.98);
      }

      /* Navigasi tab Program dan Materi */
      .tl-admin-tabs {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        padding: 5px;
        margin: 0 0 18px;
        border: 1px solid var(--border-color, #dce8e5);
        border-radius: 13px;
        background: var(--bg-primary, rgba(120,140,130,.07));
      }

      .tl-admin .tl-admin-tab {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 1 1 0;
        min-width: 0;
        min-height: 43px;
        padding: 10px 16px;
        border: 1px solid transparent;
        border-radius: 9px;
        background: transparent;
        color: var(--text-secondary, #71817c);
        font-size: 13px;
        font-weight: 700;
      }

      .tl-admin .tl-admin-tab:hover {
        background: rgba(54,181,138,.09);
        color: var(--color-primary, #36b58a);
      }

      .tl-admin .tl-admin-tab.active {
        border-color: rgba(54,181,138,.25);
        background: var(--bg-secondary, #fff);
        color: var(--color-primary, #267a78);
        box-shadow: 0 2px 8px rgba(0,0,0,.08);
      }

      /* Tema gelap */
      html[data-theme="dark"] .tl-admin .tl-admin-tab.active {
        background: rgba(54,181,138,.16);
        color: #65d6ad;
        border-color: rgba(101,214,173,.25);
        box-shadow: 0 2px 10px rgba(0,0,0,.14);
      }

      /* Tablet dan layar menengah */
      @media (min-width: 601px) and (max-width: 900px) {
        .tl-admin {
          padding: 18px;
        }

        .tl-admin-actions {
          gap: 9px;
        }

        .tl-admin .tl-admin-actions .tl-btn-primary {
          min-height: 43px;
          padding-inline: 16px;
        }
      }

      /* Mobile */
      @media (max-width: 600px) {
        .tl-admin {
          padding: 15px;
          border-radius: 16px;
        }

        .tl-admin-header {
          align-items: flex-start;
          gap: 14px;
        }

        .tl-admin-header > div:first-child {
          min-width: 0;
        }

        .tl-admin-actions {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          width: 100%;
          gap: 9px;
        }

        .tl-admin .tl-admin-actions .tl-btn-primary {
          width: 100%;
          min-width: 0;
          min-height: 44px;
          padding: 10px 8px;
          font-size: 12px;
          white-space: nowrap;
        }

        .tl-admin-tabs {
          gap: 5px;
          padding: 4px;
          margin-bottom: 15px;
        }

        .tl-admin .tl-admin-tab {
          min-height: 42px;
          padding: 9px 8px;
          font-size: 12px;
        }
      }

      /* Layar sangat kecil */
      @media (max-width: 360px) {
        .tl-admin {
          padding: 12px;
        }

        .tl-admin .tl-admin-actions .tl-btn-primary {
          font-size: 11px;
          padding-inline: 5px;
        }
      }

      /* Kurangi animasi jika pengguna memilih reduced motion */
      @media (prefers-reduced-motion: reduce) {
        .tl-admin button {
          transition: none;
        }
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

      .tl-editor {
        border:1px solid var(--border-color, #d7e2df);
        border-radius:12px;
        overflow:hidden;
        background:var(--input-bg, #fff);
      }

      .tl-editor-toolbar {
        display:flex;
        flex-wrap:wrap;
        gap:6px;
        padding:9px;
        border-bottom:1px solid var(--border-color, #d7e2df);
        background:rgba(38,122,120,.07);
      }

      .tl-editor-toolbar button {
        min-width:34px;
        min-height:34px;
        padding:7px 10px;
        border:1px solid var(--border-color, #d7e2df);
        border-radius:7px;
        background:var(--card-bg, #fff);
        color:var(--text-color, #183b37);
      }

      .tl-editor-toolbar button:hover {
        background:#267a78;
        color:#fff;
      }

      .tl-editor-toolbar button strong,
      .tl-editor-toolbar button em {
        pointer-events:none;
      }

      .tl-editor-content {
        min-height:260px;
        padding:18px;
        outline:none;
        line-height:1.8;
        color:var(--text-color, #183b37);
        overflow-wrap:anywhere;
      }

      .tl-editor-content:empty::before {
        content:attr(data-placeholder);
        color:#899995;
        pointer-events:none;
      }

      .tl-editor-content h1,
      .tl-editor-content h2,
      .tl-editor-content h3 {
        line-height:1.35;
        margin:1.2em 0 .55em;
      }

      .tl-editor-content blockquote {
        margin:18px 0;
        padding:12px 16px;
        border-left:4px solid #267a78;
        background:rgba(38,122,120,.08);
        border-radius:0 9px 9px 0;
      }

      .tl-editor-content img {
        display:block;
        max-width:100%;
        height:auto;
        margin:16px auto;
        border-radius:10px;
      }

      .tl-editor-content iframe {
        display:block;
        width:100%;
        max-width:100%;
        aspect-ratio:16 / 9;
        min-height:220px;
        height:auto;
        margin:16px auto;
        border:0;
        border-radius:12px;
        background:#000;
      }

      .tl-editor-content a {
        color:#267a78;
        text-decoration:underline;
      }

      .tl-editor-content hr {
        margin:24px 0;
        border:0;
        border-top:1px solid var(--border-color, #d7e2df);
      }

      .tl-editor-hint {
        padding:8px 12px;
        border-top:1px solid var(--border-color, #d7e2df);
        font-size:11px;
        opacity:.7;
      }

      @media(max-width:600px) {
        .tl-admin { padding:15px; }
        .tl-admin-item { align-items:flex-start; }
        .tl-admin-item-actions { width:100%; }
        .tl-editor-content { min-height:220px; padding:13px; }
        .tl-editor-toolbar { gap:5px; }
        .tl-editor-toolbar button { min-width:32px; padding:6px 8px; }
      }

      
/* =====================================================
   MODAL KONFIRMASI HAPUS PROGRAM / MATERI
   Desain mengikuti modal Hapus Peserta TARBIYAH
===================================================== */

.tl-delete-confirm {
  position: fixed;
  inset: 0;
  z-index: 10050;

  display: none;
  align-items: center;
  justify-content: center;

  padding: 20px;
  background: rgba(5, 15, 13, .72);
  backdrop-filter: blur(5px);
  -webkit-backdrop-filter: blur(5px);
}

.tl-delete-confirm.open {
  display: flex;
  animation: tlDeleteFadeIn .2s ease;
}

.tl-delete-dialog {
  width: 100%;
  max-width: 410px;
  padding: 26px 22px 22px;

  border: 1px solid var(--border-color, #dce8e5);
  border-radius: 20px;

  background: var(--card-bg, #fff);
  color: var(--text-color, #183b37);

  box-shadow: 0 24px 70px rgba(0,0,0,.30);

  text-align: center;
  animation: tlDeleteScaleIn .22s ease;
}

.tl-delete-warning-icon {
  width: 66px;
  height: 66px;

  display: flex;
  align-items: center;
  justify-content: center;

  margin: 0 auto 16px;

  border: 1px solid rgba(239,68,68,.25);
  border-radius: 50%;

  background: rgba(239,68,68,.12);

  font-size: 34px;
  line-height: 1;

  animation: tlDeletePulse 2s ease-in-out infinite;
}

.tl-delete-dialog h3 {
  margin: 0 0 10px;
  font-size: 21px;
  font-weight: 800;
  line-height: 1.3;
}

.tl-delete-description {
  margin: 0 0 18px;
  color: var(--text-secondary, #74817d);
  font-size: 13px;
  line-height: 1.6;
}

.tl-delete-identity {
  margin-bottom: 16px;
  padding: 13px 15px;

  border: 1px solid var(--border-color, #dce8e5);
  border-radius: 12px;

  background: rgba(128,145,140,.08);
  text-align: left;
}

.tl-delete-identity-label {
  display: block;
  margin-bottom: 6px;

  color: var(--text-secondary, #74817d);
  font-size: 10px;
  font-weight: 800;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.tl-delete-identity-name {
  display: block;
  overflow-wrap: anywhere;

  color: var(--text-color, #183b37);
  font-size: 14px;
  font-weight: 800;
  line-height: 1.5;
}

.tl-delete-warning-text {
  margin: 0 0 20px;

  color: var(--text-secondary, #74817d);
  font-size: 11px;
  line-height: 1.6;
}

.tl-delete-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tl-delete-actions button {
  flex: 1;
  min-width: 0;
  min-height: 44px;

  padding: 10px 12px;

  border: 1px solid transparent;
  border-radius: 11px;

  font-family: inherit;
  font-size: 13px;
  font-weight: 800;

  cursor: pointer;
  transition: .2s ease;
}

.tl-delete-cancel {
  border-color: var(--border-color, #dce8e5) !important;
  background: transparent !important;
  color: var(--text-color, #183b37) !important;
}

.tl-delete-cancel:hover {
  background: rgba(128,145,140,.12) !important;
}

.tl-delete-proceed {
  border-color: #b91c1c !important;
  background: #dc2626 !important;
  color: #fff !important;
  box-shadow: 0 4px 12px rgba(220,38,38,.18);
}

.tl-delete-proceed:hover {
  background: #b91c1c !important;
  transform: translateY(-1px);
}

.tl-delete-proceed:disabled {
  opacity: .65;
  cursor: wait;
  transform: none;
}

@keyframes tlDeleteFadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes tlDeleteScaleIn {
  from {
    opacity: 0;
    transform: translateY(10px) scale(.97);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes tlDeletePulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.05); }
}

@media (max-width: 480px) {
  .tl-delete-confirm {
    padding: 16px;
  }

  .tl-delete-dialog {
    padding: 23px 17px 18px;
    border-radius: 18px;
  }

  .tl-delete-dialog h3 {
    font-size: 19px;
  }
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
          ${canManagePrograms() ? `
            <button class="tl-btn-primary" data-action="add-program">
              + Program
            </button>
          ` : ""}

          ${canManageMaterials() ? `
            <button class="tl-btn-primary" data-action="add-material">
              + Materi
            </button>
          ` : ""}
        </div>
      </div>

      <div class="tl-admin-tabs">
        ${canManagePrograms() ? `
          <button class="tl-admin-tab ${activeTab === "program" ? "active" : ""}"
            data-tab="program">
            Program
          </button>
        ` : ""}

        ${canManageMaterials() ? `
          <button class="tl-admin-tab ${activeTab === "material" ? "active" : ""}"
            data-tab="material">
            Materi
          </button>
        ` : ""}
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

   
    // MODAL KONFIRMASI PENGHAPUSAN PROGRAM / MATERI
    const deleteModal = document.createElement("div");

    deleteModal.id = "tlDeleteConfirm";
    deleteModal.className = "tl-delete-confirm";

    deleteModal.setAttribute("aria-hidden", "true");

    deleteModal.innerHTML = `
      <div
        class="tl-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tlDeleteTitle"
        aria-describedby="tlDeleteDescription"
      >

        <div class="tl-delete-warning-icon" aria-hidden="true">
          ⚠️
        </div>

        <h3 id="tlDeleteTitle">Hapus Program?</h3>

        <p
          id="tlDeleteDescription"
          class="tl-delete-description"
        >
          Apakah Anda yakin ingin menghapus data berikut?
        </p>

        <div class="tl-delete-identity">
          <span class="tl-delete-identity-label">
            Nama Program / Materi
          </span>

          <strong
            id="tlDeleteItemName"
            class="tl-delete-identity-name"
          ></strong>
        </div>

        <p class="tl-delete-warning-text">
          Data yang telah dihapus tidak dapat dikembalikan.
          Pastikan Anda telah memeriksa data sebelum melanjutkan.
        </p>

        <div class="tl-delete-actions">
          <button
            type="button"
            class="tl-delete-cancel"
            data-delete-action="cancel"
          >
            Batal
          </button>

          <button
            type="button"
            class="tl-delete-proceed"
            data-delete-action="confirm"
          >
            Ya, Hapus
          </button>
        </div>

      </div>
    `;

    document.body.appendChild(deleteModal);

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

   if (!canManagePrograms()) {
      alert("Akses pengelolaan Program hanya untuk Admin.");
      return;
    }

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

        const coverURL = values.cover_url.trim();
        if (coverURL && !isSafeExternalURL(coverURL)) {
          showMessage("URL gambar sampul harus menggunakan http atau https.");
          return;
        }

        const payload = {
          title: values.title.trim(),
          description: values.description.trim() || null,
          category: values.category,
          cover_url: coverURL || null,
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


  /* =========================================================
     RICH TEXT EDITOR — ARTICLE CONTENT
     TARBIYAH — STORAGE IMAGE INTEGRATION
     ========================================================= */

  const ALLOWED_EDITOR_TAGS = new Set([
    "P", "BR", "H1", "H2", "H3",
    "STRONG", "B", "EM", "I", "U",
    "UL", "OL", "LI",
    "BLOCKQUOTE", "A", "IMG", "IFRAME", "HR",
    "DIV"
  ]);

  // Menyimpan file gambar pilihan pengguna sampai materi disimpan.
  const pendingEditorImages = new Map();
  const uploadedEditorImages = new Map();


  /* =========================================================
     YOUTUBE URL HELPERS — VIDEO DAN CHANNEL
     ========================================================= */

  function getYouTubeVideoId(value) {
    if (!value) return null;

    try {
      const url = new URL(String(value).trim());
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

      return /^[A-Za-z0-9_-]{11}$/.test(id || "") ? id : null;
    } catch (_) {
      return null;
    }
  }

  function getYouTubeEmbedURL(value) {
    const id = getYouTubeVideoId(value);
    return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  }

  function isLearningStoragePath(value) {
    return /^materials\/[^/]+\/(?:images|thumbnails|videos|files)\/[^/]+$/
      .test(String(value || "").trim());
  }

  function isSafeExternalURL(value) {
    try {
      const url = new URL(String(value || "").trim(), window.location.origin);
      return ["http:", "https:"].includes(url.protocol) ? url.href : null;
    } catch (_) {
      return null;
    }
  }


  /* =========================================================
     1. SANITIZE RICH HTML
     ========================================================= */

  function sanitizeRichHTML(html) {
    const parser = new DOMParser();

    const doc = parser.parseFromString(
      String(html || ""),
      "text/html"
    );

    function cleanNode(node) {
      [...node.childNodes].forEach(child => {

        if (child.nodeType === Node.COMMENT_NODE) {
          child.remove();
          return;
        }

        if (child.nodeType !== Node.ELEMENT_NODE) return;

        // IFRAME hanya boleh berasal dari YouTube embed resmi.
        if (child.tagName === "IFRAME") {
          const embedURL = getYouTubeEmbedURL(child.getAttribute("src") || "");

          if (!embedURL) {
            child.remove();
            return;
          }

          const safeFrame = doc.createElement("iframe");
          safeFrame.src = embedURL;
          safeFrame.title = "Video YouTube";
          safeFrame.setAttribute("loading", "lazy");
          safeFrame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
          safeFrame.setAttribute("allow", "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share");
          safeFrame.setAttribute("allowfullscreen", "");
          safeFrame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups");
          child.replaceWith(safeFrame);
          return;
        }

        // Tag yang tidak diizinkan akan dibuang,
        // tetapi isi teks dan elemen anak tetap dipertahankan.
        if (!ALLOWED_EDITOR_TAGS.has(child.tagName)) {
          cleanNode(child);

          while (child.firstChild) {
            child.parentNode.insertBefore(
              child.firstChild,
              child
            );
          }

          child.remove();
          return;
        }

        // Validasi atribut.
        [...child.attributes].forEach(attribute => {
          const name = attribute.name.toLowerCase();

          if (
            child.tagName === "A" &&
            ["href", "title"].includes(name)
          ) {
            return;
          }

          if (
            child.tagName === "IMG" &&
            [
              "src",
              "alt",
              "title",
              "data-storage-path"
            ].includes(name)
          ) {
            return;
          }

          child.removeAttribute(attribute.name);
        });

        // Validasi tautan.
        if (child.tagName === "A") {
          const href = child.getAttribute("href") || "";

          try {
            const url = new URL(
              href,
              window.location.origin
            );

            if (
              !["http:", "https:", "mailto:"].includes(url.protocol)
            ) {
              child.removeAttribute("href");
            } else {
              child.setAttribute(
                "rel",
                "noopener noreferrer"
              );

              child.setAttribute(
                "target",
                "_blank"
              );
            }

          } catch {
            child.removeAttribute("href");
          }
        }

        // Validasi gambar.
        if (child.tagName === "IMG") {
          const src = child.getAttribute("src") || "";
          const alt = child.getAttribute("alt") || "";

          const storagePath =
            child.getAttribute("data-storage-path") || "";

          const isPendingImage = alt.startsWith(
            "__TARBIYAH_PENDING_"
          );

          // Gambar permanen dari Supabase Storage.
          if (storagePath) {
            const validStoragePath =
              /^materials\/[^/]+\/images\/[^/]+$/.test(storagePath);

            if (!validStoragePath) {
              child.remove();
              return;
            }

            // Pertahankan src jika berupa Signed URL yang valid.
            if (src) {
              try {
                const url = new URL(
                  src,
                  window.location.origin
                );

                if (
                  !["http:", "https:"].includes(url.protocol)
                ) {
                  child.removeAttribute("src");
                }

              } catch {
                child.removeAttribute("src");
              }
            }

            child.setAttribute(
              "data-storage-path",
              storagePath
            );

            child.setAttribute("loading", "lazy");
            child.setAttribute("referrerpolicy", "no-referrer");
          }

          // Gambar sementara dari galeri perangkat.
          else {
            try {
              const url = new URL(
                src,
                window.location.origin
              );

              const validURL = [
                "http:",
                "https:"
              ].includes(url.protocol);

              const validBlob =
                isPendingImage &&
                url.protocol === "blob:";

              if (!validURL && !validBlob) {
                child.remove();
                return;
              }

              child.setAttribute("src", src);
              child.setAttribute("loading", "lazy");

              child.setAttribute(
                "referrerpolicy",
                "no-referrer"
              );

            } catch {
              child.remove();
              return;
            }
          }
        }

        cleanNode(child);
      });
    }

    cleanNode(doc.body);

    return doc.body.innerHTML;
  }


  /* =========================================================
     2. LOAD SIGNED URL FOR STORAGE IMAGES
     ========================================================= */

  async function hydrateStorageImages(editor) {
    if (!editor) return;

    const images = [
      ...editor.querySelectorAll("img[data-storage-path]")
    ];

    for (const image of images) {
      const path = image.getAttribute("data-storage-path");

      if (!path) continue;

      try {
        const { data, error } = await db.storage
          .from("learning-materials")
          .createSignedUrl(path, 3600);

        if (error) throw error;

        if (!data?.signedUrl) {
          throw new Error("Signed URL tidak tersedia.");
        }

        image.src = data.signedUrl;

        image.style.maxWidth = "100%";
        image.style.height = "auto";

        image.loading = "lazy";

      } catch (error) {
        console.error(
          "[TARBIYAH PEMBELAJARAN ADMIN] Gagal memuat gambar Storage:",
          path,
          error
        );
      }
    }
  }

   /* =========================================================
     3. BIND RICH TEXT EDITOR
     ========================================================= */

  function bindRichEditor(form) {
    const editor = form.querySelector("[data-rich-editor]");

    const hiddenInput = form.querySelector(
      '[name="content"]'
    );

    if (!editor || !hiddenInput) return;

    const toolbar = form.querySelector(
      "[data-editor-toolbar]"
    );

    // Input file otomatis.
    let imageInput = form.querySelector(
      "[data-editor-image-input]"
    );

    if (!imageInput) {
      imageInput = document.createElement("input");

      imageInput.type = "file";

      imageInput.accept =
        "image/jpeg,image/png,image/webp";

      imageInput.hidden = true;

      imageInput.setAttribute(
        "data-editor-image-input",
        ""
      );

      form.appendChild(imageInput);
    }

    let savedRange = null;


    // Simpan posisi kursor editor.
    function saveSelection() {
      const selection = window.getSelection();

      if (
        selection &&
        selection.rangeCount &&
        editor.contains(selection.anchorNode)
      ) {
        savedRange = selection
          .getRangeAt(0)
          .cloneRange();
      }
    }


    // Kembalikan posisi kursor editor.
    function restoreSelection() {
      editor.focus();

      if (!savedRange) return;

      const selection = window.getSelection();

      selection.removeAllRanges();
      selection.addRange(savedRange);
    }


    // Sinkronisasi HTML ke textarea.
    function syncContent() {
      hiddenInput.value = editor.innerHTML;
    }


    // Sanitasi HTML awal.
    editor.innerHTML = sanitizeRichHTML(
      editor.innerHTML
    );

    syncContent();


    // Muat Signed URL gambar lama saat form edit dibuka.
    (async () => {
      await hydrateStorageImages(editor);
      syncContent();
    })();


    // Listener editor.
    editor.addEventListener("keyup", saveSelection);

    editor.addEventListener("mouseup", saveSelection);

    editor.addEventListener("input", () => {
      saveSelection();
      syncContent();
    });


    // Mencegah toolbar menghilangkan seleksi editor.
    toolbar?.addEventListener("mousedown", event => {
      if (event.target.closest("button")) {
        event.preventDefault();
      }
    });


    /* =====================================================
       PILIH GAMBAR DARI GALERI
       ===================================================== */

    imageInput.addEventListener("change", () => {
      const file = imageInput.files?.[0];

      imageInput.value = "";

      if (!file) return;

      const allowedTypes = [
        "image/jpeg",
        "image/png",
        "image/webp"
      ];

      if (!allowedTypes.includes(file.type)) {
        alert(
          "Format gambar harus JPG, PNG, atau WebP."
        );

        return;
      }

      // Maksimal 5 MB.
      if (file.size > 5 * 1024 * 1024) {
        alert("Ukuran gambar maksimal 5 MB.");
        return;
      }

      const marker = crypto.randomUUID();

      pendingEditorImages.set(marker, file);

      restoreSelection();

      // Preview langsung dari perangkat.
      const image = document.createElement("img");

      image.src = URL.createObjectURL(file);

      image.alt =
        "__TARBIYAH_PENDING_" + marker + "__";

      image.title = file.name;

      image.style.maxWidth = "100%";
      image.style.height = "auto";


      const selection = window.getSelection();

      if (savedRange) {
        savedRange.deleteContents();

        savedRange.insertNode(image);

        const range = document.createRange();

        range.setStartAfter(image);
        range.collapse(true);

        selection.removeAllRanges();
        selection.addRange(range);

        savedRange = range.cloneRange();

      } else {
        editor.appendChild(image);
      }

      syncContent();
    });


    /* =====================================================
       TOOLBAR COMMANDS
       ===================================================== */

    toolbar?.addEventListener("click", event => {
      const button = event.target.closest(
        "[data-editor-command]"
      );

      if (!button) return;

      const command = button.dataset.editorCommand;

      saveSelection();

      if (command === "image") {
        imageInput.click();
        return;
      }

      restoreSelection();

      if (command === "youtube") {
        const input = prompt(
          "Tempel URL video YouTube (watch, youtu.be, shorts):"
        );

        if (!input) return;

        const embedURL = getYouTubeEmbedURL(input);

        if (!embedURL) {
          alert(
            "URL video YouTube tidak valid. Gunakan tautan video, bukan tautan channel."
          );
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
        frame.style.width = "100%";
        frame.style.aspectRatio = "16 / 9";
        frame.style.height = "auto";
        frame.style.border = "0";
        frame.style.borderRadius = "12px";

        const wrapper = document.createElement("div");
        wrapper.appendChild(frame);

        const selection = window.getSelection();

        if (savedRange) {
          savedRange.deleteContents();
          savedRange.insertNode(wrapper);

          const range = document.createRange();
          range.setStartAfter(wrapper);
          range.collapse(true);

          selection.removeAllRanges();
          selection.addRange(range);

          savedRange = range.cloneRange();
        } else {
          editor.appendChild(wrapper);
        }

        syncContent();
        return;
      }

      if (command === "link") {
        const url = prompt(
          "Masukkan alamat tautan:"
        );

        if (!url) return;

        try {
          const parsed = new URL(url);

          if (
            !["http:", "https:", "mailto:"].includes(parsed.protocol)
          ) {
            throw new Error(
              "Jenis tautan tidak diizinkan."
            );
          }

          document.execCommand(
            "createLink",
            false,
            parsed.href
          );

        } catch (error) {
          alert(
            error.message || "Alamat tautan tidak valid."
          );
        }

      } else if (command === "heading") {
        document.execCommand(
          "formatBlock",
          false,
          "H2"
        );

      } else if (command === "subheading") {
        document.execCommand(
          "formatBlock",
          false,
          "H3"
        );

      } else if (command === "paragraph") {
        document.execCommand(
          "formatBlock",
          false,
          "P"
        );

      } else if (command === "quote") {
        document.execCommand(
          "formatBlock",
          false,
          "BLOCKQUOTE"
        );

      } else if (command === "separator") {
        document.execCommand(
          "insertHorizontalRule",
          false,
          null
        );

      } else {
        document.execCommand(
          command,
          false,
          null
        );
      }

      syncContent();
      saveSelection();
    });


    // Sanitasi konten hasil paste.
    editor.addEventListener("paste", () => {
      setTimeout(() => {
        editor.innerHTML = sanitizeRichHTML(
          editor.innerHTML
        );

        syncContent();
      }, 0);
    });
  }


  /* =========================================================
     4. UPLOAD PENDING IMAGES TO SUPABASE STORAGE
     ========================================================= */

  async function uploadPendingEditorImages(materialId, html) {
    const parser = new DOMParser();

    const doc = parser.parseFromString(
      String(html || ""),
      "text/html"
    );

    const images = [
      ...doc.querySelectorAll("img")
    ];


    for (const image of images) {
      const alt = image.getAttribute("alt") || "";

      // Gambar yang baru dipilih dari perangkat.
      if (alt.startsWith("__TARBIYAH_PENDING_")) {
        const marker = alt
          .replace("__TARBIYAH_PENDING_", "")
          .replace(/__$/, "");

        const file = pendingEditorImages.get(marker);
        let storagePath = uploadedEditorImages.get(marker) || null;

        if (!storagePath) {
          if (!file) {
            throw new Error(
              "File gambar sementara tidak ditemukan. Silakan pilih ulang gambar."
            );
          }

          const extensionMap = {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/webp": "webp"
          };

          const extension = extensionMap[file.type];

          if (!extension) {
            throw new Error("Format gambar tidak didukung.");
          }

          const fileName = `${crypto.randomUUID()}.${extension}`;

          storagePath = `materials/${materialId}/images/${fileName}`;

          const { error } = await db.storage
            .from("learning-materials")
            .upload(storagePath, file, {
              contentType: file.type,
              cacheControl: "3600",
              upsert: false
            });

          if (error) throw error;

          // Simpan path agar percobaan ulang tidak mengunggah file duplikat.
          uploadedEditorImages.set(marker, storagePath);
        }

        image.removeAttribute("src");
        image.removeAttribute("title");

        image.alt = (file?.name || "Gambar materi")
          .replace(/\.[^/.]+$/, "");

        image.setAttribute("data-storage-path", storagePath);
        image.setAttribute("loading", "lazy");
      }


      // Gambar lama: jangan simpan Signed URL ke database.
      if (image.hasAttribute("data-storage-path")) {
        image.removeAttribute("src");
      }
    }


    // Sanitasi hasil akhir sebelum disimpan.
    return sanitizeRichHTML(
      doc.body.innerHTML
    );
  }


  function openMaterialForm(item = null) {
    if (!canManageMaterials()) {
      alert("Anda tidak memiliki izin mengelola materi.");
      return;
    }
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
          <label>Isi Artikel / Konten Materi</label>

          <div class="tl-editor">

            <div class="tl-editor-toolbar" data-editor-toolbar>
              <button type="button" data-editor-command="bold" title="Tebal">
                <strong>B</strong>
              </button>

              <button type="button" data-editor-command="italic" title="Miring">
                <em>I</em>
              </button>

              <button type="button" data-editor-command="underline" title="Garis bawah">
                <u>U</u>
              </button>

              <button type="button" data-editor-command="heading" title="Judul bagian">
                H2
              </button>

              <button type="button" data-editor-command="subheading" title="Subjudul">
                H3
              </button>

              <button type="button" data-editor-command="paragraph" title="Paragraf">
                P
              </button>

              <button type="button" data-editor-command="insertUnorderedList" title="Bullet list">
                • List
              </button>

              <button type="button" data-editor-command="insertOrderedList" title="Numbered list">
                1. List
              </button>

              <button type="button" data-editor-command="quote" title="Kutipan">
                ❝
              </button>

              <button type="button" data-editor-command="link" title="Tambah tautan">
                🔗
              </button>

              <button type="button" data-editor-command="image" title="Tambah gambar">
                🖼️
              </button>

              <button type="button" data-editor-command="youtube" title="Sematkan video YouTube">
                ▶ YouTube
              </button>

              <button type="button" data-editor-command="separator" title="Pemisah">
                —
              </button>
            </div>

            <div
              class="tl-editor-content"
              data-rich-editor
              contenteditable="true"
              role="textbox"
              aria-multiline="true"
              data-placeholder="Mulai menulis artikel pembelajaran di sini...">${sanitizeRichHTML(item?.content || "")}</div>

            <textarea name="content" hidden></textarea>

            <div class="tl-editor-hint">
              Gunakan toolbar untuk mengatur format artikel.
            </div>

          </div>
        </div>

                <div class="tl-admin-field">
          <label>URL File / Video / Tautan (opsional)</label>
          <input name="file_url" type="url"
            value="${escapeHTML(item?.file_url && /^https?:\/\//i.test(item.file_url) ? item.file_url : "")}"
            placeholder="https://...">
          <small>URL PDF, video MP4/WebM, audio, YouTube, atau tautan eksternal. Jika memilih file di bawah, file unggahan akan digunakan.</small>
        </div>

        <div class="tl-admin-field">
          <label>Upload File Materi (opsional)</label>
          <input name="material_file" type="file"
            accept=".pdf,.ppt,.pptx,.docx,.mp4,.webm,.mp3,.m4a,.wav,.ogg,application/pdf,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.wordprocessingml.document,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm">
          <small>PDF, PPT, PPTX, DOCX, MP4, WebM, MP3, M4A, WAV, OGG. Maksimal 100 MB sesuai kapasitas bucket.</small>
          <div data-material-file-name style="margin-top:6px;font-size:12px;opacity:.8;">Belum memilih file baru.</div>
        </div>

        <div class="tl-admin-field">
          <label>URL Thumbnail (opsional)</label>
          <input name="thumbnail_url" type="url"
            value="${escapeHTML(item?.thumbnail_url && /^https?:\/\//i.test(item.thumbnail_url) ? item.thumbnail_url : "")}"
            placeholder="https://...">
          <label style="display:block;margin-top:10px;">Atau upload thumbnail dari perangkat</label>
          <input name="thumbnail_file" type="file" accept="image/jpeg,image/png,image/webp">
          <small>JPG, PNG, atau WebP. Maksimal 5 MB. Jika dipilih, thumbnail upload akan digunakan menggantikan URL thumbnail.</small>
          <div data-thumbnail-preview style="margin-top:8px;"></div>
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

    const materialForm = document.getElementById("tlMaterialForm");

    // Simpan ID hasil insert agar percobaan ulang setelah kegagalan upload/update
    // melanjutkan record yang sama, bukan membuat materi duplikat.
    let pendingMaterialId = editing ? item.id : null;

    if (materialForm) {
      bindRichEditor(materialForm);

      const thumbInput = materialForm.querySelector('[name="thumbnail_url"]');
      const thumbFileInput = materialForm.querySelector('[name="thumbnail_file"]');
      const materialFileInput = materialForm.querySelector('[name="material_file"]');
      const thumbPreview = materialForm.querySelector("[data-thumbnail-preview]");
      const materialFileName = materialForm.querySelector("[data-material-file-name]");

      if (item?.thumbnail_url && isLearningStoragePath(item.thumbnail_url)) {
        db.storage
          .from("learning-materials")
          .createSignedUrl(item.thumbnail_url, 3600)
          .then(({ data, error }) => {
            if (!error && data?.signedUrl && thumbPreview) {
              thumbPreview.innerHTML =
                '<img src="' + escapeHTML(data.signedUrl) +
                '" alt="Pratinjau thumbnail tersimpan" style="display:block;max-width:100%;max-height:180px;border-radius:10px;object-fit:contain;" loading="lazy">';
            }
          })
          .catch(error =>
            errorLog("Gagal memuat pratinjau thumbnail:", error)
          );
      }

      thumbInput?.addEventListener("input", () => {
        if (thumbFileInput?.files?.length) return;

        const safe = isSafeExternalURL(thumbInput.value);

        thumbPreview.innerHTML = safe
          ? '<img src="' + escapeHTML(safe) +
            '" alt="Pratinjau thumbnail" style="display:block;max-width:100%;max-height:180px;border-radius:10px;object-fit:contain;" loading="lazy">'
          : "";
      });

      thumbFileInput?.addEventListener("change", () => {
        const file = thumbFileInput.files?.[0];

        if (!file) return;

        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          thumbFileInput.value = "";
          showMessage("Thumbnail harus berupa JPG, PNG, atau WebP.");
          return;
        }

        if (file.size > 5 * 1024 * 1024) {
          thumbFileInput.value = "";
          showMessage("Ukuran thumbnail maksimal 5 MB.");
          return;
        }

        const previewURL = URL.createObjectURL(file);

        thumbPreview.innerHTML =
          '<img src="' + previewURL +
          '" alt="Pratinjau thumbnail" style="display:block;max-width:100%;max-height:180px;border-radius:10px;object-fit:contain;" loading="lazy">';

        thumbPreview.querySelector("img")?.addEventListener(
          "load",
          () => URL.revokeObjectURL(previewURL),
          { once: true }
        );
      });

      materialFileInput?.addEventListener("change", () => {
        const file = materialFileInput.files?.[0];

        if (!file) return;

        if (file.size > 100 * 1024 * 1024) {
          materialFileInput.value = "";
          showMessage("Ukuran file materi maksimal 100 MB.");
          return;
        }

        materialFileName.textContent =
          "File dipilih: " + file.name +
          " (" + (file.size / 1024 / 1024).toFixed(2) + " MB)";
      });
    }

    document.getElementById("tlMaterialForm")
      ?.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const editor = form.querySelector("[data-rich-editor]");
        const contentInput = form.querySelector('[name="content"]');

        if (editor && contentInput) {
          contentInput.value = sanitizeRichHTML(editor.innerHTML);
        }

        const values = Object.fromEntries(new FormData(form));

        const contentHTML = values.content.trim() || null;
        const fileURL = values.file_url.trim();
        const thumbnailURL = values.thumbnail_url.trim();

        const materialFile =
          form.querySelector('[name="material_file"]')?.files?.[0] || null;

        const thumbnailFile =
          form.querySelector('[name="thumbnail_file"]')?.files?.[0] || null;

        if (fileURL && !isSafeExternalURL(fileURL)) {
          showMessage("URL file/video/tautan harus menggunakan http atau https.");
          return;
        }

        if (thumbnailURL && !isSafeExternalURL(thumbnailURL)) {
          showMessage("URL thumbnail harus menggunakan http atau https.");
          return;
        }

        if (materialFile && materialFile.size > 100 * 1024 * 1024) {
          showMessage("Ukuran file materi maksimal 100 MB.");
          return;
        }

        if (
          thumbnailFile &&
          (
            !["image/jpeg", "image/png", "image/webp"].includes(thumbnailFile.type) ||
            thumbnailFile.size > 5 * 1024 * 1024
          )
        ) {
          showMessage("Thumbnail harus JPG/PNG/WebP dan maksimal 5 MB.");
          return;
        }

        const payload = {
          program_id: values.program_id,
          title: values.title.trim(),
          description: values.description.trim() || null,
          category: values.category,
          material_type: values.material_type,
          file_url: fileURL || (
            item?.file_url && isLearningStoragePath(item.file_url)
              ? item.file_url
              : null
          ),
          thumbnail_url: thumbnailURL || (
            item?.thumbnail_url && isLearningStoragePath(item.thumbnail_url)
              ? item.thumbnail_url
              : null
          ),
          status: values.status,
          updated_by: currentUser.id
        };

        const button = form.querySelector('[type="submit"]');
        button.disabled = true;
        button.textContent = "Menyimpan...";

        let materialId = pendingMaterialId;

        try {
          // Simpan metadata terlebih dahulu. Jika insert pernah berhasil,
          // percobaan berikutnya memperbarui record yang sama.
          if (materialId) {
            const { error } = await db
              .from(TABLE_MATERIAL)
              .update(payload)
              .eq("id", materialId);

            if (error) throw error;

          } else {
            payload.created_by = currentUser.id;

            const { data, error } = await db
              .from(TABLE_MATERIAL)
              .insert(payload)
              .select("id")
              .single();

            if (error) throw error;

            materialId = data.id;
            pendingMaterialId = data.id;
          }

          // Upload file materi bila dipilih dari perangkat.
          if (materialFile) {
            const ext = (
              materialFile.name.split(".").pop() || "bin"
            ).toLowerCase().replace(/[^a-z0-9]/g, "");

            const storagePath =
              "materials/" + materialId + "/videos/" +
              crypto.randomUUID() + "." + ext;

            const { error: uploadError } = await db.storage
              .from("learning-materials")
              .upload(storagePath, materialFile, {
                contentType: materialFile.type || "application/octet-stream",
                cacheControl: "3600",
                upsert: false
              });

            if (uploadError) throw uploadError;

            const { error: fileUpdateError } = await db
              .from(TABLE_MATERIAL)
              .update({
                file_url: storagePath,
                updated_by: currentUser.id
              })
              .eq("id", materialId);

            if (fileUpdateError) throw fileUpdateError;
          }

          // Upload thumbnail dari galeri/perangkat.
          if (thumbnailFile) {
            const ext = ({
              "image/jpeg": "jpg",
              "image/png": "png",
              "image/webp": "webp"
            })[thumbnailFile.type];

            const storagePath =
              "materials/" + materialId + "/thumbnails/" +
              crypto.randomUUID() + "." + ext;

            const { error: thumbUploadError } = await db.storage
              .from("learning-materials")
              .upload(storagePath, thumbnailFile, {
                contentType: thumbnailFile.type,
                cacheControl: "3600",
                upsert: false
              });

            if (thumbUploadError) throw thumbUploadError;

            const { error: thumbUpdateError } = await db
              .from(TABLE_MATERIAL)
              .update({
                thumbnail_url: storagePath,
                updated_by: currentUser.id
              })
              .eq("id", materialId);

            if (thumbUpdateError) throw thumbUpdateError;
          }

          // Upload gambar pilihan pengguna setelah ID materi tersedia.
          const finalContent = await uploadPendingEditorImages(
            materialId,
            contentHTML || ""
          );

          // Simpan HTML artikel dengan path Storage permanen.
          const { error: contentError } = await db
            .from(TABLE_MATERIAL)
            .update({
              content: finalContent || null,
              updated_by: currentUser.id
            })
            .eq("id", materialId);

          if (contentError) throw contentError;

          pendingEditorImages.clear();
          uploadedEditorImages.clear();

          closeModal();
          await loadData();

          log("Materi dan gambar berhasil disimpan.");

        } catch (error) {
          errorLog(error);

          showMessage(
            error.message ||
            "Gagal menyimpan materi atau mengunggah gambar."
          );

          button.disabled = false;
          button.textContent = "Simpan Materi";
        }
      });
  }


  
  // =====================================================
  // MODAL KONFIRMASI HAPUS PROGRAM / MATERI
  // =====================================================

  let pendingDeleteItem = null;
  let pendingDeleteTable = null;
  let pendingDeleteLabel = null;

  function closeDeleteConfirm() {
    const modal = document.getElementById("tlDeleteConfirm");

    if (!modal) return;

    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");

    document.body.style.overflow = "";

    pendingDeleteItem = null;
    pendingDeleteTable = null;
    pendingDeleteLabel = null;
  }

  function openDeleteConfirm(table, item, label) {
    const modal = document.getElementById("tlDeleteConfirm");

    if (!modal) {
      alert("Modal konfirmasi penghapusan tidak ditemukan.");
      errorLog("Elemen #tlDeleteConfirm tidak ditemukan.");
      return;
    }

    pendingDeleteTable = table;
    pendingDeleteItem = item;
    pendingDeleteLabel = label;

    const title = document.getElementById("tlDeleteTitle");
    const description = document.getElementById("tlDeleteDescription");
    const itemName = document.getElementById("tlDeleteItemName");

    const isProgram = label === "program";

    title.textContent = isProgram
      ? "Hapus Program?"
      : "Hapus Materi?";

    description.textContent = isProgram
      ? "Apakah Anda yakin ingin menghapus program pembelajaran berikut?"
      : "Apakah Anda yakin ingin menghapus materi pembelajaran berikut?";

    itemName.textContent = item.title || "(Tanpa judul)";

    const confirmButton = modal.querySelector(
      '[data-delete-action="confirm"]'
    );

    if (confirmButton) {
      confirmButton.disabled = false;
      confirmButton.textContent = "Ya, Hapus";
    }

    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");

    document.body.style.overflow = "hidden";

    modal.querySelector(
      '[data-delete-action="cancel"]'
    )?.focus();
  }

  // =====================================================
  // TOMBOL HAPUS — MEMBUKA MODAL, BUKAN LANGSUNG HAPUS
  // =====================================================

  function deleteItem(table, item, label) {
    if (!canDelete()) {
      alert("Anda tidak memiliki izin menghapus.");
      return;
    }

    openDeleteConfirm(table, item, label);
  }

  // =====================================================
  // EKSEKUSI PENGHAPUSAN SETELAH KONFIRMASI
  // =====================================================

  async function confirmDeleteItem() {
    if (!pendingDeleteItem || !pendingDeleteTable) {
      closeDeleteConfirm();
      return;
    }

    if (!canDelete()) {
      closeDeleteConfirm();
      alert("Anda tidak memiliki izin menghapus.");
      return;
    }

    const item = pendingDeleteItem;
    const table = pendingDeleteTable;
    const label = pendingDeleteLabel;

    const modal = document.getElementById("tlDeleteConfirm");

    const confirmButton = modal?.querySelector(
      '[data-delete-action="confirm"]'
    );

    if (confirmButton) {
      confirmButton.disabled = true;
      confirmButton.textContent = "Menghapus...";
    }

    try {
      // MEKANISME SUPABASE LAMA TETAP DIPERTAHANKAN
      const { error } = await db
        .from(table)
        .delete()
        .eq("id", item.id);

      if (error) throw error;

      closeDeleteConfirm();

      await loadData();

      log(`${label} berhasil dihapus.`);

    } catch (error) {
      errorLog(error);

      closeDeleteConfirm();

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
      const button = event.target.closest(
        "button[data-action], button[data-tab]"
      );

      if (!button) return;

      const tab = button.dataset.tab;
      const action = button.dataset.action;
      const id = button.dataset.id;

      if (tab) {
        if (tab === "program" && !canManagePrograms()) return;
        if (tab === "material" && !canManageMaterials()) return;

        activeTab = tab;

        panel.querySelectorAll("[data-tab]").forEach(element =>
          element.classList.toggle(
            "active",
            element.dataset.tab === tab
          )
        );

        renderList();
        return;
      }

      if (action === "add-program" && canManagePrograms()) {
        openProgramForm();
      }

      if (action === "add-material" && canManageMaterials()) {
        openMaterialForm();
      }

      if (action === "edit-program" && canManagePrograms()) {
        const item = programs.find(row => row.id === id);
        if (item) openProgramForm(item);
      }

      if (action === "edit-material" && canManageMaterials()) {
        const item = materials.find(row => row.id === id);
        if (item) openMaterialForm(item);
      }

      if (action === "delete-program" && canManagePrograms()) {
        const item = programs.find(row => row.id === id);
        if (item) deleteItem(TABLE_PROGRAM, item, "program");
      }

      if (action === "delete-material" && canManagePrograms()) {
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

   
    // EVENT MODAL KONFIRMASI HAPUS
    const deleteModal = document.getElementById("tlDeleteConfirm");

    deleteModal?.addEventListener("click", event => {
      // Klik area gelap di luar kotak modal = batal
      if (event.target === deleteModal) {
        closeDeleteConfirm();
        return;
      }

      const button = event.target.closest("[data-delete-action]");

      if (!button || button.disabled) return;

      const action = button.dataset.deleteAction;

      if (action === "cancel") {
        closeDeleteConfirm();
        return;
      }

      if (action === "confirm") {
        confirmDeleteItem();
      }
    });

    // Tombol Escape hanya menutup modal konfirmasi
    document.addEventListener("keydown", event => {
      if (
        event.key === "Escape" &&
        deleteModal?.classList.contains("open")
      ) {
        closeDeleteConfirm();
      }
    });
  }


  async function init() {
    if (initialized) return;

    initialized = true;

    try {
      await waitForClient();
      await loadIdentity();
      activeTab = canManagePrograms()
        ? "program"
        : "material";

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
    version: VERSION,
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

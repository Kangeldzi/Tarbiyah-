
/* ============================================================
   TARBIYAH — PUSAT IMPORT / EXPORT PRESENSI
   File    : js/presensi-import-export.js
   Version : 2.1.0

   PEMBARUAN 2.1.0:
   - Dropdown pemilihan agenda langsung dari Supabase.
   - Agenda ID otomatis untuk baris Excel yang kosong.
   - Agenda ID yang sudah terisi tidak ditimpa.
   - Validasi tetap mendukung beberapa agenda berbeda.
   - Admin tidak perlu mencari UUID secara manual.

   FITUR:
   - Export data terbaru dari Supabase.
   - Template Excel multi-sheet.
   - Master Anggota.
   - Data Presensi.
   - Arsip Historis.
   - Dashboard Ringkasan.
   - Petunjuk Penggunaan.
   - Import melalui Edge Function.
   - Validasi dan pratinjau sebelum penyimpanan.
   - Pengelompokan import berdasarkan agenda.

   KEAMANAN:
   - Tidak menggunakan service_role di browser.
   - Identitas petugas ditentukan Edge Function.
   - Import hanya untuk Admin dan Super Admin.
   - Maksimal 500 baris per pemanggilan.
   - Tidak menimpa catatan presensi yang sudah ada.
   - Duplikasi ditangani server.
   - Hak akses database tetap mengikuti RLS.
============================================================ */

(function (window, document) {
  "use strict";

  if (window.TARBIYAH_PRESENSI_IMPORT_EXPORT) {
    console.info("[TARBIYAH EXCEL] Modul sudah aktif.");
    return;
  }

  const VERSION = "2.1.0";

  const CONFIG = {
    excelLibrary:
      "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js",

    pageSize: 500,
    importBatchSize: 500,
    maxFileSize: 10 * 1024 * 1024,
    maxImportRows: 5000,
    maxAgendaOptions: 500,

    sheets: {
      dashboard: "Dashboard",
      members: "Master Anggota",
      attendance: "Data Presensi",
      archive: "Arsip Historis",
      guide: "Petunjuk"
    },

    importFunction: "member-attendance-excel-import",

    allowedStatuses: [
      "hadir",
      "izin",
      "sakit",
      "alpa"
    ]
  };

  const state = {
    user: null,
    roles: [],
    busy: false,
    excelPromise: null,

    agendas: [],
    selectedAgendaId: "",

    previewRows: [],
    previewInvalid: 0,
    lastImportResult: null
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    [...root.querySelectorAll(selector)];

  const log = (...args) =>
    console.info("[TARBIYAH EXCEL]", ...args);

  const warn = (...args) =>
    console.warn("[TARBIYAH EXCEL]", ...args);

  /* =========================================================
     1. SUPABASE CLIENT
  ========================================================= */

  function getClient() {
    if (
      window.TARBIYAH_BACKEND_READY !== true ||
      !window.tarbiyahSupabase
    ) {
      throw new Error(
        "Koneksi Supabase TARBIYAH belum siap."
      );
    }

    return window.tarbiyahSupabase;
  }

  /* =========================================================
     2. IDENTITAS DAN ROLE
  ========================================================= */

  async function loadIdentity() {
    const api = window.TARBIYAH_PRESENSI_API;

    if (
      !api ||
      typeof api.getCurrentUser !== "function" ||
      typeof api.getCurrentRoles !== "function"
    ) {
      throw new Error(
        "Presensi API belum tersedia. Periksa urutan script."
      );
    }

    state.user = await api.getCurrentUser();
    state.roles = await api.getCurrentRoles();

    if (!state.user?.id) {
      throw new Error(
        "Sesi pengguna tidak ditemukan. Silakan login kembali."
      );
    }

    if (!Array.isArray(state.roles)) {
      state.roles = [];
    }

    return {
      user: state.user,
      roles: state.roles
    };
  }

  function normalizedRoles() {
    return state.roles.map(role => {
      if (typeof role === "string") {
        return role.trim().toLowerCase();
      }

      if (role && typeof role === "object") {
        return String(
          role.name || role.role || ""
        ).trim().toLowerCase();
      }

      return "";
    });
  }

  function isAdmin() {
    return normalizedRoles().some(role =>
      ["admin", "super_admin"].includes(role)
    );
  }

  function isSuperAdmin() {
    return normalizedRoles().includes("super_admin");
  }

  /* =========================================================
     3. LIBRARY EXCEL
  ========================================================= */

  function loadExcelLibrary() {
    if (window.ExcelJS) {
      return Promise.resolve(window.ExcelJS);
    }

    if (state.excelPromise) {
      return state.excelPromise;
    }

    state.excelPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");

      script.src = CONFIG.excelLibrary;
      script.async = true;

      script.onload = () => {
        if (window.ExcelJS) {
          resolve(window.ExcelJS);
        } else {
          reject(
            new Error("Library ExcelJS tidak tersedia.")
          );
        }
      };

      script.onerror = () => {
        reject(
          new Error(
            "Gagal memuat ExcelJS. Periksa koneksi internet."
          )
        );
      };

      document.head.appendChild(script);
    }).catch(error => {
      state.excelPromise = null;
      throw error;
    });

    return state.excelPromise;
  }

  /* =========================================================
     4. HELPER
  ========================================================= */

  function escapeHTML(value) {
    return String(value ?? "").replace(
      /[&<>"']/g,
      char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[char]
    );
  }

  function chunks(array, size = 200) {
    const result = [];

    for (let i = 0; i < array.length; i += size) {
      result.push(array.slice(i, i + size));
    }

    return result;
  }

  function unique(values) {
    return [...new Set(
      values.filter(value =>
        value !== null &&
        value !== undefined &&
        value !== ""
      )
    )];
  }

  function isUUID(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(String(value || "").trim());
  }

  function formatDate(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return String(value);
    }

    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function formatAgendaDate(value) {
    if (!value) return "Tanggal tidak tersedia";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Tanggal tidak tersedia";
    }

    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function setMessage(message, type = "info") {
    const element = $("#px-message");

    if (!element) return;

    element.hidden = false;
    element.dataset.type = type;
    element.textContent = message;
  }

  function updateActionButtons() {
    $$("[data-px-action]").forEach(button => {
      const action = button.dataset.pxAction;

      if (state.busy) {
        button.disabled = true;
        return;
      }

      if (action === "import") {
        button.disabled =
          !isAdmin() ||
          state.previewRows.length === 0 ||
          state.previewInvalid > 0;
        return;
      }

      button.disabled = false;
    });

    const agendaSelect = $("#px-agenda");

    if (agendaSelect) {
      agendaSelect.disabled = state.busy;
    }
  }

  function setBusy(value) {
    state.busy = Boolean(value);
    updateActionButtons();
  }

  function downloadBuffer(buffer, filename) {
    const blob = new Blob(
      [buffer],
      {
        type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function normalizeHeader(value) {
    return String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s/\\-]+/g, "_")
      .replace(/[^\w]/g, "")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "");
  }

  function normalizeStatus(value) {
    const raw = String(value ?? "")
      .trim()
      .toLowerCase();

    if (!raw) return "";

    const map = {
      hadir: "hadir",
      present: "hadir",
      izin: "izin",
      permission: "izin",
      sakit: "sakit",
      sick: "sakit",
      alpa: "alpa",
      alpha: "alpa",
      absent: "alpa"
    };

    return Object.prototype.hasOwnProperty.call(map, raw)
      ? map[raw]
      : null;
  }

  function cellToValue(cell) {
    if (!cell || cell.value === null || cell.value === undefined) {
      return "";
    }

    const value = cell.value;

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (typeof value === "object" && value !== null) {
      if (value.text !== undefined) {
        return String(value.text).trim();
      }

      if (value.result !== undefined) {
        if (value.result instanceof Date) {
          return value.result.toISOString();
        }

        return String(value.result).trim();
      }

      if (Array.isArray(value.richText)) {
        return value.richText
          .map(item => item.text || "")
          .join("")
          .trim();
      }

      return String(cell.text || "").trim();
    }

    return String(value).trim();
  }

  function normalizeAttendanceTime(value) {
    if (!value) return "";

    if (value instanceof Date) {
      return value.toISOString();
    }

    const text = String(value).trim();

    if (!text) return "";

    const timestamp = Date.parse(text);

    if (Number.isNaN(timestamp)) {
      return text;
    }

    return new Date(timestamp).toISOString();
  }

  function addTextCell(row, value) {
    const td = document.createElement("td");
    td.textContent = String(value ?? "");
    row.appendChild(td);
  }

  function clearPreview() {
    state.previewRows = [];
    state.previewInvalid = 0;
    state.lastImportResult = null;

    const area = $("#px-preview-area");

    if (area) {
      area.replaceChildren();
      area.classList.add("px-hidden");
    }

    updateActionButtons();
  }

  /* =========================================================
     5. STYLE PANEL
  ========================================================= */

  function injectStyles() {
    if ($("#tarbiyah-excel-style")) return;

    const style = document.createElement("style");

    style.id = "tarbiyah-excel-style";

    style.textContent = `
      .px-panel {
        margin-top: 20px;
        padding: 20px;
        border: 1px solid var(--border-color);
        border-radius: 18px;
        background: var(--bg-secondary);
        color: var(--text-primary);
      }

      .px-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 14px;
        flex-wrap: wrap;
        margin-bottom: 18px;
      }

      .px-eyebrow {
        color: #34d399;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: .14em;
      }

      .px-heading {
        margin: 6px 0;
        font-family: var(--font-heading);
        font-size: 20px;
        font-weight: 800;
      }

      .px-description {
        max-width: 650px;
        margin: 0;
        color: var(--text-secondary);
        font-size: 12px;
        line-height: 1.7;
      }

      .px-live {
        padding: 8px 12px;
        border: 1px solid rgba(16,185,129,.3);
        border-radius: 30px;
        background: rgba(16,185,129,.09);
        color: #34d399;
        font-size: 10px;
        font-weight: 800;
        white-space: nowrap;
      }

      .px-grid {
        display: grid;
        grid-template-columns: repeat(2,minmax(0,1fr));
        gap: 13px;
      }

      .px-card {
        padding: 16px;
        border: 1px solid var(--border-color);
        border-radius: 14px;
        background: var(--bg-primary);
      }

      .px-card h4 {
        margin: 0 0 8px;
        font-family: var(--font-heading);
        font-size: 14px;
      }

      .px-card p {
        min-height: 58px;
        margin: 0 0 14px;
        color: var(--text-secondary);
        font-size: 11px;
        line-height: 1.7;
      }

      .px-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .px-button {
        min-height: 42px;
        padding: 10px 14px;
        border: 1px solid rgba(16,185,129,.3);
        border-radius: 10px;
        background: rgba(16,185,129,.09);
        color: var(--text-primary);
        font-family: inherit;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }

      .px-button.primary {
        border-color: #047857;
        background: #047857;
        color: white;
      }

      .px-button:disabled {
        opacity: .45;
        cursor: not-allowed;
      }

      .px-note {
        margin-top: 14px;
        padding: 13px;
        border: 1px solid var(--border-color);
        border-radius: 12px;
        background: var(--bg-primary);
        color: var(--text-secondary);
        font-size: 11px;
        line-height: 1.8;
      }

      .px-message {
        margin-top: 13px;
        padding: 12px;
        border: 1px solid var(--border-color);
        border-radius: 10px;
        background: var(--bg-primary);
        color: var(--text-secondary);
        font-size: 11px;
        line-height: 1.7;
        white-space: pre-line;
      }

      .px-message[data-type="success"] {
        color: #34d399;
        border-color: rgba(16,185,129,.35);
      }

      .px-message[data-type="error"] {
        color: #f87171;
        border-color: rgba(248,113,113,.35);
      }

      .px-hidden {
        display: none !important;
      }

      .px-agenda-field {
        margin-top: 14px;
      }

      .px-agenda-label {
        display: block;
        margin-bottom: 8px;
        font-size: 11px;
        font-weight: 800;
        color: var(--text-primary);
      }

      .px-agenda-select {
        width: 100%;
        min-height: 46px;
        padding: 10px 12px;
        border: 1px solid var(--border-color);
        border-radius: 10px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        font-size: 12px;
      }

      .px-agenda-info {
        margin-top: 9px;
        padding: 11px;
        border: 1px solid var(--border-color);
        border-radius: 10px;
        background: var(--bg-secondary);
        color: var(--text-secondary);
        font-size: 11px;
        line-height: 1.7;
        overflow-wrap: anywhere;
      }

      .px-preview-wrap {
        max-height: 360px;
        margin-top: 14px;
        overflow: auto;
        border: 1px solid var(--border-color);
        border-radius: 12px;
      }

      .px-preview {
        width: 100%;
        min-width: 900px;
        border-collapse: collapse;
        font-size: 10px;
      }

      .px-preview th,
      .px-preview td {
        padding: 10px;
        border-bottom: 1px solid var(--border-color);
        text-align: left;
        white-space: nowrap;
      }

      .px-preview th {
        position: sticky;
        top: 0;
        background: #124c3a;
        color: white;
      }

      .px-counts {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
      }

      .px-count {
        padding: 7px 10px;
        border: 1px solid var(--border-color);
        border-radius: 30px;
        color: var(--text-secondary);
        font-size: 10px;
      }

      @media(max-width:650px) {
        .px-panel { padding: 14px; }
        .px-grid { grid-template-columns: 1fr; }
        .px-heading { font-size: 17px; }
        .px-card p { min-height: auto; }
      }
    `;

    document.head.appendChild(style);
  }

  /* =========================================================
     6. PANEL HTML
  ========================================================= */

  function buildPanel() {
    if ($("#tarbiyah-presensi-excel")) return;

    const historyElement = $(
      "[data-attendance-history]"
    );

    const historySection =
      historyElement?.closest(".attendance-panel");

    if (!historySection) {
      warn("Bagian riwayat presensi tidak ditemukan.");
      return;
    }

    const panel = document.createElement("section");

    panel.id = "tarbiyah-presensi-excel";
    panel.className = "px-panel";

    panel.innerHTML = `
      <div class="px-header">
        <div>
          <div class="px-eyebrow">
            TARBIYAH • MANAGEMENT SYSTEM
          </div>

          <h3 class="px-heading">
            Pusat Import & Export Presensi
          </h3>

          <p class="px-description">
            Pengelolaan workbook, laporan kehadiran,
            master anggota, dan arsip historis TARBIYAH.
            Data ekspor diambil dari Supabase sesuai hak
            akses akun.
          </p>
        </div>

        <span class="px-live">
          LIVE SUPABASE
        </span>
      </div>

      <div class="px-grid">

        <article class="px-card">
          <h4>📊 Export & Laporan</h4>

          <p>
            Unduh laporan terbaru dari Supabase.
            Workbook terdiri dari Dashboard, Master Anggota,
            Data Presensi, Arsip Historis, dan Petunjuk.
          </p>

          <div class="px-actions">
            <button
              type="button"
              class="px-button primary"
              data-px-action="export"
            >
              Export Data Terbaru
            </button>

            <button
              type="button"
              class="px-button"
              data-px-action="template"
            >
              Unduh Template
            </button>
          </div>
        </article>

        <article class="px-card" data-px-import-card>
          <h4>📥 Import Excel</h4>

          <p>
            Pilih agenda kajian, pilih workbook,
            validasi data, periksa pratinjau,
            lalu konfirmasi sebelum mengirim ke Supabase.
          </p>

          <div class="px-agenda-field">
            <label
              class="px-agenda-label"
              for="px-agenda"
            >
              Pilih Agenda Kajian
            </label>

            <select
              id="px-agenda"
              class="px-agenda-select"
            >
              <option value="">
                Memuat daftar agenda...
              </option>
            </select>

            <div
              id="px-agenda-info"
              class="px-agenda-info"
              aria-live="polite"
            >
              Pilih agenda untuk mengisi Agenda ID
              pada baris Excel yang masih kosong.
            </div>
          </div>

          <div class="px-actions" style="margin-top:14px">
            <button
              type="button"
              class="px-button"
              data-px-action="choose"
            >
              Pilih File Excel
            </button>

            <button
              type="button"
              class="px-button"
              data-px-action="validate"
            >
              Validasi File
            </button>

            <button
              type="button"
              class="px-button primary"
              data-px-action="import"
              disabled
            >
              Import ke Supabase
            </button>

            <input
              id="px-file"
              class="px-hidden"
              type="file"
              accept=".xlsx"
            >
          </div>
        </article>

      </div>

      <div class="px-note">
        <strong>Ketentuan data:</strong><br>
        • Pilih agenda kajian sebelum validasi jika Agenda ID di Excel kosong.<br>
        • Agenda ID yang sudah terisi tidak akan ditimpa.<br>
        • Status yang diterima: HADIR, IZIN, SAKIT, atau ALPA.<br>
        • Alasan wajib untuk status IZIN dan SAKIT.<br>
        • Waktu kehadiran wajib untuk status HADIR.<br>
        • Catatan presensi yang sudah ada tidak ditimpa.<br>
        • Import hanya dilakukan setelah konfirmasi Admin.
      </div>

      <div
        id="px-message"
        class="px-message"
        role="status"
        aria-live="polite"
        hidden
      ></div>

      <div
        id="px-preview-area"
        class="px-hidden"
      ></div>
    `;

    historySection.parentNode.insertBefore(
      panel,
      historySection
    );
  }

  /* =========================================================
     7. DATA AGENDA DARI SUPABASE
  ========================================================= */

  async function fetchAgendas() {
    const client = getClient();

    const { data, error } = await client
      .from("kajian_agenda")
      .select("id,title,starts_at,ends_at,location_name")
      .order("starts_at", {
        ascending: false
      })
      .limit(CONFIG.maxAgendaOptions);

    if (error) {
      throw new Error(
        "Gagal mengambil daftar agenda kajian: " +
        error.message
      );
    }

    state.agendas = (data || []).filter(item =>
      isUUID(item.id)
    );

    return state.agendas;
  }

  function getAgendaLabel(agenda) {
    const title = String(
      agenda.title || "Agenda tanpa judul"
    ).trim();

    const date = formatAgendaDate(agenda.starts_at);

    return `${title} — ${date}`;
  }

  function renderAgendaOptions() {
    const select = $("#px-agenda");
    const info = $("#px-agenda-info");

    if (!select) return;

    const previousValue = state.selectedAgendaId;

    select.replaceChildren();

    const placeholder = document.createElement("option");

    placeholder.value = "";
    placeholder.textContent = state.agendas.length
      ? "Pilih agenda kajian..."
      : "Tidak ada agenda yang tersedia";

    select.appendChild(placeholder);

    state.agendas.forEach(agenda => {
      const option = document.createElement("option");

      option.value = agenda.id;
      option.textContent = getAgendaLabel(agenda);

      select.appendChild(option);
    });

    const stillExists = state.agendas.some(
      agenda => agenda.id === previousValue
    );

    if (stillExists) {
      select.value = previousValue;
    } else {
      state.selectedAgendaId = "";
      select.value = "";
    }

    updateSelectedAgendaInfo();

    if (info && !state.agendas.length) {
      info.textContent =
        "Daftar agenda kosong. Pastikan agenda sudah terdaftar " +
        "dan akun memiliki izin membaca data agenda.";
    }
  }

  function updateSelectedAgendaInfo() {
    const info = $("#px-agenda-info");
    const select = $("#px-agenda");

    if (!info) return;

    const agenda = state.agendas.find(
      item => item.id === state.selectedAgendaId
    );

    if (!agenda) {
      info.textContent =
        "Belum ada agenda dipilih. Jika Agenda ID di Excel kosong, " +
        "baris tersebut akan ditandai perlu perbaikan.";
      return;
    }

    info.textContent =
      `Agenda: ${agenda.title || "Tanpa judul"}\n` +
      `Tanggal: ${formatDate(agenda.starts_at)}\n` +
      `Lokasi: ${agenda.location_name || "Tidak tersedia"}\n` +
      `Agenda ID: ${agenda.id}\n` +
      "ID ini akan digunakan untuk baris Excel yang Agenda ID-nya kosong.";

    if (select) {
      select.value = state.selectedAgendaId;
    }
  }

  async function refreshAgendas() {
    const select = $("#px-agenda");

    if (select) {
      select.disabled = true;
      select.innerHTML =
        '<option value="">Memuat daftar agenda...</option>';
    }

    try {
      await fetchAgendas();
      renderAgendaOptions();

      log("Daftar agenda berhasil dimuat.", {
        count: state.agendas.length
      });

      return state.agendas;

    } catch (error) {
      console.error(
        "[TARBIYAH EXCEL AGENDA]",
        error
      );

      if (select) {
        select.innerHTML =
          '<option value="">Gagal memuat agenda</option>';
      }

      setMessage(
        error.message ||
        "Daftar agenda tidak dapat dimuat.",
        "error"
      );

      throw error;

    } finally {
      if (select) {
        select.disabled = state.busy;
      }
    }
  }

  /* =========================================================
     8. DATA SUPABASE — PAGINATION
  ========================================================= */

  async function fetchAllAttendance(client, memberIds) {
    const result = [];
    let offset = 0;

    while (true) {
      let query = client
        .from("kajian_attendance")
        .select(`
          id,
          agenda_id,
          member_id,
          scanned_by,
          attended_at,
          created_at,
          attendance_method,
          manual_reason,
          attendance_status
        `)
        .order("created_at", {
          ascending: true
        })
        .range(
          offset,
          offset + CONFIG.pageSize - 1
        );

      if (Array.isArray(memberIds)) {
        if (!memberIds.length) return [];

        query = query.in("member_id", memberIds);
      }

      const { data, error } = await query;

      if (error) throw error;

      const rows = data || [];

      result.push(...rows);

      if (rows.length < CONFIG.pageSize) {
        break;
      }

      offset += CONFIG.pageSize;
    }

    return result;
  }

  async function fetchByIds(
    client,
    table,
    columns,
    idColumn,
    ids
  ) {
    if (!ids.length) return [];

    const result = [];

    for (const group of chunks(ids, 200)) {
      const { data, error } = await client
        .from(table)
        .select(columns)
        .in(idColumn, group);

      if (error) throw error;

      result.push(...(data || []));
    }

    return result;
  }

  async function fetchExportData() {
    const client = getClient();

    await loadIdentity();

    let ownMemberIds = null;

    if (
      !isAdmin() &&
      !normalizedRoles().includes("mentor")
    ) {
      const { data, error } = await client
        .from("members")
        .select(`
          id,
          user_id,
          member_number,
          membership_status
        `)
        .eq("user_id", state.user.id);

      if (error) throw error;

      ownMemberIds = (data || []).map(item => item.id);
    }

    const attendance = await fetchAllAttendance(
      client,
      ownMemberIds
    );

    const agendaIds = unique(
      attendance.map(item => item.agenda_id)
    );

    const memberIds = unique(
      attendance.map(item => item.member_id)
    );

    const [agendas, members] = await Promise.all([
      fetchByIds(
        client,
        "kajian_agenda",
        "id,title,starts_at,ends_at,location_name",
        "id",
        agendaIds
      ),

      fetchByIds(
        client,
        "members",
        "id,user_id,member_number,membership_status",
        "id",
        memberIds
      )
    ]);

    const userIds = unique(
      members.map(item => item.user_id)
    );

    const profiles = await fetchByIds(
      client,
      "profiles",
      "id,full_name",
      "id",
      userIds
    );

    return {
      attendance,
      agendas,
      members,
      profiles
    };
  }

  /* =========================================================
     9. SUSUN DATA WORKBOOK
  ========================================================= */

  function prepareWorkbookRows(data) {
    const agendaMap = new Map(
      data.agendas.map(item => [item.id, item])
    );

    const memberMap = new Map(
      data.members.map(item => [item.id, item])
    );

    const profileMap = new Map(
      data.profiles.map(item => [item.id, item])
    );

    const memberRows = data.members.map(member => {
      const profile =
        profileMap.get(member.user_id) || {};

      return {
        member_id: member.id || "",
        member_number: member.member_number || "",
        nama_anggota: profile.full_name || "",
        user_id: member.user_id || "",
        membership_status:
          member.membership_status || ""
      };
    });

    const attendanceRows = data.attendance.map(record => {
      const agenda =
        agendaMap.get(record.agenda_id) || {};

      const member =
        memberMap.get(record.member_id) || {};

      const profile =
        profileMap.get(member.user_id) || {};

      return {
        agenda_id: record.agenda_id || "",
        member_id: record.member_id || "",
        member_number: member.member_number || "",
        nama_anggota: profile.full_name || "",
        tanggal_agenda: agenda.starts_at || "",
        nama_agenda: agenda.title || "",
        status_presensi: record.attendance_status || "",
        attended_at: record.attended_at || "",
        metode_presensi:
          record.attendance_method || "",
        scanned_by: record.scanned_by || "",
        catatan_alasan: record.manual_reason || ""
      };
    });

    return {
      memberRows,
      attendanceRows
    };
  }

  /* =========================================================
     10. WORKBOOK PROFESIONAL
  ========================================================= */

  function addProfessionalTable(
    workbook,
    name,
    columns,
    rows,
    options = {}
  ) {
    const worksheet = workbook.addWorksheet(name, {
      views: [
        {
          state: "frozen",
          ySplit: 1,
          showGridLines: false
        }
      ]
    });

    worksheet.columns = columns.map(column => ({
      header: column.header,
      key: column.key,
      width: column.width || 20
    }));

    worksheet.addTable({
      name: options.tableName,
      ref: "A1",
      headerRow: true,
      totalsRow: false,
      style: {
        theme: "TableStyleMedium4",
        showRowStripes: true,
        showColumnStripes: false
      },
      columns: columns.map(column => ({
        name: column.header,
        filterButton: true
      })),
      rows: rows.map(row =>
        columns.map(column => row[column.key] ?? "")
      )
    });

    const header = worksheet.getRow(1);

    header.height = 30;

    header.eachCell(cell => {
      cell.font = {
        name: "Aptos",
        size: 10,
        bold: true,
        color: { argb: "FFFFFFFF" }
      };

      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF075B43" }
      };

      cell.alignment = {
        vertical: "middle",
        horizontal: "center",
        wrapText: true
      };
    });

    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;

      row.height = 23;

      row.eachCell(cell => {
        cell.font = {
          name: "Aptos",
          size: 10,
          color: { argb: "FF26352E" }
        };

        cell.alignment = {
          vertical: "middle",
          wrapText: true
        };
      });
    });

    return worksheet;
  }

  function makeWorkbook(data = null, templateOnly = false) {
    const workbook = new window.ExcelJS.Workbook();

    workbook.creator = "TARBIYAH";
    workbook.lastModifiedBy = "TARBIYAH";
    workbook.subject = "Laporan Presensi Anggota";
    workbook.title = "Manajemen Presensi TARBIYAH";
    workbook.company = "TARBIYAH";
    workbook.created = new Date();
    workbook.modified = new Date();

    const rows = data
      ? prepareWorkbookRows(data)
      : {
          memberRows: [],
          attendanceRows: []
        };

    const memberColumns = [
      { header: "ID Anggota", key: "member_id", width: 38 },
      { header: "Nomor Anggota", key: "member_number", width: 22 },
      { header: "Nama Anggota", key: "nama_anggota", width: 32 },
      { header: "User ID", key: "user_id", width: 38 },
      { header: "Status Keanggotaan", key: "membership_status", width: 22 }
    ];

    const attendanceColumns = [
      { header: "Agenda ID", key: "agenda_id", width: 38 },
      { header: "Member ID", key: "member_id", width: 38 },
      { header: "Nomor Anggota", key: "member_number", width: 22 },
      { header: "Nama Anggota", key: "nama_anggota", width: 30 },
      { header: "Tanggal Agenda", key: "tanggal_agenda", width: 25 },
      { header: "Judul Kajian", key: "nama_agenda", width: 40 },
      { header: "Status Presensi", key: "status_presensi", width: 20 },
      { header: "Waktu Kehadiran", key: "attended_at", width: 26 },
      { header: "Metode Presensi", key: "metode_presensi", width: 20 },
      { header: "Scanned By", key: "scanned_by", width: 38 },
      { header: "Catatan / Alasan", key: "catatan_alasan", width: 40 }
    ];

    const archiveColumns = [
      { header: "Nomor Sumber", key: "nomor", width: 16 },
      { header: "Judul Tema Kajian", key: "judul_tema_kajian", width: 45 },
      { header: "Nama Anggota", key: "nama_anggota", width: 28 },
      { header: "Status Sumber", key: "status_sumber", width: 20 },
      { header: "Hari", key: "hari", width: 16 },
      { header: "Tanggal", key: "tanggal", width: 16 },
      { header: "Bulan", key: "bulan", width: 16 },
      { header: "Tahun", key: "tahun", width: 14 },
      { header: "Waktu", key: "waktu", width: 16 },
      { header: "Catatan", key: "catatan", width: 40 }
    ];

    /* DASHBOARD */

    const dashboard = workbook.addWorksheet(
      CONFIG.sheets.dashboard,
      { views: [{ showGridLines: false }] }
    );

    dashboard.columns = [
      { width: 34 },
      { width: 65 }
    ];

    dashboard.mergeCells("A1:B1");

    dashboard.getCell("A1").value =
      "TARBIYAH — LAPORAN MANAJEMEN PRESENSI";

    dashboard.getCell("A1").font = {
      name: "Aptos Display",
      size: 18,
      bold: true,
      color: { argb: "FFFFFFFF" }
    };

    dashboard.getCell("A1").fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF075B43" }
    };

    dashboard.getRow(1).height = 38;

    const dashboardRows = [
      ["Nama Laporan", "Laporan Presensi TARBIYAH"],
      ["Sumber Data", templateOnly
        ? "Template kosong"
        : "Supabase — sesuai akses akun"],
      ["Waktu Ekspor", templateOnly
        ? ""
        : new Date().toISOString()],
      ["Total Catatan Presensi",
        templateOnly ? "" : rows.attendanceRows.length],
      ["Total Anggota pada Laporan",
        templateOnly ? "" : rows.memberRows.length],
      ["Keterangan", "Data kosong tetap kosong."],
      ["Keterangan Tanggal",
        "Tanggal yang tidak tersedia tidak dibuat otomatis."],
      ["Keterangan Arsip",
        "Arsip historis harus diverifikasi dari sumber aslinya."]
    ];

    dashboardRows.forEach((item, index) => {
      const row = index + 3;

      dashboard.getCell(`A${row}`).value = item[0];
      dashboard.getCell(`B${row}`).value = item[1];

      dashboard.getCell(`A${row}`).font = {
        bold: true,
        color: { argb: "FF075B43" }
      };

      dashboard.getCell(`A${row}`).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE7F4EF" }
      };

      dashboard.getCell(`B${row}`).alignment = {
        wrapText: true,
        vertical: "middle"
      };

      dashboard.getRow(row).height = 25;
    });

    /* MASTER ANGGOTA */

    addProfessionalTable(
      workbook,
      CONFIG.sheets.members,
      memberColumns,
      rows.memberRows,
      { tableName: "TarbiyahMasterAnggota" }
    );

    /* DATA PRESENSI */

    addProfessionalTable(
      workbook,
      CONFIG.sheets.attendance,
      attendanceColumns,
      rows.attendanceRows,
      { tableName: "TarbiyahDataPresensi" }
    );

    /* ARSIP HISTORIS */

    addProfessionalTable(
      workbook,
      CONFIG.sheets.archive,
      archiveColumns,
      [],
      { tableName: "TarbiyahArsipHistoris" }
    );

    /* PETUNJUK */

    const guideRows = [
      ["TARBIYAH", "Panduan workbook resmi manajemen presensi."],
      ["Dashboard", "Ringkasan dan informasi ekspor."],
      ["Master Anggota", "Identitas anggota yang terkait dengan data presensi."],
      ["Data Presensi", "Catatan presensi aktual yang dibaca dari Supabase."],
      ["Arsip Historis", "Tempat transkripsi historis setelah diverifikasi."],
      ["Sel Kosong", "Biarkan kosong jika informasi tidak tersedia."],
      ["Tanggal", "Jangan mengarang tanggal atau waktu."],
      ["Status", "Status harus HADIR, IZIN, SAKIT, atau ALPA."],
      ["Nomor Anggota", "Nomor anggota digunakan server untuk menemukan anggota."],
      ["Agenda ID", "Jika kosong, pilih Agenda Kajian di panel Import sebelum validasi."],
      ["Waktu Kehadiran", "Wajib diisi untuk status HADIR dan harus berada dalam rentang agenda."],
      ["Alasan", "Wajib diisi untuk status IZIN dan SAKIT."],
      ["Import", "Import dilakukan setelah validasi dan konfirmasi Admin."],
      ["Duplikasi", "Catatan presensi yang sudah ada tidak ditimpa."],
      ["Hak Akses", "Pemeriksaan hak akses dilakukan kembali di server."]
    ];

    addProfessionalTable(
      workbook,
      CONFIG.sheets.guide,
      [
        { header: "Bagian", key: "bagian", width: 25 },
        { header: "Keterangan", key: "keterangan", width: 100 }
      ],
      guideRows.map(row => ({
        bagian: row[0],
        keterangan: row[1]
      })),
      { tableName: "TarbiyahPetunjuk" }
    );

    return workbook;
  }

  /* =========================================================
     11. EXPORT DATA LIVE
  ========================================================= */

  async function exportLatestData() {
    if (state.busy) return;

    setBusy(true);

    try {
      setMessage(
        "Mengambil data terbaru dari Supabase..."
      );

      await loadExcelLibrary();

      const data = await fetchExportData();

      const workbook = makeWorkbook(data, false);

      const buffer = await workbook.xlsx.writeBuffer();

      const date = new Date()
        .toISOString()
        .slice(0, 10);

      downloadBuffer(
        buffer,
        `Laporan_Presensi_TARBIYAH_${date}.xlsx`
      );

      setMessage(
        `Export berhasil.\n${data.attendance.length} catatan presensi dan ${data.members.length} data anggota dimasukkan ke workbook.`,
        "success"
      );

      log("Export selesai.", {
        attendance: data.attendance.length,
        members: data.members.length
      });

    } catch (error) {
      console.error(error);

      setMessage(
        error.message || "Export gagal.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* =========================================================
     12. TEMPLATE KOSONG
  ========================================================= */

  async function downloadTemplate() {
    if (state.busy) return;

    setBusy(true);

    try {
      await loadExcelLibrary();

      const workbook = makeWorkbook(null, true);

      const buffer = await workbook.xlsx.writeBuffer();

      const date = new Date()
        .toISOString()
        .slice(0, 10);

      downloadBuffer(
        buffer,
        `Template_Presensi_TARBIYAH_${date}.xlsx`
      );

      setMessage(
        "Template kosong berhasil dibuat. Isi Nomor Anggota, Status Presensi, Waktu Kehadiran jika HADIR, dan Alasan jika IZIN atau SAKIT. Agenda ID boleh dikosongkan jika Anda memilih agenda pada panel Import.",
        "success"
      );

    } catch (error) {
      console.error(error);

      setMessage(
        error.message || "Template gagal dibuat.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* =========================================================
     13. PEMETAAN HEADER EXCEL
  ========================================================= */

  function mapImportHeader(header) {
    const key = normalizeHeader(header);

    const aliases = {
      agenda_id: "agenda_id",
      id_agenda: "agenda_id",

      member_number: "member_number",
      nomor_anggota: "member_number",
      no_anggota: "member_number",

      nama_anggota: "nama_anggota",
      full_name: "nama_anggota",

      status_presensi: "status_presensi",
      attendance_status: "status_presensi",
      status: "status_presensi",

      attended_at: "attended_at",
      waktu_kehadiran: "attended_at",
      tanggal_kehadiran: "attended_at",

      catatan_alasan: "catatan_alasan",
      alasan: "catatan_alasan",
      reason: "catatan_alasan",

      member_id: "member_id",
      tanggal_agenda: "tanggal_agenda",
      nama_agenda: "nama_agenda",
      judul_kajian: "nama_agenda",
      metode_presensi: "metode_presensi",
      scanned_by: "scanned_by"
    };

    return aliases[key] || key;
  }

  /* =========================================================
     14. VALIDASI FILE IMPORT
  ========================================================= */

  function validateImportRows(rows) {
    const valid = [];
    const invalid = [];
    const seen = new Set();

    rows.forEach((row, index) => {
      const line = Number(row.__source_line || index + 2);

      let agendaId = String(
        row.agenda_id ?? ""
      ).trim();

      const memberNumber = String(
        row.member_number ?? ""
      ).trim();

      const fullName = String(
        row.nama_anggota ?? ""
      ).trim();

      const statusRaw = String(
        row.status_presensi ?? ""
      ).trim();

      const status = normalizeStatus(statusRaw);

      const reason = String(
        row.catatan_alasan ?? ""
      ).trim();

      const attendedAt = normalizeAttendanceTime(
        row.attended_at
      );

      const errors = [];

      /*
       * Agenda ID kosong:
       * gunakan agenda yang dipilih Admin.
       *
       * Agenda ID terisi:
       * pertahankan nilai Excel.
       */

      if (!agendaId && state.selectedAgendaId) {
        agendaId = state.selectedAgendaId;
      }

      if (!isUUID(agendaId)) {
        errors.push(
          "Agenda ID kosong atau bukan UUID. Pilih Agenda Kajian terlebih dahulu."
        );
      }

      if (!memberNumber) {
        errors.push(
          "Nomor anggota wajib diisi."
        );
      }

      if (memberNumber.length > 100) {
        errors.push(
          "Nomor anggota terlalu panjang."
        );
      }

      if (!status) {
        errors.push(
          "Status wajib diisi: HADIR, IZIN, SAKIT, atau ALPA."
        );
      }

      if (status === null) {
        errors.push(
          "Status presensi tidak dikenali."
        );
      }

      if (
        ["izin", "sakit"].includes(status) &&
        !reason
      ) {
        errors.push(
          "Alasan wajib diisi untuk status IZIN dan SAKIT."
        );
      }

      if (
        status === "hadir" &&
        (
          !attendedAt ||
          Number.isNaN(Date.parse(attendedAt))
        )
      ) {
        errors.push(
          "Waktu Kehadiran wajib diisi dengan tanggal dan waktu valid untuk status HADIR."
        );
      }

      if (
        status === "hadir" &&
        Date.parse(attendedAt) > Date.now()
      ) {
        errors.push(
          "Waktu kehadiran tidak boleh di masa depan."
        );
      }

      const duplicateKey =
        `${agendaId}:${memberNumber.toLowerCase()}`;

      if (
        isUUID(agendaId) &&
        memberNumber &&
        seen.has(duplicateKey)
      ) {
        errors.push(
          "Nomor anggota tercatat lebih dari sekali pada agenda yang sama."
        );
      }

      if (isUUID(agendaId) && memberNumber) {
        seen.add(duplicateKey);
      }

      const agenda = state.agendas.find(
        item => item.id === agendaId
      );

      const output = {
        agenda_id: agendaId,
        member_number: memberNumber,
        full_name: fullName,
        status: status || "",
        reason,
        attended_at: attendedAt,

        nama_anggota: fullName,
        nama_agenda:
          String(row.nama_agenda ?? "").trim() ||
          agenda?.title ||
          ""
      };

      if (errors.length) {
        invalid.push({
          line,
          errors,
          data: output
        });
      } else {
        valid.push({
          line,
          data: output
        });
      }
    });

    return { valid, invalid };
  }

  /* =========================================================
     15. RENDER PREVIEW
  ========================================================= */

  function renderPreview(result) {
    const area = $("#px-preview-area");

    if (!area) return;

    area.classList.remove("px-hidden");
    area.replaceChildren();

    const counts = document.createElement("div");
    counts.className = "px-counts";

    const agendaIds = new Set([
      ...result.valid.map(item => item.data.agenda_id),
      ...result.invalid.map(item => item.data.agenda_id)
    ].filter(isUUID));

    [
      `Lolos pemeriksaan: ${result.valid.length}`,
      `Perlu perbaikan: ${result.invalid.length}`,
      `Agenda berbeda: ${agendaIds.size}`
    ].forEach(label => {
      const badge = document.createElement("span");
      badge.className = "px-count";
      badge.textContent = label;
      counts.appendChild(badge);
    });

    area.appendChild(counts);

    const wrap = document.createElement("div");
    wrap.className = "px-preview-wrap";

    const table = document.createElement("table");
    table.className = "px-preview";

    const columns = [
      "Baris",
      "Validasi",
      "Agenda ID",
      "Nomor Anggota",
      "Nama Anggota",
      "Status",
      "Waktu Kehadiran",
      "Catatan"
    ];

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    columns.forEach(label => {
      const th = document.createElement("th");
      th.textContent = label;
      headRow.appendChild(th);
    });

    thead.appendChild(headRow);

    const tbody = document.createElement("tbody");

    const displayRows = [
      ...result.valid.map(item => ({
        ...item,
        status: "Lolos awal",
        reason: ""
      })),

      ...result.invalid.map(item => ({
        ...item,
        status: "Perlu perbaikan",
        reason: item.errors.join("; ")
      }))
    ].slice(0, 150);

    displayRows.forEach(item => {
      const row = document.createElement("tr");

      addTextCell(row, item.line);
      addTextCell(row, item.status);
      addTextCell(row, item.data.agenda_id);
      addTextCell(row, item.data.member_number);
      addTextCell(row, item.data.nama_anggota);
      addTextCell(row, item.data.status);
      addTextCell(row, item.data.attended_at);
      addTextCell(row, item.reason);

      tbody.appendChild(row);
    });

    table.append(thead, tbody);
    wrap.appendChild(table);
    area.appendChild(wrap);

    const note = document.createElement("div");

    note.className = "px-note";

    note.textContent =
      "Validasi ini merupakan pemeriksaan awal di browser. " +
      "Agenda ID kosong telah diisi menggunakan pilihan Admin. " +
      "Server tetap memeriksa hak akses, agenda, status anggota, " +
      "kecocokan nama, rentang waktu, dan duplikasi database. " +
      "Baris yang lolos belum berarti sudah tersimpan.";

    area.appendChild(note);
  }

  /* =========================================================
     16. BACA FILE EXCEL
  ========================================================= */

  async function previewImport() {
    if (state.busy) return;

    await loadIdentity();

    if (!isAdmin()) {
      setMessage(
        "Import hanya dapat digunakan Admin dan Super Admin.",
        "error"
      );
      return;
    }

    const input = $("#px-file");
    const file = input?.files?.[0];

    if (!file) {
      setMessage(
        "Pilih file Excel terlebih dahulu.",
        "error"
      );
      return;
    }

    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setMessage(
        "Format file harus .xlsx.",
        "error"
      );
      return;
    }

    if (file.size > CONFIG.maxFileSize) {
      setMessage(
        "Ukuran file melebihi batas 10 MB.",
        "error"
      );
      return;
    }

    setBusy(true);

    state.previewRows = [];
    state.previewInvalid = 0;

    try {
      const ExcelJS = await loadExcelLibrary();

      const workbook = new ExcelJS.Workbook();

      await workbook.xlsx.load(
        await file.arrayBuffer()
      );

      const worksheet = workbook.getWorksheet(
        CONFIG.sheets.attendance
      );

      if (!worksheet) {
        throw new Error(
          `Sheet "${CONFIG.sheets.attendance}" tidak ditemukan.`
        );
      }

      const headerRow = worksheet.getRow(1);
      const headers = [];

      headerRow.eachCell((cell, columnNumber) => {
        headers[columnNumber] =
          mapImportHeader(cell.value);
      });

      const requiredHeaders = [
        "member_number",
        "status_presensi"
      ];

      const normalizedHeaders = headers.filter(Boolean);

      const missingHeaders = requiredHeaders.filter(
        required => !normalizedHeaders.includes(required)
      );

      if (missingHeaders.length) {
        throw new Error(
          "Kolom wajib tidak ditemukan: " +
          missingHeaders.join(", ")
        );
      }

      const rows = [];

      for (
        let rowNumber = 2;
        rowNumber <= worksheet.rowCount;
        rowNumber++
      ) {
        const row = worksheet.getRow(rowNumber);
        const item = {};

        headers.forEach((header, columnNumber) => {
          if (!header) return;

          item[header] = cellToValue(
            row.getCell(columnNumber)
          );
        });

        const hasContent = Object.values(item).some(
          value => String(value).trim() !== ""
        );

        if (hasContent) {
          item.__source_line = rowNumber;
          rows.push(item);
        }
      }

      if (!rows.length) {
        throw new Error(
          "Sheet Data Presensi belum memiliki baris data."
        );
      }

      if (rows.length > CONFIG.maxImportRows) {
        throw new Error(
          `File berisi lebih dari ${CONFIG.maxImportRows} baris. Pisahkan file terlebih dahulu.`
        );
      }

      const result = validateImportRows(rows);

      state.previewRows = result.valid.map(item => ({
        ...item.data,
        source_line: item.line
      }));

      state.previewInvalid = result.invalid.length;

      renderPreview(result);

      updateActionButtons();

      const selectedAgenda = state.agendas.find(
        item => item.id === state.selectedAgendaId
      );

      const agendaNote = selectedAgenda
        ? `Agenda pilihan: ${getAgendaLabel(selectedAgenda)}.`
        : "Tidak ada agenda pilihan; baris dengan Agenda ID kosong akan ditolak.";

      setMessage(
        `Validasi awal selesai.\n` +
        `${result.valid.length} baris lolos.\n` +
        `${result.invalid.length} baris perlu diperbaiki.\n` +
        `${agendaNote}\n\n` +
        "Belum ada data yang dikirim ke Supabase.",
        result.invalid.length ? "error" : "success"
      );

    } catch (error) {
      console.error(
        "[TARBIYAH EXCEL VALIDATION]",
        error
      );

      state.previewRows = [];
      state.previewInvalid = 0;

      updateActionButtons();

      setMessage(
        error.message || "File Excel gagal dibaca.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* =========================================================
     17. KIRIM IMPORT KE EDGE FUNCTION
  ========================================================= */

  async function importExcelAttendance() {
    if (state.busy) return;

    await loadIdentity();

    if (!isAdmin()) {
      setMessage(
        "Import hanya dapat dilakukan Admin dan Super Admin.",
        "error"
      );
      return;
    }

    if (!state.previewRows.length) {
      setMessage(
        "Belum ada data valid. Silakan pilih dan validasi file terlebih dahulu.",
        "error"
      );
      return;
    }

    if (state.previewInvalid > 0) {
      setMessage(
        "Masih ada baris yang perlu diperbaiki. Import dibatalkan.",
        "error"
      );
      return;
    }

    const totalRows = state.previewRows.length;

    const confirmed = window.confirm(
      "KONFIRMASI IMPORT PRESENSI\n\n" +
      `Jumlah baris: ${totalRows}\n` +
      "Data akan dikirim ke Supabase.\n" +
      "Catatan presensi yang sudah ada tidak akan ditimpa.\n\n" +
      "Agenda ID kosong sudah diisi berdasarkan pilihan agenda.\n" +
      "Agenda ID yang telah terisi tetap dipertahankan.\n\n" +
      "Lanjutkan import?"
    );

    if (!confirmed) return;

    setBusy(true);

    const progress = {
      success: 0,
      duplicate: 0,
      failed: 0,
      completedBatches: 0,
      totalBatches: 0
    };

    try {
      const client = getClient();

      const agendaGroups = new Map();

      state.previewRows.forEach(row => {
        const agendaId = row.agenda_id;

        if (!agendaGroups.has(agendaId)) {
          agendaGroups.set(agendaId, []);
        }

        agendaGroups.get(agendaId).push({
          member_number: row.member_number,
          full_name: row.full_name,
          status: row.status,
          reason: row.reason,
          attended_at: row.attended_at || null
        });
      });

      const batches = [];

      for (const [agendaId, rows] of agendaGroups.entries()) {
        const rowGroups = chunks(
          rows,
          CONFIG.importBatchSize
        );

        rowGroups.forEach(group => {
          batches.push({
            agendaId,
            rows: group
          });
        });
      }

      progress.totalBatches = batches.length;

      for (let index = 0; index < batches.length; index++) {
        const batch = batches[index];

        setMessage(
          `Sedang mengirim import ke server...\n` +
          `Kelompok ${index + 1} dari ${batches.length}.\n` +
          `Agenda: ${batch.agendaId}\n` +
          `Jumlah baris: ${batch.rows.length}`
        );

        const { data, error } =
          await client.functions.invoke(
            CONFIG.importFunction,
            {
              body: {
                agenda_id: batch.agendaId,
                rows: batch.rows
              }
            }
          );

        if (error) {
          throw new Error(
            `Pengiriman kelompok ${index + 1} gagal. ` +
            `${error.message || "Periksa status Edge Function."}`
          );
        }

        if (
          !data ||
          typeof data !== "object" ||
          data.success !== true
        ) {
          throw new Error(
            data?.message ||
            `Server menolak kelompok import ${index + 1}.`
          );
        }

        progress.success += Number(
          data.success_count || 0
        );

        progress.duplicate += Number(
          data.duplicate_count || 0
        );

        progress.failed += Number(
          data.failed_count || 0
        );

        progress.completedBatches++;
      }

      state.lastImportResult = { ...progress };

      const summary =
        "IMPORT SELESAI\n\n" +
        `Berhasil disimpan: ${progress.success}\n` +
        `Duplikat: ${progress.duplicate}\n` +
        `Gagal: ${progress.failed}\n` +
        `Kelompok selesai: ${progress.completedBatches}/${progress.totalBatches}`;

      setMessage(
        summary,
        progress.failed > 0 || progress.duplicate > 0
          ? "error"
          : "success"
      );

      const area = $("#px-preview-area");

      if (area) {
        const resultBox = document.createElement("div");
        resultBox.className = "px-note";

        const heading = document.createElement("strong");
        heading.textContent = "Hasil pemrosesan import";

        resultBox.appendChild(heading);

        const detail = document.createElement("p");
        detail.textContent =
          `Berhasil: ${progress.success} | ` +
          `Duplikat: ${progress.duplicate} | ` +
          `Gagal: ${progress.failed}`;

        resultBox.appendChild(detail);

        area.appendChild(resultBox);
      }

      state.previewRows = [];
      state.previewInvalid = 0;

      const fileInput = $("#px-file");

      if (fileInput) {
        fileInput.value = "";
      }

      updateActionButtons();

      log("Import selesai.", progress);

    } catch (error) {
      console.error(
        "[TARBIYAH EXCEL IMPORT]",
        error
      );

      state.lastImportResult = { ...progress };

      setMessage(
        (error.message || "Import gagal.") +
        "\n\n" +
        `Kelompok selesai: ${progress.completedBatches}/${progress.totalBatches}\n` +
        `Berhasil disimpan: ${progress.success}\n` +
        `Duplikat: ${progress.duplicate}\n` +
        `Gagal: ${progress.failed}\n\n` +
        "Periksa hasil yang sudah diproses sebelum mencoba ulang. Jangan langsung mengirim ulang seluruh file.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* =========================================================
     18. EVENT HANDLER
  ========================================================= */

  function bindEvents() {
    const panel = $("#tarbiyah-presensi-excel");

    if (!panel || panel.dataset.bound === "true") {
      return;
    }

    panel.dataset.bound = "true";

    panel.addEventListener("click", event => {
      const button = event.target.closest(
        "[data-px-action]"
      );

      if (!button || state.busy) return;

      const action = button.dataset.pxAction;

      if (action === "export") {
        exportLatestData();
        return;
      }

      if (action === "template") {
        downloadTemplate();
        return;
      }

      if (action === "choose") {
        $("#px-file")?.click();
        return;
      }

      if (action === "validate") {
        previewImport();
        return;
      }

      if (action === "import") {
        importExcelAttendance();
      }
    });

    $("#px-agenda")?.addEventListener("change", event => {
      state.selectedAgendaId = event.target.value || "";

      clearPreview();
      updateSelectedAgendaInfo();

      setMessage(
        state.selectedAgendaId
          ? "Agenda berhasil dipilih. Silakan validasi file Excel."
          : "Pilihan agenda dikosongkan. Baris Excel yang Agenda ID-nya kosong akan memerlukan perbaikan."
      );
    });

    $("#px-file")?.addEventListener("change", event => {
      const file = event.target.files?.[0];

      clearPreview();

      if (file) {
        setMessage(
          `File dipilih: ${file.name}.\n` +
          "Pastikan agenda sudah dipilih jika kolom Agenda ID di Excel kosong. " +
          "Tekan Validasi File untuk memeriksa isi workbook."
        );
      }
    });
  }

  /* =========================================================
     19. INITIALIZATION
  ========================================================= */

  async function initialize() {
    if (!$("#tarbiyah-presensi-excel")) {
      injectStyles();
      buildPanel();
    }

    bindEvents();

    try {
      await loadIdentity();

      const importCard = $("[data-px-import-card]");

      if (importCard && !isAdmin()) {
        importCard.remove();
      }

      if (isAdmin()) {
        await refreshAgendas();
      }

      updateActionButtons();

      setMessage(
        isAdmin()
          ? "Panel siap. Pilih agenda kajian sebelum memvalidasi file yang Agenda ID-nya kosong."
          : "Panel ekspor siap. Data yang diunduh mengikuti kewenangan dan RLS Supabase."
      );

      log("Modul siap.", {
        version: VERSION,
        roles: normalizedRoles(),
        agendaCount: state.agendas.length
      });

    } catch (error) {
      console.error(
        "[TARBIYAH EXCEL INITIALIZATION]",
        error
      );

      setMessage(
        error.message ||
        "Panel belum dapat memeriksa identitas pengguna.",
        "error"
      );
    }
  }

  /* =========================================================
     20. API PUBLIK
  ========================================================= */

  window.TARBIYAH_PRESENSI_IMPORT_EXPORT =
    Object.freeze({
      version: VERSION,
      refresh: initialize,
      refreshAgendas,
      exportLatestData,
      downloadTemplate,
      previewImport,
      importExcelAttendance,
      clearPreview
    });

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      initialize,
      { once: true }
    );
  } else {
    initialize();
  }

})(window, document);

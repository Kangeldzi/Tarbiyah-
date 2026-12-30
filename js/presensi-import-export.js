
/* ============================================================
   TARBIYAH — PUSAT IMPORT / EXPORT PRESENSI
   File    : js/presensi-import-export.js
   Version : 3.0.0

   FITUR:
   - Export presensi terbaru.
   - Export arsip presensi pertemuan.
   - Export arsip presensi topik.
   - Export inventaris pertemuan dan topik.
   - Export inventaris agenda terbaru.
   - Master anggota sesuai kewenangan akun.
   - Template Excel multi-sheet.
   - Import multi-agenda melalui Edge Function.
   - Validasi, pratinjau, dan pemrosesan bertahap.

   KEAMANAN:
   - Mengikuti Supabase RLS.
   - Tidak menggunakan service_role di browser.
   - Tidak mengubah atau menghapus data historis.
   - Tidak mencampur arsip dengan presensi terbaru.
   - Import hanya untuk Admin dan Super Admin.
   - Import diproses server melalui Edge Function.
   ============================================================ */

(function (window, document) {
  "use strict";

  if (window.TARBIYAH_PRESENSI_IMPORT_EXPORT) {
    console.info("[TARBIYAH EXCEL] Modul sudah aktif.");
    return;
  }

  /* ==========================================================
     1. KONFIGURASI
  ========================================================== */

  const VERSION = "3.0.0";

  const CONFIG = {
    excelLibrary:
      "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js",

    importFunction: "member-attendance-excel-import",

    pageSize: 500,
    idChunkSize: 200,
    importBatchSize: 500,

    maxFileSize: 10 * 1024 * 1024,
    maxImportRows: 5000,
    maxAgendaOptions: 500,

    timezone: "Asia/Jakarta",

    sheets: {
      dashboard: "Dashboard",
      members: "Master Anggota",
      attendance: "Data Presensi",
      meetingArchive: "Arsip Presensi Pertemuan",
      topicArchive: "Arsip Presensi Topik",
      meetings: "Inventaris Pertemuan",
      topics: "Inventaris Topik",
      agendas: "Inventaris Agenda",
      guide: "Petunjuk"
    }
  };

  const state = {
    user: null,
    roles: [],
    busy: false,
    excelPromise: null,
    previewRows: [],
    previewInvalid: [],
    agendas: [],
    selectedAgenda: "",
    initialized: false
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    [...root.querySelectorAll(selector)];

  const log = (...args) =>
    console.info("[TARBIYAH EXCEL]", ...args);

  const warn = (...args) =>
    console.warn("[TARBIYAH EXCEL]", ...args);

  /* ==========================================================
     2. SUPABASE DAN IDENTITAS
  ========================================================== */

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

  function normalizeRole(role) {
    if (typeof role === "string") {
      return role.trim().toLowerCase();
    }

    if (role && typeof role === "object") {
      return String(
        role.role_name ||
        role.name ||
        role.role ||
        role.key ||
        ""
      ).trim().toLowerCase();
    }

    return "";
  }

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
      throw new Error("Sesi pengguna tidak ditemukan.");
    }

    return state.user;
  }

  function hasRole(name) {
    return state.roles.some(
      role => normalizeRole(role) === name
    );
  }

  function isAdmin() {
    return hasRole("admin") || hasRole("super_admin");
  }

  function isSuperAdmin() {
    return hasRole("super_admin");
  }

  function isMentor() {
    return hasRole("mentor");
  }

  function isMember() {
    return hasRole("anggota");
  }

  function getScopeName() {
    if (isSuperAdmin()) return "Super Admin";
    if (isAdmin()) return "Admin";
    if (isMentor()) return "Mentor";
    return "Anggota";
  }

  /* ==========================================================
     3. LIBRARY EXCELJS
  ========================================================== */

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

  /* ==========================================================
     4. HELPER UMUM
  ========================================================== */

  function chunks(array, size = CONFIG.idChunkSize) {
    const result = [];

    for (let i = 0; i < array.length; i += size) {
      result.push(array.slice(i, i + size));
    }

    return result;
  }

  function unique(values) {
    return [
      ...new Set(
        values.filter(
          value =>
            value !== null &&
            value !== undefined &&
            value !== ""
        )
      )
    ];
  }

  function asText(value) {
    if (value === null || value === undefined) return "";
    return String(value);
  }

  function normalizeHeader(value) {
    return asText(value)
      .trim()
      .toLowerCase()
      .replace(/[\s\-\/]+/g, "_");
  }

  function isUUID(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(asText(value).trim());
  }

  function formatDate(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return asText(value);
    }

    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "long",
      timeZone: CONFIG.timezone
    }).format(date);
  }

  function formatDateTime(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return asText(value);
    }

    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: CONFIG.timezone
    }).format(date);
  }

  function getErrorMessage(error) {
    return (
      error?.message ||
      error?.details ||
      error?.hint ||
      "Terjadi kesalahan yang tidak diketahui."
    );
  }

  function setMessage(message, type = "info") {
    const element = $("#px-message");

    if (!element) return;

    element.hidden = false;
    element.dataset.type = type;
    element.textContent = message;
  }

  function setBusy(value) {
    state.busy = Boolean(value);

    $$("[data-px-action]").forEach(button => {
      button.disabled = state.busy;
    });

    const agenda = $("#px-agenda");

    if (agenda) {
      agenda.disabled = state.busy;
    }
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

    window.setTimeout(
      () => URL.revokeObjectURL(url),
      1500
    );
  }

  function safeTableName(name) {
    return name.replace(/[^A-Za-z0-9_]/g, "");
  }

  /* ==========================================================
     5. STYLE PANEL
  ========================================================== */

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
        max-width: 700px;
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

      .px-select {
        width: 100%;
        min-height: 42px;
        margin: 8px 0 12px;
        padding: 9px 12px;
        border: 1px solid var(--border-color);
        border-radius: 10px;
        background: var(--bg-secondary);
        color: var(--text-primary);
        font: inherit;
        font-size: 12px;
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

      .px-preview-wrap {
        max-height: 360px;
        margin-top: 14px;
        overflow: auto;
        border: 1px solid var(--border-color);
        border-radius: 12px;
      }

      .px-preview {
        width: 100%;
        min-width: 850px;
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

  /* ==========================================================
     6. PANEL HTML
  ========================================================== */

  function buildPanel() {
    if ($("#tarbiyah-presensi-excel")) return;

    const historyElement = $(
      "[data-attendance-history]"
    );

    const historySection =
      historyElement?.closest(".attendance-panel");

    if (!historySection) {
      warn(
        "Bagian riwayat presensi tidak ditemukan. Panel tidak dibuat."
      );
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
            Export laporan presensi, master anggota,
            arsip historis, dan inventaris kajian.
            Data diambil dari Supabase sesuai kewenangan
            akun dan kebijakan RLS.
          </p>
        </div>

        <span class="px-live">LIVE SUPABASE</span>
      </div>

      <div class="px-grid">

        <article class="px-card">
          <h4>📊 Export & Laporan Lengkap</h4>

          <p>
            Mengunduh data terbaru, arsip pertemuan,
            arsip topik, inventaris kajian, dan master anggota.
          </p>

          <div class="px-actions">
            <button
              type="button"
              class="px-button primary"
              data-px-action="export"
            >
              Export Data Lengkap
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
          <h4>📥 Import Presensi Excel</h4>

          <p>
            Import presensi terbaru melalui validasi,
            pratinjau, dan Edge Function.
            Hanya Admin dan Super Admin.
          </p>

          <label for="px-agenda">
            Agenda tujuan Import
          </label>

          <select id="px-agenda" class="px-select">
            <option value="">Memuat daftar agenda...</option>
          </select>

          <div id="px-agenda-info" class="px-note">
            Pilih agenda yang akan digunakan untuk Import.
          </div>

          <div class="px-actions">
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
              Import Data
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
        <strong>Ketentuan keamanan dan data:</strong><br>
        • Data historis hanya dibaca dan diekspor, tidak diubah.<br>
        • Arsip pertemuan dan arsip topik dipisahkan.<br>
        • Inventaris tidak dianggap sebagai catatan kehadiran.<br>
        • Tanggal yang kosong tidak dibuat otomatis.<br>
        • Import hanya menuju presensi aktif melalui Edge Function.<br>
        • Data lama tidak ditimpa oleh proses Import.<br>
        • Hasil akhir tetap mengikuti validasi backend dan RLS.
      </div>

      <div
        id="px-message"
        class="px-message"
        role="status"
        aria-live="polite"
        hidden
      ></div>

      <div id="px-preview-area" class="px-hidden"></div>
    `;

    historySection.parentNode.insertBefore(
      panel,
      historySection
    );
  }

  /* ==========================================================
     7. QUERY PAGINATION
  ========================================================== */

  async function fetchAll(
    client,
    table,
    columns,
    configure = null
  ) {
    const result = [];
    let offset = 0;

    while (true) {
      let query = client
        .from(table)
        .select(columns)
        .range(
          offset,
          offset + CONFIG.pageSize - 1
        );

      if (typeof configure === "function") {
        query = configure(query);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(
          `Gagal membaca ${table}: ${getErrorMessage(error)}`
        );
      }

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

    for (const group of chunks(ids)) {
      const { data, error } = await client
        .from(table)
        .select(columns)
        .in(idColumn, group);

      if (error) {
        throw new Error(
          `Gagal membaca ${table}: ${getErrorMessage(error)}`
        );
      }

      result.push(...(data || []));
    }

    return result;
  }

  /* ==========================================================
     8. RUANG LINGKUP ANGGOTA
  ========================================================== */

  async function fetchScope(client) {
    if (isAdmin()) {
      return {
        type: "all",
        memberIds: null,
        members: await fetchAll(
          client,
          "members",
          "id,user_id,member_number,membership_status"
        )
      };
    }

    if (isMentor()) {
      const assignments = await fetchAll(
        client,
        "mentor_assignments",
        "id,mentor_user_id,member_id,is_active,assigned_at,updated_at,notes",
        query => query
          .eq("mentor_user_id", state.user.id)
          .eq("is_active", true)
      );

      const memberIds = unique(
        assignments.map(item => item.member_id)
      );

      const members = await fetchByIds(
        client,
        "members",
        "id,user_id,member_number,membership_status",
        "id",
        memberIds
      );

      return {
        type: "mentor",
        memberIds,
        assignments,
        members
      };
    }

    const members = await fetchAll(
      client,
      "members",
      "id,user_id,member_number,membership_status",
      query => query.eq("user_id", state.user.id)
    );

    const memberIds = unique(
      members.map(item => item.id)
    );

    return {
      type: "member",
      memberIds,
      members
    };
  }

  function applyMemberScope(query, scope, column = "member_id") {
    if (scope.type === "all") return query;

    if (!scope.memberIds?.length) {
      return null;
    }

    return query.in(column, scope.memberIds);
  }

  async function fetchScopedRows(
    client,
    table,
    columns,
    scope,
    orderColumn = "created_at"
  ) {
    if (
      scope.type !== "all" &&
      !scope.memberIds?.length
    ) {
      return [];
    }

    const result = [];
    let offset = 0;

    while (true) {
      let query = client
        .from(table)
        .select(columns)
        .order(orderColumn, { ascending: true })
        .range(
          offset,
          offset + CONFIG.pageSize - 1
        );

      query = applyMemberScope(query, scope);

      if (!query) return [];

      const { data, error } = await query;

      if (error) {
        throw new Error(
          `Gagal membaca ${table}: ${getErrorMessage(error)}`
        );
      }

      const rows = data || [];

      result.push(...rows);

      if (rows.length < CONFIG.pageSize) break;

      offset += CONFIG.pageSize;
    }

    return result;
  }

  /* ==========================================================
     9. AMBIL SELURUH SUMBER DATA EXPORT
  ========================================================== */

  async function fetchExportData() {
    const client = getClient();

    await loadIdentity();

    const scope = await fetchScope(client);

    const memberIds = unique(
      scope.members.map(item => item.id)
    );

    const userIds = unique(
      scope.members.map(item => item.user_id)
    );

    const profiles = await fetchByIds(
      client,
      "profiles",
      "id,full_name",
      "id",
      userIds
    );

    const [
      latestAttendance,
      meetingAttendance,
      topicAttendance,
      historicalMeetings,
      historicalTopics,
      publishedAgendas
    ] = await Promise.all([
      fetchScopedRows(
        client,
        "kajian_attendance",
        "id,agenda_id,member_id,scanned_by,attended_at,created_at,attendance_method,manual_reason",
        scope,
        "created_at"
      ),

      fetchScopedRows(
        client,
        "historical_meeting_attendance",
        "id,meeting_id,member_id,attendance_status,attendance_note,recorded_by,created_at,updated_at,archive_state,archive_reason,archive_changed_at,archive_changed_by,attended_at",
        scope,
        "created_at"
      ),

      fetchScopedRows(
        client,
        "historical_topic_attendance",
        "id,topic_id,member_id,attendance_status,attendance_note,recorded_by,created_at,updated_at,archive_state,archive_reason,archive_changed_at,archive_changed_by,attended_at",
        scope,
        "created_at"
      ),

      fetchAll(
        client,
        "historical_meetings",
        "id,meeting_number,meeting_date,title,location_name,description,source_note,created_by,created_at,updated_at,archive_state,archive_reason,archive_changed_at,archive_changed_by"
      ),

      fetchAll(
        client,
        "historical_topics",
        "id,meeting_id,topic_number,title,description,sort_order,created_at,archive_state,archive_reason,archive_changed_at,archive_changed_by"
      ),

      fetchAll(
        client,
        "kajian_agenda",
        "id,title,starts_at,ends_at,location_name,status",
        query => query.eq("status", "published")
      )
    ]);

    /*
      RLS tetap berlaku pada semua query.
      Inventaris historis tidak difilter berdasarkan tanggal,
      jumlah presensi, atau status arsip.
    */

    const latestAgendaIds = unique(
      latestAttendance.map(item => item.agenda_id)
    );

    const referencedLatestAgendas = await fetchByIds(
      client,
      "kajian_agenda",
      "id,title,starts_at,ends_at,location_name,status",
      "id",
      latestAgendaIds
    );

    const agendaMap = new Map();

    [
      ...publishedAgendas,
      ...referencedLatestAgendas
    ].forEach(item => {
      agendaMap.set(item.id, item);
    });

    const agendas = [...agendaMap.values()];

    /*
      Master anggota berasal dari seluruh anggota dalam scope,
      bukan hanya anggota yang sudah mempunyai presensi.
    */

    return {
      scope,
      members: scope.members,
      profiles,
      latestAttendance,
      meetingAttendance,
      topicAttendance,
      historicalMeetings,
      historicalTopics,
      agendas
    };
  }

  /* ==========================================================
     10. SUSUN BARIS WORKBOOK
  ========================================================== */

  function prepareWorkbookRows(data) {
    const memberMap = new Map(
      data.members.map(item => [item.id, item])
    );

    const profileMap = new Map(
      data.profiles.map(item => [item.id, item])
    );

    const agendaMap = new Map(
      data.agendas.map(item => [item.id, item])
    );

    const meetingMap = new Map(
      data.historicalMeetings.map(item => [item.id, item])
    );

    const topicMap = new Map(
      data.historicalTopics.map(item => [item.id, item])
    );

    const memberName = memberId => {
      const member = memberMap.get(memberId) || {};
      const profile = profileMap.get(member.user_id) || {};

      return {
        member_number: member.member_number || "",
        nama_anggota: profile.full_name || "",
        membership_status: member.membership_status || "",
        user_id: member.user_id || ""
      };
    };

    const memberRows = data.members.map(member => {
      const profile =
        profileMap.get(member.user_id) || {};

      return {
        member_id: member.id || "",
        member_number: member.member_number || "",
        nama_anggota: profile.full_name || "",
        user_id: member.user_id || "",
        membership_status: member.membership_status || ""
      };
    });

    const attendanceRows = data.latestAttendance.map(record => {
      const agenda = agendaMap.get(record.agenda_id) || {};
      const member = memberName(record.member_id);

      return {
        record_id: record.id || "",
        agenda_id: record.agenda_id || "",
        member_id: record.member_id || "",
        member_number: member.member_number,
        nama_anggota: member.nama_anggota,
        tanggal_agenda: agenda.starts_at || "",
        nama_agenda: agenda.title || "",
        status_presensi: "Hadir",
        attended_at: record.attended_at || "",
        metode_presensi: record.attendance_method || "",
        scanned_by: record.scanned_by || "",
        catatan_alasan: record.manual_reason || "",
        created_at: record.created_at || ""
      };
    });

    const meetingArchiveRows =
      data.meetingAttendance.map(record => {
        const meeting =
          meetingMap.get(record.meeting_id) || {};

        const member = memberName(record.member_id);

        return {
          record_id: record.id || "",
          meeting_id: record.meeting_id || "",
          nomor_pertemuan: meeting.meeting_number ?? "",
          judul_pertemuan: meeting.title || "",
          tanggal_pertemuan: meeting.meeting_date || "",
          lokasi: meeting.location_name || "",
          member_id: record.member_id || "",
          nomor_anggota: member.member_number,
          nama_anggota: member.nama_anggota,
          status_presensi: record.attendance_status || "",
          catatan: record.attendance_note || "",
          attended_at: record.attended_at || "",
          recorded_by: record.recorded_by || "",
          archive_state: record.archive_state || "",
          archive_reason: record.archive_reason || "",
          archive_changed_at: record.archive_changed_at || "",
          archive_changed_by: record.archive_changed_by || "",
          created_at: record.created_at || "",
          updated_at: record.updated_at || ""
        };
      });

    const topicArchiveRows =
      data.topicAttendance.map(record => {
        const topic =
          topicMap.get(record.topic_id) || {};

        const meeting =
          meetingMap.get(topic.meeting_id) || {};

        const member = memberName(record.member_id);

        return {
          record_id: record.id || "",
          topic_id: record.topic_id || "",
          meeting_id: topic.meeting_id || "",
          nomor_pertemuan: meeting.meeting_number ?? "",
          judul_pertemuan: meeting.title || "",
          nomor_topik: topic.topic_number ?? "",
          judul_topik: topic.title || "",
          member_id: record.member_id || "",
          nomor_anggota: member.member_number,
          nama_anggota: member.nama_anggota,
          status_presensi: record.attendance_status || "",
          catatan: record.attendance_note || "",
          attended_at: record.attended_at || "",
          recorded_by: record.recorded_by || "",
          archive_state: record.archive_state || "",
          archive_reason: record.archive_reason || "",
          archive_changed_at: record.archive_changed_at || "",
          archive_changed_by: record.archive_changed_by || "",
          created_at: record.created_at || "",
          updated_at: record.updated_at || ""
        };
      });

    const meetingRows =
      data.historicalMeetings.map(meeting => ({
        meeting_id: meeting.id || "",
        nomor_pertemuan: meeting.meeting_number ?? "",
        tanggal_pertemuan: meeting.meeting_date || "",
        judul_pertemuan: meeting.title || "",
        lokasi: meeting.location_name || "",
        deskripsi: meeting.description || "",
        sumber_catatan: meeting.source_note || "",
        created_by: meeting.created_by || "",
        created_at: meeting.created_at || "",
        updated_at: meeting.updated_at || "",
        archive_state: meeting.archive_state || "",
        archive_reason: meeting.archive_reason || "",
        archive_changed_at: meeting.archive_changed_at || "",
        archive_changed_by: meeting.archive_changed_by || ""
      }));

    const topicRows =
      data.historicalTopics.map(topic => {
        const meeting =
          meetingMap.get(topic.meeting_id) || {};

        return {
          topic_id: topic.id || "",
          meeting_id: topic.meeting_id || "",
          judul_pertemuan: meeting.title || "",
          nomor_pertemuan: meeting.meeting_number ?? "",
          nomor_topik: topic.topic_number ?? "",
          judul_topik: topic.title || "",
          deskripsi: topic.description || "",
          urutan: topic.sort_order ?? "",
          created_at: topic.created_at || "",
          archive_state: topic.archive_state || "",
          archive_reason: topic.archive_reason || "",
          archive_changed_at: topic.archive_changed_at || "",
          archive_changed_by: topic.archive_changed_by || ""
        };
      });

    const agendaRows =
      data.agendas.map(agenda => ({
        agenda_id: agenda.id || "",
        judul_agenda: agenda.title || "",
        mulai: agenda.starts_at || "",
        selesai: agenda.ends_at || "",
        lokasi: agenda.location_name || "",
        status: agenda.status || ""
      }));

    return {
      memberRows,
      attendanceRows,
      meetingArchiveRows,
      topicArchiveRows,
      meetingRows,
      topicRows,
      agendaRows
    };
  }

  /* ==========================================================
     11. PEMBUATAN SHEET EXCEL
  ========================================================== */

  function addTable(
    workbook,
    sheetName,
    columns,
    rows,
    tableName
  ) {
    const worksheet = workbook.addWorksheet(sheetName, {
      views: [{
        state: "frozen",
        ySplit: 1,
        showGridLines: false
      }]
    });

    worksheet.columns = columns.map(column => ({
      header: column.header,
      key: column.key,
      width: column.width || 20
    }));

    /*
      ExcelJS addTable memerlukan nama tabel unik.
      Sheet kosong tetap memiliki header agar template
      dan struktur workbook konsisten.
    */

    const safeName = safeTableName(tableName);

    worksheet.addTable({
      name: safeName,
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
    header.height = 32;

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
    workbook.subject = "Laporan Manajemen Presensi";
    workbook.title = "Manajemen Presensi TARBIYAH";
    workbook.company = "TARBIYAH";
    workbook.created = new Date();
    workbook.modified = new Date();

    const rows = data
      ? prepareWorkbookRows(data)
      : {
          memberRows: [],
          attendanceRows: [],
          meetingArchiveRows: [],
          topicArchiveRows: [],
          meetingRows: [],
          topicRows: [],
          agendaRows: []
        };

    const columns = {
      members: [
        { header: "Member ID", key: "member_id", width: 38 },
        { header: "Nomor Anggota", key: "member_number", width: 22 },
        { header: "Nama Anggota", key: "nama_anggota", width: 32 },
        { header: "User ID", key: "user_id", width: 38 },
        { header: "Status Keanggotaan", key: "membership_status", width: 22 }
      ],

      attendance: [
        { header: "Record ID", key: "record_id", width: 38 },
        { header: "Agenda ID", key: "agenda_id", width: 38 },
        { header: "Member ID", key: "member_id", width: 38 },
        { header: "Nomor Anggota", key: "member_number", width: 22 },
        { header: "Nama Anggota", key: "nama_anggota", width: 30 },
        { header: "Tanggal Agenda", key: "tanggal_agenda", width: 25 },
        { header: "Judul Kajian", key: "nama_agenda", width: 40 },
        { header: "Status Presensi", key: "status_presensi", width: 18 },
        { header: "Waktu Kehadiran", key: "attended_at", width: 26 },
        { header: "Metode Presensi", key: "metode_presensi", width: 20 },
        { header: "Scanned By", key: "scanned_by", width: 38 },
        { header: "Catatan / Alasan", key: "catatan_alasan", width: 40 },
        { header: "Dibuat Pada", key: "created_at", width: 26 }
      ],

      meetingArchive: [
        { header: "Record ID", key: "record_id", width: 38 },
        { header: "Meeting ID", key: "meeting_id", width: 38 },
        { header: "Nomor Pertemuan", key: "nomor_pertemuan", width: 18 },
        { header: "Judul Pertemuan", key: "judul_pertemuan", width: 40 },
        { header: "Tanggal Pertemuan", key: "tanggal_pertemuan", width: 20 },
        { header: "Lokasi", key: "lokasi", width: 28 },
        { header: "Member ID", key: "member_id", width: 38 },
        { header: "Nomor Anggota", key: "nomor_anggota", width: 22 },
        { header: "Nama Anggota", key: "nama_anggota", width: 30 },
        { header: "Status Presensi", key: "status_presensi", width: 18 },
        { header: "Catatan", key: "catatan", width: 35 },
        { header: "Attended At", key: "attended_at", width: 26 },
        { header: "Recorded By", key: "recorded_by", width: 38 },
        { header: "Archive State", key: "archive_state", width: 18 },
        { header: "Archive Reason", key: "archive_reason", width: 35 },
        { header: "Archive Changed At", key: "archive_changed_at", width: 26 },
        { header: "Archive Changed By", key: "archive_changed_by", width: 38 },
        { header: "Created At", key: "created_at", width: 26 },
        { header: "Updated At", key: "updated_at", width: 26 }
      ],

      topicArchive: [
        { header: "Record ID", key: "record_id", width: 38 },
        { header: "Topic ID", key: "topic_id", width: 38 },
        { header: "Meeting ID", key: "meeting_id", width: 38 },
        { header: "Judul Pertemuan", key: "judul_pertemuan", width: 40 },
        { header: "Nomor Pertemuan", key: "nomor_pertemuan", width: 18 },
        { header: "Nomor Topik", key: "nomor_topik", width: 16 },
        { header: "Judul Topik", key: "judul_topik", width: 40 },
        { header: "Member ID", key: "member_id", width: 38 },
        { header: "Nomor Anggota", key: "nomor_anggota", width: 22 },
        { header: "Nama Anggota", key: "nama_anggota", width: 30 },
        { header: "Status Presensi", key: "status_presensi", width: 18 },
        { header: "Catatan", key: "catatan", width: 35 },
        { header: "Attended At", key: "attended_at", width: 26 },
        { header: "Recorded By", key: "recorded_by", width: 38 },
        { header: "Archive State", key: "archive_state", width: 18 },
        { header: "Archive Reason", key: "archive_reason", width: 35 },
        { header: "Archive Changed At", key: "archive_changed_at", width: 26 },
        { header: "Archive Changed By", key: "archive_changed_by", width: 38 },
        { header: "Created At", key: "created_at", width: 26 },
        { header: "Updated At", key: "updated_at", width: 26 }
      ],

      meetings: [
        { header: "Meeting ID", key: "meeting_id", width: 38 },
        { header: "Nomor Pertemuan", key: "nomor_pertemuan", width: 18 },
        { header: "Tanggal Pertemuan", key: "tanggal_pertemuan", width: 20 },
        { header: "Judul Pertemuan", key: "judul_pertemuan", width: 45 },
        { header: "Lokasi", key: "lokasi", width: 28 },
        { header: "Deskripsi", key: "deskripsi", width: 45 },
        { header: "Sumber Catatan", key: "sumber_catatan", width: 40 },
        { header: "Created By", key: "created_by", width: 38 },
        { header: "Created At", key: "created_at", width: 26 },
        { header: "Updated At", key: "updated_at", width: 26 },
        { header: "Archive State", key: "archive_state", width: 18 },
        { header: "Archive Reason", key: "archive_reason", width: 35 },
        { header: "Archive Changed At", key: "archive_changed_at", width: 26 },
        { header: "Archive Changed By", key: "archive_changed_by", width: 38 }
      ],

      topics: [
        { header: "Topic ID", key: "topic_id", width: 38 },
        { header: "Meeting ID", key: "meeting_id", width: 38 },
        { header: "Judul Pertemuan", key: "judul_pertemuan", width: 40 },
        { header: "Nomor Pertemuan", key: "nomor_pertemuan", width: 18 },
        { header: "Nomor Topik", key: "nomor_topik", width: 16 },
        { header: "Judul Topik", key: "judul_topik", width: 42 },
        { header: "Deskripsi", key: "deskripsi", width: 45 },
        { header: "Urutan", key: "urutan", width: 12 },
        { header: "Created At", key: "created_at", width: 26 },
        { header: "Archive State", key: "archive_state", width: 18 },
        { header: "Archive Reason", key: "archive_reason", width: 35 },
        { header: "Archive Changed At", key: "archive_changed_at", width: 26 },
        { header: "Archive Changed By", key: "archive_changed_by", width: 38 }
      ],

      agendas: [
        { header: "Agenda ID", key: "agenda_id", width: 38 },
        { header: "Judul Agenda", key: "judul_agenda", width: 42 },
        { header: "Mulai", key: "mulai", width: 28 },
        { header: "Selesai", key: "selesai", width: 28 },
        { header: "Lokasi", key: "lokasi", width: 30 },
        { header: "Status", key: "status", width: 18 }
      ]
    };

    const dashboard = workbook.addWorksheet(
      CONFIG.sheets.dashboard,
      { views: [{ showGridLines: false }] }
    );

    dashboard.columns = [
      { width: 34 },
      { width: 72 }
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

    dashboard.getRow(1).height = 40;

    const dashboardRows = [
      ["Versi Workbook", VERSION],
      ["Sumber Data", templateOnly ? "Template kosong" : "Supabase"],
      ["Waktu Ekspor", templateOnly ? "" : new Date().toISOString()],
      ["Ruang Lingkup", templateOnly ? "" : getScopeName()],
      ["Total Anggota", templateOnly ? "" : rows.memberRows.length],
      ["Presensi Terbaru", templateOnly ? "" : rows.attendanceRows.length],
      ["Arsip Presensi Pertemuan", templateOnly ? "" : rows.meetingArchiveRows.length],
      ["Arsip Presensi Topik", templateOnly ? "" : rows.topicArchiveRows.length],
      ["Inventaris Pertemuan", templateOnly ? "" : rows.meetingRows.length],
      ["Inventaris Topik", templateOnly ? "" : rows.topicRows.length],
      ["Inventaris Agenda", templateOnly ? "" : rows.agendaRows.length],
      ["Keterangan", "Data arsip dan data terbaru disimpan pada sheet terpisah."],
      ["Keterangan Tanggal", "Tanggal yang tidak tersedia dibiarkan kosong."],
      ["Keterangan Inventaris", "Inventaris bukan catatan kehadiran."],
      ["Keterangan Hak Akses", "Data yang diekspor mengikuti RLS dan ruang lingkup akun."]
    ];

    dashboardRows.forEach((item, index) => {
      const rowNumber = index + 3;

      dashboard.getCell(`A${rowNumber}`).value = item[0];
      dashboard.getCell(`B${rowNumber}`).value = item[1];

      dashboard.getCell(`A${rowNumber}`).font = {
        bold: true,
        color: { argb: "FF075B43" }
      };

      dashboard.getCell(`A${rowNumber}`).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFE7F4EF" }
      };

      dashboard.getCell(`B${rowNumber}`).alignment = {
        wrapText: true,
        vertical: "middle"
      };

      dashboard.getRow(rowNumber).height = 25;
    });

    addTable(
      workbook,
      CONFIG.sheets.members,
      columns.members,
      rows.memberRows,
      "TarbiyahMasterAnggota"
    );

    /*
      Nama sheet ini dipertahankan agar tetap kompatibel
      dengan proses pembacaan file Import.
    */

    addTable(
      workbook,
      CONFIG.sheets.attendance,
      columns.attendance,
      rows.attendanceRows,
      "TarbiyahDataPresensi"
    );

    addTable(
      workbook,
      CONFIG.sheets.meetingArchive,
      columns.meetingArchive,
      rows.meetingArchiveRows,
      "TarbiyahArsipPertemuan"
    );

    addTable(
      workbook,
      CONFIG.sheets.topicArchive,
      columns.topicArchive,
      rows.topicArchiveRows,
      "TarbiyahArsipTopik"
    );

    addTable(
      workbook,
      CONFIG.sheets.meetings,
      columns.meetings,
      rows.meetingRows,
      "TarbiyahInventarisPertemuan"
    );

    addTable(
      workbook,
      CONFIG.sheets.topics,
      columns.topics,
      rows.topicRows,
      "TarbiyahInventarisTopik"
    );

    addTable(
      workbook,
      CONFIG.sheets.agendas,
      columns.agendas,
      rows.agendaRows,
      "TarbiyahInventarisAgenda"
    );

    const guideRows = [
      ["Dashboard", "Ringkasan isi workbook dan informasi ekspor."],
      ["Master Anggota", "Anggota sesuai ruang lingkup dan hak akses akun."],
      ["Data Presensi", "Catatan presensi terbaru dari kajian_attendance."],
      ["Arsip Presensi Pertemuan", "Catatan dari historical_meeting_attendance."],
      ["Arsip Presensi Topik", "Catatan dari historical_topic_attendance."],
      ["Inventaris Pertemuan", "Daftar historical_meetings, termasuk tanggal kosong."],
      ["Inventaris Topik", "Daftar historical_topics."],
      ["Inventaris Agenda", "Agenda terbaru dengan status published dan agenda yang direferensikan presensi."],
      ["Data Kosong", "Sel kosong dipertahankan kosong, tidak dibuat otomatis."],
      ["Arsip", "Data arsip hanya dibaca dan diekspor, bukan diimpor ke presensi aktif."],
      ["Import", "Import hanya membaca sheet Data Presensi."],
      ["Hak Akses", "RLS Supabase tetap menjadi pengendali akses data."],
      ["Duplikasi", "Pemeriksaan duplikasi akhir dilakukan oleh backend."],
      ["Batas Import", "Maksimal 5.000 baris per file dan 500 baris per batch."]
    ];

    addTable(
      workbook,
      CONFIG.sheets.guide,
      [
        { header: "Bagian", key: "bagian", width: 32 },
        { header: "Keterangan", key: "keterangan", width: 100 }
      ],
      guideRows.map(item => ({
        bagian: item[0],
        keterangan: item[1]
      })),
      "TarbiyahPetunjuk"
    );

    return workbook;
  }

  /* ==========================================================
     12. EXPORT DATA
  ========================================================== */

  async function exportLatestData() {
    if (state.busy) return;

    setBusy(true);

    try {
      setMessage(
        "Mengambil seluruh data sesuai hak akses akun..."
      );

      await loadExcelLibrary();

      const data = await fetchExportData();

      setMessage(
        "Data berhasil dibaca. Sedang menyusun workbook Excel..."
      );

      const workbook = makeWorkbook(data, false);
      const buffer = await workbook.xlsx.writeBuffer();

      const date = new Date()
        .toISOString()
        .slice(0, 10);

      downloadBuffer(
        buffer,
        `Laporan_Presensi_TARBIYAH_${date}.xlsx`
      );

      const rows = prepareWorkbookRows(data);

      setMessage(
        [
          "Export berhasil dibuat.",
          `Master anggota: ${rows.memberRows.length}.`,
          `Presensi terbaru: ${rows.attendanceRows.length}.`,
          `Arsip pertemuan: ${rows.meetingArchiveRows.length}.`,
          `Arsip topik: ${rows.topicArchiveRows.length}.`,
          `Inventaris pertemuan: ${rows.meetingRows.length}.`,
          `Inventaris topik: ${rows.topicRows.length}.`,
          `Inventaris agenda: ${rows.agendaRows.length}.`
        ].join(" "),
        "success"
      );

      log("Export selesai.", {
        version: VERSION,
        scope: getScopeName(),
        members: rows.memberRows.length,
        latestAttendance: rows.attendanceRows.length,
        meetingArchive: rows.meetingArchiveRows.length,
        topicArchive: rows.topicArchiveRows.length,
        meetings: rows.meetingRows.length,
        topics: rows.topicRows.length,
        agendas: rows.agendaRows.length
      });

    } catch (error) {
      console.error(error);

      setMessage(
        `Export gagal: ${getErrorMessage(error)}`,
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* ==========================================================
     13. TEMPLATE EXCEL
  ========================================================== */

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
        "Template berhasil dibuat. Sheet Data Presensi tersedia untuk pengisian data Import.",
        "success"
      );

    } catch (error) {
      console.error(error);

      setMessage(
        `Template gagal dibuat: ${getErrorMessage(error)}`,
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* ==========================================================
     14. AGENDA UNTUK IMPORT
  ========================================================== */

  async function loadAgendaOptions() {
    if (!isAdmin()) return;

    const client = getClient();

    const agendas = await fetchAll(
      client,
      "kajian_agenda",
      "id,title,starts_at,ends_at,location_name,status",
      query => query
        .in("status", ["published", "completed"])
        .order("starts_at", { ascending: false })
    );

    state.agendas = agendas.slice(
      0,
      CONFIG.maxAgendaOptions
    );

    const select = $("#px-agenda");

    if (!select) return;

    select.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "-- Pilih agenda tujuan --";

    select.appendChild(placeholder);

    state.agendas.forEach(agenda => {
      const option = document.createElement("option");

      option.value = agenda.id;

      option.textContent =
        `${agenda.title || "Tanpa judul"} — ` +
        `${formatDateTime(agenda.starts_at) || "Tanggal tidak tersedia"}`;

      select.appendChild(option);
    });

    setAgendaInfo();
  }

  function setAgendaInfo() {
    const select = $("#px-agenda");
    const info = $("#px-agenda-info");

    if (!select || !info) return;

    state.selectedAgenda = select.value || "";

    const agenda = state.agendas.find(
      item => item.id === state.selectedAgenda
    );

    if (!agenda) {
      info.textContent =
        "Pilih agenda yang akan digunakan untuk Import.";
      updateActionButtons();
      return;
    }

    info.textContent = [
      `Agenda: ${agenda.title || "-"}`,
      `Mulai: ${formatDateTime(agenda.starts_at) || "-"}`,
      `Selesai: ${formatDateTime(agenda.ends_at) || "-"}`,
      `Status: ${agenda.status || "-"}`,
      `Agenda ID: ${agenda.id}`
    ].join(" | ");

    updateActionButtons();
  }

  /* ==========================================================
     15. VALIDASI DATA IMPORT
  ========================================================== */

  function normalizeStatus(value) {
    const raw = asText(value).trim().toLowerCase();

    if (!raw) return "";

    const map = {
      hadir: "Hadir",
      present: "Hadir",
      izin: "Izin",
      permission: "Izin",
      sakit: "Sakit",
      sick: "Sakit",
      alpa: "Alpa",
      absent: "Alpa"
    };

    return map[raw] || null;
  }

  function normalizeImportDate(value) {
    if (value instanceof Date) {
      return value.toISOString();
    }

    return asText(value).trim();
  }

  function validateImportRows(rows) {
    const valid = [];
    const invalid = [];
    const seen = new Set();

    rows.forEach((row, index) => {
      const line = index + 2;

      const agendaId = asText(
        row.agenda_id
      ).trim();

      const memberId = asText(
        row.member_id
      ).trim();

      const statusRaw = asText(
        row.status_presensi
      ).trim();

      const status = normalizeStatus(statusRaw);

      const errors = [];

      if (!isUUID(agendaId)) {
        errors.push(
          "agenda_id kosong atau bukan UUID."
        );
      }

      if (!isUUID(memberId)) {
        errors.push(
          "member_id kosong atau bukan UUID."
        );
      }

      if (!statusRaw) {
        errors.push(
          "Status presensi wajib diisi."
        );
      } else if (status === null) {
        errors.push(
          "Status harus Hadir, Izin, Sakit, atau Alpa."
        );
      }

      const key = `${agendaId}:${memberId}`;

      if (
        isUUID(agendaId) &&
        isUUID(memberId) &&
        seen.has(key)
      ) {
        errors.push(
          "Duplikat agenda dan anggota di dalam file."
        );
      }

      if (
        isUUID(agendaId) &&
        isUUID(memberId)
      ) {
        seen.add(key);
      }

      const attendedAt = normalizeImportDate(
        row.attended_at
      );

      if (
        status === "Hadir" &&
        !attendedAt
      ) {
        errors.push(
          "Waktu kehadiran wajib diisi untuk status Hadir."
        );
      }

      const output = {
        agenda_id: agendaId,
        member_id: memberId,
        member_number: asText(row.member_number).trim(),
        nama_anggota: asText(row.nama_anggota).trim(),
        tanggal_agenda: asText(row.tanggal_agenda).trim(),
        nama_agenda: asText(row.nama_agenda).trim(),
        status_presensi: status || statusRaw,
        attended_at: attendedAt,
        metode_presensi: asText(row.metode_presensi).trim(),
        catatan_alasan: asText(row.catatan_alasan).trim()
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

  /* ==========================================================
     16. STATUS TOMBOL IMPORT
  ========================================================== */

  function updateActionButtons() {
    const button = $(
      '[data-px-action="import"]'
    );

    if (!button) return;

    button.disabled =
      state.busy ||
      !isAdmin() ||
      !state.selectedAgenda ||
      !state.previewRows.length ||
      state.previewInvalid.length > 0;
  }

  /* ==========================================================
     17. RENDER PREVIEW
  ========================================================== */

  function renderPreview(result) {
    const area = $("#px-preview-area");

    if (!area) return;

    area.classList.remove("px-hidden");
    area.replaceChildren();

    const counts = document.createElement("div");
    counts.className = "px-counts";

    [
      `Lolos pemeriksaan awal: ${result.valid.length}`,
      `Perlu perbaikan: ${result.invalid.length}`,
      `Total diperiksa: ${result.valid.length + result.invalid.length}`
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
      "Member ID",
      "Judul Kajian",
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
        validation: "Lolos awal",
        reason: ""
      })),

      ...result.invalid.map(item => ({
        ...item,
        validation: "Perlu perbaikan",
        reason: item.errors.join("; ")
      }))
    ].slice(0, 100);

    displayRows.forEach(item => {
      const row = document.createElement("tr");

      const values = [
        item.line,
        item.validation,
        item.data.agenda_id,
        item.data.member_id,
        item.data.nama_agenda,
        item.data.nama_anggota,
        item.data.status_presensi,
        item.data.attended_at,
        item.reason
      ];

      values.forEach(value => {
        const td = document.createElement("td");
        td.textContent = asText(value);
        row.appendChild(td);
      });

      tbody.appendChild(row);
    });

    table.append(thead, tbody);
    wrap.appendChild(table);
    area.appendChild(wrap);

    const note = document.createElement("div");

    note.className = "px-note";

    note.textContent =
      "Pratinjau memeriksa struktur file, UUID, status, " +
      "waktu kehadiran, dan duplikasi dalam file. " +
      "Pemeriksaan akhir agenda, anggota, kewenangan, " +
      "dan duplikasi database tetap dilakukan backend. " +
      "Belum ada data yang disimpan.";

    area.appendChild(note);

    updateActionButtons();
  }

  /* ==========================================================
     18. MEMBACA FILE EXCEL
  ========================================================== */

  async function previewImport() {
    if (!isAdmin()) {
      setMessage(
        "Import hanya dapat digunakan Admin dan Super Admin.",
        "error"
      );
      return;
    }

    if (!state.selectedAgenda) {
      setMessage(
        "Pilih agenda tujuan Import terlebih dahulu.",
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

    if (file.size > CONFIG.maxFileSize) {
      setMessage(
        "Ukuran file melebihi batas 10 MB.",
        "error"
      );
      return;
    }

    setBusy(true);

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
          normalizeHeader(cell.value);
      });

      const requiredHeaders = [
        "agenda_id",
        "member_id",
        "status_presensi"
      ];

      const normalizedHeaders = headers.filter(Boolean);

      const missingHeaders = requiredHeaders.filter(
        header => !normalizedHeaders.includes(header)
      );

      if (missingHeaders.length) {
        throw new Error(
          `Kolom wajib tidak ditemukan: ${missingHeaders.join(", ")}`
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

          const cell = row.getCell(columnNumber);

          item[header] =
            cell.value === null ||
            cell.value === undefined
              ? ""
              : cell.value instanceof Date
                ? cell.value.toISOString()
                : asText(cell.text || cell.value).trim();
        });

        const hasContent = Object.values(item).some(
          value => asText(value).trim() !== ""
        );

        if (hasContent) {
          rows.push(item);
        }

        if (rows.length > CONFIG.maxImportRows) {
          throw new Error(
            `Jumlah data melebihi batas ${CONFIG.maxImportRows} baris.`
          );
        }
      }

      if (!rows.length) {
        throw new Error(
          "Sheet Data Presensi belum memiliki baris data."
        );
      }

      const result = validateImportRows(rows);

      /*
        Agenda ID pada file tidak diganti diam-diam.
        Baris yang agenda_id-nya berbeda dari pilihan
        pengguna harus diperbaiki terlebih dahulu.
      */

      result.valid.forEach(item => {
        if (
          item.data.agenda_id !== state.selectedAgenda
        ) {
          result.invalid.push({
            line: item.line,
            errors: [
              "Agenda ID pada baris tidak sama dengan agenda tujuan yang dipilih."
            ],
            data: item.data
          });
        }
      });

      const invalidLines = new Set(
        result.invalid.map(item => item.line)
      );

      result.valid = result.valid.filter(
        item => !invalidLines.has(item.line)
      );

      state.previewRows = result.valid.map(
        item => item.data
      );

      state.previewInvalid = result.invalid;

      renderPreview(result);

      setMessage(
        `Validasi selesai. ${result.valid.length} baris lolos dan ${result.invalid.length} baris perlu diperbaiki. Belum ada data yang diimpor.`,
        result.invalid.length ? "error" : "success"
      );

    } catch (error) {
      console.error(error);

      state.previewRows = [];
      state.previewInvalid = [];

      updateActionButtons();

      setMessage(
        `Validasi gagal: ${getErrorMessage(error)}`,
        "error"
      );

    } finally {
      setBusy(false);
      updateActionButtons();
    }
  }

  /* ==========================================================
     19. IMPORT MELALUI EDGE FUNCTION
  ========================================================== */

  async function importRows() {
    if (state.busy) return;

    if (!isAdmin()) {
      setMessage(
        "Akses Import ditolak. Hanya Admin dan Super Admin.",
        "error"
      );
      return;
    }

    if (!state.selectedAgenda) {
      setMessage("Agenda tujuan belum dipilih.", "error");
      return;
    }

    if (
      !state.previewRows.length ||
      state.previewInvalid.length
    ) {
      setMessage(
        "Import dibatalkan. Pastikan seluruh baris lolos validasi.",
        "error"
      );
      return;
    }

    const confirmed = window.confirm(
      `Anda akan mengirim ${state.previewRows.length} baris presensi ke agenda terpilih.\n\n` +
      "Data akan diproses oleh Edge Function TARBIYAH. " +
      "Catatan yang sudah ada tidak ditimpa.\n\n" +
      "Lanjutkan Import?"
    );

    if (!confirmed) return;

    setBusy(true);

    try {
      const client = getClient();

      const groups = chunks(
        state.previewRows,
        CONFIG.importBatchSize
      );

      let totalSuccess = 0;
      let totalDuplicate = 0;
      let totalFailed = 0;

      for (let index = 0; index < groups.length; index++) {
        const batch = groups[index];

        setMessage(
          `Mengirim batch ${index + 1} dari ${groups.length} (${batch.length} baris)...`
        );

        /*
          Payload dikirim ke Edge Function.
          Pemeriksaan autentikasi, role, agenda, anggota,
          dan duplikasi tetap menjadi tanggung jawab backend.
        */

        const { data, error } = await client.functions.invoke(
          CONFIG.importFunction,
          {
            body: {
              agenda_id: state.selectedAgenda,
              rows: batch
            }
          }
        );

        if (error) {
          throw new Error(
            `Batch ${index + 1} gagal: ${getErrorMessage(error)}`
          );
        }

        if (!data || data.success === false) {
          throw new Error(
            data?.message ||
            `Backend menolak batch ${index + 1}.`
          );
        }

        totalSuccess += Number(
          data.success_count ?? data.imported_count ?? 0
        );

        totalDuplicate += Number(
          data.duplicate_count ?? 0
        );

        totalFailed += Number(
          data.failed_count ?? 0
        );

        /*
          Jika backend menyatakan batch gagal secara keseluruhan,
          hentikan proses agar tidak mengirim batch berikutnya.
        */

        if (data.success === false) {
          throw new Error(
            data.message || "Import ditolak oleh backend."
          );
        }
      }

      setMessage(
        [
          "Proses Import selesai.",
          `Berhasil: ${totalSuccess}.`,
          `Duplikat: ${totalDuplicate}.`,
          `Gagal: ${totalFailed}.`,
          "Periksa kembali hasil pada halaman presensi."
        ].join(" "),
        totalFailed ? "error" : "success"
      );

      state.previewRows = [];
      state.previewInvalid = [];

      updateActionButtons();

      const area = $("#px-preview-area");

      if (area) {
        area.replaceChildren();
        area.classList.add("px-hidden");
      }

      const fileInput = $("#px-file");

      if (fileInput) {
        fileInput.value = "";
      }

    } catch (error) {
      console.error(error);

      setMessage(
        `Import mengalami kendala: ${getErrorMessage(error)}`,
        "error"
      );

    } finally {
      setBusy(false);
      updateActionButtons();
    }
  }

  /* ==========================================================
     20. EVENT HANDLER
  ========================================================== */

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
      }

      if (action === "template") {
        downloadTemplate();
      }

      if (action === "choose") {
        $("#px-file")?.click();
      }

      if (action === "validate") {
        previewImport();
      }

      if (action === "import") {
        importRows();
      }
    });

    $("#px-file")?.addEventListener("change", event => {
      const file = event.target.files?.[0];

      state.previewRows = [];
      state.previewInvalid = [];

      updateActionButtons();

      const area = $("#px-preview-area");

      if (area) {
        area.replaceChildren();
        area.classList.add("px-hidden");
      }

      if (file) {
        setMessage(
          `File dipilih: ${file.name}. Tekan Validasi File untuk memeriksa isi workbook.`
        );
      }
    });

    $("#px-agenda")?.addEventListener("change", () => {
      state.previewRows = [];
      state.previewInvalid = [];

      const area = $("#px-preview-area");

      if (area) {
        area.replaceChildren();
        area.classList.add("px-hidden");
      }

      setAgendaInfo();

      setMessage(
        "Agenda tujuan berubah. Silakan validasi kembali file Import."
      );
    });
  }

  /* ==========================================================
     21. INISIALISASI
  ========================================================== */

  async function initialize() {
    if (state.initialized) {
      bindEvents();
      return;
    }

    injectStyles();
    buildPanel();
    bindEvents();

    try {
      await loadIdentity();

      const importCard = $("[data-px-import-card]");

      if (!isAdmin() && importCard) {
        importCard.remove();
      }

      if (isAdmin()) {
        await loadAgendaOptions();
      }

      state.initialized = true;

      setMessage(
        isAdmin()
          ? "Panel siap. Export dan Import tersedia sesuai kewenangan akun."
          : `Panel Export siap. Ruang lingkup akses: ${getScopeName()}.`,
        "success"
      );

      log("Modul siap.", {
        version: VERSION,
        roles: state.roles.map(normalizeRole),
        scope: getScopeName()
      });

    } catch (error) {
      console.error(error);

      setMessage(
        `Inisialisasi gagal: ${getErrorMessage(error)}`,
        "error"
      );
    }
  }

  /* ==========================================================
     22. API PUBLIK
  ========================================================== */

  window.TARBIYAH_PRESENSI_IMPORT_EXPORT =
    Object.freeze({
      version: VERSION,
      refresh: initialize,
      exportLatestData,
      downloadTemplate,
      previewImport,
      importRows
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

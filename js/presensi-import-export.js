
/* ============================================================
   TARBIYAH — PUSAT IMPORT / EXPORT PRESENSI
   File    : js/presensi-import-export.js
   Version : 1.0.0

   FITUR:
   - Export data terbaru dari Supabase.
   - Template Excel profesional multi-sheet.
   - Master Anggota.
   - Data Presensi.
   - Arsip Historis.
   - Dashboard Ringkasan.
   - Petunjuk Penggunaan.
   - Import Excel dan validasi awal/pratinjau.

   KEAMANAN:
   - Tidak mengubah struktur database.
   - Tidak menghapus data.
   - Tidak menimpa catatan presensi.
   - Tidak membuat tanggal atau status palsu.
   - Hak akses database tetap mengikuti RLS.
   - Import belum menulis ke database sampai
     kontrak Edge Function diverifikasi.
============================================================ */

(function (window, document) {
  "use strict";

  if (window.TARBIYAH_PRESENSI_IMPORT_EXPORT) {
    console.info("[TARBIYAH EXCEL] Modul sudah aktif.");
    return;
  }

  const VERSION = "1.0.0";

  const CONFIG = {
    excelLibrary:
      "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js",

    pageSize: 500,
    maxFileSize: 10 * 1024 * 1024,

    sheets: {
      dashboard: "Dashboard",
      members: "Master Anggota",
      attendance: "Data Presensi",
      archive: "Arsip Historis",
      guide: "Petunjuk"
    }
  };

  const state = {
    user: null,
    roles: [],
    busy: false,
    excelPromise: null,
    previewRows: []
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

    return {
      user: state.user,
      roles: state.roles
    };
  }

  function isAdmin() {
    return state.roles.some(role =>
      ["admin", "super_admin"].includes(
        String(role).toLowerCase()
      )
    );
  }

  function isSuperAdmin() {
    return state.roles.includes("super_admin");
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
    return [...new Set(values.filter(Boolean))];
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

  function setMessage(message, type = "info") {
    const element = $("#px-message");

    if (!element) return;

    element.hidden = false;
    element.dataset.type = type;
    element.textContent = message;
  }

  function setBusy(value) {
    state.busy = value;

    $$("[data-px-action]").forEach(button => {
      button.disabled = value;
    });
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
        min-width: 760px;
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
            Pusat pengelolaan workbook, laporan kehadiran,
            master anggota, dan arsip historis TARBIYAH.
            Data ekspor diambil langsung dari Supabase
            sesuai hak akses akun.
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
            Pilih workbook untuk diperiksa.
            Sistem akan membaca struktur dan menampilkan
            pratinjau serta kesalahan validasi.
          </p>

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
        • Sel kosong tetap kosong.<br>
        • Tanggal yang tidak tersedia tidak dibuat.<br>
        • Catatan presensi yang sudah ada tidak ditimpa.<br>
        • Data historis tidak otomatis dimasukkan sebagai
          presensi aktual.<br>
        • Impor saat ini hanya sampai tahap validasi dan
          pratinjau. Belum ada penulisan ke Supabase.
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
     7. DATA SUPABASE — PAGINATION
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
          manual_reason
        `)
        .order("created_at", {
          ascending: true
        })
        .range(
          offset,
          offset + CONFIG.pageSize - 1
        );

      // Anggota hanya dapat mengekspor catatan miliknya.
      if (Array.isArray(memberIds)) {
        if (!memberIds.length) return [];
        query = query.in("member_id", memberIds);
      }

      // Untuk Admin dan Mentor, hasil tetap dibatasi RLS.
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

    if (!isAdmin() && !state.roles.includes("mentor")) {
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
     8. SUSUN DATA WORKBOOK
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

        // Kosong jika sumber agenda tidak memiliki tanggal.
        tanggal_agenda: agenda.starts_at || "",

        nama_agenda: agenda.title || "",

        // Satu baris pada kajian_attendance merupakan
        // catatan kehadiran. Status ini bukan kolom DB.
        status_presensi: "Hadir",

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
     9. WORKBOOK PROFESIONAL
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
        "Tanggal tidak tersedia tidak dibuat otomatis."],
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
      ["Arsip Historis", "Tempat menyimpan transkripsi historis dari sumber lama setelah diverifikasi."],
      ["Sel Kosong", "Biarkan kosong jika informasi tidak tersedia."],
      ["Tanggal", "Jangan mengarang hari, tanggal, bulan, tahun, atau waktu."],
      ["Status", "Catatan dalam kajian_attendance diekspor sebagai Hadir karena merupakan catatan kehadiran."],
      ["Import", "Validasi awal belum berarti data sudah disimpan ke Supabase."],
      ["Duplikasi", "Catatan presensi yang sudah ada tidak boleh ditimpa."],
      ["ID Database", "agenda_id dan member_id harus berasal dari database, bukan dibuat sendiri."],
      ["Hak Akses", "Akses ekspor dan impor tetap harus dilindungi RLS dan pemeriksaan server."]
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
     10. EXPORT DATA LIVE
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
        `Export berhasil. ${data.attendance.length} catatan presensi dan ${data.members.length} data anggota dimasukkan ke workbook.`,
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
     11. TEMPLATE KOSONG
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
        "Template kosong berhasil dibuat. Tidak ada data contoh yang direkayasa.",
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
     12. VALIDASI FILE IMPORT
  ========================================================= */

  function isUUID(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(String(value || "").trim());
  }

  function normalizeHeader(value) {
    return String(value ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_");
  }

  function normalizeStatus(value) {
    const raw = String(value ?? "")
      .trim()
      .toLowerCase();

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

  function validateImportRows(rows) {
    const valid = [];
    const invalid = [];
    const seen = new Set();

    rows.forEach((row, index) => {
      const line = index + 2;

      const agendaId = String(
        row.agenda_id ?? ""
      ).trim();

      const memberId = String(
        row.member_id ?? ""
      ).trim();

      const statusRaw = String(
        row.status_presensi ?? ""
      ).trim();

      const status = normalizeStatus(statusRaw);

      const errors = [];

      if (!isUUID(agendaId)) {
        errors.push("agenda_id kosong atau bukan UUID.");
      }

      if (!isUUID(memberId)) {
        errors.push("member_id kosong atau bukan UUID.");
      }

      if (statusRaw && status === null) {
        errors.push("Status presensi tidak dikenali.");
      }

      const key = `${agendaId}:${memberId}`;

      if (
        isUUID(agendaId) &&
        isUUID(memberId) &&
        seen.has(key)
      ) {
        errors.push("Duplikat agenda dan anggota dalam file.");
      }

      if (
        isUUID(agendaId) &&
        isUUID(memberId)
      ) {
        seen.add(key);
      }

      const output = {
        agenda_id: agendaId,
        member_id: memberId,
        member_number: row.member_number ?? "",
        nama_anggota: row.nama_anggota ?? "",
        tanggal_agenda: row.tanggal_agenda ?? "",
        nama_agenda: row.nama_agenda ?? "",
        status_presensi: statusRaw
          ? (status || statusRaw)
          : "",
        attended_at: row.attended_at ?? "",
        metode_presensi: row.metode_presensi ?? "",
        catatan_alasan: row.catatan_alasan ?? ""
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
     13. RENDER PREVIEW
  ========================================================= */

  function renderPreview(result) {
    const area = $("#px-preview-area");

    if (!area) return;

    area.classList.remove("px-hidden");
    area.replaceChildren();

    const counts = document.createElement("div");
    counts.className = "px-counts";

    [
      `Lolos pemeriksaan awal: ${result.valid.length}`,
      `Perlu perbaikan: ${result.invalid.length}`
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
    ].slice(0, 100);

    displayRows.forEach(item => {
      const row = document.createElement("tr");

      const values = [
        item.line,
        item.status,
        item.data.agenda_id,
        item.data.member_id,
        item.data.nama_agenda,
        item.data.nama_anggota,
        item.data.status_presensi,
        item.reason
      ];

      values.forEach(value => {
        const td = document.createElement("td");
        td.textContent = String(value ?? "");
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
      "Pratinjau ini hanya memeriksa struktur, UUID, " +
      "dan duplikasi di dalam file. Pemeriksaan hak akses, " +
      "keberadaan agenda/anggota, serta duplikasi terhadap " +
      "database harus dilakukan backend sebelum penyimpanan. " +
      "Belum ada data yang dikirim ke Supabase.";

    area.appendChild(note);
  }

  /* =========================================================
     14. BACA FILE EXCEL
  ========================================================= */

  async function previewImport() {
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
              : String(cell.text || cell.value).trim();
        });

        const hasContent = Object.values(item)
          .some(value => String(value).trim() !== "");

        if (hasContent) rows.push(item);
      }

      if (!rows.length) {
        throw new Error(
          "Sheet Data Presensi belum memiliki baris data."
        );
      }

      const result = validateImportRows(rows);

      state.previewRows = result.valid.map(
        item => item.data
      );

      renderPreview(result);

      setMessage(
        `Validasi awal selesai. ${result.valid.length} baris lolos pemeriksaan awal dan ${result.invalid.length} baris perlu diperbaiki. Belum ada data yang diimpor.`,
        result.invalid.length ? "error" : "success"
      );

    } catch (error) {
      console.error(error);

      setMessage(
        error.message || "File Excel gagal dibaca.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* =========================================================
     15. EVENT HANDLER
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
    });

    $("#px-file")?.addEventListener("change", event => {
      const file = event.target.files?.[0];

      if (file) {
        setMessage(
          `File dipilih: ${file.name}. Tekan Validasi File untuk memeriksa isi workbook.`
        );
      }
    });
  }

  /* =========================================================
     16. INITIALIZATION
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

      setMessage(
        isAdmin()
          ? "Panel siap. Admin dapat menggunakan Import untuk validasi dan pratinjau."
          : "Panel ekspor siap. Data yang diunduh mengikuti kewenangan dan RLS Supabase."
      );

      log("Modul siap.", {
        version: VERSION,
        roles: state.roles
      });

    } catch (error) {
      console.error(error);

      setMessage(
        error.message ||
        "Panel belum dapat memeriksa identitas pengguna.",
        "error"
      );
    }
  }

  /* =========================================================
     17. API PUBLIK
  ========================================================= */

  window.TARBIYAH_PRESENSI_IMPORT_EXPORT =
    Object.freeze({
      version: VERSION,
      refresh: initialize,
      exportLatestData,
      downloadTemplate,
      previewImport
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


/* =========================================================
 * TARBIYAH — PRESENSI IMPORT / EXPORT
 * Version : 3.0.0
 * File    : js/presensi-import-export.js
 *
 * FITUR:
 * 1. Export presensi aktif.
 * 2. Export arsip presensi pertemuan.
 * 3. Export arsip presensi topik.
 * 4. Export inventaris pertemuan dan topik.
 * 5. Export master anggota sesuai hak akses.
 * 6. Template dan Import Excel presensi aktif.
 *
 * KEAMANAN:
 * - Tidak menggunakan service_role di browser.
 * - Tetap tunduk pada Supabase RLS.
 * - Import hanya Admin / Super Admin.
 * - Import melalui Edge Function.
 * - Tidak mengubah atau menghapus data historis.
 * ========================================================= */

(function () {
  "use strict";

  if (window.TARBIYAH_PRESENSI_EXCEL) return;

  /* =========================================================
   * 1. CONFIGURATION
   * ========================================================= */

  const CONFIG = Object.freeze({
    version: "3.0.0",
    excelJSUrl:
      "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js",

    importFunction: "member-attendance-excel-import",

    pageSize: 500,
    memberChunkSize: 200,
    importBatchSize: 500,

    maxFileSize: 10 * 1024 * 1024,
    maxImportRows: 5000,

    workbookName: "TARBIYAH_PRESENSI",
    dateFormat: "dd mmmm yyyy hh:mm",

    allowedAttendanceStatus: [
      "hadir",
      "izin",
      "sakit",
      "alpa"
    ]
  });

  /* =========================================================
   * 2. STATE
   * ========================================================= */

  const STATE = {
    initialized: false,
    busy: false,
    excelReady: false,

    user: null,
    roles: [],
    role: "anggota",
    memberId: null,

    members: [],
    agendas: [],

    previewRows: [],
    validationErrors: [],
    selectedFile: null
  };

  const DOM = {};

  /* =========================================================
   * 3. DATABASE TABLE
   * ========================================================= */

  const TABLE = Object.freeze({
    members: "members",
    profiles: "profiles",
    latestAttendance: "kajian_attendance",
    meetingAttendance: "historical_meeting_attendance",
    topicAttendance: "historical_topic_attendance",
    meetings: "historical_meetings",
    topics: "historical_topics",
    agendas: "kajian_agenda",
    mentorAssignments: "mentor_assignments"
  });

  /* =========================================================
   * 4. GENERAL HELPER
   * ========================================================= */

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const $$ = (selector, root = document) =>
    Array.from(root.querySelectorAll(selector));

  function log(...args) {
    console.info("[TARBIYAH PRESENSI EXCEL]", ...args);
  }

  function warn(...args) {
    console.warn("[TARBIYAH PRESENSI EXCEL]", ...args);
  }

  function getSupabase() {
    return window.tarbiyahSupabase || null;
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function normalizeRole(value) {
    if (typeof value === "string") {
      return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
    }

    if (value && typeof value === "object") {
      return normalizeRole(
        value.role ||
        value.role_name ||
        value.name ||
        value.slug ||
        ""
      );
    }

    return "";
  }

  function getEffectiveRole(roles) {
    const normalized = (roles || []).map(normalizeRole);

    if (
      normalized.includes("super_admin") ||
      normalized.includes("superadmin")
    ) return "super_admin";

    if (normalized.includes("admin")) return "admin";
    if (normalized.includes("mentor")) return "mentor";

    return "anggota";
  }

  function isAdmin() {
    return ["admin", "super_admin"].includes(STATE.role);
  }

  function showMessage(message, type = "info") {
    const target = DOM.message || $("#px-message");

    if (!target) {
      if (type === "error") console.error(message);
      else console.info(message);
      return;
    }

    target.textContent = message;
    target.dataset.type = type;
    target.className = `px-message px-message--${type}`;
    target.hidden = false;
  }

  function clearMessage() {
    if (!DOM.message) return;

    DOM.message.textContent = "";
    DOM.message.hidden = true;
  }

  function setBusy(value, message = "") {
    STATE.busy = Boolean(value);

    if (DOM.root) {
      DOM.root.dataset.busy = String(STATE.busy);
    }

    $$("button[data-px-action]", DOM.root || document)
      .forEach(button => {
        button.disabled = STATE.busy;
      });

    if (message) showMessage(message, "info");
  }

  function updateActionButtons() {
    const hasRows = STATE.previewRows.length > 0;
    const hasErrors = STATE.validationErrors.length > 0;

    const importButton = $('[data-px-action="import"]');

    if (importButton) {
      importButton.disabled =
        STATE.busy ||
        !isAdmin() ||
        !hasRows ||
        hasErrors;
    }

    const validateButton = $('[data-px-action="validate"]');

    if (validateButton) {
      validateButton.disabled =
        STATE.busy ||
        !STATE.selectedFile;
    }
  }

  function firstValue(...values) {
    for (const value of values) {
      if (
        value !== undefined &&
        value !== null &&
        value !== ""
      ) {
        return value;
      }
    }

    return "";
  }

  function formatDate(value) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return value;

    return date;
  }

  function mapById(rows) {
    return new Map(
      (rows || [])
        .filter(row => row && row.id)
        .map(row => [row.id, row])
    );
  }

  function memberName(member, profile) {
    return firstValue(
      member?.full_name,
      member?.name,
      member?.nama,
      profile?.full_name,
      profile?.name,
      profile?.display_name,
      member?.username,
      ""
    );
  }

  /* =========================================================
   * 5. EXCELJS LOADER
   * ========================================================= */

  async function loadExcelJS() {
    if (window.ExcelJS) {
      STATE.excelReady = true;
      return window.ExcelJS;
    }

    if (window.__TARBIYAH_EXCELJS_PROMISE) {
      await window.__TARBIYAH_EXCELJS_PROMISE;

      STATE.excelReady = Boolean(window.ExcelJS);

      return window.ExcelJS;
    }

    window.__TARBIYAH_EXCELJS_PROMISE = new Promise(
      (resolve, reject) => {
        const script = document.createElement("script");

        script.src = CONFIG.excelJSUrl;
        script.async = true;

        script.onload = () => {
          if (window.ExcelJS) {
            resolve(window.ExcelJS);
          } else {
            reject(new Error("ExcelJS gagal dimuat."));
          }
        };

        script.onerror = () => {
          reject(
            new Error("Tidak dapat memuat pustaka ExcelJS.")
          );
        };

        document.head.appendChild(script);
      }
    );

    await window.__TARBIYAH_EXCELJS_PROMISE;

    STATE.excelReady = Boolean(window.ExcelJS);

    return window.ExcelJS;
  }

  /* =========================================================
   * 6. SESSION & ROLE
   * ========================================================= */

  async function getCurrentSession() {
    const api = window.TARBIYAH_PRESENSI_API;

    if (api && typeof api.getCurrentUser === "function") {
      const user = await api.getCurrentUser();

      if (user) return user;
    }

    const supabase = getSupabase();

    if (!supabase) {
      throw new Error("Supabase belum tersedia.");
    }

    const { data, error } = await supabase.auth.getUser();

    if (error) throw error;

    if (!data?.user) {
      throw new Error(
        "Sesi pengguna tidak ditemukan. Silakan login kembali."
      );
    }

    return data.user;
  }

  async function getCurrentRoles() {
    const api = window.TARBIYAH_PRESENSI_API;

    if (api && typeof api.getCurrentRoles === "function") {
      const result = await api.getCurrentRoles();

      if (Array.isArray(result)) return result;
      if (result) return [result];
    }

    if (STATE.user && Array.isArray(STATE.user.roles)) {
      return STATE.user.roles;
    }

    return [];
  }

  async function loadIdentity() {
    STATE.user = await getCurrentSession();
    STATE.roles = await getCurrentRoles();
    STATE.role = getEffectiveRole(STATE.roles);

    const supabase = getSupabase();

    const { data, error } = await supabase
      .from(TABLE.members)
      .select("*")
      .eq("user_id", STATE.user.id)
      .limit(1);

    if (error) throw error;

    STATE.memberId = data?.[0]?.id || null;

    if (STATE.role === "anggota" && !STATE.memberId) {
      warn("Akun anggota belum terhubung dengan data members.");
    }

    log("Identitas siap:", STATE.role);
  }

  /* =========================================================
   * 7. DATABASE FETCH & ACCESS SCOPE
   * ========================================================= */

  async function fetchAllRows(tableName, configureQuery) {
    const supabase = getSupabase();
    const output = [];

    if (!supabase) {
      throw new Error("Koneksi Supabase tidak tersedia.");
    }

    for (
      let offset = 0;
      ;
      offset += CONFIG.pageSize
    ) {
      let query = supabase
        .from(tableName)
        .select("*")
        .range(offset, offset + CONFIG.pageSize - 1);

      if (typeof configureQuery === "function") {
        query = configureQuery(query);
      }

      const { data, error } = await query;

      if (error) {
        throw new Error(
          `Gagal mengambil data ${tableName}: ${error.message}`
        );
      }

      const rows = data || [];

      output.push(...rows);

      if (rows.length < CONFIG.pageSize) break;
    }

    return output;
  }

  async function fetchRowsByMemberIds(tableName, memberIds) {
    const ids = [
      ...new Set((memberIds || []).filter(Boolean))
    ];

    if (!ids.length) return [];

    const output = [];

    for (
      let start = 0;
      start < ids.length;
      start += CONFIG.memberChunkSize
    ) {
      const chunk = ids.slice(
        start,
        start + CONFIG.memberChunkSize
      );

      const rows = await fetchAllRows(
        tableName,
        query => query.in("member_id", chunk)
      );

      output.push(...rows);
    }

    return output;
  }

  async function resolveAccessibleMembers() {
    if (isAdmin()) {
      return fetchAllRows(TABLE.members);
    }

    if (STATE.role === "mentor") {
      const assignments = await fetchAllRows(
        TABLE.mentorAssignments,
        query => query
          .eq("mentor_user_id", STATE.user.id)
          .eq("is_active", true)
      );

      const memberIds = [
        ...new Set(
          assignments
            .map(row => row.member_id)
            .filter(Boolean)
        )
      ];

      if (!memberIds.length) return [];

      const members = [];

      for (
        let start = 0;
        start < memberIds.length;
        start += CONFIG.memberChunkSize
      ) {
        const chunk = memberIds.slice(
          start,
          start + CONFIG.memberChunkSize
        );

        const rows = await fetchAllRows(
          TABLE.members,
          query => query.in("id", chunk)
        );

        members.push(...rows);
      }

      return members;
    }

    if (!STATE.memberId) return [];

    return fetchAllRows(
      TABLE.members,
      query => query.eq("id", STATE.memberId)
    );
  }

  function getMemberIds() {
    return STATE.members
      .map(member => member.id)
      .filter(Boolean);
  }

  async function fetchScopedAttendance(tableName) {
    if (isAdmin()) {
      return fetchAllRows(tableName);
    }

    return fetchRowsByMemberIds(
      tableName,
      getMemberIds()
    );
  }

  async function fetchScopedLatestAttendance() {
    return fetchScopedAttendance(TABLE.latestAttendance);
  }

  async function fetchHistoricalMeetingAttendance() {
    return fetchScopedAttendance(TABLE.meetingAttendance);
  }

  async function fetchHistoricalTopicAttendance() {
    return fetchScopedAttendance(TABLE.topicAttendance);
  }

  async function fetchInventory() {
    const meetings = await fetchAllRows(TABLE.meetings);
    const topics = await fetchAllRows(TABLE.topics);

    let agendas = [];

    try {
      agendas = await fetchAllRows(
        TABLE.agendas,
        query => query.in(
          "status",
          ["published", "completed"]
        )
      );
    } catch (error) {
      warn(
        "Inventaris agenda terbaru tidak dapat dimuat:",
        error.message
      );
    }

    STATE.agendas = agendas;

    return { meetings, topics, agendas };
  }

  async function fetchProfiles() {
    const userIds = [
      ...new Set(
        STATE.members
          .map(member => member.user_id)
          .filter(Boolean)
      )
    ];

    if (!userIds.length) return [];

    const output = [];

    for (
      let start = 0;
      start < userIds.length;
      start += CONFIG.memberChunkSize
    ) {
      const chunk = userIds.slice(
        start,
        start + CONFIG.memberChunkSize
      );

      const rows = await fetchAllRows(
        TABLE.profiles,
        query => query.in("id", chunk)
      );

      output.push(...rows);
    }

    return output;
  }

  /* =========================================================
   * 8. EXPORT DATA MAPPING
   * ========================================================= */

  function createMemberRows(profiles) {
    const profileMap = mapById(profiles);

    return STATE.members.map(member => {
      const profile = profileMap.get(member.user_id) || {};

      return {
        id: member.id || "",
        user_id: member.user_id || "",
        member_number: firstValue(
          member.member_number,
          member.member_no,
          member.nomor_anggota
        ),
        name: memberName(member, profile),
        email: firstValue(profile.email, member.email),
        phone: firstValue(
          member.phone,
          member.phone_number,
          member.no_hp
        ),
        status: firstValue(
          member.status,
          member.member_status
        ),
        created_at: formatDate(member.created_at)
      };
    });
  }

  function createAttendanceRows(rows, members, profiles) {
    const memberMap = mapById(members);
    const profileMap = mapById(profiles);

    return rows.map(row => {
      const member = memberMap.get(row.member_id) || {};
      const profile = profileMap.get(member.user_id) || {};

      return {
        id: row.id || "",
        member_id: row.member_id || "",
        member_number: firstValue(
          member.member_number,
          member.member_no,
          member.nomor_anggota
        ),
        member_name: memberName(member, profile),
        agenda_id: row.agenda_id || "",
        meeting_id: row.meeting_id || "",
        topic_id: row.topic_id || "",
        attendance_status: firstValue(
          row.attendance_status,
          row.status
        ),
        attendance_note: firstValue(
          row.attendance_note,
          row.note
        ),
        attendance_method: firstValue(
          row.attendance_method,
          row.method
        ),
        attended_at: formatDate(row.attended_at),
        archive_state: row.archive_state || "",
        archive_reason: row.archive_reason || "",
        archive_changed_at: formatDate(row.archive_changed_at),
        archive_changed_by: row.archive_changed_by || "",
        recorded_by: firstValue(
          row.recorded_by,
          row.scanned_by
        ),
        created_at: formatDate(row.created_at),
        updated_at: formatDate(row.updated_at)
      };
    });
  }

  function createMeetingInventoryRows(meetings, agendas) {
    const historical = meetings.map(row => ({
      source_type: "Arsip pertemuan historis",
      id: row.id || "",
      meeting_number: row.meeting_number ?? "",
      meeting_date: row.meeting_date || "",
      title: row.title || "",
      location: row.location_name || "",
      description: row.description || "",
      status: row.archive_state || "",
      archive_reason: row.archive_reason || "",
      created_at: formatDate(row.created_at)
    }));

    const latest = agendas.map(row => ({
      source_type: "Agenda kajian terbaru",
      id: row.id || "",
      meeting_number: row.meeting_number ?? "",
      meeting_date: firstValue(
        row.meeting_date,
        row.agenda_date,
        row.date
      ),
      title: firstValue(
        row.title,
        row.agenda_title,
        row.name
      ),
      location: firstValue(
        row.location_name,
        row.location,
        row.place
      ),
      description: firstValue(
        row.description,
        row.notes
      ),
      status: row.status || "",
      archive_reason: "",
      created_at: formatDate(row.created_at)
    }));

    return [...historical, ...latest];
  }

  function createTopicInventoryRows(topics, meetings) {
    const meetingMap = mapById(meetings);

    return topics.map(topic => {
      const meeting = meetingMap.get(topic.meeting_id) || {};

      return {
        id: topic.id || "",
        meeting_id: topic.meeting_id || "",
        meeting_title: meeting.title || "",
        meeting_date: meeting.meeting_date || "",
        topic_number: topic.topic_number ?? "",
        title: topic.title || "",
        description: topic.description || "",
        sort_order: topic.sort_order ?? "",
        archive_state: topic.archive_state || "",
        archive_reason: topic.archive_reason || "",
        created_at: formatDate(topic.created_at)
      };
    });
  }

  function createDashboardRows(data) {
    return [
      { item: "Versi modul", value: CONFIG.version },
      { item: "Waktu ekspor", value: new Date() },
      { item: "Peran pengguna", value: STATE.role },
      {
        item: "Cakupan data",
        value: isAdmin()
          ? "Seluruh data yang diizinkan RLS"
          : STATE.role === "mentor"
            ? "Anggota binaan aktif"
            : "Data anggota sendiri"
      },
      { item: "Jumlah anggota", value: data.members.length },
      { item: "Presensi aktif", value: data.latest.length },
      {
        item: "Arsip presensi pertemuan",
        value: data.meetingAttendance.length
      },
      {
        item: "Arsip presensi topik",
        value: data.topicAttendance.length
      },
      {
        item: "Inventaris pertemuan historis",
        value: data.meetings.length
      },
      {
        item: "Agenda kajian terbaru",
        value: data.agendas.length
      },
      {
        item: "Inventaris topik",
        value: data.topics.length
      },
      {
        item: "Catatan",
        value: "Inventaris bukan catatan presensi dan tidak dihitung sebagai kehadiran."
      }
    ];
  }

  /* =========================================================
   * 9. EXPORT WORKBOOK
   * ========================================================= */

  function addWorksheet(workbook, name, columns, rows) {
    const sheet = workbook.addWorksheet(name);

    sheet.columns = columns.map(column => ({
      header: column.header,
      key: column.key,
      width: column.width || 20
    }));

    if (rows?.length) {
      sheet.addRows(rows);
    }

    sheet.views = [{ state: "frozen", ySplit: 1 }];

    sheet.autoFilter = {
      from: "A1",
      to: {
        row: 1,
        column: Math.max(columns.length, 1)
      }
    };

    sheet.getRow(1).font = {
      bold: true,
      color: { argb: "FFFFFFFF" }
    };

    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF047857" }
    };

    sheet.getRow(1).alignment = {
      vertical: "middle",
      wrapText: true
    };

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 1) {
        row.alignment = {
          vertical: "top",
          wrapText: true
        };
      }
    });

    return sheet;
  }

  async function exportWorkbook() {
    if (STATE.busy) return;

    setBusy(
      true,
      "Mengambil data presensi sesuai hak akses..."
    );

    try {
      const ExcelJS = await loadExcelJS();

      STATE.members = await resolveAccessibleMembers();

      const [
        latest,
        meetingAttendance,
        topicAttendance,
        inventory,
        profiles
      ] = await Promise.all([
        fetchScopedLatestAttendance(),
        fetchHistoricalMeetingAttendance(),
        fetchHistoricalTopicAttendance(),
        fetchInventory(),
        fetchProfiles()
      ]);

      const data = {
        members: STATE.members,
        latest,
        meetingAttendance,
        topicAttendance,
        meetings: inventory.meetings,
        topics: inventory.topics,
        agendas: inventory.agendas
      };

      const workbook = new ExcelJS.Workbook();

      workbook.creator = "TARBIYAH";
      workbook.created = new Date();
      workbook.modified = new Date();
      workbook.subject = "Ekspor data presensi TARBIYAH";
      workbook.title = "Laporan Presensi TARBIYAH";

      addWorksheet(
        workbook,
        "Dashboard",
        [
          { header: "Informasi", key: "item", width: 38 },
          { header: "Nilai", key: "value", width: 65 }
        ],
        createDashboardRows(data)
      );

      addWorksheet(
        workbook,
        "Master Anggota",
        [
          { header: "ID Anggota", key: "id", width: 38 },
          { header: "User ID", key: "user_id", width: 38 },
          { header: "Nomor Anggota", key: "member_number", width: 20 },
          { header: "Nama Anggota", key: "name", width: 32 },
          { header: "Email", key: "email", width: 32 },
          { header: "Nomor Telepon", key: "phone", width: 20 },
          { header: "Status", key: "status", width: 18 },
          { header: "Dibuat", key: "created_at", width: 24 }
        ],
        createMemberRows(profiles)
      );

      const attendanceColumns = [
        { header: "ID Presensi", key: "id", width: 38 },
        { header: "ID Anggota", key: "member_id", width: 38 },
        { header: "Nomor Anggota", key: "member_number", width: 20 },
        { header: "Nama Anggota", key: "member_name", width: 30 },
        { header: "Agenda ID", key: "agenda_id", width: 38 },
        { header: "Meeting ID", key: "meeting_id", width: 38 },
        { header: "Topic ID", key: "topic_id", width: 38 },
        { header: "Status Kehadiran", key: "attendance_status", width: 22 },
        { header: "Catatan", key: "attendance_note", width: 35 },
        { header: "Metode", key: "attendance_method", width: 18 },
        { header: "Waktu Kehadiran", key: "attended_at", width: 25 },
        { header: "Status Arsip", key: "archive_state", width: 18 },
        { header: "Alasan Arsip", key: "archive_reason", width: 32 },
        { header: "Arsip Diubah Pada", key: "archive_changed_at", width: 25 },
        { header: "Arsip Diubah Oleh", key: "archive_changed_by", width: 38 },
        { header: "Dicatat Oleh", key: "recorded_by", width: 38 },
        { header: "Dibuat Pada", key: "created_at", width: 25 },
        { header: "Diperbarui Pada", key: "updated_at", width: 25 }
      ];

      addWorksheet(
        workbook,
        "Data Presensi",
        attendanceColumns,
        createAttendanceRows(
          latest,
          STATE.members,
          profiles
        )
      );

      addWorksheet(
        workbook,
        "Arsip Presensi Pertemuan",
        attendanceColumns,
        createAttendanceRows(
          meetingAttendance,
          STATE.members,
          profiles
        )
      );

      addWorksheet(
        workbook,
        "Arsip Presensi Topik",
        attendanceColumns,
        createAttendanceRows(
          topicAttendance,
          STATE.members,
          profiles
        )
      );

      addWorksheet(
        workbook,
        "Inventaris Pertemuan",
        [
          { header: "Jenis Sumber", key: "source_type", width: 30 },
          { header: "ID", key: "id", width: 38 },
          { header: "Nomor Pertemuan", key: "meeting_number", width: 20 },
          { header: "Tanggal", key: "meeting_date", width: 20 },
          { header: "Judul", key: "title", width: 35 },
          { header: "Lokasi", key: "location", width: 30 },
          { header: "Deskripsi", key: "description", width: 45 },
          { header: "Status", key: "status", width: 18 },
          { header: "Alasan Arsip", key: "archive_reason", width: 35 },
          { header: "Dibuat Pada", key: "created_at", width: 25 }
        ],
        createMeetingInventoryRows(
          inventory.meetings,
          inventory.agendas
        )
      );

      addWorksheet(
        workbook,
        "Inventaris Topik",
        [
          { header: "ID Topik", key: "id", width: 38 },
          { header: "Meeting ID", key: "meeting_id", width: 38 },
          { header: "Judul Pertemuan", key: "meeting_title", width: 35 },
          { header: "Tanggal Pertemuan", key: "meeting_date", width: 20 },
          { header: "Nomor Topik", key: "topic_number", width: 16 },
          { header: "Judul Topik", key: "title", width: 35 },
          { header: "Deskripsi", key: "description", width: 45 },
          { header: "Urutan", key: "sort_order", width: 12 },
          { header: "Status Arsip", key: "archive_state", width: 18 },
          { header: "Alasan Arsip", key: "archive_reason", width: 35 },
          { header: "Dibuat Pada", key: "created_at", width: 25 }
        ],
        createTopicInventoryRows(
          inventory.topics,
          inventory.meetings
        )
      );

      addWorksheet(
        workbook,
        "Petunjuk",
        [
          { header: "Bagian", key: "section", width: 30 },
          { header: "Keterangan", key: "description", width: 100 }
        ],
        [
          {
            section: "Data Presensi",
            description: "Data presensi aktif. Sheet ini merupakan hasil ekspor dan bukan otomatis menjadi format Import."
          },
          {
            section: "Arsip Presensi Pertemuan",
            description: "Riwayat presensi pertemuan dari tabel historical_meeting_attendance."
          },
          {
            section: "Arsip Presensi Topik",
            description: "Riwayat presensi topik dari tabel historical_topic_attendance."
          },
          {
            section: "Inventaris Pertemuan",
            description: "Daftar pertemuan historis dan agenda kajian terbaru. Inventaris bukan bukti kehadiran."
          },
          {
            section: "Inventaris Topik",
            description: "Daftar topik yang terhubung dengan pertemuan historis. Bukan catatan kehadiran."
          },
          {
            section: "Import",
            description: "Import hanya untuk presensi aktif melalui Edge Function dan hanya untuk Admin/Super Admin."
          },
          {
            section: "Keamanan",
            description: "Ekspor mengikuti data yang dapat dibaca oleh akun melalui Supabase RLS."
          },
          {
            section: "Waktu Kehadiran",
            description: "Kolom attended_at dipertahankan dari sumber dan tidak diganti dengan created_at."
          }
        ]
      );

      const buffer = await workbook.xlsx.writeBuffer();

      const blob = new Blob(
        [buffer],
        {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);

      link.href = url;
      link.download =
        `${CONFIG.workbookName}_${date}.xlsx`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      URL.revokeObjectURL(url);

      showMessage(
        "Ekspor berhasil. Data aktif, arsip historis, dan inventaris telah dipisahkan.",
        "success"
      );

      log("Ekspor selesai.", {
        members: data.members.length,
        latest: data.latest.length,
        meetingArchive: data.meetingAttendance.length,
        topicArchive: data.topicAttendance.length,
        meetings: data.meetings.length,
        topics: data.topics.length,
        agendas: data.agendas.length
      });

    } catch (error) {
      console.error(error);

      showMessage(
        error.message ||
        "Ekspor gagal. Periksa koneksi dan hak akses.",
        "error"
      );

    } finally {
      setBusy(false);
      updateActionButtons();
    }
  }

  
  /* =========================================================
   * 10. IMPORT TEMPLATE
   * ========================================================= */

  function addImportTemplateSheet(workbook) {
    const sheet = workbook.addWorksheet("Data Presensi");

    sheet.columns = [
      { header: "agenda_id", key: "agenda_id", width: 38 },
      { header: "member_number", key: "member_number", width: 22 },
      { header: "full_name", key: "full_name", width: 32 },
      { header: "status", key: "status", width: 18 },
      { header: "reason", key: "reason", width: 35 },
      { header: "attended_at", key: "attended_at", width: 28 }
    ];

    sheet.addRow({
      agenda_id: "",
      member_number: "",
      full_name: "",
      status: "hadir",
      reason: "",
      attended_at: ""
    });

    sheet.views = [{ state: "frozen", ySplit: 1 }];

    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).alignment = {
      vertical: "middle",
      wrapText: true
    };

    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF047857" }
    };

    return sheet;
  }

  async function downloadTemplate() {
    if (STATE.busy) return;

    setBusy(true, "Menyiapkan template Excel...");

    try {
      const ExcelJS = await loadExcelJS();
      const workbook = new ExcelJS.Workbook();

      workbook.creator = "TARBIYAH";
      workbook.created = new Date();
      workbook.title = "Template Import Presensi TARBIYAH";

      addImportTemplateSheet(workbook);

      const guide = workbook.addWorksheet("Petunjuk");

      guide.addRows([
        ["PETUNJUK IMPORT PRESENSI TARBIYAH"],
        ["Isi data hanya pada sheet Data Presensi."],
        ["agenda_id wajib diisi dengan ID agenda yang valid."],
        ["member_number wajib diisi sesuai nomor anggota di TARBIYAH."],
        ["full_name wajib diisi sesuai nama anggota."],
        ["status hanya menerima: hadir, izin, sakit, atau alpa."],
        ["reason wajib diisi untuk status izin dan sakit."],
        ["reason boleh dikosongkan untuk status hadir dan alpa."],
        ["attended_at wajib diisi untuk status hadir."],
        ["Untuk status izin, sakit, dan alpa, waktu kehadiran ditentukan server berdasarkan agenda."],
        ["Gunakan format tanggal Excel atau tanggal-waktu yang dapat dibaca sistem."],
        ["Jangan mengubah nama kolom."],
        ["Satu file dapat berisi beberapa agenda, tetapi setiap baris harus memiliki agenda_id."],
        ["Import hanya untuk Admin dan Super Admin."],
        ["Data historis tidak boleh dimasukkan melalui fitur ini."],
        ["Data yang sudah tercatat tidak akan ditimpa oleh proses import."]
      ]);

      guide.getColumn(1).width = 115;
      guide.getColumn(1).alignment = {
        vertical: "top",
        wrapText: true
      };
      guide.getRow(1).font = { bold: true, size: 14 };

      const buffer = await workbook.xlsx.writeBuffer();

      const blob = new Blob(
        [buffer],
        {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = "TEMPLATE_IMPORT_PRESENSI_TARBIYAH.xlsx";

      document.body.appendChild(link);
      link.click();
      link.remove();

      URL.revokeObjectURL(url);

      showMessage("Template berhasil dibuat.", "success");

    } catch (error) {
      console.error(error);

      showMessage(
        error.message || "Gagal membuat template.",
        "error"
      );

    } finally {
      setBusy(false);
      updateActionButtons();
    }
  }

  /* =========================================================
   * 11. IMPORT NORMALIZATION & VALIDATION
   * ========================================================= */  

function normalizeExcelDate(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const WIB_OFFSET = 7 * 60 * 60 * 1000;

  function createWIBDate(
    year, month, day,
    hour = 0, minute = 0,
    second = 0, millisecond = 0
  ) {
    const timestamp = Date.UTC(
      year, month - 1, day,
      hour, minute, second, millisecond
    );

    const check = new Date(timestamp);

    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day ||
      check.getUTCHours() !== hour ||
      check.getUTCMinutes() !== minute ||
      check.getUTCSeconds() !== second ||
      check.getUTCMilliseconds() !== millisecond
    ) {
      return null;
    }

    return new Date(timestamp - WIB_OFFSET);
  }

  // -----------------------------------------------------
  // 1. EXCELJS DATE OBJECT
  // Pertahankan instant UTC asli.
  // Jangan kurangi offset WIB kembali.
  // -----------------------------------------------------

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return null;
    }

    return value.toISOString();
  }

  // -----------------------------------------------------
  // 2. EXCELJS FORMULA RESULT
  // -----------------------------------------------------

  if (
    typeof value === "object" &&
    value.result !== undefined
  ) {
    return normalizeExcelDate(value.result);
  }

  // -----------------------------------------------------
  // 3. EXCELJS RICH TEXT
  // -----------------------------------------------------

  if (
    typeof value === "object" &&
    value.text !== undefined
  ) {
    return normalizeExcelDate(value.text);
  }

  // -----------------------------------------------------
  // 4. EXCEL SERIAL DATE (SISTEM 1900)
  // Angka serial diperlakukan sebagai waktu kalender WIB.
  // -----------------------------------------------------

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }

    const timestamp =
      Date.UTC(1899, 11, 30) +
      Math.round(value * 86400000);

    if (!Number.isFinite(timestamp)) {
      return null;
    }

    return new Date(
      timestamp - WIB_OFFSET
    ).toISOString();
  }

  const textValue = String(value).trim();

  if (!textValue) return null;

  // -----------------------------------------------------
  // 5. ISO DENGAN TIMEZONE EKSPLISIT
  // Contoh: Z, +07:00, -05:00
  // -----------------------------------------------------

  const hasTimezone =
    /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i
      .test(textValue);

  if (hasTimezone) {
    const timestamp = Date.parse(textValue);

    return Number.isNaN(timestamp)
      ? null
      : new Date(timestamp).toISOString();
  }

  // -----------------------------------------------------
  // 6. ISO TANPA TIMEZONE
  // Ditafsirkan sebagai waktu WIB.
  // -----------------------------------------------------

  const isoMatch = textValue.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/
  );

  if (isoMatch) {
    return createWIBDate(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3]),
      Number(isoMatch[4] || 0),
      Number(isoMatch[5] || 0),
      Number(isoMatch[6] || 0),
      Number((isoMatch[7] || "").padEnd(3, "0") || 0)
    )?.toISOString() ?? null;
  }

  // -----------------------------------------------------
  // 7. FORMAT INDONESIA
  // DD/MM/YYYY atau DD-MM-YYYY
  // -----------------------------------------------------

  const localMatch = textValue.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/
  );

  if (localMatch) {
    return createWIBDate(
      Number(localMatch[3]),
      Number(localMatch[2]),
      Number(localMatch[1]),
      Number(localMatch[4] || 0),
      Number(localMatch[5] || 0),
      Number(localMatch[6] || 0),
      Number((localMatch[7] || "").padEnd(3, "0") || 0)
    )?.toISOString() ?? null;
  }

  return null;
}

  
  function normalizeImportRow(row, index) {
    const get = key => {
      if (Object.prototype.hasOwnProperty.call(row, key)) {
        return row[key];
      }

      const upper = key.toUpperCase();

      if (Object.prototype.hasOwnProperty.call(row, upper)) {
        return row[upper];
      }

      return "";
    };

    return {
      rowNumber: index + 2,

      agenda_id: String(
        get("agenda_id") ?? ""
      ).trim(),

      member_number: String(
        get("member_number") ?? ""
      ).trim(),

      full_name: String(
        get("full_name") ?? ""
      ).trim(),

      status: String(
        get("status") ?? ""
      ).trim().toLowerCase(),

      reason: String(
        get("reason") ?? ""
      ).trim(),

      attended_at: normalizeExcelDate(
        get("attended_at")
      )
    };
  }

  function isValidUUID(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(String(value || ""));
  }


  function validateImportRows(rows) {
    const errors = [];
    const valid = [];

    if (!Array.isArray(rows) || !rows.length) {
      errors.push(
        "Tidak ditemukan baris data pada sheet Data Presensi."
      );

      return { valid, errors };
    }

    if (rows.length > CONFIG.maxImportRows) {
      errors.push(
        `Jumlah baris melebihi batas ${CONFIG.maxImportRows}.`
      );

      return { valid, errors };
    }

    const seen = new Set();

    rows.forEach((row, index) => {
      const item = normalizeImportRow(row, index);
      const rowErrors = [];

      if (!item.agenda_id) {
        rowErrors.push("agenda_id kosong");
      } else if (!isValidUUID(item.agenda_id)) {
        rowErrors.push("agenda_id bukan UUID yang valid");
      }

      if (!item.member_number) {
        rowErrors.push("member_number kosong");
      }

      if (!item.full_name) {
        rowErrors.push("full_name kosong");
      }

      if (!item.status) {
        rowErrors.push("status kosong");
      } else if (
        !CONFIG.allowedAttendanceStatus.includes(item.status)
      ) {
        rowErrors.push(
          "status harus hadir, izin, sakit, atau alpa"
        );
      }

      if (
        ["izin", "sakit"].includes(item.status) &&
        !item.reason
      ) {
        rowErrors.push(
          `reason wajib diisi untuk status ${item.status}`
        );
      }

      if (
        item.status === "hadir" &&
        !item.attended_at
      ) {
        rowErrors.push(
          "attended_at wajib diisi untuk status hadir"
        );
      }

      if (
        item.status !== "hadir" &&
        item.attended_at
      ) {
        rowErrors.push(
          "attended_at hanya diisi untuk status hadir"
        );
      }

      const duplicateKey =
        `${item.agenda_id}:${item.member_number.toLowerCase()}`;

      if (seen.has(duplicateKey)) {
        rowErrors.push(
          "kombinasi agenda dan nomor anggota duplikat dalam file"
        );
      }

      seen.add(duplicateKey);

      if (!rowErrors.length) {
        valid.push(item);
      } else {
        errors.push(
          `Baris ${item.rowNumber}: ${rowErrors.join(", ")}.`
        );
      }
    });

    return { valid, errors };
  }

  /* =========================================================
   * 12. READ EXCEL FILE
   * ========================================================= */

  async function readImportFile(file) {
    if (!file) {
      throw new Error("Pilih file Excel terlebih dahulu.");
    }

    if (!/\.xlsx$/i.test(file.name)) {
      throw new Error("Format file harus .xlsx.");
    }

    if (file.size > CONFIG.maxFileSize) {
      throw new Error("Ukuran file melebihi batas 10 MB.");
    }

    const ExcelJS = await loadExcelJS();
    const workbook = new ExcelJS.Workbook();

    await workbook.xlsx.load(
      await file.arrayBuffer()
    );

    const sheet = workbook.getWorksheet("Data Presensi");

    if (!sheet) {
      throw new Error(
        'Sheet "Data Presensi" tidak ditemukan.'
      );
    }

    const headers = [];

    sheet.getRow(1).eachCell(
      (cell, columnNumber) => {
        headers[columnNumber] = String(
          cell.value ?? ""
        ).trim().toLowerCase();
      }
    );

    const required = [
      "agenda_id",
      "member_number",
      "full_name",
      "status",
      "reason",
      "attended_at"
    ];

    const missing = required.filter(
      name => !headers.includes(name)
    );

    if (missing.length) {
      throw new Error(
        `Kolom wajib tidak ditemukan: ${missing.join(", ")}. Unduh template terbaru untuk memastikan format kolom.`
      );
    }

    const rows = [];

    for (
      let rowNumber = 2;
      rowNumber <= sheet.rowCount;
      rowNumber++
    ) {
      const row = sheet.getRow(rowNumber);
      const item = {};

      headers.forEach((header, columnNumber) => {
        if (!header) return;

        const cell = row.getCell(columnNumber);
        let value = cell.value;

        if (
          value &&
          typeof value === "object" &&
          !(value instanceof Date)
        ) {
          if (value.text !== undefined) {
            value = value.text;
          } else if (value.result !== undefined) {
            value = value.result;
          }
        }

        item[header] = value ?? "";
      });

      const hasValue = Object.values(item).some(value =>
        String(value ?? "").trim() !== ""
      );

      if (hasValue) {
        rows.push(item);
      }
    }

    return rows;
  }

  /* =========================================================
   * 13. IMPORT PREVIEW
   * ========================================================= */

  function renderPreview() {
    const target =
      DOM.preview || $("#px-preview-area");

    if (!target) return;

    const rows = STATE.previewRows;
    const errors = STATE.validationErrors;

    let html = `
      <div class="px-preview-summary">
        <strong>${rows.length}</strong> baris lolos validasi awal
        <span>•</span>
        <strong>${errors.length}</strong> kesalahan
      </div>
    `;

    if (errors.length) {
      html += `
        <div class="px-preview-errors">
          <strong>Perlu diperbaiki:</strong>
          <ul>
            ${errors.map(error =>
              `<li>${escapeHTML(error)}</li>`
            ).join("")}
          </ul>
        </div>
      `;
    }

    if (rows.length) {
      html += `
        <div class="px-preview-table-wrap">
          <table class="px-preview-table">
            <thead>
              <tr>
                <th>Baris</th>
                <th>Agenda ID</th>
                <th>Nomor Anggota</th>
                <th>Nama Anggota</th>
                <th>Status</th>
                <th>Alasan</th>
              </tr>
            </thead>
            <tbody>
              ${rows.slice(0, 100).map(row => `
                <tr>
                  <td>${row.rowNumber}</td>
                  <td>${escapeHTML(row.agenda_id)}</td>
                  <td>${escapeHTML(row.member_number)}</td>
                  <td>${escapeHTML(row.full_name)}</td>
                  <td>${escapeHTML(row.status)}</td>
                  <td>${escapeHTML(row.reason)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>

          ${rows.length > 100
            ? `<p>Pratinjau menampilkan 100 dari ${rows.length} baris.</p>`
            : ""}
        </div>
      `;
    }

    target.innerHTML = html;
    target.hidden = false;

    updateActionButtons();
  }

  async function validateSelectedFile() {
    if (STATE.busy) return;

    const fileInput = DOM.file || $("#px-file");
    const file = fileInput?.files?.[0];

    if (!file) {
      showMessage(
        "Silakan pilih file Excel terlebih dahulu.",
        "warning"
      );

      return;
    }

    setBusy(true, "Membaca dan memvalidasi file...");

    STATE.selectedFile = file;
    STATE.previewRows = [];
    STATE.validationErrors = [];

    try {
      const rawRows = await readImportFile(file);
      const result = validateImportRows(rawRows);
// -----------------------------------------------------
// AUDIT RAW EXCEL DATE — SEBELUM NORMALISASI
// -----------------------------------------------------

const auditRawExcelDate = rawRows.map((row, index) => {
  const value = row.attended_at;

  return {
    rowNumber: index + 2,

    member_number: row.member_number,

    rawValue:
      value instanceof Date
        ? value.toISOString()
        : value,

    valueType:
      value instanceof Date
        ? "Date"
        : typeof value,

    isDate:
      value instanceof Date,

    timestamp:
      value instanceof Date
        ? value.getTime()
        : null,

    utcComponents:
      value instanceof Date
        ? {
            year: value.getUTCFullYear(),
            month: value.getUTCMonth() + 1,
            day: value.getUTCDate(),
            hour: value.getUTCHours(),
            minute: value.getUTCMinutes(),
            second: value.getUTCSeconds()
          }
        : null
  };
});

console.log(
  "[AUDIT RAW EXCEL DATE]",
  JSON.stringify(auditRawExcelDate, null, 2)
);
      
      // AUDIT WAKTU IMPORT — OUTPUT LENGKAP
const auditAttendanceTime = result.valid.map(row => ({
  rowNumber: row.rowNumber,
  agenda_id: row.agenda_id,
  member_number: row.member_number,
  attended_at: row.attended_at,
  waktuWIB: row.attended_at
    ? new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta",
        dateStyle: "long",
        timeStyle: "medium",
        hour12: false
      }).format(new Date(row.attended_at))
    : null
}));

console.log(
  "[AUDIT ATTENDED_AT FULL]",
  JSON.stringify(auditAttendanceTime, null, 2)
);

      STATE.previewRows = result.valid;
      STATE.validationErrors = result.errors;

      renderPreview();

      if (result.errors.length) {
        showMessage(
          `Validasi selesai dengan ${result.errors.length} kesalahan. Perbaiki file sebelum Import.`,
          "warning"
        );
      } else {
        showMessage(
          `${result.valid.length} baris lolos validasi awal. Pemeriksaan server tetap dilakukan saat Import.`,
          "success"
        );
      }

    } catch (error) {
      console.error(error);

      STATE.previewRows = [];
      STATE.validationErrors = [error.message];

      renderPreview();

      showMessage(error.message, "error");

    } finally {
      setBusy(false);
      updateActionButtons();
    }
  }

  /* =========================================================
   * 14. DATABASE PRE-CHECK
   * ========================================================= */

  async function verifyImportRowsAgainstDatabase(rows) {
    const supabase = getSupabase();

    if (!supabase) {
      throw new Error("Koneksi Supabase tidak tersedia.");
    }

    const agendaIds = [
      ...new Set(rows.map(row => row.agenda_id))
    ];

    const agendas = [];

    for (
      let start = 0;
      start < agendaIds.length;
      start += CONFIG.memberChunkSize
    ) {
      const chunk = agendaIds.slice(
        start,
        start + CONFIG.memberChunkSize
      );

      const { data, error } = await supabase
        .from(TABLE.agendas)
        .select("id,status")
        .in("id", chunk);

      if (error) throw error;

      agendas.push(...(data || []));
    }

    const agendaMap = mapById(agendas);

    const allowedAgendaStatuses = [
      "published",
      "completed"
    ];

    const missingAgendas = agendaIds.filter(id => {
      const agenda = agendaMap.get(id);

      return (
        !agenda ||
        !allowedAgendaStatuses.includes(
          String(agenda.status || "").toLowerCase()
        )
      );
    });

    if (missingAgendas.length) {
      throw new Error(
        "Terdapat Agenda ID yang tidak ditemukan atau statusnya bukan published/completed."
      );
    }

    const accessibleMembers =
      await resolveAccessibleMembers();

    const memberMap = new Map();

    accessibleMembers.forEach(member => {
      const number = firstValue(
        member.member_number,
        member.member_no,
        member.nomor_anggota
      );

      if (number !== "") {
        memberMap.set(
          String(number).trim().toLowerCase(),
          member
        );
      }
    });

    const missingMembers = [];

    rows.forEach(row => {
      const key = row.member_number.toLowerCase();

      if (!memberMap.has(key)) {
        missingMembers.push(row.member_number);
      }
    });

    if (missingMembers.length) {
      const uniqueMissing = [
        ...new Set(missingMembers)
      ];

      throw new Error(
        `Nomor anggota berikut tidak ditemukan dalam cakupan akses akun: ${uniqueMissing.slice(0, 20).join(", ")}${uniqueMissing.length > 20 ? " dan lainnya" : ""}.`
      );
    }

    return true;
  }

  /* =========================================================
   * 15. EDGE FUNCTION INVOCATION
   * ========================================================= */

  async function invokeImportFunction(agendaId, rows) {
    const supabase = getSupabase();

    if (!supabase) {
      throw new Error("Koneksi Supabase tidak tersedia.");
    }

    const { data, error } = await supabase.functions.invoke(
      CONFIG.importFunction,
      {
        body: {
          agenda_id: agendaId,
          rows
        }
      }
    );

    if (error) {
      throw new Error(
        error.message ||
        "Edge Function Import gagal dijalankan."
      );
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error(
        "Server mengembalikan respons Import yang tidak valid."
      );
    }

    if (data.success === false || data.error) {
      throw new Error(
        data.message ||
        data.error ||
        "Server menolak proses Import."
      );
    }

    return data;
  }

  /* =========================================================
   * 16. IMPORT RESPONSE SUMMARY
   * ========================================================= */

  function readServerCount(result, keys) {
    for (const key of keys) {
      const value = result?.[key];

      if (
        value !== undefined &&
        value !== null &&
        Number.isFinite(Number(value))
      ) {
        return Number(value);
      }
    }

    return null;
  }

  function summarizeImportResponse(result, sentCount) {
    const successCount = readServerCount(
      result,
      ["success_count", "inserted_count", "inserted"]
    );

    const duplicateCount = readServerCount(
      result,
      ["duplicate_count", "duplicates"]
    );

    const failedCount = readServerCount(
      result,
      ["failed_count", "failure_count", "failed"]
    );

    const hasServerCounts =
      successCount !== null ||
      duplicateCount !== null ||
      failedCount !== null;

    if (!hasServerCounts) {
      return {
        confirmed: false,
        sent: sentCount,
        success: 0,
        duplicate: 0,
        failed: 0,
        message:
          "Server menerima permintaan, tetapi tidak memberikan jumlah hasil yang dapat diverifikasi."
      };
    }

    const success = successCount ?? 0;
    const duplicate = duplicateCount ?? 0;
    const failed = failedCount ?? 0;

    return {
      confirmed:
        success + duplicate + failed === sentCount,
      sent: sentCount,
      success,
      duplicate,
      failed,
      message: ""
    };
  }

  /* =========================================================
   * 16A. CUSTOM IMPORT CONFIRMATION MODAL
   * ========================================================= */

  function showImportConfirmModal() {
    return new Promise(resolve => {
      const previousFocus = document.activeElement;

      const overlay = document.createElement("div");
      overlay.className = "px-confirm-overlay";

      overlay.innerHTML = `
        <section
          class="px-confirm-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="px-confirm-title"
          aria-describedby="px-confirm-description"
        >
          <div class="px-confirm-icon" aria-hidden="true">
            <span>📥</span>
          </div>

          <div class="px-confirm-content">
            <h3 id="px-confirm-title">
              Konfirmasi Import Presensi
            </h3>

            <p id="px-confirm-description">
              Anda akan mengimpor
              <strong>${STATE.previewRows.length}</strong>
              baris presensi aktif.
            </p>

            <div class="px-confirm-notice">
              <div>
                <span>✓</span>
                Data arsip historis tidak akan diubah.
              </div>

              <div>
                <span>✓</span>
                Data presensi yang sudah tercatat tidak akan ditimpa.
              </div>
            </div>
          </div>

          <div class="px-confirm-actions">
            <button
              type="button"
              class="px-confirm-btn px-confirm-cancel"
              data-confirm-cancel
            >
              Batal
            </button>

            <button
              type="button"
              class="px-confirm-btn px-confirm-submit"
              data-confirm-submit
            >
              Ya, Lanjutkan
            </button>
          </div>
        </section>
      `;

      document.body.appendChild(overlay);

      const cancelButton = overlay.querySelector(
        "[data-confirm-cancel]"
      );

      const submitButton = overlay.querySelector(
        "[data-confirm-submit]"
      );

      let settled = false;

      function closeModal(confirmed) {
        if (settled) return;

        settled = true;

        document.removeEventListener(
          "keydown",
          handleKeydown
        );

        overlay.remove();

        if (previousFocus?.focus) {
          previousFocus.focus();
        }

        resolve(confirmed);
      }

      function handleKeydown(event) {
        if (event.key === "Escape") {
          event.preventDefault();
          closeModal(false);
        }

        if (event.key === "Tab") {
          event.preventDefault();

          if (document.activeElement === submitButton) {
            cancelButton.focus();
          } else {
            submitButton.focus();
          }
        }
      }

      cancelButton.addEventListener("click", () => {
        closeModal(false);
      });

      submitButton.addEventListener("click", () => {
        closeModal(true);
      });

      overlay.addEventListener("click", event => {
        if (event.target === overlay) {
          closeModal(false);
        }
      });

      document.addEventListener(
        "keydown",
        handleKeydown
      );

      submitButton.focus();
    });
  }

/* =========================================================
 * 17. IMPORT EXECUTION
 * ========================================================= */

  async function importValidatedRows() {
    if (STATE.busy) return;

    if (!isAdmin()) {
      showMessage(
        "Import hanya dapat dilakukan oleh Admin dan Super Admin.",
        "error"
      );
      return;
    }

    if (
      !STATE.previewRows.length ||
      STATE.validationErrors.length
    ) {
      showMessage(
        "Data belum valid. Silakan lakukan validasi terlebih dahulu.",
        "warning"
      );
      return;
    }

    const confirmed = await showImportConfirmModal();

    if (!confirmed) {
      return;
    }

    setBusy(
      true,
      "Memeriksa agenda dan nomor anggota..."
    );

    let totalSent = 0;
    let totalSuccess = 0;
    let totalDuplicate = 0;
    let totalFailed = 0;
    let responseUnverified = false;

    const reports = [];

    try {
      await verifyImportRowsAgainstDatabase(
        STATE.previewRows
      );

      const grouped = new Map();

      STATE.previewRows.forEach(item => {
        if (!grouped.has(item.agenda_id)) {
          grouped.set(item.agenda_id, []);
        }

        grouped.get(item.agenda_id).push({
          member_number: item.member_number,
          full_name: item.full_name,
          status: item.status,
          reason: item.reason,
          attended_at: item.attended_at
        });
      });

      for (const [agendaId, agendaRows] of grouped.entries()) {
        for (
          let start = 0;
          start < agendaRows.length;
          start += CONFIG.importBatchSize
        ) {
          const batch = agendaRows.slice(
            start,
            start + CONFIG.importBatchSize
          );

          const result = await invokeImportFunction(
            agendaId,
            batch
          );

          const summary = summarizeImportResponse(
            result,
            batch.length
          );

          totalSent += batch.length;
          totalSuccess += summary.success;
          totalDuplicate += summary.duplicate;
          totalFailed += summary.failed;

          if (!summary.confirmed) {
            responseUnverified = true;
          }

          const report = {
            agenda_id: agendaId,
            sent: batch.length,
            summary,
            response: result
          };

          reports.push(report);

          // Tampilkan respons asli server sebelum pemeriksaan
          // kegagalan agar detail tidak hilang akibat throw.
          console.group(
            "[TARBIYAH PRESENSI EXCEL] HASIL IMPORT SERVER"
          );

          console.info("Agenda ID:", agendaId);
          console.info("Jumlah baris dikirim:", batch.length);
          console.info("Ringkasan hasil:", summary);
          console.info("Respons lengkap server:", result);

          if (Array.isArray(result.results)) {
            console.table(result.results);
          }

          console.groupEnd();

          log("Laporan batch Import:", report);

          if (
            result.success === false ||
            summary.failed > 0
          ) {
            const detail = Array.isArray(result.results)
              ? result.results
                  .map((item, index) => {
                    const status = item.status ||
                      item.result ||
                      item.error ||
                      "Tidak ada keterangan";

                    return `Hasil ${index + 1}: ${String(status)}`;
                  })
                  .join(" | ")
              : "Server tidak memberikan rincian results.";

            throw new Error(
              `Import agenda ${agendaId} tidak sepenuhnya berhasil. ` +
              `Berhasil: ${summary.success}, ` +
              `duplikat: ${summary.duplicate}, ` +
              `gagal: ${summary.failed}. ` +
              `Detail: ${detail}`
            );
          }
        }
      }

      const allConfirmed =
        !responseUnverified &&
        totalSuccess + totalDuplicate + totalFailed === totalSent;

      log("RINGKASAN AKHIR IMPORT:", {
        totalSent,
        totalSuccess,
        totalDuplicate,
        totalFailed,
        responseUnverified,
        reports
      });

      if (allConfirmed) {
        STATE.previewRows = [];
        STATE.validationErrors = [];
        STATE.selectedFile = null;

        if (DOM.file) DOM.file.value = "";

        if (DOM.preview) {
          DOM.preview.innerHTML = "";
          DOM.preview.hidden = true;
        }

        showMessage(
          `Import selesai. Berhasil ditambahkan: ${totalSuccess}; ` +
          `duplikat/tidak ditimpa: ${totalDuplicate}; ` +
          `gagal: ${totalFailed}. Total dikirim: ${totalSent}.`,
          totalFailed > 0 ? "warning" : "success"
        );
      } else {
        showMessage(
          `Permintaan Import dikirim sebanyak ${totalSent} baris, ` +
          "tetapi hasil server belum dapat diverifikasi sepenuhnya. " +
          "Jangan kirim ulang sebelum memeriksa data presensi.",
          "warning"
        );
      }

    } catch (error) {
      console.error(
        "[TARBIYAH PRESENSI EXCEL] IMPORT GAGAL:",
        error
      );

      // Tetap tampilkan seluruh laporan batch yang sudah diterima.
      console.error(
        "[TARBIYAH PRESENSI EXCEL] LAPORAN BATCH:",
        reports
      );

      console.error(
        "[TARBIYAH PRESENSI EXCEL] TOTAL SEMENTARA:",
        {
          totalSent,
          totalSuccess,
          totalDuplicate,
          totalFailed,
          responseUnverified
        }
      );

      showMessage(
        error.message ||
        "Import gagal. Periksa hasil server sebelum mencoba kembali.",
        "error"
      );

    } finally {
      setBusy(false);
      updateActionButtons();
    }
  }

  /* =========================================================
   * 18. UI / PANEL
   * ========================================================= */

  function injectStyles() {
    if ($("#tarbiyah-presensi-excel-style")) return;

    const style = document.createElement("style");
    style.id = "tarbiyah-presensi-excel-style";

    style.textContent = `
      #tarbiyah-presensi-excel {
        margin: 18px 0;
        padding: 18px;
        border: 1px solid var(--border-color, rgba(148,163,184,.25));
        border-radius: 16px;
        background: var(--card-bg, rgba(15,23,42,.45));
        color: var(--text-color, inherit);
      }

      #tarbiyah-presensi-excel .px-heading {
        display:flex;
        flex-wrap:wrap;
        align-items:center;
        justify-content:space-between;
        gap:10px;
        margin-bottom:14px;
      }

      #tarbiyah-presensi-excel .px-heading h3 {
        margin:0;
        font-size:1.05rem;
      }

      #tarbiyah-presensi-excel .px-version {
        font-size:.75rem;
        opacity:.7;
      }

      #tarbiyah-presensi-excel .px-description {
        font-size:.88rem;
        line-height:1.6;
        opacity:.85;
        margin:0 0 14px;
      }

      #tarbiyah-presensi-excel .px-actions {
        display:flex;
        flex-wrap:wrap;
        gap:9px;
      }

      #tarbiyah-presensi-excel .px-btn {
        display:inline-flex;
        align-items:center;
        justify-content:center;
        gap:7px;
        min-height:40px;
        padding:9px 14px;
        border:1px solid var(--border-color, rgba(148,163,184,.3));
        border-radius:10px;
        background:var(--input-bg, rgba(148,163,184,.1));
        color:var(--text-color, inherit);
        font:inherit;
        font-size:.86rem;
        font-weight:600;
        cursor:pointer;
      }

      #tarbiyah-presensi-excel .px-btn-primary {
        background:#047857;
        border-color:#047857;
        color:#fff;
      }

      #tarbiyah-presensi-excel .px-btn:disabled {
        opacity:.45;
        cursor:not-allowed;
      }

      #tarbiyah-presensi-excel .px-import-card {
        margin-top:16px;
        padding:14px;
        border:1px solid var(--border-color, rgba(148,163,184,.25));
        border-radius:12px;
      }

      #tarbiyah-presensi-excel .px-import-card h4 {
        margin:0 0 10px;
        font-size:.95rem;
      }

      #tarbiyah-presensi-excel .px-field {
        display:grid;
        gap:6px;
        margin:10px 0;
      }

      #tarbiyah-presensi-excel .px-field label {
        font-size:.82rem;
        font-weight:600;
      }

      #tarbiyah-presensi-excel input,
      #tarbiyah-presensi-excel select {
        width:100%;
        min-height:40px;
        padding:8px 10px;
        border:1px solid var(--border-color, #64748b);
        border-radius:9px;
        background:var(--input-bg, transparent);
        color:var(--text-color, inherit);
        font:inherit;
      }

      #tarbiyah-presensi-excel .px-message {
        margin-top:12px;
        padding:10px 12px;
        border-radius:9px;
        font-size:.84rem;
        line-height:1.5;
      }

      #tarbiyah-presensi-excel .px-message[hidden] {
        display:none;
      }

      #tarbiyah-presensi-excel .px-message--success {
        background:rgba(16,185,129,.12);
        border:1px solid rgba(16,185,129,.35);
      }

      #tarbiyah-presensi-excel .px-message--error {
        background:rgba(239,68,68,.12);
        border:1px solid rgba(239,68,68,.35);
      }

      #tarbiyah-presensi-excel .px-message--warning {
        background:rgba(245,158,11,.12);
        border:1px solid rgba(245,158,11,.35);
      }

      #tarbiyah-presensi-excel .px-message--info {
        background:rgba(59,130,246,.1);
        border:1px solid rgba(59,130,246,.25);
      }

      #tarbiyah-presensi-excel .px-preview-summary {
        margin:12px 0;
        font-size:.86rem;
      }

      #tarbiyah-presensi-excel .px-preview-errors {
        padding:10px;
        border:1px solid rgba(239,68,68,.35);
        border-radius:9px;
        background:rgba(239,68,68,.08);
        font-size:.82rem;
      }

      #tarbiyah-presensi-excel .px-preview-errors ul {
        margin:8px 0 0;
        padding-left:20px;
      }

      #tarbiyah-presensi-excel .px-preview-table-wrap {
        max-width:100%;
        overflow:auto;
        margin-top:12px;
      }

      /* =====================================================
       * PREVIEW TABLE — MOBILE WIDTH CONTROL
       * Scroll horizontal hanya pada tabel.
       * ===================================================== */

      #tarbiyah-presensi-excel,
      #tarbiyah-presensi-excel * {
        box-sizing:border-box;
      }

      #tarbiyah-presensi-excel {
        width:100%;
        max-width:100%;
        min-width:0;
        overflow:hidden;
      }

      #tarbiyah-presensi-excel .px-import-card,
      #tarbiyah-presensi-excel #px-preview-area,
      #tarbiyah-presensi-excel .px-preview-summary,
      #tarbiyah-presensi-excel .px-preview-errors {
        width:100%;
        max-width:100%;
        min-width:0;
      }

      #tarbiyah-presensi-excel .px-preview-table-wrap {
        display:block;
        width:100%;
        max-width:100%;
        min-width:0;
        margin-top:12px;
        overflow-x:auto;
        overflow-y:hidden;
        overscroll-behavior-x:contain;
        -webkit-overflow-scrolling:touch;
        border:1px solid var(--border-color, rgba(148,163,184,.25));
        border-radius:10px;
      }

      #tarbiyah-presensi-excel .px-preview-table {
        width:max-content;
        min-width:100%;
        border-collapse:collapse;
        font-size:.78rem;
      }

      #tarbiyah-presensi-excel .px-preview-table th,
      #tarbiyah-presensi-excel .px-preview-table td {
        padding:9px 10px;
        border:1px solid var(--border-color, rgba(148,163,184,.25));
        text-align:left;
        white-space:nowrap;
      }

      #tarbiyah-presensi-excel .px-preview-table th {
        background:rgba(4,120,87,.12);
      }

      /* Grid tombol tidak boleh memaksa halaman melebar. */
      #tarbiyah-presensi-excel .px-actions {
        min-width:0;
        max-width:100%;
      }

      #tarbiyah-presensi-excel .px-actions > * {
        min-width:0;
        max-width:100%;
      }

      #tarbiyah-presensi-excel [data-px-import-card][hidden] {
        display:none !important;
      }
      
      @media(max-width:600px) {
        #tarbiyah-presensi-excel {
          width:100%;
          max-width:100%;
          min-width:0;
          margin-left:0;
          margin-right:0;
          padding:13px;
        }

        #tarbiyah-presensi-excel .px-actions {
          display:grid;
          grid-template-columns:repeat(2, minmax(0, 1fr));
          gap:9px;
        }

        #tarbiyah-presensi-excel .px-btn {
          width:100%;
          min-width:0;
          font-size:.8rem;
          padding:9px 7px;
          white-space:normal;
        }
      }

          /* =====================================================
       * CUSTOM CONFIRMATION MODAL
       * ===================================================== */

      .px-confirm-overlay {
        position:fixed;
        inset:0;
        z-index:99999;
        display:flex;
        align-items:center;
        justify-content:center;
        padding:20px;
        background:rgba(2,6,23,.76);
        backdrop-filter:blur(7px);
        -webkit-backdrop-filter:blur(7px);
      }

      .px-confirm-modal {
        width:100%;
        max-width:390px;
        min-width:0;
        padding:22px;
        border:1px solid var(--border-color, rgba(148,163,184,.25));
        border-radius:20px;
        background:var(--card-bg, #10251e);
        color:var(--text-color, #f8fafc);
        box-shadow:0 24px 70px rgba(0,0,0,.38);
        animation:pxModalEnter .2s ease-out;
      }

      .px-confirm-icon {
        width:52px;
        height:52px;
        display:flex;
        align-items:center;
        justify-content:center;
        margin-bottom:16px;
        border-radius:15px;
        background:rgba(16,185,129,.13);
        border:1px solid rgba(16,185,129,.25);
        font-size:24px;
      }

      .px-confirm-content h3 {
        margin:0 0 9px;
        font-size:1.08rem;
        line-height:1.4;
      }

      .px-confirm-content p {
        margin:0;
        font-size:.9rem;
        line-height:1.6;
        opacity:.85;
      }

      .px-confirm-notice {
        display:grid;
        gap:10px;
        margin-top:17px;
        padding:13px;
        border:1px solid rgba(16,185,129,.22);
        border-radius:12px;
        background:rgba(16,185,129,.07);
        font-size:.81rem;
        line-height:1.5;
      }

      .px-confirm-notice div {
        display:flex;
        align-items:flex-start;
        gap:9px;
      }

      .px-confirm-notice span {
        flex:0 0 auto;
        color:#34d399;
        font-weight:800;
      }

      .px-confirm-actions {
        display:grid;
        grid-template-columns:1fr 1fr;
        gap:10px;
        margin-top:21px;
      }

      .px-confirm-btn {
        min-height:44px;
        padding:10px 12px;
        border-radius:11px;
        font:inherit;
        font-size:.86rem;
        font-weight:700;
        cursor:pointer;
      }

      .px-confirm-cancel {
        border:1px solid var(--border-color, rgba(148,163,184,.3));
        background:transparent;
        color:var(--text-color, inherit);
      }

      .px-confirm-submit {
        border:1px solid #047857;
        background:#047857;
        color:#fff;
      }

      .px-confirm-btn:focus-visible {
        outline:3px solid rgba(52,211,153,.65);
        outline-offset:3px;
      }

      @keyframes pxModalEnter {
        from {
          opacity:0;
          transform:translateY(10px) scale(.98);
        }
        to {
          opacity:1;
          transform:translateY(0) scale(1);
        }
      }

      @media(max-width:420px) {
        .px-confirm-overlay {
          padding:16px;
        }

        .px-confirm-modal {
          padding:19px;
          border-radius:17px;
        }

        .px-confirm-actions {
          grid-template-columns:1fr;
        }
      }
    `;

    document.head.appendChild(style);
  }

  /* =========================================================
   * 19. PANEL MARKUP
   * ========================================================= */

  function createPanelMarkup() {
    return `
      <section id="tarbiyah-presensi-excel"
               aria-label="Import dan Export Presensi">

        <div class="px-heading">
          <h3>📊 Import & Export Presensi</h3>
          <span class="px-version">
            TARBIYAH v${CONFIG.version}
          </span>
        </div>

        <p class="px-description">
          Unduh laporan presensi aktif, arsip historis, dan inventaris
          pertemuan. Import hanya digunakan untuk data presensi aktif.
        </p>

        <div class="px-actions">
          <button type="button"
                  class="px-btn px-btn-primary"
                  data-px-action="export">
            📥 Export Data
          </button>

          <button type="button"
                  class="px-btn"
                  data-px-action="template">
            📄 Template Excel
          </button>
        </div>

        <div class="px-import-card" data-px-import-card>
          <h4>📤 Import Presensi Aktif</h4>

          <p class="px-description">
            Pilih file Excel dengan sheet bernama
            <strong>Data Presensi</strong>, kemudian lakukan validasi
            sebelum mengirim data.
          </p>

          <div class="px-field">
            <label for="px-file">File Excel (.xlsx)</label>

            <input type="file"
                   id="px-file"
                   accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
          </div>

          <div class="px-actions">
            <button type="button"
                    class="px-btn"
                    data-px-action="choose">
              📁 Pilih File
            </button>

            <button type="button"
                    class="px-btn"
                    data-px-action="validate">
              🔍 Validasi
            </button>

            <button type="button"
                    class="px-btn px-btn-primary"
                    data-px-action="import"
                    disabled>
              ⬆️ Import
            </button>
          </div>

          <div id="px-preview-area" hidden></div>
        </div>

        <div id="px-message"
             class="px-message"
             role="status"
             aria-live="polite"
             hidden></div>
      </section>
    `;
  }

  /* =========================================================
   * 20. MOUNT PANEL
   * ========================================================= */

  function mountPanel() {
    let root = $("#tarbiyah-presensi-excel");

    if (!root) {
      const wrapper = document.createElement("div");

      wrapper.innerHTML = createPanelMarkup().trim();

      root = wrapper.firstElementChild;

      const anchor = $(".attendance-panel");

      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(root, anchor);
      } else {
        const history = $("[data-attendance-history]");

        if (history?.parentNode) {
          history.parentNode.insertBefore(root, history);
        } else {
          const main =
            $("main") ||
            $(".main-content") ||
            document.body;

          main.appendChild(root);
        }
      }
    }

    DOM.root = root;
    DOM.message = $("#px-message", root);
    DOM.preview = $("#px-preview-area", root);
    DOM.file = $("#px-file", root);
    DOM.agenda = $("#px-agenda", root);

    const importCard = $("[data-px-import-card]", root);

    if (importCard) {
      importCard.hidden = !isAdmin();
    }

    injectStyles();
    updateActionButtons();
  }

  /* =========================================================
   * 21. EVENT HANDLER
   * ========================================================= */

  function bindEvents() {
    const root = DOM.root;

    if (!root || root.dataset.eventsBound === "true") {
      return;
    }

    root.dataset.eventsBound = "true";

    root.addEventListener("click", event => {
      const button = event.target.closest("[data-px-action]");

      if (!button || !root.contains(button)) return;

      const action = button.dataset.pxAction;

      if (action === "export") {
        exportWorkbook();

      } else if (action === "template") {
        downloadTemplate();

      } else if (action === "choose") {
        DOM.file?.click();

      } else if (action === "validate") {
        validateSelectedFile();

      } else if (action === "import") {
        importValidatedRows();
      }
    });

    DOM.file?.addEventListener("change", () => {
      STATE.selectedFile =
        DOM.file.files?.[0] || null;

      STATE.previewRows = [];
      STATE.validationErrors = [];

      if (DOM.preview) {
        DOM.preview.innerHTML = "";
        DOM.preview.hidden = true;
      }

      clearMessage();
      updateActionButtons();
    });

    updateActionButtons();
  }

  /* =========================================================
   * 22. INITIALIZATION
   * ========================================================= */

  async function init() {
    if (STATE.initialized) return;

    try {
      const supabase = getSupabase();

      if (!supabase) {
        warn(
          "Supabase belum tersedia. Modul menunggu inisialisasi."
        );

        return;
      }

      await loadIdentity();

      mountPanel();
      bindEvents();

      STATE.initialized = true;

      log("Modul berhasil diinisialisasi.", {
        version: CONFIG.version,
        role: STATE.role,
        memberId: STATE.memberId
      });

    } catch (error) {
      console.error(
        "[TARBIYAH PRESENSI EXCEL] Inisialisasi gagal:",
        error
      );

      const existingRoot =
        $("#tarbiyah-presensi-excel");

      if (existingRoot) {
        const message = $("#px-message", existingRoot);

        if (message) {
          message.textContent =
            error.message ||
            "Modul Presensi Excel gagal diinisialisasi.";

          message.dataset.type = "error";
          message.className =
            "px-message px-message--error";

          message.hidden = false;
        }
      }
    }
  }

  function retryInit() {
    if (STATE.initialized) return;

    const attempts = Number(
      window.__TARBIYAH_PRESENSI_EXCEL_INIT_ATTEMPTS || 0
    );

    if (attempts >= 20) {
      warn(
        "Inisialisasi dihentikan setelah batas percobaan."
      );

      return;
    }

    window.__TARBIYAH_PRESENSI_EXCEL_INIT_ATTEMPTS =
      attempts + 1;

    window.setTimeout(() => {
      if (!STATE.initialized) {
        init();
      }
    }, 500);
  }

  /* =========================================================
   * 23. PUBLIC API
   * ========================================================= */

  window.TARBIYAH_PRESENSI_EXCEL = Object.freeze({
    version: CONFIG.version,

    init,
    exportWorkbook,
    downloadTemplate,
    validateSelectedFile,
    importValidatedRows,

    getState() {
      return {
        initialized: STATE.initialized,
        role: STATE.role,
        memberId: STATE.memberId,
        previewCount: STATE.previewRows.length,
        validationErrorCount:
          STATE.validationErrors.length,
        busy: STATE.busy
      };
    }
  });

  /* =========================================================
   * 24. AUTO INITIALIZATION
   * ========================================================= */

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      retryInit,
      { once: true }
    );
  } else {
    retryInit();
  }

})();

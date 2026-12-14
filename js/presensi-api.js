/**
 * ============================================================
 * TARBIYAH — PRESENSI API
 * File   : js/presensi-api.js
 * Versi  : 1.4.0
 *
 * Fungsi:
 * - Menghubungkan modul presensi dengan Supabase
 * - Membaca agenda kajian
 * - Memeriksa role pengguna
 * - Verifikasi QR anggota
 * - Presensi manual oleh Admin / Super Admin
 * - Koreksi presensi QR / Manual
 * - Koreksi waktu presensi arsip historis
 * - Membaca riwayat dan ringkasan presensi
 * - Pengelolaan status arsip historis
 *
 * Keamanan:
 * - Tidak menyimpan token QR ke localStorage.
 * - Tidak mencatat token QR ke console.
 * - Otorisasi akhir dilakukan backend.
 * - Mengikuti kebijakan RLS Supabase.
 * - Mentor bukan Admin.
 * - Koreksi arsip menggunakan RPC database.
 * ============================================================
 */

(function (window) {
  "use strict";

  if (window.TARBIYAH_PRESENSI_API) {
    console.info("[TARBIYAH PRESENSI] API sudah aktif.");
    return;
  }

  const VERSION = "1.4.0";

  const EDGE_FUNCTIONS = {
    verifyQR: "member-qr-verify",
    manualAttendance: "member-attendance-manual"
  };

  const ADMIN_ROLES = [
    "admin",
    "super_admin"
  ];

  const QR_SCANNER_ROLES = [
    "admin",
    "super_admin",
    "mentor"
  ];

  // Tabel yang diizinkan untuk koreksi waktu arsip.
  const HISTORICAL_ATTENDANCE_TABLES = [
    "historical_meeting_attendance",
    "historical_topic_attendance"
  ];

  /* ==========================================================
     1. PEMERIKSAAN BACKEND
  ========================================================== */

  function getSupabase() {
    if (
      window.TARBIYAH_BACKEND_READY !== true ||
      !window.tarbiyahSupabase
    ) {
      throw new Error(
        "Koneksi Supabase belum siap. Periksa js/config.js dan js/supabase-client.js."
      );
    }

    return window.tarbiyahSupabase;
  }

  async function getCurrentUser() {
    const auth = window.TARBIYAH_AUTH;

    if (!auth || typeof auth.getSession !== "function") {
      throw new Error(
        "Modul autentikasi TARBIYAH belum tersedia."
      );
    }

    const result = await auth.getSession();

    if (!result?.configured || !result.session?.user) {
      throw new Error(
        "Sesi pengguna tidak ditemukan. Silakan masuk kembali."
      );
    }

    return result.session.user;
  }

  /* ==========================================================
     2. UTILITAS
  ========================================================== */

  function normalizeError(error, fallback) {
    if (!error) {
      return new Error(fallback || "Terjadi kesalahan.");
    }

    return new Error(
      String(
        error.message ||
        error.msg ||
        error.error_description ||
        fallback ||
        "Terjadi kesalahan."
      )
    );
  }

  function isUUID(value) {
    return (
      typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    );
  }

  function cleanText(value) {
    return typeof value === "string"
      ? value.trim()
      : "";
  }

  function unwrapFunctionData(data) {
    if (
      data &&
      typeof data === "object" &&
      data.data &&
      typeof data.data === "object" &&
      !("success" in data) &&
      !("code" in data)
    ) {
      return data.data;
    }

    return data;
  }

  function dispatchAttendanceUpdated(detail) {
    window.dispatchEvent(
      new CustomEvent("tarbiyah:attendance-updated", {
        detail: detail || {}
      })
    );
  }

  function validateDateTime(value, label) {
    const dateValue = cleanText(value);

    if (
      !dateValue ||
      Number.isNaN(Date.parse(dateValue))
    ) {
      throw new Error(
        label || "Tanggal dan waktu tidak valid."
      );
    }

    return new Date(dateValue).toISOString();
  }

  function validateReason(value, label) {
    const reason = cleanText(value);

    if (reason.length < 5) {
      throw new Error(
        label || "Alasan wajib diisi minimal 5 karakter."
      );
    }

    if (reason.length > 1000) {
      throw new Error(
        "Alasan maksimal 1000 karakter."
      );
    }

    return reason;
  }

  /* ==========================================================
     VALIDASI STATUS KOREKSI PRESENSI
  ========================================================== */

  function validateAttendanceStatus(value) {
    const status = cleanText(value).toLowerCase();

    const allowedStatuses = [
      "hadir",
      "izin",
      "sakit",
      "alpa"
    ];

    if (!allowedStatuses.includes(status)) {
      throw new Error(
        "Status presensi harus Hadir, Izin, Sakit, atau Alpa."
      );
    }

    return status;
  }
  
  /* ==========================================================
     3. PEMERIKSAAN ROLE PENGGUNA
  ========================================================== */

  async function getCurrentRoles() {
    const supabase = getSupabase();
    const user = await getCurrentUser();

    const { data, error } = await supabase
      .from("user_roles")
      .select("role_id, roles(name)")
      .eq("user_id", user.id);

    if (error) {
      throw normalizeError(
        error,
        "Tidak dapat memeriksa hak akses pengguna."
      );
    }

    const roles = (data || [])
      .map(item => {
        const roleData = item.roles;

        if (Array.isArray(roleData)) {
          return roleData[0]?.name;
        }

        return roleData?.name;
      })
      .filter(Boolean)
      .map(role => String(role).trim().toLowerCase());

    return [...new Set(roles)];
  }

  // Hanya Admin dan Super Admin.
  // Mentor tidak pernah dianggap sebagai Admin.
  async function isAttendanceAdmin() {
    const roles = await getCurrentRoles();

    return roles.some(role =>
      ADMIN_ROLES.includes(role)
    );
  }

  // Hak scanner terpisah dari hak administrasi.
  // Mentor dapat memakai scanner sesuai penugasan.
  async function canUseQRScanner() {
    const roles = await getCurrentRoles();

    return roles.some(role =>
      QR_SCANNER_ROLES.includes(role)
    );
  }

  /* ==========================================================
     4. MENGAMBIL AGENDA KAJIAN
  ========================================================== */

  async function getAgendas(options) {
    const supabase = getSupabase();
    const settings = options || {};

    const includeCompleted =
      settings.includeCompleted !== false;

    let query = supabase
      .from("kajian_agenda")
      .select(`
        id,
        title,
        description,
        speaker_name,
        starts_at,
        ends_at,
        location_name,
        location_address,
        latitude,
        longitude,
        status
      `);

    if (includeCompleted) {
      query = query
        .in("status", ["published", "completed"]);
    } else {
      query = query.eq("status", "published");
    }

    const { data, error } = await query
      .order("starts_at", {
        ascending: false
      });

    if (error) {
      throw normalizeError(
        error,
        "Gagal mengambil agenda kajian."
      );
    }

    return data || [];
  }

  /* ==========================================================
     5. VERIFIKASI QR ANGGOTA
  ========================================================== */

  async function verifyMemberQR(token, agendaId) {
    const supabase = getSupabase();

    await getCurrentUser();

    const qrToken = cleanText(token);

    if (!qrToken || qrToken.length > 1024) {
      throw new Error(
        "Token QR tidak valid atau kosong."
      );
    }

    if (!isUUID(agendaId)) {
      throw new Error(
        "Agenda kajian belum dipilih atau ID agenda tidak valid."
      );
    }

    const { data, error } = await supabase.functions.invoke(
      EDGE_FUNCTIONS.verifyQR,
      {
        body: {
          token: qrToken,
          agenda_id: agendaId
        }
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Verifikasi QR gagal. Periksa koneksi internet."
      );
    }

    const result = unwrapFunctionData(data);

    if (!result || typeof result !== "object") {
      throw new Error(
        "Backend memberikan respons yang tidak dikenali."
      );
    }

    return result;
  }

  /* ==========================================================
     6. PRESENSI MANUAL
     Hanya Admin / Super Admin sesuai backend saat ini.
  ========================================================== */

  async function submitManualAttendance(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data presensi manual tidak lengkap."
      );
    }

    const agendaId = cleanText(payload.agenda_id);
    const memberId = cleanText(payload.member_id);
    const attendedAt = cleanText(payload.attended_at);
    const reason = cleanText(payload.manual_reason);

    if (!isUUID(agendaId)) {
      throw new Error("Agenda kajian tidak valid.");
    }

    if (!isUUID(memberId)) {
      throw new Error("Anggota yang dipilih tidak valid.");
    }

    const validAttendedAt = validateDateTime(
      attendedAt,
      "Waktu kehadiran tidak valid."
    );

    if (!reason) {
      throw new Error(
        "Alasan presensi manual wajib diisi."
      );
    }

    if (reason.length > 1000) {
      throw new Error(
        "Alasan presensi maksimal 1000 karakter."
      );
    }

    const { data, error } = await supabase.functions.invoke(
      EDGE_FUNCTIONS.manualAttendance,
      {
        body: {
          agenda_id: agendaId,
          member_id: memberId,
          attended_at: validAttendedAt,
          manual_reason: reason
        }
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Presensi manual gagal dikirim."
      );
    }

    const result = unwrapFunctionData(data);

    if (!result || typeof result !== "object") {
      throw new Error(
        "Respons presensi manual tidak dikenali."
      );
    }

    dispatchAttendanceUpdated({
      agendaId,
      memberId,
      action: "created-manual"
    });

    return result;
  }

  
  /* ==========================================================
     6A. KOREKSI PRESENSI QR / MANUAL
     Menggunakan RPC v2 dengan koreksi waktu dan status.
  ========================================================== */

  async function correctMemberAttendance(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error("Data koreksi presensi tidak lengkap.");
    }

    const agendaId = cleanText(payload.agenda_id);
    const memberId = cleanText(payload.member_id);

    if (!isUUID(agendaId)) {
      throw new Error("ID agenda tidak valid.");
    }

    if (!isUUID(memberId)) {
      throw new Error("ID anggota tidak valid.");
    }

    const attendedAt = validateDateTime(
      payload.new_attended_at,
      "Waktu kehadiran baru tidak valid."
    );

    const validStatuses = ["hadir", "izin", "sakit", "alpa"];
    const attendanceStatus = cleanText(
      payload.new_attendance_status
    ).toLowerCase();

    if (!validStatuses.includes(attendanceStatus)) {
      throw new Error("Status kehadiran baru tidak valid.");
    }

    const reason = validateReason(
      payload.reason,
      "Alasan koreksi wajib diisi minimal 5 karakter."
    );

    const { data, error } = await supabase.rpc(
      "correct_member_attendance_v2",
      {
        p_agenda_id: agendaId,
        p_member_id: memberId,
        p_new_attended_at: attendedAt,
        p_new_attendance_status: attendanceStatus,
        p_reason: reason
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Koreksi presensi gagal disimpan."
      );
    }

    if (!data || data.success !== true) {
      throw new Error(
        data?.message || "Koreksi presensi ditolak backend."
      );
    }

    dispatchAttendanceUpdated({
      agendaId,
      memberId,
      action: "corrected"
    });

    return data;
  }

  /* ==========================================================
     6B. KOREKSI WAKTU PRESENSI ARSIP HISTORIS
     Tabel:
     - historical_meeting_attendance
     - historical_topic_attendance

     Menggunakan RPC:
     correct_historical_member_attendance

     Otorisasi akhir tetap dilakukan di database.
  ========================================================== */

  async function correctHistoricalMemberAttendance(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data koreksi arsip historis tidak lengkap."
      );
    }

    const tableName = cleanText(payload.table_name);
    const recordId = cleanText(payload.record_id);

    if (!HISTORICAL_ATTENDANCE_TABLES.includes(tableName)) {
      throw new Error(
        "Jenis tabel arsip historis tidak diizinkan."
      );
    }

    if (!isUUID(recordId)) {
      throw new Error(
        "ID catatan presensi arsip tidak valid."
      );
    }

    const attendedAt = validateDateTime(
      payload.new_attended_at,
      "Tanggal dan waktu kehadiran baru tidak valid."
    );

    const reason = validateReason(
      payload.reason,
      "Alasan koreksi arsip wajib diisi minimal 5 karakter."
    );

    // Periksa apakah status baru ikut dikirim.
    const hasNewStatus =
      Object.prototype.hasOwnProperty.call(
        payload,
        "new_attendance_status"
      );

    let rpcName =
      "correct_historical_member_attendance";

    let rpcArgs = {
      p_table_name: tableName,
      p_record_id: recordId,
      p_new_attended_at: attendedAt,
      p_reason: reason
    };

    // Jika status ikut dikoreksi, gunakan RPC V2.
    if (hasNewStatus) {
      rpcName =
        "correct_historical_member_attendance_v2";

      rpcArgs = {
        p_table_name: tableName,
        p_record_id: recordId,
        p_new_attended_at: attendedAt,
        p_new_attendance_status:
          validateAttendanceStatus(
            payload.new_attendance_status
          ),
        p_reason: reason
      };
    }

    const { data, error } = await supabase.rpc(
      rpcName,
      rpcArgs
    );

    if (error) {
      throw normalizeError(
        error,
        "Koreksi waktu presensi arsip historis gagal disimpan."
      );
    }

    if (
      data === null ||
      data === undefined ||
      (
        typeof data === "object" &&
        data.success === false
      )
    ) {
      throw new Error(
        data?.message ||
        "Koreksi arsip historis ditolak backend."
      );
    }

    dispatchAttendanceUpdated({
      tableName,
      recordId,
      action: "historical-corrected"
    });

    return data;
  }


  /* ==========================================================
     6C. PEMBATALAN PRESENSI QR / MANUAL
     Logical delete — data tidak dihapus secara fisik.
  ========================================================== */

  async function cancelMemberAttendance(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data pembatalan presensi tidak lengkap."
      );
    }

    const attendanceId = cleanText(payload.attendance_id);

    if (!isUUID(attendanceId)) {
      throw new Error(
        "ID catatan presensi tidak valid."
      );
    }

    const reason = validateReason(
      payload.reason,
      "Alasan pembatalan wajib diisi minimal 5 karakter."
    );

    const { data, error } = await supabase.rpc(
      "cancel_member_attendance",
      {
        p_attendance_id: attendanceId,
        p_reason: reason
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Pembatalan presensi gagal disimpan."
      );
    }

    if (
      data === null ||
      data === undefined ||
      (
        typeof data === "object" &&
        data.success === false
      )
    ) {
      throw new Error(
        data?.message ||
        "Pembatalan presensi ditolak backend."
      );
    }

    dispatchAttendanceUpdated({
      attendanceId,
      action: "cancelled"
    });

    return data;
  }

  
  /* ==========================================================
     6D-1. PEMERIKSAAN AUDIT PEMULIHAN PRESENSI

     Menggunakan RPC:
     get_restorable_attendance_audit

     Hanya membaca audit.
     Tidak mengubah data presensi.
  ========================================================== */

  async function getRestorableAttendanceAudit(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data pemeriksaan audit tidak lengkap."
      );
    }

    const attendanceId = cleanText(
      payload.attendance_id
    );

    if (!isUUID(attendanceId)) {
      throw new Error(
        "ID catatan presensi tidak valid."
      );
    }

    const { data, error } = await supabase.rpc(
      "get_restorable_attendance_audit",
      {
        p_attendance_id: attendanceId
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Gagal memeriksa audit pemulihan presensi."
      );
    }

    if (
      !data ||
      typeof data !== "object"
    ) {
      throw new Error(
        "Backend tidak memberikan hasil pemeriksaan audit yang valid."
      );
    }

    // available=false adalah hasil pemeriksaan yang sah,
    // bukan kesalahan pemanggilan RPC.
    return data;
  }

  /* ==========================================================
     6D. PEMULIHAN KONDISI AWAL PRESENSI
     Menggunakan RPC:
     restore_member_attendance_from_audit

     Pemulihan hanya untuk satu audit koreksi terbaru.
     Otorisasi akhir tetap dilakukan di database.
  ========================================================== */

  async function restoreMemberAttendance(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data pemulihan presensi tidak lengkap."
      );
    }

    const auditId = Number(payload.audit_id);

    if (
      !Number.isSafeInteger(auditId) ||
      auditId <= 0
    ) {
      throw new Error(
        "ID audit koreksi tidak valid."
      );
    }

    const reason = validateReason(
      payload.reason,
      "Alasan pemulihan wajib diisi minimal 5 karakter."
    );

    const { data, error } = await supabase.rpc(
      "restore_member_attendance_from_audit",
      {
        p_audit_id: auditId,
        p_reason: reason
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Pemulihan presensi gagal dilakukan."
      );
    }

    if (
      !data ||
      typeof data !== "object" ||
      data.success !== true
    ) {
      throw new Error(
        data?.message ||
        "Backend belum mengonfirmasi pemulihan presensi."
      );
    }

    dispatchAttendanceUpdated({
      auditId,
      attendanceId: data.attendance_id,
      agendaId: data.agenda_id,
      memberId: data.member_id,
      action: "restored"
    });

    return data;
  }

  
  /* ==========================================================
     6E-1. PEMERIKSAAN AUDIT PEMULIHAN ARSIP HISTORIS

     Khusus tabel:
     - historical_meeting_attendance
     - historical_topic_attendance

     Pemeriksaan berdasarkan nama tabel dan ID catatan.
     Hanya membaca audit, tidak mengubah data.
  ========================================================== */

  async function getRestorableHistoricalAttendanceAudit(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data pemeriksaan audit arsip historis tidak lengkap."
      );
    }

    const tableName = cleanText(payload.table_name);
    const recordId = cleanText(payload.record_id);

    if (!HISTORICAL_ATTENDANCE_TABLES.includes(tableName)) {
      throw new Error(
        "Jenis tabel arsip historis tidak diizinkan."
      );
    }

    if (!isUUID(recordId)) {
      throw new Error(
        "ID catatan arsip historis tidak valid."
      );
    }

    const { data, error } = await supabase.rpc(
      "get_restorable_historical_attendance_audit",
      {
        p_table_name: tableName,
        p_record_id: recordId
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Gagal memeriksa audit pemulihan arsip historis."
      );
    }

    if (!data || typeof data !== "object") {
      throw new Error(
        "Backend tidak memberikan hasil pemeriksaan audit historis yang valid."
      );
    }

    // available=false merupakan hasil pemeriksaan yang sah.
    return data;
  }


  /* ==========================================================
     6E-2. PEMULIHAN PRESENSI ARSIP HISTORIS

     Menggunakan ID audit koreksi, bukan ID agenda.
     Tidak menggunakan RPC pemulihan presensi terbaru.

     Otorisasi dan validasi akhir dilakukan di database.
  ========================================================== */

  async function restoreHistoricalMemberAttendance(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data pemulihan arsip historis tidak lengkap."
      );
    }

    const auditId = Number(payload.audit_id);

    if (
      !Number.isSafeInteger(auditId) ||
      auditId <= 0
    ) {
      throw new Error(
        "ID audit arsip historis tidak valid."
      );
    }

    const reason = validateReason(
      payload.reason,
      "Alasan pemulihan arsip wajib diisi minimal 5 karakter."
    );

    const { data, error } = await supabase.rpc(
      "restore_historical_member_attendance",
      {
        p_audit_id: auditId,
        p_reason: reason
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Pemulihan presensi arsip historis gagal dilakukan."
      );
    }

    if (
      !data ||
      typeof data !== "object" ||
      data.success !== true
    ) {
      throw new Error(
        data?.message ||
        "Backend belum mengonfirmasi pemulihan arsip historis."
      );
    }

    dispatchAttendanceUpdated({
      auditId,
      tableName: data.table_name,
      recordId: data.record_id,
      action: "historical-restored"
    });

    return data;
  }

  /* ==========================================================
     7. RIWAYAT PRESENSI QR / MANUAL
     Arsip historis dibaca oleh modul dashboard tersendiri.
  ========================================================== */

  async function getAttendanceHistory(options) {
    const supabase = getSupabase();

    await getCurrentUser();

    const settings = options || {};

    const limit = Math.min(
      Math.max(Number(settings.limit) || 100, 1),
      500
    );

    let query = supabase
      .from("kajian_attendance")
      .select(`
        id,
        agenda_id,
        member_id,
        token_id,
        scanned_by,
        attended_at,
        created_at,
        attendance_method,
        manual_reason,
        attendance_status
      `)
      .order("attended_at", {
        ascending: false
      })
      .limit(limit);

    if (settings.memberId) {
      if (!isUUID(settings.memberId)) {
        throw new Error(
          "ID anggota untuk riwayat tidak valid."
        );
      }

      query = query.eq(
        "member_id",
        settings.memberId
      );
    }

    const { data, error } = await query;

    if (error) {
      throw normalizeError(
        error,
        "Gagal mengambil riwayat presensi."
      );
    }

    const records = data || [];

    if (records.length === 0) {
      return [];
    }

    // Kumpulkan ID unik untuk query lanjutan.
    const agendaIds = [
      ...new Set(
        records
          .map(item => item.agenda_id)
          .filter(Boolean)
      )
    ];

    const memberIds = [
      ...new Set(
        records
          .map(item => item.member_id)
          .filter(Boolean)
      )
    ];

    // Ambil informasi agenda.
    let agendas = [];

    if (agendaIds.length > 0) {
      const { data: agendaData, error: agendaError } =
        await supabase
          .from("kajian_agenda")
          .select(`
            id,
            title,
            starts_at,
            ends_at,
            location_name
          `)
          .in("id", agendaIds);

      if (agendaError) {
        throw normalizeError(
          agendaError,
          "Gagal membaca informasi agenda presensi."
        );
      }

      agendas = agendaData || [];
    }

    // Ambil identitas anggota.
    let members = [];

    if (memberIds.length > 0) {
      const { data: memberData, error: memberError } =
        await supabase
          .from("members")
          .select(`
            id,
            member_number,
            user_id,
            membership_status
          `)
          .in("id", memberIds);

      if (memberError) {
        throw normalizeError(
          memberError,
          "Gagal membaca informasi anggota presensi."
        );
      }

      members = memberData || [];
    }

    const memberRows = members;

    // Ambil profil berdasarkan members.user_id -> profiles.id.
    const userIds = [
      ...new Set(
        memberRows
          .map(item => item.user_id)
          .filter(Boolean)
      )
    ];

    let profiles = [];

    if (userIds.length > 0) {
      const { data: profileData, error: profileError } =
        await supabase
          .from("profiles")
          .select(`
            id,
            full_name,
            username
          `)
          .in("id", userIds);

      if (profileError) {
        throw normalizeError(
          profileError,
          "Gagal membaca profil anggota presensi."
        );
      }

      profiles = profileData || [];
    }

    // Buat peta agar penggabungan data lebih efisien.
    const agendaMap = new Map(
      agendas.map(item => [
        item.id,
        item
      ])
    );

    const profileMap = new Map(
      profiles.map(item => [
        item.id,
        item
      ])
    );

    const memberMap = new Map(
      memberRows.map(item => {
        const profile = profileMap.get(item.user_id) || null;

        return [
          item.id,
          {
            ...item,
            profile,
            full_name: profile?.full_name || null,
            username: profile?.username || null
          }
        ];
      })
    );

    // Kembalikan data lengkap tanpa mengubah data database.
    return records.map(record => ({
      ...record,
      agenda: agendaMap.get(record.agenda_id) || null,
      member: memberMap.get(record.member_id) || null
    }));
  }

  /* ==========================================================
     8. RINGKASAN PRESENSI
  ========================================================== */

  async function getAttendanceSummary(options) {
    const records = await getAttendanceHistory({
      ...(options || {}),
      limit: 500
    });

    const now = new Date();

    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const monthlyRecords = records.filter(record => {
      const date = new Date(record.attended_at);

      return (
        !Number.isNaN(date.getTime()) &&
        date.getMonth() === currentMonth &&
        date.getFullYear() === currentYear
      );
    });

    const qrCount = records.filter(
      item => item.attendance_method === "qr"
    ).length;

    const manualCount = records.filter(
      item => item.attendance_method === "manual"
    ).length;

    return {
      total: records.length,
      monthly: monthlyRecords.length,
      qr: qrCount,
      manual: manualCount,
      records
    };
  }

  /* ==========================================================
     8A. PENGELOLAAN STATUS ARSIP HISTORIS
     Khusus Admin / Super Admin.
  ========================================================== */

  async function manageHistoricalArchiveState(payload) {
    const supabase = getSupabase();

    await getCurrentUser();

    if (!payload || typeof payload !== "object") {
      throw new Error(
        "Data pengelolaan arsip tidak lengkap."
      );
    }

    const tableName = cleanText(payload.table_name);
    const recordId = cleanText(payload.record_id);
    const action = cleanText(payload.action);

    const reason = validateReason(
      payload.reason,
      "Alasan pengelolaan arsip wajib diisi minimal 5 karakter."
    );

    const allowedTables = [
      "historical_meetings",
      "historical_meeting_attendance",
      "historical_topics",
      "historical_topic_attendance"
    ];

    if (!allowedTables.includes(tableName)) {
      throw new Error(
        "Jenis arsip tidak diizinkan."
      );
    }

    if (!isUUID(recordId)) {
      throw new Error(
        "ID arsip tidak valid."
      );
    }

    if (!["suspend", "restore", "delete"].includes(action)) {
      throw new Error(
        "Tindakan arsip tidak valid."
      );
    }

    const roles = await getCurrentRoles();

    if (
      !roles.includes("admin") &&
      !roles.includes("super_admin")
    ) {
      throw new Error(
        "Pengelolaan arsip hanya dapat dilakukan Admin atau Super Admin."
      );
    }

    const { data, error } = await supabase.rpc(
      "manage_historical_archive_state",
      {
        p_table_name: tableName,
        p_record_id: recordId,
        p_action: action,
        p_reason: reason
      }
    );

    if (error) {
      throw normalizeError(
        error,
        "Pengelolaan status arsip gagal."
      );
    }

    if (!data || data.success !== true) {
      throw new Error(
        data?.message ||
        "Backend belum mengonfirmasi perubahan arsip."
      );
    }

    dispatchAttendanceUpdated({
      tableName,
      recordId,
      action: "historical-archive-" + action
    });

    return data;
  }

  /* ==========================================================
     9. API PUBLIK
  ========================================================== */

  const API = Object.freeze({
    version: VERSION,

    // Autentikasi dan role.
    getCurrentUser,
    getCurrentRoles,
    isAttendanceAdmin,
    canUseQRScanner,

    // Agenda.
    getAgendas,

    // Presensi.
    verifyMemberQR,
    submitManualAttendance,

    // Riwayat dan ringkasan.
    getAttendanceHistory,
    getAttendanceSummary,

    
    // Koreksi presensi.
    correctMemberAttendance,
    correctHistoricalMemberAttendance,

    // Pemulihan khusus arsip historis.
    getRestorableHistoricalAttendanceAudit,
    restoreHistoricalMemberAttendance,


    // Pemulihan kondisi awal presensi.
    getRestorableAttendanceAudit,
    restoreMemberAttendance,

    // Pembatalan presensi.
    cancelMemberAttendance,

    // Pengelolaan arsip.
    manageHistoricalArchiveState
  });

  window.TARBIYAH_PRESENSI_API = API;

  console.info(
    `[TARBIYAH PRESENSI] API aktif — v${VERSION}`
  );

})(window);

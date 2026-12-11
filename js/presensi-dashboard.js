/* =========================================================
   TARBIYAH — PRESENSI DASHBOARD
   Version : 1.2.4
   Purpose : Statistik, riwayat presensi, jadwal kegiatan,
             koreksi, pembatalan, dan pengelolaan arsip.

   DATABASE:
   - members
   - mentor_assignments
   - kajian_agenda
   - kajian_attendance
   - historical_meetings
   - historical_meeting_attendance
   - historical_topics
   - historical_topic_attendance
   - historical_meeting_topics
   - tarbiyah_topic_catalog

   ROLE:
   - super_admin : seluruh riwayat dan pengelolaan
   - admin       : seluruh riwayat dan pengelolaan
   - mentor      : anggota binaan aktif
   - anggota     : riwayat milik sendiri

   SAFETY:
   - Tidak menghapus data secara fisik.
   - Tidak melakukan INSERT/UPDATE langsung.
   - Koreksi dan pembatalan melalui API/RPC resmi.
   - Pengelolaan arsip melalui RPC resmi.
   ========================================================= */

(function () {
  "use strict";

  const Dashboard = {
    version: "1.2.4",
    isLoading: false,
    lastUpdated: null,
    lastAttendanceHistory: [],
    eventsBound: false,
    currentScope: null,
    currentRoles: [],
    activeModalRecord: null,
    activeModalMode: null,

    // -----------------------------------------------------
    // 1. SUPABASE CLIENT DAN API
    // -----------------------------------------------------

    getClient() {
      if (
        window.TARBIYAH_BACKEND_READY !== true ||
        !window.tarbiyahSupabase
      ) {
        throw new Error(
          "Koneksi Supabase TARBIYAH belum siap."
        );
      }

      return window.tarbiyahSupabase;
    },

    getAPI() {
      const api = window.TARBIYAH_PRESENSI_API;

      if (
        !api ||
        typeof api.getCurrentUser !== "function" ||
        typeof api.getCurrentRoles !== "function"
      ) {
        throw new Error(
          "API presensi belum tersedia atau belum lengkap."
        );
      }

      return api;
    },

    // -----------------------------------------------------
    // 2. HELPER
    // -----------------------------------------------------

    getElement(selector) {
      return document.querySelector(selector);
    },

    setText(selector, value) {
      const element = this.getElement(selector);

      if (element) {
        element.textContent = value;
      }
    },

    formatNumber(value) {
      return Number(value || 0).toLocaleString("id-ID");
    },

    formatDate(value) {
      if (!value) {
        return "Tanggal belum tersedia";
      }

      const date = new Date(value);

      if (Number.isNaN(date.getTime())) {
        return "Tanggal tidak valid";
      }

      return new Intl.DateTimeFormat("id-ID", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Jakarta"
      }).format(date);
    },

    formatDateTimeLocal(value) {
      if (!value) {
        return "";
      }

      const date = new Date(value);

      if (Number.isNaN(date.getTime())) {
        return "";
      }

      const pad = number =>
        String(number).padStart(2, "0");

      return (
        date.getFullYear() +
        "-" +
        pad(date.getMonth() + 1) +
        "-" +
        pad(date.getDate()) +
        "T" +
        pad(date.getHours()) +
        ":" +
        pad(date.getMinutes())
      );
    },

    chunkArray(array, size) {
      const result = [];

      for (let i = 0; i < array.length; i += size) {
        result.push(array.slice(i, i + size));
      }

      return result;
    },

    uniqueIds(rows, column) {
      return [
        ...new Set(
          (rows || [])
            .map(row => row[column])
            .filter(Boolean)
        )
      ];
    },

    getAttendanceTimestamp(record) {
      if (!record) return null;

      // Baris inventaris bukan catatan presensi; tanggal yang ditampilkan
      // berasal dari tanggal pertemuan/agenda induknya.
      if (record.is_meeting_placeholder) {
        return record.meeting_date || record.agenda?.starts_at || null;
      }

      // Presensi historis: gunakan hanya waktu kehadiran yang tercatat.
      // Jangan gunakan meeting_date atau created_at sebagai pengganti.
      if (
        record.history_type === "pertemuan" ||
        record.history_type === "topik"
      ) {
        return record.attended_at || null;
      }

      // Presensi QR dan Manual.
      return (
        record.attended_at ||
        record.created_at ||
        null
      );
    },

    normalizeRole(role) {
      return String(
        typeof role === "string"
          ? role
          : role?.role || role?.name || ""
      ).toLowerCase();
    },

    hasManagementRole() {
      return (
        this.currentRoles.includes("super_admin") ||
        this.currentRoles.includes("admin")
      );
    },

    canManageAttendance() {
      return (
        this.hasManagementRole() ||
        this.currentRoles.includes("mentor")
      );
    },

    isLatestAttendance(record) {
      return (
        record &&
        record.history_type === "terbaru" &&
        record.id &&
        record.agenda_id &&
        record.member_id &&
        ["qr", "manual"].includes(
          String(record.attendance_method || "").toLowerCase()
        )
      );
    },

    isHistoricalAttendance(record) {
      return (
        record &&
        (
          record.history_type === "pertemuan" ||
          record.history_type === "topik"
        ) &&
        (
          record.history_table === "historical_meeting_attendance" ||
          record.history_table === "historical_topic_attendance"
        ) &&
        record.original_id
      );
    },

    // -----------------------------------------------------
    // 3. PAGINATION ID
    // -----------------------------------------------------

    async getAllIds(table, column, filters = []) {
      const client = this.getClient();
      const pageSize = 1000;

      let offset = 0;
      let results = [];

      while (true) {
        let query = client
          .from(table)
          .select(column)
          .order(column, {
            ascending: true
          })
          .range(offset, offset + pageSize - 1);

        filters.forEach(filter => {
          query = query[filter.method](
            filter.column,
            filter.value
          );
        });

        const { data, error } = await query;

        if (error) throw error;

        const rows = data || [];

        results = results.concat(
          rows.map(item => item[column])
        );

        if (rows.length < pageSize) break;

        offset += pageSize;
      }

      return results;
    },

    // -----------------------------------------------------
    // 4. TOTAL SELURUH PRESENSI TERBARU
    // -----------------------------------------------------

    async getTotalAttendance() {
      const client = this.getClient();

      const { count, error } = await client
        .from("kajian_attendance")
        .select("id", {
          count: "exact",
          head: true
        });

      if (error) throw error;

      return count || 0;
    },

    // -----------------------------------------------------
    // 5. PRESENSI BULAN BERJALAN
    // -----------------------------------------------------

    async getMonthlyAttendance() {
      const client = this.getClient();

      const now = new Date();

      const startOfMonth = new Date(
        now.getFullYear(),
        now.getMonth(),
        1
      );

      const startOfNextMonth = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        1
      );

      const { count, error } = await client
        .from("kajian_attendance")
        .select("id", {
          count: "exact",
          head: true
        })
        .gte(
          "attended_at",
          startOfMonth.toISOString()
        )
        .lt(
          "attended_at",
          startOfNextMonth.toISOString()
        );

      if (error) throw error;

      return count || 0;
    },

    // -----------------------------------------------------
    // 6. ANGGOTA AKTIF
    // -----------------------------------------------------

    async getActiveMemberIds() {
      return await this.getAllIds(
        "members",
        "id",
        [
          {
            method: "eq",
            column: "membership_status",
            value: "active"
          }
        ]
      );
    },

    // -----------------------------------------------------
    // 7. AGENDA SELESAI
    // -----------------------------------------------------

    async getCompletedAgendaIds() {
      return await this.getAllIds(
        "kajian_agenda",
        "id",
        [
          {
            method: "eq",
            column: "status",
            value: "completed"
          }
        ]
      );
    },

    // -----------------------------------------------------
    // 8. HITUNG KEHADIRAN AGENDA SELESAI
    // -----------------------------------------------------

    async getCompletedAttendanceCount(
      agendaIds,
      memberIds
    ) {
      if (!agendaIds.length || !memberIds.length) {
        return 0;
      }

      const client = this.getClient();

      const agendaChunks = this.chunkArray(
        agendaIds,
        200
      );

      const memberChunks = this.chunkArray(
        memberIds,
        200
      );

      let total = 0;

      for (const agendaGroup of agendaChunks) {
        for (const memberGroup of memberChunks) {
          const { count, error } = await client
            .from("kajian_attendance")
            .select("id", {
              count: "exact",
              head: true
            })
            .in("agenda_id", agendaGroup)
            .in("member_id", memberGroup)
            .or(
              "attendance_status.eq.hadir,attendance_status.is.null"
            );

          if (error) throw error;

          total += count || 0;
        }
      }

      return total;
    },

    // -----------------------------------------------------
    // 8A. HITUNG KEHADIRAN PERTEMUAN HISTORIS
    // -----------------------------------------------------

    async getHistoricalMeetingAttendanceCount(
      meetingIds,
      memberIds
    ) {
      if (!meetingIds.length || !memberIds.length) {
        return 0;
      }

      const client = this.getClient();

      const meetingChunks = this.chunkArray(
        meetingIds,
        200
      );

      const memberChunks = this.chunkArray(
        memberIds,
        200
      );

      let total = 0;

      for (const meetingGroup of meetingChunks) {
        for (const memberGroup of memberChunks) {
          const { count, error } = await client
            .from("historical_meeting_attendance")
            .select("id", {
              count: "exact",
              head: true
            })
            .in("meeting_id", meetingGroup)
            .in("member_id", memberGroup)
            .or(
              "attendance_status.eq.hadir,attendance_status.is.null"
            );

          if (error) throw error;

          total += count || 0;
        }
      }

      return total;
    },

    // -----------------------------------------------------
    // 9. PERSENTASE KEHADIRAN
    // -----------------------------------------------------

    async getAttendanceRate() {
      const [
        activeMemberIds,
        completedAgendaIds,
        historicalMeetingIds
      ] = await Promise.all([
        this.getActiveMemberIds(),

        this.getCompletedAgendaIds(),

        this.getAllIds(
          "historical_meetings",
          "id"
        )
      ]);

      const activeCount = activeMemberIds.length;

      // Gabungkan kegiatan terbaru dan historis.
      const totalMeetingCount =
        completedAgendaIds.length +
        historicalMeetingIds.length;

      if (!activeCount || !totalMeetingCount) {
        return null;
      }

      // Hitung kehadiran dari kedua sumber.
      const [
        latestAttendance,
        historicalAttendance
      ] = await Promise.all([
        this.getCompletedAttendanceCount(
          completedAgendaIds,
          activeMemberIds
        ),

        this.getHistoricalMeetingAttendanceCount(
          historicalMeetingIds,
          activeMemberIds
        )
      ]);

      const actualAttendance =
        latestAttendance + historicalAttendance;

      // Total kesempatan hadir seluruh anggota.
      const possibleAttendance =
        activeCount * totalMeetingCount;

      if (!possibleAttendance) {
        return null;
      }

      const percentage =
        (actualAttendance / possibleAttendance) * 100;

      return Math.min(
        100,
        Math.max(0, percentage)
      );
    },

    // -----------------------------------------------------
    // 10. MENENTUKAN CAKUPAN RIWAYAT BERDASARKAN ROLE
    // -----------------------------------------------------

    async getAttendanceScope() {
      const api = this.getAPI();

      const [user, roles] = await Promise.all([
        api.getCurrentUser(),
        api.getCurrentRoles()
      ]);

      if (!user || !user.id) {
        throw new Error(
          "Identitas pengguna tidak ditemukan."
        );
      }

      this.currentRoles = Array.isArray(roles)
        ? roles.map(role => this.normalizeRole(role))
        : [];

      if (this.hasManagementRole()) {
        this.currentScope = {
          type: "all",
          memberIds: null
        };

        return this.currentScope;
      }

      const client = this.getClient();

      if (this.currentRoles.includes("mentor")) {
        const { data, error } = await client
          .from("mentor_assignments")
          .select("member_id")
          .eq("mentor_user_id", user.id)
          .eq("is_active", true);

        if (error) throw error;

        const memberIds = [
          ...new Set(
            (data || [])
              .map(item => item.member_id)
              .filter(Boolean)
          )
        ];

        this.currentScope = {
          type: "mentor",
          memberIds
        };

        return this.currentScope;
      }

      const { data: member, error: memberError } =
        await client
          .from("members")
          .select("id")
          .eq("user_id", user.id)
          .maybeSingle();

      if (memberError) throw memberError;

      this.currentScope = {
        type: "member",
        memberIds: member ? [member.id] : []
      };

      return this.currentScope;
    },

    // -----------------------------------------------------
    // 11. HELPER PAGINATION PRESENSI
    // -----------------------------------------------------

    async fetchAttendanceTable(
      table,
      columns,
      memberIds
    ) {
      const client = this.getClient();
      const pageSize = 500;

      const groups = memberIds === null
        ? [null]
        : this.chunkArray(memberIds, 200);

      const results = [];

      for (const memberGroup of groups) {
        if (
          Array.isArray(memberGroup) &&
          !memberGroup.length
        ) {
          continue;
        }

        let offset = 0;

        while (true) {
          let query = client
            .from(table)
            .select(columns)
            .order("created_at", {
              ascending: false
            })
            .range(offset, offset + pageSize - 1);

          if (memberGroup) {
            query = query.in(
              "member_id",
              memberGroup
            );
          }

          const { data, error } = await query;

          if (error) throw error;

          const rows = data || [];

          results.push(...rows);

          if (rows.length < pageSize) break;

          offset += pageSize;
        }
      }

      return results;
    },

    // -----------------------------------------------------
    // 12. AMBIL DATA PRESENSI TERBARU
    // -----------------------------------------------------

    async getLatestAttendance(memberIds) {
      const columns = `
        id,
        agenda_id,
        member_id,
        attendance_status,
        attendance_method,
        attended_at,
        created_at,
        scanned_by,
        attendance_note,
        manual_reason
      `;

      const rows = await this.fetchAttendanceTable(
        "kajian_attendance",
        columns,
        memberIds
      );

      return rows.map(record => ({
        ...record,
        history_type: "terbaru",
        history_table: "kajian_attendance"
      }));
    },

      const meetingChunks = this.chunkArray(
        meetingIds,
        200
      );

      const memberChunks = this.chunkArray(
        memberIds,
        200
      );

      let total = 0;

      for (const meetingGroup of meetingChunks) {
        for (const memberGroup of memberChunks) {
          const { count, error } = await client
            .from("historical_meeting_attendance")
            .select("id", {
              count: "exact",
              head: true
            })
            .in("meeting_id", meetingGroup)
            .in("member_id", memberGroup)
            .or(
              "attendance_status.eq.hadir,attendance_status.is.null"
            );

          if (error) throw error;

          total += count || 0;
        }
      }

      return total;
    },


    // -----------------------------------------------------
    // 9. PERSENTASE KEHADIRAN
    // -----------------------------------------------------

    async getAttendanceRate() {
      const [
        activeMemberIds,
        completedAgendaIds,
        historicalMeetingIds
      ] = await Promise.all([
        this.getActiveMemberIds(),

        this.getCompletedAgendaIds(),

        this.getAllIds(
          "historical_meetings",
          "id"
        )
      ]);

      const activeCount = activeMemberIds.length;

      // Gabungkan kegiatan terbaru dan historis.
      const totalMeetingCount =
        completedAgendaIds.length +
        historicalMeetingIds.length;

      if (!activeCount || !totalMeetingCount) {
        return null;
      }

      // Hitung kehadiran dari kedua sumber.
      const [
        latestAttendance,
        historicalAttendance
      ] = await Promise.all([
        this.getCompletedAttendanceCount(
          completedAgendaIds,
          activeMemberIds
        ),

        this.getHistoricalMeetingAttendanceCount(
          historicalMeetingIds,
          activeMemberIds
        )
      ]);

      const actualAttendance =
        latestAttendance + historicalAttendance;

      // Total kesempatan hadir seluruh anggota.
      const possibleAttendance =
        activeCount * totalMeetingCount;

      if (!possibleAttendance) {
        return null;
      }

      const percentage =
        (actualAttendance / possibleAttendance) * 100;

      return Math.min(
        100,
        Math.max(0, percentage)
      );
    },


    // -----------------------------------------------------
    // 10. MENENTUKAN CAKUPAN RIWAYAT BERDASARKAN ROLE
    // -----------------------------------------------------

    async getAttendanceScope() {
      const api = this.getAPI();

      const [user, roles] = await Promise.all([
        api.getCurrentUser(),
        api.getCurrentRoles()
      ]);

      if (!user || !user.id) {
        throw new Error(
          "Identitas pengguna tidak ditemukan."
        );
      }

      this.currentRoles = Array.isArray(roles)
        ? roles.map(role => this.normalizeRole(role))
        : [];

      if (this.hasManagementRole()) {
        this.currentScope = {
          type: "all",
          memberIds: null
        };

        return this.currentScope;
      }

      const client = this.getClient();

      if (this.currentRoles.includes("mentor")) {
        const { data, error } = await client
          .from("mentor_assignments")
          .select("member_id")
          .eq("mentor_user_id", user.id)
          .eq("is_active", true);

        if (error) throw error;

        const memberIds = [
          ...new Set(
            (data || [])
              .map(item => item.member_id)
              .filter(Boolean)
          )
        ];

        this.currentScope = {
          type: "mentor",
          memberIds
        };

        return this.currentScope;
      }

      const { data: member, error: memberError } =
        await client
          .from("members")
          .select("id")
          .eq("user_id", user.id)
          .maybeSingle();

      if (memberError) throw memberError;

      this.currentScope = {
        type: "member",
        memberIds: member ? [member.id] : []
      };

      return this.currentScope;
    },

    // -----------------------------------------------------
    // 11. HELPER PAGINATION PRESENSI
    // -----------------------------------------------------

    async fetchAttendanceTable(
      table,
      columns,
      memberIds
    ) {
      const client = this.getClient();
      const pageSize = 500;

      const groups = memberIds === null
        ? [null]
        : this.chunkArray(memberIds, 200);

      const results = [];

      for (const memberGroup of groups) {
        if (
          Array.isArray(memberGroup) &&
          memberGroup.length === 0
        ) {
          continue;
        }

        let offset = 0;

        while (true) {
          let query = client
            .from(table)
            .select(columns)
            .order("created_at", {
              ascending: true
            })
            .order("id", {
              ascending: true
            })
            .range(offset, offset + pageSize - 1);

          if (memberGroup !== null) {
            query = query.in(
              "member_id",
              memberGroup
            );
          }

          const { data, error } = await query;

          if (error) {
            throw new Error(
              "Gagal membaca " +
              table +
              ": " +
              error.message
            );
          }

          const rows = data || [];

          results.push(...rows);

          if (rows.length < pageSize) {
            break;
          }

          offset += pageSize;
        }
      }

      return results;
    },

    // -----------------------------------------------------
    // 12. MENGAMBIL DETAIL PERTEMUAN HISTORIS
    // -----------------------------------------------------

    async getHistoricalMeetings(meetingIds) {
      if (!meetingIds.length) {
        return new Map();
      }

      const client = this.getClient();
      const meetingMap = new Map();

      const groups = this.chunkArray(
        meetingIds,
        200
      );

      for (const group of groups) {
        const { data, error } = await client
          .from("historical_meetings")
          .select(`
            id,
            meeting_number,
            meeting_date,
            title,
            location_name,
            description,
            archive_state
          `)
          .in("id", group);

        if (error) throw error;

        (data || []).forEach(meeting => {
          meetingMap.set(meeting.id, meeting);
        });
      }

      return meetingMap;
    },

    // -----------------------------------------------------
    // 12B. INVENTAR SEMUA PERTEMUAN (TERMASUK TANPA PRESENSI)
    // -----------------------------------------------------

    async getMeetingInventory() {
      const client = this.getClient();

      // Daftar arsip historis diambil dari tabel induk,
      // bukan dari tabel presensi. Dengan demikian pertemuan
      // tanpa catatan kehadiran tetap dapat ditampilkan.
      const [historicalResult, latestResult] = await Promise.all([
        client
          .from("historical_meetings")
          .select(`
            id,
            meeting_number,
            meeting_date,
            title,
            location_name,
            description,
            archive_state
          `)
          .order("meeting_number", { ascending: true }),
        client
          .from("kajian_agenda")
          .select(`
            id,
            title,
            starts_at,
            ends_at,
            location_name,
            status
          `)
          .eq("status", "published")
          .order("starts_at", { ascending: false })
      ]);

      if (historicalResult.error) {
        throw new Error(
          "Gagal memuat inventaris pertemuan historis: " +
          historicalResult.error.message
        );
      }

      if (latestResult.error) {
        throw new Error(
          "Gagal memuat inventaris agenda terbaru: " +
          latestResult.error.message
        );
      }

      return {
        historical: historicalResult.data || [],
        latest: latestResult.data || []
      };
    },


    // -----------------------------------------------------
    // 13. MENGAMBIL DETAIL TOPIK HISTORIS
    // -----------------------------------------------------

    async getHistoricalTopics(topicIds) {
      const topicMap = new Map();

      if (!Array.isArray(topicIds) || !topicIds.length) {
        return topicMap;
      }

      const client = this.getClient();
      const groups = this.chunkArray(
        [...new Set(topicIds.filter(Boolean))],
        200
      );

      for (const group of groups) {
        const { data: relations, error: relationError } = await client
          .from("historical_meeting_topics")
          .select("meeting_id, topic_id, sort_order")
          .in("topic_id", group)
          .order("sort_order", { ascending: true });

        if (relationError) {
          throw relationError;
        }

        const catalogIds = [
          ...new Set(
            (relations || [])
              .map(row => row.topic_id)
              .filter(Boolean)
          )
        ];

        if (!catalogIds.length) continue;

        const { data: catalog, error: catalogError } = await client
          .from("tarbiyah_topic_catalog")
          .select("id, title, description")
          .in("id", catalogIds);

        if (catalogError) {
          throw catalogError;
        }

        const catalogMap = new Map(
          (catalog || []).map(item => [item.id, item])
        );

        (relations || []).forEach(relation => {
          const topic = catalogMap.get(relation.topic_id);

          if (!topic) return;

          topicMap.set(relation.topic_id, {
            id: topic.id,
            meeting_id: relation.meeting_id,
            title: topic.title,
            description: topic.description || "",
            sort_order: relation.sort_order
          });
        });
      }

      return topicMap;
    },


    // -----------------------------------------------------
    // 13B. MENGAMBIL DAFTAR TOPIK DALAM PERTEMUAN
    // -----------------------------------------------------

    async getHistoricalTopicsByMeetings(meetingIds) {
      const topicsByMeeting = new Map();

      if (!Array.isArray(meetingIds) || !meetingIds.length) {
        return topicsByMeeting;
      }

      const client = this.getClient();

      const groups = this.chunkArray(
        [...new Set(meetingIds.filter(Boolean))],
        200
      );

      for (const group of groups) {
        const { data: relations, error: relationError } = await client
          .from("historical_meeting_topics")
          .select("meeting_id, topic_id, sort_order")
          .in("meeting_id", group)
          .order("sort_order", { ascending: true });

        if (relationError) {
          throw relationError;
        }

              const topicIds = [
          ...new Set(
            (relations || [])
              .map(row => row.topic_id)
              .filter(Boolean)
          )
        ];

        if (!topicIds.length) continue;

        const { data: catalog, error: catalogError } = await client
          .from("tarbiyah_topic_catalog")
          .select("id, title, description")
          .in("id", topicIds);

        if (catalogError) {
          throw catalogError;
        }

        const catalogMap = new Map(
          (catalog || []).map(item => [item.id, item])
        );

        (relations || []).forEach(relation => {
          const topic = catalogMap.get(relation.topic_id);

          if (!topic) return;

          if (!topicsByMeeting.has(relation.meeting_id)) {
            topicsByMeeting.set(relation.meeting_id, []);
          }

          topicsByMeeting.get(relation.meeting_id).push({
            id: topic.id,
            title: topic.title,
            description: topic.description || "",
            sort_order: relation.sort_order
          });
        });
      }

      return topicsByMeeting;
    },


    // -----------------------------------------------------
    // 13C. KOMPATIBILITAS NAMA FUNGSI TOPIK HISTORIS
    // -----------------------------------------------------

    async getHistoricalMeetingTopics(meetingIds) {
      return await this.getHistoricalTopicsByMeetings(meetingIds);
    },

    // -----------------------------------------------------
    // 14. MENGAMBIL SEMUA SUMBER PRESENSI
    // -----------------------------------------------------

    async getAttendanceRows(memberIds) {
      const latestRows = await this.fetchAttendanceTable(
        "kajian_attendance",
        `
          id, agenda_id, member_id, token_id, scanned_by,
          attended_at, created_at, attendance_method,
          manual_reason, attendance_status
        `,
        memberIds
      );

      const meetingRows = await this.fetchAttendanceTable(
        "historical_meeting_attendance",
        `
          id, meeting_id, member_id, attended_at,
          attendance_status, attendance_note, recorded_by,
          created_at, updated_at, archive_state
        `,
        memberIds
      );

      const topicRows = await this.fetchAttendanceTable(
        "historical_topic_attendance",
        `
          id, topic_id, member_id, attended_at,
          attendance_status, attendance_note, recorded_by,
          created_at, updated_at, archive_state
        `,
        memberIds
      );

      // Inventaris parent meeting dimuat terpisah dari catatan presensi.
      const inventory = await this.getMeetingInventory();

      const meetingIds = [
        ...new Set([
          ...meetingRows.map(row => row.meeting_id),
          ...inventory.historical.map(row => row.id)
        ].filter(Boolean))
      ];

      const topicIds = [
        ...new Set(topicRows.map(row => row.topic_id).filter(Boolean))
      ];

      const [meetingMap, topicMap] = await Promise.all([
        this.getHistoricalMeetings(meetingIds),
        this.getHistoricalTopics(topicIds)
      ]);

      // Pastikan inventaris historis ikut tersedia pada map metadata.
      inventory.historical.forEach(meeting => {
        meetingMap.set(meeting.id, meeting);
      });

      const topicMeetingIds = [
        ...new Set(
          [...topicMap.values()].map(topic => topic.meeting_id).filter(Boolean)
        )
      ];

      const missingMeetingIds = topicMeetingIds.filter(
        id => !meetingMap.has(id)
      );

      if (missingMeetingIds.length) {
        const additionalMeetings = await this.getHistoricalMeetings(
          missingMeetingIds
        );
        additionalMeetings.forEach((meeting, id) => meetingMap.set(id, meeting));
      }

      // Muat daftar topik setelah seluruh metadata pertemuan tersedia.
      const topicsByMeeting = await this.getHistoricalMeetingTopics(
        [...meetingMap.keys()]
      );

      const normalizedMeetings = meetingRows.map(row => {
        const meeting = meetingMap.get(row.meeting_id);
        return {
          ...row,
          id: "historical-meeting-" + row.id,
          original_id: row.id,
          history_table: "historical_meeting_attendance",
          history_type: "pertemuan",
          attendance_method: "historis",
          topics: topicsByMeeting.get(row.meeting_id) || [],
          attended_at: row.attended_at || null,
          meeting_date: meeting?.meeting_date || null,
          agenda: meeting
            ? {
                id: meeting.id,
                title: meeting.title || ("Pertemuan " + meeting.meeting_number),
                starts_at: meeting.meeting_date,
                location_name: meeting.location_name || null,
                topics: topicsByMeeting.get(row.meeting_id) || []
              }
            : {
                id: row.meeting_id,
                title: "Pertemuan historis",
                starts_at: null,
                location_name: null,
                topics: []
              }
        };
      });

      const normalizedTopics = topicRows.map(row => {
        const topic = topicMap.get(row.topic_id);
        const meeting = topic ? meetingMap.get(topic.meeting_id) : null;

        let archiveState = "active";
        if (row.archive_state && row.archive_state !== "active") {
          archiveState = row.archive_state;
        } else if (topic?.archive_state && topic.archive_state !== "active") {
          archiveState = topic.archive_state;
        } else {
          archiveState = meeting?.archive_state || "active";
        }

        return {
          ...row,
          archive_state: archiveState,
          id: "historical-topic-" + row.id,
          original_id: row.id,
          history_table: "historical_topic_attendance",
          history_type: "topik",
          attendance_method: "historis",
          attended_at: row.attended_at || null,
          meeting_date: meeting?.meeting_date || null,
          agenda: {
            id: topic?.id || row.topic_id,
            title: topic?.title || "Topik historis",
            starts_at: meeting?.meeting_date || null,
            location_name: meeting?.location_name || null
          }
        };
      });

      const normalizedLatest = latestRows.map(row => ({
        ...row,
        history_type: "terbaru"
      }));

      // Tambahkan satu baris informatif untuk setiap pertemuan yang
      // belum mempunyai catatan presensi pertemuan/agenda.
      // Baris ini bukan catatan presensi dan tidak dapat dikoreksi,
      // dibatalkan, ditangguhkan, atau dihapus.
      const historicalPlaceholders = inventory.historical
        .filter(meeting =>
          !meetingRows.some(row => row.meeting_id === meeting.id) &&
          (
            this.hasManagementRole() ||
            (meeting.archive_state || "active") === "active"
          )
        )
        .map(meeting => {
          const topics = topicsByMeeting.get(meeting.id) || [];
          return {
            id: "meeting-placeholder-historical-" + meeting.id,
            is_meeting_placeholder: true,
            history_type: "pertemuan",
            attendance_method: "",
            attendance_status: "belum_ada_catatan",
            attended_at: null,
            meeting_date: meeting.meeting_date || null,
            archive_state: meeting.archive_state || "active",
            topics,
            agenda: {
              id: meeting.id,
              title: meeting.title || ("Pertemuan " + meeting.meeting_number),
              starts_at: meeting.meeting_date || null,
              location_name: meeting.location_name || null,
              topics
            }
          };
        });

      const latestPlaceholders = inventory.latest
        .filter(agenda => !latestRows.some(row => row.agenda_id === agenda.id))
        .map(agenda => ({
          id: "meeting-placeholder-latest-" + agenda.id,
          is_meeting_placeholder: true,
          history_type: "terbaru",
          attendance_method: "",
          attendance_status: "belum_ada_catatan",
          attended_at: null,
          meeting_date: agenda.starts_at || null,
          agenda: {
            id: agenda.id,
            title: agenda.title || "Agenda tanpa judul",
            starts_at: agenda.starts_at || null,
            location_name: agenda.location_name || null
          }
        }));

      const results = [
        ...normalizedLatest,
        ...normalizedMeetings,
        ...normalizedTopics,
        ...historicalPlaceholders,
        ...latestPlaceholders
      ];

      const visibleResults = this.hasManagementRole()
        ? results
        : results.filter(record =>
            (record.archive_state || "active") === "active"
          );

      visibleResults.sort((a, b) => {
        const dateA = new Date(this.getAttendanceTimestamp(a) || 0).getTime();
        const dateB = new Date(this.getAttendanceTimestamp(b) || 0).getTime();
        return dateB - dateA;
      });

      return visibleResults;
    },

    // -----------------------------------------------------
    // 15. MELENGKAPI INFORMASI AGENDA TERBARU
    // -----------------------------------------------------

    async enrichAttendanceRows(records) {
      if (!records.length) {
        return [];
      }

      const client = this.getClient();

      const agendaIds = [
        ...new Set(
          records
            .filter(record =>
              record.history_type === "terbaru"
            )
            .map(record => record.agenda_id)
            .filter(Boolean)
        )
      ];

      const agendaMap = new Map();

      const groups = this.chunkArray(agendaIds, 200);

      for (const group of groups) {
        const { data, error } = await client
          .from("kajian_agenda")
          .select(`
            id,
            title,
            starts_at,
            ends_at,
            location_name
          `)
          .in("id", group);

        if (error) throw error;

        (data || []).forEach(agenda => {
          agendaMap.set(agenda.id, agenda);
        });
      }

      return records.map(record => {
        if (record.history_type !== "terbaru") {
          return record;
        }

        return {
          ...record,
          agenda: agendaMap.get(record.agenda_id) || null
        };
      });
    },

    // -----------------------------------------------------
    // 16. MEMUAT RIWAYAT PRESENSI SESUAI ROLE
    // -----------------------------------------------------

    async loadAttendanceHistory() {
      const scope = await this.getAttendanceScope();

      if (
        scope.type !== "all" &&
        (
          !Array.isArray(scope.memberIds) ||
          !scope.memberIds.length
        )
      ) {
        this.lastAttendanceHistory = [];
        return [];
      }

      const records = await this.getAttendanceRows(
        scope.memberIds
      );

      const enrichedRecords =
        await this.enrichAttendanceRows(records);

      this.lastAttendanceHistory = enrichedRecords;

      return enrichedRecords;
    },

    // -----------------------------------------------------
    // 17. MODAL RIWAYAT KEHADIRAN
    // -----------------------------------------------------

    getModalElement(selector) {
      return document.querySelector(
        `[data-attendance-modal] ${selector}`
      );
    },


    openAttendanceModal(record, mode) {
      const modal = this.getElement(
        "[data-attendance-modal]"
      );

      if (!modal || !record || record.is_meeting_placeholder) return;

      this.activeModalRecord = record;
      this.activeModalMode = mode;

      const title = this.getElement(
        "#attendance-modal-title"
      );

      const content = this.getModalElement(
        "[data-attendance-modal-content]"
      );

      const dateWrap = this.getModalElement(
        "[data-modal-datetime-wrap]"
      );

      const reasonWrap = this.getModalElement(
        "[data-modal-reason-wrap]"
      );

      const notice = this.getModalElement(
        "[data-attendance-modal-notice]"
      );

      const submit = this.getModalElement(
        "[data-modal-submit]"
      );

      const dateInput = this.getElement(
        "#attendance-modal-datetime"
      );

      const reasonInput = this.getElement(
        "#attendance-modal-reason"
      );

      const isLatest = this.isLatestAttendance(record);
      const isHistorical = this.isHistoricalAttendance(record);
      const isAdmin = this.hasManagementRole();

      const isMentor =
        this.currentRoles.includes("mentor") &&
        !isAdmin;

      const isHistoricalMeeting =
        record.history_type === "pertemuan";

      const isHistoricalTopic =
        record.history_type === "topik";

      const historicalTable =
        isHistoricalMeeting
          ? "historical_meeting_attendance"
          : isHistoricalTopic
            ? "historical_topic_attendance"
            : null;

      const canCorrectHistorical =
        isHistorical &&
        !!historicalTable &&
        isAdmin;

      const archiveMode = [
        "suspend",
        "restore",
        "delete"
      ].includes(mode);

      if (title) {
        const modalTitles = {

          view: "Detail Riwayat Kehadiran",
      correct: "Koreksi Waktu Presensi",
      cancel: "Konfirmasi Pembatalan Presensi",
      suspend: "Tangguhkan Arsip Historis",
      restore: "Pulihkan Arsip Historis",
      delete: "Hapus Arsip Historis"
    };

    title.textContent =
      modalTitles[mode] ||
      "Detail Riwayat Kehadiran";
  }

  const fields = [
    [
      "Kegiatan",
      record.agenda?.title ||
      record.meeting?.title ||
      record.topic?.title ||
      "Tidak tersedia"
    ],
    [
      "Tanggal",
      this.formatDate(
        this.getAttendanceTimestamp(record)
      )
    ],
    [
      "Status",
      this.getAttendanceStatusLabel(record)
    ],
    [
      "Jenis Riwayat",
      record.history_type || "Tidak diketahui"
    ],
    [
      "Metode",
      record.attendance_method || "Tidak tersedia"
    ],
    [
      "Anggota",
      record.member?.full_name || "Tidak tersedia"
    ]
  ];

   if (Array.isArray(record.topics) && record.topics.length) {
  fields.push([
    "Materi / Topik Pertemuan",
    record.topics
      .map((topic, index) => `${index + 1}. ${topic.title}`)
      .join("\n")
  ]);
}

  if (content) {
    content.replaceChildren();

    fields.forEach(([label, value]) => {
      const item = document.createElement("div");
      item.className = "attendance-modal__field";

      const heading = document.createElement("label");
      heading.textContent = label;

      const text = document.createElement("div");
      text.textContent = String(value);
      text.style.lineHeight = "1.6";

      item.append(heading, text);
      content.appendChild(item);
    });
  }

  if (dateWrap) {
    dateWrap.hidden = mode !== "correct";
  }

  const requiresReason = [
    "correct",
    "cancel",
    "suspend",
    "restore",
    "delete"
  ].includes(mode);

  if (reasonWrap) {
    reasonWrap.hidden = !requiresReason;
  }

  if (dateInput) {
    // Jika attended_at historis kosong, biarkan input kosong.
    // Jangan mengambil created_at atau meeting_date.
    dateInput.value = this.formatDateTimeLocal(
      this.getAttendanceTimestamp(record)
    );

    dateInput.required = mode === "correct";
  }

  if (reasonInput) {
    reasonInput.value = "";
    reasonInput.required = requiresReason;

    reasonInput.placeholder =
      mode === "cancel"
        ? "Alasan pembatalan wajib diisi..."
        : mode === "suspend"
          ? "Alasan penangguhan arsip wajib diisi..."
          : mode === "restore"
            ? "Alasan pemulihan arsip wajib diisi..."
            : mode === "delete"
              ? "Alasan penghapusan arsip wajib diisi..."
              : "Alasan koreksi wajib diisi...";
  }

  if (notice) {
    notice.hidden = true;
    notice.textContent = "";
  }

  if (submit) {
    const canSubmitLatest =
      mode === "correct" &&
      isLatest &&
      this.canManageAttendance();

    const canSubmitHistorical =
      mode === "correct" &&
      canCorrectHistorical;

    const canCancel =
      mode === "cancel" &&
      isLatest &&
      this.canManageAttendance() &&
      !record.cancelled_at;

    const canManageArchive =
      archiveMode &&
      isHistorical &&
      isAdmin;

    submit.hidden = !(
      canSubmitLatest ||
      canSubmitHistorical ||
      canCancel ||
      canManageArchive
    );

    submit.disabled = false;
    submit.dataset.modalAction = mode;

    if (mode === "correct") {
      submit.textContent = "Simpan Koreksi";
    } else if (mode === "cancel") {
      submit.textContent = "Konfirmasi Pembatalan";
    } else if (mode === "suspend") {
      submit.textContent = "Tangguhkan Arsip";
    } else if (mode === "restore") {
      submit.textContent = "Pulihkan Arsip";
    } else if (mode === "delete") {
      submit.textContent = "Hapus Arsip";
    }

    if (
      mode === "delete" ||
      mode === "cancel"
    ) {
      submit.className =
        "attendance-modal__button attendance-modal__button--danger";
    } else {
      submit.className =
        "attendance-modal__button attendance-modal__button--primary";
    }
  }

  if (archiveMode && notice) {
    notice.hidden = false;

    notice.textContent =
      mode === "suspend"
        ? "Arsip akan ditangguhkan dan tidak ditampilkan kepada pengguna biasa. Data tetap tersimpan."
        : mode === "restore"
          ? "Arsip akan dikembalikan ke status aktif."
          : "Arsip akan diberi status soft delete. Data tidak dihapus secara fisik dan masih dapat dipulihkan.";

  } else if (
    mode === "correct" &&
    canCorrectHistorical &&
    notice
  ) {
    notice.hidden = false;

    notice.textContent =
      record.attended_at
        ? "Koreksi arsip historis. Masukkan tanggal dan waktu kehadiran yang benar berdasarkan bukti atau catatan sumber. Perubahan akan dicatat dalam audit."
        : "Tanggal kehadiran arsip ini belum tercatat. Masukkan tanggal dan waktu sebenarnya berdasarkan bukti atau catatan sumber. Jangan menggunakan tanggal impor atau created_at sebagai pengganti.";

  } else if (isHistorical && notice) {
    notice.hidden = false;

    notice.textContent =
      "Ini merupakan arsip historis. Tanggal kehadiran hanya ditampilkan jika tercatat pada attended_at. Waktu pembuatan atau impor data bukan tanggal kehadiran.";

  } else if (isMentor && notice) {
    notice.hidden = false;

    notice.textContent =
      "Akses Mentor dibatasi pada anggota binaan aktif dan kewenangan yang diberikan backend.";
  }

  modal.hidden = false;
  document.body.style.overflow = "hidden";
},


closeAttendanceModal() {
  const modal = this.getElement(
    "[data-attendance-modal]"
  );

  if (modal) {
    modal.hidden = true;
  }

  document.body.style.overflow = "";

  this.activeModalRecord = null;
  this.activeModalMode = null;
},


    // -----------------------------------------------------
    // 18. SUBMIT MODAL
    // -----------------------------------------------------

    async submitAttendanceModal(event) {
      event.preventDefault();

      const record = this.activeModalRecord;
      const mode = this.activeModalMode;

      if (!record || !mode) return;

      const submit = this.getModalElement(
        "[data-modal-submit]"
      );

      const dateInput = this.getElement(
        "#attendance-modal-datetime"
      );

      const reasonInput = this.getElement(
        "#attendance-modal-reason"
      );

      const reason = reasonInput?.value.trim() || "";

      const archiveMode = [
        "suspend",
        "restore",
        "delete"
      ].includes(mode);

      if (
        !["correct", "cancel"].includes(mode) &&
        !archiveMode
      ) {
        return;
      }

      if (!reason) {
        window.alert("Alasan wajib diisi.");
        reasonInput?.focus();
        return;
      }

      if (reason.length > 1000) {
        window.alert(
          "Alasan maksimal 1000 karakter."
        );
        return;
      }

      if (mode === "correct") {
        const dateValue = dateInput?.value || "";
        const parsedDate = new Date(dateValue);

        if (
          !dateValue ||
          Number.isNaN(parsedDate.getTime())
        ) {
          window.alert(
            "Tanggal dan waktu tidak valid."
          );
          dateInput?.focus();
          return;
        }

        const isHistorical =
          this.isHistoricalAttendance(record);

        if (
          !this.isLatestAttendance(record) &&
          !isHistorical
        ) {
          window.alert(
            "Sumber data presensi tidak dikenali atau tidak dapat dikoreksi."
          );
          return;
        }
      }

      if (mode === "cancel") {
        if (!this.isLatestAttendance(record)) {
          window.alert(
            "Pembatalan ini hanya tersedia untuk presensi QR/Manual."
          );
          return;
        }

        if (record.cancelled_at) {
          window.alert(
            "Presensi ini sudah dibatalkan."
          );
          return;
        }

        if (!this.canManageAttendance()) {
          window.alert(
            "Anda tidak memiliki kewenangan pembatalan presensi."
          );
          return;
        }

        const confirmed = window.confirm(
          "Apakah Anda yakin ingin membatalkan presensi ini?\n\n" +
          "Data tidak dihapus secara fisik dan proses dicatat melalui audit backend."
        );

        if (!confirmed) return;
      }

      if (archiveMode) {
        const isHistorical =
          this.isHistoricalAttendance(record);

        if (
          !isHistorical ||
          !this.hasManagementRole() ||
          !record.archive_table ||
          !record.original_id
        ) {
          window.alert(
            "Data arsip atau kewenangan pengelolaan tidak valid."
          );
          return;
        }

        if (
          ![
            "historical_meeting_attendance",
            "historical_topic_attendance"
          ].includes(record.archive_table)
        ) {
          window.alert(
            "Tabel arsip tidak diizinkan."
          );
          return;
        }

        if (mode === "delete") {
          const confirmed = window.confirm(
            "Yakin ingin memberi status HAPUS pada arsip ini?\n\n" +
            "Data tidak dihapus secara fisik dan masih dapat dipulihkan."
          );

          if (!confirmed) return;
        }
      }

      try {
        if (submit) {
          submit.disabled = true;
          submit.textContent = "Memproses...";
        }

        const api = this.getAPI();

        if (mode === "correct") {
          const newAttendedAt = new Date(
            dateInput.value
          ).toISOString();

          if (this.isLatestAttendance(record)) {
            await api.correctMemberAttendance({
              agenda_id: record.agenda_id,
              member_id: record.member_id,
              new_attended_at: newAttendedAt,
              reason
            });
          } else if (this.isHistoricalAttendance(record)) {
            if (
              typeof api.correctHistoricalMemberAttendance !== "function"
            ) {
              throw new Error(
                "API koreksi arsip historis belum tersedia."
              );
            }

            await api.correctHistoricalMemberAttendance({
              table_name: record.history_table,
              record_id: record.original_id,
              new_attended_at: newAttendedAt,
              reason
            });
          } else {
            throw new Error(
              "Sumber data presensi tidak valid untuk dikoreksi."
            );
          }
        }

        if (mode === "cancel") {
          if (
            typeof api.cancelMemberAttendance !== "function"
          ) {
            throw new Error(
              "API pembatalan presensi belum tersedia."
            );
          }

          await api.cancelMemberAttendance({
            attendance_id: record.id,
            reason
          });
        }

        if (archiveMode) {
          if (
            typeof api.manageHistoricalArchiveState !== "function"
          ) {
            throw new Error(
              "API pengelolaan arsip historis belum tersedia. Periksa presensi-api.js."
            );
          }

          await api.manageHistoricalArchiveState({
            table_name: record.archive_table,
            record_id: record.original_id,
            action: mode,
            reason
          });
        }

        this.closeAttendanceModal();

        await this.refresh();

        console.info(
          "[TARBIYAH PRESENSI] Aksi berhasil:",
          mode
        );

      } catch (error) {
        console.error(
          "[TARBIYAH PRESENSI] Modal action error:",
          error
        );

        window.alert(
          error?.message ||
          "Aksi presensi gagal diproses."
        );

      } finally {
        if (submit) {
          submit.disabled = false;
        }
      }
    },

               reason
          });
        }

        this.closeAttendanceModal();

        await this.refresh();

        console.info(
          "[TARBIYAH PRESENSI] Aksi berhasil:",
          mode
        );

      } catch (error) {
        console.error(
          "[TARBIYAH PRESENSI] Modal action error:",
          error
        );

        window.alert(
          error?.message ||
          "Aksi presensi gagal diproses."
        );

      } finally {
        if (submit) {
          submit.disabled = false;
        }
      }
    },

    // -----------------------------------------------------
    // 19. FORMAT STATUS PRESENSI
    // -----------------------------------------------------

    getAttendanceStatusLabel(record) {
      if (record?.is_meeting_placeholder) {
        return "Belum ada catatan";
      }

      const status = String(
        record.attendance_status || "hadir"
      ).toLowerCase();

      const normalizedStatus = status
        .replace(/[_-]+/g, " ")
        .trim();

      const statusLabels = {
        hadir: "Hadir",
        izin: "Izin",
        sakit: "Sakit",
        alpa: "Alpa",
        alfa: "Alfa",
        alpha: "Alfa",
        "tidak hadir": "Tidak Hadir",
        terlambat: "Terlambat",
        dibatalkan: "Dibatalkan"
      };

      const label =
        statusLabels[normalizedStatus] ||
        normalizedStatus.replace(/\b\w/g, char =>
          char.toUpperCase()
        );

      if (record.history_type === "pertemuan") {
        return label + " — Historis (Pertemuan)";
      }

      if (record.history_type === "topik") {
        return label + " — Historis (Topik)";
      }

      const method = String(
        record.attendance_method || ""
      ).toLowerCase();

      if (method === "qr") {
        return label + " — QR";
      }

      if (method === "manual") {
        return label + " — Manual";
      }

      return label;
    },

    // -----------------------------------------------------
    // 20. AKSI KOREKSI PRESENSI
    // -----------------------------------------------------

    async correctAttendance(record) {
      const api = this.getAPI();

      if (typeof api.correctMemberAttendance !== "function") {
        throw new Error(
          "Fungsi koreksi presensi tidak tersedia pada API."
        );
      }

      if (!this.isLatestAttendance(record)) {
        throw new Error(
          "Data ini bukan presensi QR/Manual yang dapat dikoreksi."
        );
      }

      const currentDate = this.formatDateTimeLocal(
        record.attended_at
      );

      const newDate = window.prompt(
        "Masukkan tanggal dan waktu presensi baru.\n" +
        "Format: YYYY-MM-DDTHH:mm\n" +
        "Waktu mengikuti perangkat yang digunakan.",
        currentDate
      );

      if (newDate === null) return;

      const parsedDate = new Date(newDate);

      if (
        !newDate.trim() ||
        Number.isNaN(parsedDate.getTime())
      ) {
        throw new Error(
          "Tanggal atau waktu koreksi tidak valid."
        );
      }

      const reason = window.prompt(
        "Masukkan alasan koreksi presensi:"
      );

      if (reason === null) return;

      if (!reason.trim()) {
        throw new Error(
          "Alasan koreksi wajib diisi."
        );
      }

      if (reason.trim().length > 1000) {
        throw new Error(
          "Alasan koreksi maksimal 1000 karakter."
        );
      }

      const confirmed = window.confirm(
        "Yakin ingin mengoreksi waktu presensi ini?\n\n" +
        "Waktu lama: " + this.formatDate(record.attended_at) +
        "\nWaktu baru: " + this.formatDate(parsedDate.toISOString())
      );

      if (!confirmed) return;

      const result = await api.correctMemberAttendance({
        agenda_id: record.agenda_id,
        member_id: record.member_id,
        new_attended_at: parsedDate.toISOString(),
        reason: reason.trim()
      });

      console.info(
        "[TARBIYAH PRESENSI] Koreksi presensi berhasil diproses.",
        result
      );

      window.alert(
        "Permintaan koreksi presensi berhasil diproses."
      );

      await this.refresh();

      return result;
    },

    // -----------------------------------------------------
    // 21. AKSI PEMBATALAN PRESENSI
    // -----------------------------------------------------

    async cancelAttendance(record) {
      const api = this.getAPI();

      if (typeof api.cancelMemberAttendance !== "function") {
        throw new Error(
          "Fungsi pembatalan presensi tidak tersedia pada API."
        );
      }

      if (!this.isLatestAttendance(record)) {
        throw new Error(
          "Data ini bukan presensi QR/Manual yang dapat dibatalkan."
        );
      }

      const reason = window.prompt(
        "Masukkan alasan pembatalan presensi:"
      );

      if (reason === null) return;

      if (!reason.trim()) {
        throw new Error(
          "Alasan pembatalan wajib diisi."
        );
      }

      if (reason.trim().length > 1000) {
        throw new Error(
          "Alasan pembatalan maksimal 1000 karakter."
        );
      }

      const confirmed = window.confirm(
        "Yakin ingin membatalkan catatan presensi ini?\n\n" +
        "Data tidak dihapus secara fisik. Pembatalan akan diproses " +
        "melalui mekanisme audit backend."
      );

      if (!confirmed) return;

      const result = await api.cancelMemberAttendance({
        attendance_id: record.id,
        reason: reason.trim()
      });

      console.info(
        "[TARBIYAH PRESENSI] Pembatalan presensi berhasil diproses.",
        result
      );

      window.alert(
        "Permintaan pembatalan presensi berhasil diproses."
      );

      await this.refresh();

      return result;
    },


// -----------------------------------------------------
// 22. RENDER RIWAYAT KEHADIRAN
// -----------------------------------------------------

renderAttendanceHistory(records) {
  const tbody = this.getElement(
    "[data-attendance-history]"
  );

  if (!tbody) return;

  tbody.replaceChildren();

  if (!Array.isArray(records) || !records.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");

    td.colSpan = 3;

    const empty = document.createElement("div");
    empty.className = "attendance-empty";
    empty.textContent =
      "Belum ada catatan presensi yang dapat ditampilkan.";

    td.appendChild(empty);
    tr.appendChild(td);
    tbody.appendChild(tr);

    return;
  }

  records.forEach(record => {
    const tr = document.createElement("tr");

    // -------------------------------------------------
    // KOLOM TANGGAL
    // -------------------------------------------------

    const dateCell = document.createElement("td");

    dateCell.textContent = this.formatDate(
      this.getAttendanceTimestamp(record)
    );

    // -------------------------------------------------
    // KOLOM KEGIATAN DAN DAFTAR TOPIK
    // -------------------------------------------------

    const agendaCell = document.createElement("td");

    const agendaTitle = document.createElement("div");

    agendaTitle.textContent =
      record.agenda?.title || "Agenda tidak tersedia";

    agendaCell.appendChild(agendaTitle);

    // Data topik utama berasal dari record.topics.
    // record.agenda.topics dipertahankan sebagai fallback.
    const meetingTopics =
      record.history_type === "pertemuan"
        ? (
            Array.isArray(record.topics) &&
            record.topics.length
              ? record.topics
              : Array.isArray(record.agenda?.topics)
                ? record.agenda.topics
                : []
          )
        : [];

    if (meetingTopics.length) {
      const topicWrap = document.createElement("div");

      topicWrap.className =
        "attendance-history-topics";

      topicWrap.style.marginTop = "8px";
      topicWrap.style.fontSize = "0.82rem";

      const topicHeading = document.createElement("div");

      topicHeading.textContent =
        "Daftar topik pembahasan";

      topicHeading.style.fontWeight = "600";
      topicHeading.style.marginBottom = "4px";

      const topicList = document.createElement("ol");

      topicList.style.margin = "0";
      topicList.style.paddingLeft = "20px";
      topicList.style.lineHeight = "1.5";

      meetingTopics.forEach(topic => {
        const item = document.createElement("li");

        item.textContent =
          typeof topic === "string"
            ? topic
            : topic?.title || "Topik tidak tersedia";

        topicList.appendChild(item);
      });

      topicWrap.append(
        topicHeading,
        topicList
      );

      agendaCell.appendChild(topicWrap);
    }

    // -------------------------------------------------
    // KOLOM STATUS DAN AKSI
    // -------------------------------------------------

    const statusCell = document.createElement("td");

    const statusLabel = document.createElement("div");

    statusLabel.textContent =
      this.getAttendanceStatusLabel(record);

    statusCell.appendChild(statusLabel);

    const actionContainer = document.createElement("div");

    actionContainer.className =
      "attendance-history-actions";

    const addAction = (label, action) => {
      const button = document.createElement("button");

      button.type = "button";
      button.textContent = label;
      button.dataset.attendanceAction = action;
      button.dataset.attendanceId = String(record.id);

      actionContainer.appendChild(button);
    };

    addAction("Lihat", "view");

    if (
      this.canManageAttendance() &&
      (
        this.isLatestAttendance(record) ||
        this.isHistoricalAttendance(record)
      )
    ) {
      addAction("Koreksi", "correct");

      if (!record.cancelled_at) {
        addAction("Batalkan", "cancel");
      }
    }

    // -------------------------------------------------
    // STATUS ARSIP HISTORIS
    // -------------------------------------------------

    const isHistorical =
      this.isHistoricalAttendance(record);

    const archiveState =
      record.archive_state || "active";

    if (
      isHistorical &&
      this.hasManagementRole()
    ) {
      if (archiveState === "active") {
        addAction("Tangguhkan", "archive-suspend");
        addAction("Hapus", "archive-delete");
      } else {
        addAction("Pulihkan", "archive-restore");
      }

      const archiveLabel =
        document.createElement("small");

      archiveLabel.className =
        "attendance-archive-state";

      archiveLabel.textContent =
        archiveState === "suspended"
          ? "Arsip ditangguhkan"
          : archiveState === "deleted"
            ? "Arsip dihapus (non-permanen)"
            : "Arsip aktif";

      statusCell.appendChild(archiveLabel);
    }

    statusCell.appendChild(actionContainer);

    // -------------------------------------------------
    // MASUKKAN KE TABEL
    // -------------------------------------------------

    tr.append(
      dateCell,
      agendaCell,
      statusCell
    );

        tbody.appendChild(tr);
  });
},


    // -----------------------------------------------------
    // 23. FILTER DAN PENCARIAN RIWAYAT
    // -----------------------------------------------------

    filterAttendanceHistory() {
      const searchInput = this.getElement(
        "[data-attendance-history-search]"
      );

      const filterInput = this.getElement(
        "[data-attendance-history-filter]"
      );

      const keyword = searchInput
        ? searchInput.value.trim().toLowerCase()
        : "";

      const statusFilter = filterInput
        ? filterInput.value.trim().toLowerCase()
        : "";

      let records = [
        ...(this.lastAttendanceHistory || [])
      ];

      if (keyword) {
        records = records.filter(record => {
          const title =
            record.agenda?.title || "";

          const topicSource =
            Array.isArray(record.topics) && record.topics.length
              ? record.topics
              : (record.agenda?.topics || []);

          const topics = topicSource
            .map(topic => typeof topic === "string" ? topic : topic?.title || "")
            .join(" ");

          const date = this.formatDate(
            this.getAttendanceTimestamp(record)
          );

          const method =
            record.attendance_method || "";

          const type =
            record.history_type || "";

          const note =
            record.attendance_note ||
            record.manual_reason ||
            "";

          const status =
            record.attendance_status || "";

          const searchable = [
            title,
            topics,
            date,
            method,
            type,
            note,
            status,
            record.member?.full_name || "",
            record.member?.username || "",
            record.member?.member_number || ""
          ].join(" ").toLowerCase();

          return searchable.includes(keyword);
        });
      }

      if (
        statusFilter &&
        statusFilter !== "all" &&
        statusFilter !== "semua"
      ) {
        records = records.filter(record => {
          const method = String(
            record.attendance_method || ""
          ).toLowerCase();

          const type = String(
            record.history_type || ""
          ).toLowerCase();

          if (statusFilter === "belum_ada_catatan") {
            return !!record.is_meeting_placeholder;
          }

          const status = String(
            record.attendance_status || ""
          )
            .toLowerCase()
            .replace(/[_-]+/g, " ")
            .trim();

          if (statusFilter === "historis") {
            return (
              type === "pertemuan" ||
              type === "topik"
            );
          }

          if (statusFilter === "pertemuan") {
            return type === "pertemuan";
          }

          if (statusFilter === "topik") {
            return type === "topik";
          }

          const normalizedFilter = statusFilter
            .replace(/[_-]+/g, " ")
            .trim();

          const statusAliases = {
            alpha: "alfa",
            "tidak hadir": "tidak hadir"
          };

          const targetStatus =
            statusAliases[normalizedFilter] ||
            normalizedFilter;

          const actualStatus =
            statusAliases[status] || status;

          if (
            [
              "hadir",
              "izin",
              "sakit",
              "alpa",
              "alfa",
              "alpha",
              "tidak hadir",
              "terlambat",
              "dibatalkan"
            ].includes(normalizedFilter)
          ) {
            return actualStatus === targetStatus;
          }

          if (
            normalizedFilter === "qr" ||
            normalizedFilter === "manual"
          ) {
            return method === normalizedFilter;
          }

          return method === normalizedFilter;
        });
      }

      this.renderAttendanceHistory(records);
    },

    // -----------------------------------------------------
    // 24. EVENT FILTER DAN AKSI RIWAYAT
    // -----------------------------------------------------

    bindHistoryEvents() {
      if (this.eventsBound) {
        return;
      }

      const searchInput = this.getElement(
        "[data-attendance-history-search]"
      );

      const filterInput = this.getElement(
        "[data-attendance-history-filter]"
      );

      const tbody = this.getElement(
        "[data-attendance-history]"
      );

      if (searchInput) {
        searchInput.addEventListener(
          "input",
          () => this.filterAttendanceHistory()
        );
      }

      if (filterInput) {
        filterInput.addEventListener(
          "change",
          () => this.filterAttendanceHistory()
        );
      }

      if (tbody) {
        tbody.addEventListener("click", event => {
          const button = event.target.closest(
            "[data-attendance-action]"
          );

          if (!button || !tbody.contains(button)) {
            return;
          }

          const action =
            button.dataset.attendanceAction;

          const attendanceId =
            button.dataset.attendanceId;

          const record = this.lastAttendanceHistory.find(
            item =>
              String(item.id) === String(attendanceId)
          );

          if (!record) {
            window.alert(
              "Data presensi tidak ditemukan. Silakan muat ulang."
            );
            return;
          }

          if (action === "view") {
            this.openAttendanceModal(record, "view");
            return;
          }

          if (action.startsWith("archive-")) {
            if (!this.hasManagementRole()) {
              window.alert(
                "Hanya Admin atau Super Admin yang dapat mengelola arsip."
              );
              return;
            }

            if (action === "archive-suspend") {
              this.openAttendanceModal(record, "suspend");
              return;
            }

            if (action === "archive-restore") {
              this.openAttendanceModal(record, "restore");
              return;
            }

            if (action === "archive-delete") {
              this.openAttendanceModal(record, "delete");
              return;
            }

            return;
          }

          if (!this.canManageAttendance()) {
            window.alert(
              "Anda tidak memiliki akses pengelolaan presensi."
            );
            return;
          }

          if (action === "correct") {
            this.openAttendanceModal(record, "correct");
            return;
          }

          if (action === "cancel") {
            this.openAttendanceModal(record, "cancel");
            return;
          }
        });
      }


const dashboard = this;

// Event modal.
// Gunakan objek Dashboard secara langsung agar
// pemanggilan method tidak bergantung pada konteks event.

const modal = Dashboard.getElement(
  "[data-attendance-modal]"
);

const modalForm = Dashboard.getElement(
  "[data-attendance-modal-form]"
);

if (modal) {
  modal.addEventListener("click", event => {
    const closeButton = event.target.closest
      ? event.target.closest("[data-modal-close]")
      : null;

    if (
      event.target === modal ||
      closeButton
    ) {
      Dashboard.closeAttendanceModal();
    }
  });
}

if (modalForm) {
  modalForm.addEventListener(
    "submit",
    event => Dashboard.submitAttendanceModal(event)
  );
}

document.addEventListener("keydown", event => {
  if (
    event.key === "Escape" &&
    modal &&
    !modal.hidden
  ) {
    Dashboard.closeAttendanceModal();
  }
});

this.eventsBound = true;

    },

    // -----------------------------------------------------
    // 25. AGENDA BERLANGSUNG DAN KEGIATAN MENDATANG
    // -----------------------------------------------------

    async getUpcomingAgendas() {
      const client = this.getClient();

      const now = new Date().toISOString();

      const { data, error } = await client
        .from("kajian_agenda")
        .select(`
          id,
          title,
          speaker_name,
          starts_at,
          ends_at,
          location_name,
          location_address,
          status
        `)
        .eq("status", "published")
        .gte("ends_at", now)
        .order("starts_at", {
          ascending: true
        })
        .limit(5);

      if (error) throw error;

      return data || [];
    },

    // -----------------------------------------------------
    // 26. RENDER JADWAL KEGIATAN
    // -----------------------------------------------------

    renderAgendas(agendas) {
      const container = this.getElement(
        "[data-attendance-events]"
      );

      if (!container) {
        return;
      }

      container.replaceChildren();

      if (
        !Array.isArray(agendas) ||
        !agendas.length
      ) {
        const empty = document.createElement("div");

        empty.className = "attendance-empty";

        empty.textContent =
          "Belum ada agenda yang sedang berlangsung atau akan datang.";

        container.appendChild(empty);

        return;
      }

      agendas.forEach(agenda => {
        const card = document.createElement("article");

        card.className = "attendance-event-item";

        const title = document.createElement("h4");

        title.textContent =
          agenda.title || "Kegiatan Tarbiyah";

        const date = document.createElement("p");

        date.textContent = this.formatDate(
          agenda.starts_at
        );

        const speaker = document.createElement("p");

        speaker.textContent = agenda.speaker_name
          ? "Pemateri: " + agenda.speaker_name
          : "Pemateri belum ditentukan";

        const location = document.createElement("p");

        location.textContent =
          agenda.location_name ||
          agenda.location_address ||
          "Lokasi belum ditentukan";

        card.append(
          title,
          date,
          speaker,
          location
        );

        container.appendChild(card);
      });
    },

    // -----------------------------------------------------
    // 27. REFRESH DASHBOARD
    // -----------------------------------------------------

    async refresh() {
      if (this.isLoading) {
        return;
      }

      this.isLoading = true;

      try {
        this.getAPI();

        const diagnosticTask = (name, promise) =>
          promise.catch(error => {

      console.error(
      `[TARBIYAH PRESENSI] Gagal pada proses: ${name}`,
      {
        name: error?.name,
        message: error?.message,
        code: error?.code,
        details: error?.details,
        hint: error?.hint,
        stack: error?.stack,
        error
      }
    );

    throw error;
  });

const [
  rate,
  agendas,
  history
] = await Promise.all([
  diagnosticTask(
    "getAttendanceRate",
    this.getAttendanceRate()
  ),
  diagnosticTask(
    "getUpcomingAgendas",
    this.getUpcomingAgendas()
  ),
  diagnosticTask(
    "loadAttendanceHistory",
    this.loadAttendanceHistory()
  )
]);

        const attendanceRecords = Array.isArray(history)
          ? history
          : [];

        const now = new Date();

        const monthly = attendanceRecords.filter(record => {
          const value = this.getAttendanceTimestamp(record);

          if (!value) {
            return false;
          }

          const date = new Date(value);

          return (
            !Number.isNaN(date.getTime()) &&
            date.getMonth() === now.getMonth() &&
            date.getFullYear() === now.getFullYear()
          );
        }).length;

        const total = attendanceRecords.length;

        this.setText(
          "[data-attendance-total]",
          this.formatNumber(total)
        );

        this.setText(
          "[data-attendance-month]",
          this.formatNumber(monthly)
        );

        this.setText(
          "[data-attendance-rate]",
          rate === null
            ? "—"
            : rate.toFixed(1).replace(".", ",") + "%"
        );

        this.renderAgendas(agendas);

        this.renderAttendanceHistory(
          attendanceRecords
        );

        this.lastUpdated = new Date();

        console.info(
          "[TARBIYAH PRESENSI] Dashboard berhasil diperbarui.",
          {
            version: this.version,
            total,
            monthly,
            rate,
            upcomingAgendas: agendas.length,

            latestAttendance: attendanceRecords.filter(
              record =>
                record.history_type === "terbaru"
            ).length,

            historicalMeetingAttendance:
              attendanceRecords.filter(
                record =>
                  record.history_type === "pertemuan"
              ).length,

            historicalTopicAttendance:
              attendanceRecords.filter(
                record =>
                  record.history_type === "topik"
              ).length
          }
        );

        return {
          success: true,
          total,
          monthly,
          rate,
          agendas,
          history: attendanceRecords
        };

      } catch (error) {
        console.error(
          "[TARBIYAH PRESENSI] Dashboard error:",
          error
        );

        this.setText(
          "[data-attendance-total]",
          "—"
        );

        this.setText(
          "[data-attendance-month]",
          "—"
        );

        this.setText(
          "[data-attendance-rate]",
          "—"
        );

        const tbody = this.getElement(
          "[data-attendance-history]"
        );

        if (tbody) {
          tbody.replaceChildren();

          const tr = document.createElement("tr");
          const td = document.createElement("td");

          td.colSpan = 3;

          td.textContent =
            "Riwayat presensi gagal dimuat. Periksa koneksi dan izin akses.";

          tr.appendChild(td);
          tbody.appendChild(tr);
        }

        return {
          success: false,
          error
        };

      } finally {
        this.isLoading = false;
      }
    },

    // -----------------------------------------------------
    // 28. INITIALIZE
    // -----------------------------------------------------

    initialize() {
      this.bindHistoryEvents();

      this.refresh();

      document.addEventListener(
        "visibilitychange",
        () => {
          if (!document.hidden) {
            this.refresh();
          }
        }
      );

      window.addEventListener(
        "tarbiyah:attendance-updated",
        () => this.refresh()
      );

      console.info(
        "[TARBIYAH PRESENSI] Dashboard v" +
        this.version +
        " initialized."
      );
    }
  };

  // -------------------------------------------------------
  // 29. PUBLIC OBJECT
  // -------------------------------------------------------

  window.TARBIYAH_PRESENSI_DASHBOARD = Dashboard;

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => Dashboard.initialize(),
      { once: true }
    );
  } else {
    Dashboard.initialize();
  }

})();


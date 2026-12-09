
/* =========================================================
   TARBIYAH — PRESENSI DASHBOARD
   Version : 1.2.0
   Purpose : Statistik, riwayat presensi, dan jadwal kegiatan

   DATABASE:
   - members
   - mentor_assignments
   - kajian_agenda
   - kajian_attendance
   - historical_meetings
   - historical_meeting_attendance
   - historical_topics
   - historical_topic_attendance

   ROLE:
   - super_admin : seluruh riwayat
   - admin       : seluruh riwayat
   - mentor      : riwayat anggota binaan aktif
   - anggota     : riwayat milik sendiri

   RIWAYAT:
   - Presensi QR
   - Presensi Manual
   - Presensi Pertemuan Historis
   - Presensi Topik Historis

   SAFETY:
   - Tidak melakukan INSERT
   - Tidak melakukan UPDATE
   - Tidak melakukan DELETE
   - Tidak mengubah struktur database
   ========================================================= */

(function () {
  "use strict";

  const Dashboard = {

    isLoading: false,
    lastUpdated: null,
    lastAttendanceHistory: [],
    eventsBound: false,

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
      return (
        record.attended_at ||
        record.meeting_date ||
        record.created_at ||
        null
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
            .in("member_id", memberGroup);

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
        completedAgendaIds
      ] = await Promise.all([
        this.getActiveMemberIds(),
        this.getCompletedAgendaIds()
      ]);

      const activeCount = activeMemberIds.length;
      const agendaCount = completedAgendaIds.length;

      if (!activeCount || !agendaCount) {
        return null;
      }

      const actualAttendance =
        await this.getCompletedAttendanceCount(
          completedAgendaIds,
          activeMemberIds
        );

      const possibleAttendance =
        activeCount * agendaCount;

      if (!possibleAttendance) {
        return null;
      }

      return Math.min(
        100,
        (actualAttendance / possibleAttendance) * 100
      );
    },

    // -----------------------------------------------------
    // 10. MENENTUKAN CAKUPAN RIWAYAT BERDASARKAN ROLE
    // -----------------------------------------------------

    async getAttendanceScope() {
      const api = this.getAPI();

      const [
        user,
        roles
      ] = await Promise.all([
        api.getCurrentUser(),
        api.getCurrentRoles()
      ]);

      if (!user || !user.id) {
        throw new Error(
          "Identitas pengguna tidak ditemukan."
        );
      }

      const normalizedRoles = Array.isArray(roles)
        ? roles.map(role =>
            String(
              typeof role === "string"
                ? role
                : role?.role || role?.name || ""
            ).toLowerCase()
          )
        : [];

      // Admin dan Super Admin dapat melihat semua.
      if (
        normalizedRoles.includes("super_admin") ||
        normalizedRoles.includes("admin")
      ) {
        return {
          type: "all",
          memberIds: null
        };
      }

      const client = this.getClient();

      // Mentor hanya melihat anggota binaan aktif.
      if (normalizedRoles.includes("mentor")) {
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

        return {
          type: "mentor",
          memberIds
        };
      }

      // Anggota hanya melihat data miliknya sendiri.
      const { data: member, error: memberError } =
        await client
          .from("members")
          .select("id")
          .eq("user_id", user.id)
          .maybeSingle();

      if (memberError) throw memberError;

      if (!member) {
        return {
          type: "member",
          memberIds: []
        };
      }

      return {
        type: "member",
        memberIds: [member.id]
      };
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
            description
          `)
          .in("id", group);

        if (error) throw error;

        (data || []).forEach(meeting => {
          meetingMap.set(
            meeting.id,
            meeting
          );
        });
      }

      return meetingMap;
    },

    // -----------------------------------------------------
    // 13. MENGAMBIL DETAIL TOPIK HISTORIS
    // -----------------------------------------------------

    async getHistoricalTopics(topicIds) {
      if (!topicIds.length) {
        return new Map();
      }

      const client = this.getClient();
      const topicMap = new Map();

      const groups = this.chunkArray(
        topicIds,
        200
      );

      for (const group of groups) {
        const { data, error } = await client
          .from("historical_topics")
          .select(`
            id,
            meeting_id,
            topic_number,
            title,
            description,
            sort_order
          `)
          .in("id", group);

        if (error) throw error;

        (data || []).forEach(topic => {
          topicMap.set(
            topic.id,
            topic
          );
        });
      }

      return topicMap;
    },

    // -----------------------------------------------------
    // 14. MENGAMBIL SEMUA SUMBER PRESENSI
    // -----------------------------------------------------

    async getAttendanceRows(memberIds) {
      const client = this.getClient();

      // A. Presensi terbaru: QR dan Manual.
      const latestRows = await this.fetchAttendanceTable(
        "kajian_attendance",
        `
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
        `,
        memberIds
      );

      // B. Presensi pertemuan historis.
      const meetingRows = await this.fetchAttendanceTable(
        "historical_meeting_attendance",
        `
          id,
          meeting_id,
          member_id,
          attendance_status,
          attendance_note,
          recorded_by,
          created_at,
          updated_at
        `,
        memberIds
      );

      // C. Presensi topik historis.
      const topicRows = await this.fetchAttendanceTable(
        "historical_topic_attendance",
        `
          id,
          topic_id,
          member_id,
          attendance_status,
          attendance_note,
          recorded_by,
          created_at,
          updated_at
        `,
        memberIds
      );

      // Ambil seluruh ID pertemuan yang diperlukan.
      const meetingIds = [
        ...new Set(
          meetingRows
            .map(row => row.meeting_id)
            .filter(Boolean)
        )
      ];

      // Ambil seluruh ID topik yang diperlukan.
      const topicIds = [
        ...new Set(
          topicRows
            .map(row => row.topic_id)
            .filter(Boolean)
        )
      ];

      // Baca detail pertemuan dan topik.
      const [
        meetingMap,
        topicMap
      ] = await Promise.all([
        this.getHistoricalMeetings(meetingIds),
        this.getHistoricalTopics(topicIds)
      ]);

      // Pertemuan induk juga diperlukan oleh data topik.
      const topicMeetingIds = [
        ...new Set(
          [...topicMap.values()]
            .map(topic => topic.meeting_id)
            .filter(Boolean)
        )
      ];

      const missingMeetingIds = topicMeetingIds.filter(
        id => !meetingMap.has(id)
      );

      if (missingMeetingIds.length) {
        const additionalMeetings =
          await this.getHistoricalMeetings(
            missingMeetingIds
          );

        additionalMeetings.forEach((meeting, id) => {
          meetingMap.set(id, meeting);
        });
      }

      // ---------------------------------------------------
      // Normalisasi presensi pertemuan.
      // ---------------------------------------------------

      const normalizedMeetings = meetingRows.map(row => {
        const meeting = meetingMap.get(
          row.meeting_id
        );

        return {
          ...row,

          // ID unik untuk membedakan sumber data.
          id: "historical-meeting-" + row.id,

          original_id: row.id,

          history_type: "pertemuan",

          attendance_method: "historis",

          attended_at:
            meeting?.meeting_date ||
            row.created_at,

          meeting_date:
            meeting?.meeting_date || null,

          agenda: meeting
            ? {
                id: meeting.id,

                title:
                  meeting.title ||
                  (
                    "Pertemuan " +
                    meeting.meeting_number
                  ),

                starts_at: meeting.meeting_date,

                location_name:
                  meeting.location_name || null
              }
            : {
                id: row.meeting_id,
                title: "Pertemuan historis",
                starts_at: null,
                location_name: null
              }
        };
      });

      // ---------------------------------------------------
      // Normalisasi presensi topik.
      // ---------------------------------------------------

      const normalizedTopics = topicRows.map(row => {
        const topic = topicMap.get(
          row.topic_id
        );

        const meeting = topic
          ? meetingMap.get(topic.meeting_id)
          : null;

        return {
          ...row,

          id: "historical-topic-" + row.id,

          original_id: row.id,

          history_type: "topik",

          attendance_method: "historis",

          attended_at:
            meeting?.meeting_date ||
            row.created_at,

          meeting_date:
            meeting?.meeting_date || null,

          agenda: {
            id: topic?.id || row.topic_id,

            title:
              topic?.title ||
              "Topik historis",

            starts_at:
              meeting?.meeting_date || null,

            location_name:
              meeting?.location_name || null
          }
        };
      });

      // ---------------------------------------------------
      // Normalisasi presensi terbaru.
      // ---------------------------------------------------

      const normalizedLatest = latestRows.map(row => ({
        ...row,
        history_type: "terbaru"
      }));

      // ---------------------------------------------------
      // Gabungkan ketiga sumber.
      // ---------------------------------------------------

      const results = [
        ...normalizedLatest,
        ...normalizedMeetings,
        ...normalizedTopics
      ];

      // Urutkan berdasarkan waktu terbaru.
      results.sort((a, b) => {
        const dateA = new Date(
          this.getAttendanceTimestamp(a) || 0
        ).getTime();

        const dateB = new Date(
          this.getAttendanceTimestamp(b) || 0
        ).getTime();

        return dateB - dateA;
      });

      return results;
    },

    // -----------------------------------------------------
    // 15. MELENGKAPI INFORMASI AGENDA TERBARU
    // -----------------------------------------------------

    async enrichAttendanceRows(records) {
      if (!records.length) {
        return [];
      }

      const client = this.getClient();

      // Hanya agenda terbaru yang perlu dibaca dari
      // tabel kajian_agenda.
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

      const groups = this.chunkArray(
        agendaIds,
        200
      );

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
          agendaMap.set(
            agenda.id,
            agenda
          );
        });
      }

      return records.map(record => {
        if (record.history_type !== "terbaru") {
          return record;
        }

        return {
          ...record,

          agenda:
            agendaMap.get(record.agenda_id) ||
            null
        };
      });
    },

    // -----------------------------------------------------
    // 16. MEMUAT RIWAYAT PRESENSI SESUAI ROLE
    // -----------------------------------------------------

    async loadAttendanceHistory() {
      const scope = await this.getAttendanceScope();

      // Anggota atau Mentor tanpa anggota dalam cakupan.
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

      // Mengambil semua sumber presensi sesuai cakupan.
      const records = await this.getAttendanceRows(
        scope.memberIds
      );

      // Melengkapi agenda terbaru.
      const enrichedRecords =
        await this.enrichAttendanceRows(records);

      this.lastAttendanceHistory = enrichedRecords;

      return enrichedRecords;
    },

    // -----------------------------------------------------
    // 17. FORMAT STATUS PRESENSI
    // -----------------------------------------------------

    getAttendanceStatusLabel(record) {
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
        alfa: "Alfa",
        alpha: "Alfa",
        tidak hadir: "Tidak Hadir",
        terlambat: "Terlambat"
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
    // 18. RENDER RIWAYAT KEHADIRAN
    // -----------------------------------------------------

    renderAttendanceHistory(records) {
      const tbody = this.getElement(
        "[data-attendance-history]"
      );

      if (!tbody) {
        console.warn(
          "[TARBIYAH PRESENSI] Elemen tabel riwayat tidak ditemukan."
        );

        return;
      }

      tbody.replaceChildren();

      if (
        !Array.isArray(records) ||
        !records.length
      ) {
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

        // Kolom tanggal.
        const dateCell = document.createElement("td");

        dateCell.textContent = this.formatDate(
          this.getAttendanceTimestamp(record)
        );

        // Kolom agenda/pertemuan/topik.
        const agendaCell = document.createElement("td");

        agendaCell.textContent =
          record.agenda?.title ||
          "Agenda tidak tersedia";

        // Kolom status.
        const statusCell = document.createElement("td");

        statusCell.textContent =
          this.getAttendanceStatusLabel(record);

        tr.append(
          dateCell,
          agendaCell,
          statusCell
        );

        tbody.appendChild(tr);
      });
    },

    // -----------------------------------------------------
    // 19. FILTER DAN PENCARIAN RIWAYAT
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

      const methodFilter = filterInput
        ? filterInput.value.trim().toLowerCase()
        : "";

      let records = [
        ...(this.lastAttendanceHistory || [])
      ];

      // Pencarian berdasarkan judul, tanggal,
      // metode, tipe riwayat, dan catatan.
      if (keyword) {
        records = records.filter(record => {
          const title =
            record.agenda?.title || "";

          const date = this.formatDate(
            this.getAttendanceTimestamp(record)
          );

          const method =
            record.attendance_method || "";

          const type =
            record.history_type || "";

          const note =
            record.attendance_note || "";

          const status =
            record.attendance_status || "";

          return (
            title.toLowerCase().includes(keyword) ||
            date.toLowerCase().includes(keyword) ||
            method.toLowerCase().includes(keyword) ||
            type.toLowerCase().includes(keyword) ||
            note.toLowerCase().includes(keyword) ||
            status.toLowerCase().includes(keyword)
          );
        });
      }

      // Filter metode dan jenis presensi.
      if (
        methodFilter &&
        methodFilter !== "all" &&
        methodFilter !== "semua"
      ) {
        records = records.filter(record => {
          const method = String(
            record.attendance_method || ""
          ).toLowerCase();

          const type = String(
            record.history_type || ""
          ).toLowerCase();

          if (methodFilter === "historis") {
            return (
              type === "pertemuan" ||
              type === "topik"
            );
          }

          if (methodFilter === "pertemuan") {
            return type === "pertemuan";
          }

          if (methodFilter === "topik") {
            return type === "topik";
          }

          return method === methodFilter;
        });
      }

      this.renderAttendanceHistory(records);
    },

    // -----------------------------------------------------
    // 20. EVENT FILTER RIWAYAT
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

      this.eventsBound = true;
    },

    // -----------------------------------------------------
    // 21. AGENDA BERLANGSUNG DAN KEGIATAN MENDATANG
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
    // 22. RENDER JADWAL KEGIATAN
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
    // 23. REFRESH DASHBOARD
    // -----------------------------------------------------

    async refresh() {
      if (this.isLoading) {
        return;
      }

      this.isLoading = true;

      try {
        this.getAPI();

        const [
          rate,
          agendas,
          history
        ] = await Promise.all([
          this.getAttendanceRate(),
          this.getUpcomingAgendas(),
          this.loadAttendanceHistory()
        ]);

        const attendanceRecords = Array.isArray(history)
          ? history
          : [];

        // Statistik menggunakan seluruh sumber
        // riwayat yang berhasil dibaca.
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
    // 24. INITIALIZE
    // -----------------------------------------------------

    initialize() {
      this.bindHistoryEvents();

      this.refresh();

      // Perbarui saat halaman kembali dibuka.
      document.addEventListener(
        "visibilitychange",
        () => {
          if (!document.hidden) {
            this.refresh();
          }
        }
      );

      // Perbarui setelah presensi berhasil dicatat
      // atau setelah koreksi presensi dilakukan.
      window.addEventListener(
        "tarbiyah:attendance-updated",
        () => this.refresh()
      );

      console.info(
        "[TARBIYAH PRESENSI] Dashboard v1.2.0 initialized."
      );
    }
  };

  // -------------------------------------------------------
  // 25. PUBLIC OBJECT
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


/* =========================================================
   TARBIYAH — PRESENSI DASHBOARD
   Version : 1.1.0
   Purpose : Statistik, riwayat presensi, dan jadwal kegiatan

   Database:
   - members
   - mentor_assignments
   - kajian_agenda
   - kajian_attendance

   Role:
   - super_admin : seluruh riwayat
   - admin       : seluruh riwayat
   - mentor      : riwayat anggota binaan aktif
   - anggota     : riwayat milik sendiri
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
    // 4. TOTAL SELURUH PRESENSI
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
            String(role).toLowerCase()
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
    // 11. MENGAMBIL DATA PRESENSI DENGAN PAGINATION
    // -----------------------------------------------------

    async getAttendanceRows(memberIds) {
      const client = this.getClient();
      const pageSize = 1000;

      let results = [];

      // null berarti Admin/Super Admin.
      // Array berisi ID anggota berarti dibatasi berdasarkan anggota.
      const groups = memberIds === null
        ? [null]
        : this.chunkArray(memberIds, 200);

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
              manual_reason
            `)
            .order("attended_at", {
              ascending: false
            })
            .range(offset, offset + pageSize - 1);

          if (memberGroup !== null) {
            query = query.in(
              "member_id",
              memberGroup
            );
          }

          const { data, error } = await query;

          if (error) throw error;

          const rows = data || [];

          results = results.concat(rows);

          if (rows.length < pageSize) {
            break;
          }

          offset += pageSize;
        }
      }

      // Urutkan seluruh hasil setelah penggabungan.
      results.sort((a, b) => {
        const dateA = new Date(
          a.attended_at || a.created_at || 0
        ).getTime();

        const dateB = new Date(
          b.attended_at || b.created_at || 0
        ).getTime();

        return dateB - dateA;
      });

      return results;
    },

    // -----------------------------------------------------
    // 12. MELENGKAPI INFORMASI AGENDA
    // -----------------------------------------------------

    async enrichAttendanceRows(records) {
      if (!records.length) return [];

      const client = this.getClient();

      const agendaIds = [
        ...new Set(
          records
            .map(record => record.agenda_id)
            .filter(Boolean)
        )
      ];

      if (!agendaIds.length) {
        return records.map(record => ({
          ...record,
          agenda: null
        }));
      }

      const agendaMap = new Map();
      const agendaChunks = this.chunkArray(
        agendaIds,
        200
      );

      for (const group of agendaChunks) {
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

      return records.map(record => ({
        ...record,
        agenda: agendaMap.get(record.agenda_id) || null
      }));
    },

    // -----------------------------------------------------
    // 13. MEMUAT RIWAYAT PRESENSI SESUAI ROLE
    // -----------------------------------------------------

    async loadAttendanceHistory() {
      const scope = await this.getAttendanceScope();

      if (
        scope.type !== "all" &&
        (!scope.memberIds || !scope.memberIds.length)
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
    // 14. RENDER RIWAYAT KEHADIRAN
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

        const dateCell = document.createElement("td");
        dateCell.textContent = this.formatDate(
          record.attended_at || record.created_at
        );

        const agendaCell = document.createElement("td");
        agendaCell.textContent =
          record.agenda?.title ||
          "Agenda tidak tersedia";

        const statusCell = document.createElement("td");

        const method = String(
          record.attendance_method || ""
        ).toLowerCase();

        if (method === "qr") {
          statusCell.textContent = "Hadir — QR";
        } else if (method === "manual") {
          statusCell.textContent = "Hadir — Manual";
        } else {
          statusCell.textContent = "Hadir";
        }

        tr.append(
          dateCell,
          agendaCell,
          statusCell
        );

        tbody.appendChild(tr);
      });
    },

    // -----------------------------------------------------
    // 15. FILTER DAN PENCARIAN RIWAYAT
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

      let records = this.lastAttendanceHistory || [];

      if (keyword) {
        records = records.filter(record => {
          const title = record.agenda?.title || "";

          const date = this.formatDate(
            record.attended_at || record.created_at
          );

          const method =
            record.attendance_method || "";

          return (
            title.toLowerCase().includes(keyword) ||
            date.toLowerCase().includes(keyword) ||
            method.toLowerCase().includes(keyword)
          );
        });
      }

      if (
        methodFilter &&
        methodFilter !== "all" &&
        methodFilter !== "semua"
      ) {
        records = records.filter(record =>
          String(
            record.attendance_method || ""
          ).toLowerCase() === methodFilter
        );
      }

      this.renderAttendanceHistory(records);
    },

    bindHistoryEvents() {
      if (this.eventsBound) return;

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
    // 16. AGENDA BERLANGSUNG DAN KEGIATAN MENDATANG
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
    // 17. RENDER JADWAL KEGIATAN
    // -----------------------------------------------------

    renderAgendas(agendas) {
      const container = this.getElement(
        "[data-attendance-events]"
      );

      if (!container) return;

      container.replaceChildren();

      if (!Array.isArray(agendas) || !agendas.length) {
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
    // 18. REFRESH DASHBOARD
    // -----------------------------------------------------

    async refresh() {
      if (this.isLoading) return;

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

        const now = new Date();

        const monthly = attendanceRecords.filter(record => {
          const date = new Date(
            record.attended_at || record.created_at
          );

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
        this.renderAttendanceHistory(attendanceRecords);

        this.lastUpdated = new Date();

        console.info(
          "[TARBIYAH PRESENSI] Dashboard berhasil diperbarui.",
          {
            total,
            monthly,
            rate,
            upcomingAgendas: agendas.length
          }
        );

        return {
          success: true,
          total,
          monthly,
          rate,
          agendas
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
    // 19. INITIALIZE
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
        "[TARBIYAH PRESENSI] Dashboard initialized."
      );
    }
  };

  // -------------------------------------------------------
  // 20. PUBLIC OBJECT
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

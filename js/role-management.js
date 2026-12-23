/* ============================================================
   TARBIYAH — ROLE MANAGEMENT
   Version : 2.0.1
   File    : js/role-management.js

   Fitur:
   - Menggunakan elemen HTML existing:
     #roleBadge, #roleList, #roleSummary
   - Super Admin: lihat, tambah, cabut Role
   - Admin: tampilan baca-saja jika diizinkan RLS
   - Loading dan error handling
   - Tidak membuat panel duplikat
   - Mempertahankan RPC:
     admin_assign_role(uuid,text)
     admin_revoke_role(uuid,text)

   Changelog v2.0.1:
   - FIX: flag data-processing tidak pernah di-reset
     sehingga tombol Tambah/Cabut Role mati permanen
     setelah satu klik batal/gagal.
   - Semua jalur keluar (return) sekarang melewati
     blok finally yang mereset tombol.
   ============================================================ */

(() => {
  "use strict";

  if (window.__TARBIYAH_ROLE_MANAGEMENT_V2__) return;
  window.__TARBIYAH_ROLE_MANAGEMENT_V2__ = true;

  const VERSION = "2.0.1";

  const ROLE_LABELS = {
    super_admin: "Super Admin",
    admin: "Admin",
    mentor: "Mentor",
    member: "Anggota",
    registered_user: "Pengguna Terdaftar"
  };

  const state = {
    supabase: null,
    currentUser: null,
    currentRole: null,
    isSuperAdmin: false,
    isAdmin: false,
    roles: [],
    users: [],
    loading: false,
    initialized: false
  };

  const log = (...args) =>
    console.log("[TARBIYAH ROLE]", ...args);

  const warn = (...args) =>
    console.warn("[TARBIYAH ROLE]", ...args);

  const errorLog = (...args) =>
    console.error("[TARBIYAH ROLE]", ...args);

  const $ = (selector) => document.querySelector(selector);

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function getClient() {
    if (
      window.TARBIYAH_BACKEND_READY === false ||
      !window.tarbiyahSupabase
    ) {
      throw new Error(
        "Koneksi Supabase belum tersedia. Periksa konfigurasi backend."
      );
    }

    return window.tarbiyahSupabase;
  }

  function getElements() {
    return {
      section: $("#roles"),
      badge: $("#roleBadge"),
      list: $("#roleList"),
      summary: $("#roleSummary")
    };
  }

  function setBadge(message, type = "info") {
    const { badge } = getElements();
    if (!badge) return;

    badge.textContent = message;
    badge.dataset.status = type;
    badge.className = `role-management-badge status-${type}`;
  }

  function setSummary(message) {
    const { summary } = getElements();
    if (!summary) return;

    summary.textContent = message;
  }

  function setListMessage(message, type = "info") {
    const { list } = getElements();
    if (!list) return;

    list.innerHTML = `
      <div class="tarbiyah-role-message ${escapeHTML(type)}">
        ${escapeHTML(message)}
      </div>
    `;
  }

  function normalizeRoleName(role) {
    if (!role) return "";

    if (typeof role === "string") return role;

    if (Array.isArray(role)) {
      return normalizeRoleName(role[0]);
    }

    return role.name || role.role_name || "";
  }

  function normalizeAssignment(row) {
    const roleName = normalizeRoleName(row.roles);

    return {
      id: row.id,
      user_id: row.user_id,
      role_id: row.role_id,
      role_name: roleName
    };
  }

  function getUserDisplayName(user) {
    return (
      user.full_name ||
      user.username ||
      user.email ||
      user.id ||
      "Pengguna"
    );
  }

  async function verifyCurrentUser() {
    const { data, error } = await state.supabase.auth.getUser();

    if (error) throw error;

    const user = data?.user;

    if (!user) {
      throw new Error(
        "Sesi pengguna tidak ditemukan. Silakan login kembali."
      );
    }

    state.currentUser = user;

    const result = await state.supabase
      .from("user_roles")
      .select("role_id, roles(name)")
      .eq("user_id", user.id);

    if (result.error) {
      throw new Error(
        "Tidak dapat memverifikasi Role akun: " + result.error.message
      );
    }

    const assignedRoles = (result.data || [])
      .map((item) => normalizeRoleName(item.roles))
      .filter(Boolean);

    state.isSuperAdmin = assignedRoles.includes("super_admin");
    state.isAdmin = assignedRoles.includes("admin");

    state.currentRole = state.isSuperAdmin
      ? "super_admin"
      : state.isAdmin
        ? "admin"
        : assignedRoles[0] || null;

    if (!state.isSuperAdmin && !state.isAdmin) {
      throw new Error(
        "Akses ditolak. Akun ini tidak memiliki hak akses Admin."
      );
    }

    log("Identitas terverifikasi:", {
      role: state.currentRole,
      superAdmin: state.isSuperAdmin,
      admin: state.isAdmin
    });
  }

  async function loadRoles() {
    const { data, error } = await state.supabase
      .from("roles")
      .select("id, name")
      .order("name", { ascending: true });

    if (error) throw error;

    state.roles = (data || []).filter((role) =>
      Object.prototype.hasOwnProperty.call(
        ROLE_LABELS,
        role.name
      )
    );

    return state.roles;
  }

  async function loadUsers() {
    const profilesResult = await state.supabase
      .from("profiles")
      .select("id, full_name, username")
      .limit(500);

    if (profilesResult.error) {
      throw new Error(
        "Gagal memuat profil pengguna: " +
        profilesResult.error.message
      );
    }

    const assignmentsResult = await state.supabase
      .from("user_roles")
      .select("id, user_id, role_id, roles(name)")
      .limit(2000);

    if (assignmentsResult.error) {
      throw new Error(
        "Gagal memuat data penetapan Role: " +
        assignmentsResult.error.message
      );
    }

    const assignments = (assignmentsResult.data || [])
      .map(normalizeAssignment);

    state.users = (profilesResult.data || []).map((profile) => ({
      ...profile,
      roles: assignments.filter(
        (assignment) => assignment.user_id === profile.id
      )
    }));

    return state.users;
  }

  function renderSummary() {
    const totalUsers = state.users.length;
    const totalRoles = state.roles.length;
    const totalAssignments = state.users.reduce(
      (total, user) => total + user.roles.length,
      0
    );

    setSummary(
      `${totalUsers} pengguna · ${totalRoles} jenis Role · ` +
      `${totalAssignments} penetapan Role`
    );
  }

  function renderUsers() {
    const { list } = getElements();

    if (!list) {
      throw new Error(
        "Elemen #roleList tidak ditemukan pada dashboard-admin.html."
      );
    }

    renderSummary();

    if (!state.users.length) {
      setListMessage("Belum ada data pengguna.", "empty");
      return;
    }

    const canManage = state.isSuperAdmin;

    list.innerHTML = state.users.map((user) => {
      const name = escapeHTML(getUserDisplayName(user));
      const userId = escapeHTML(user.id);

      const assignedRoleNames = user.roles.map(
        (assignment) => assignment.role_name
      );

      const roleBadges = assignedRoleNames.length
        ? assignedRoleNames.map((roleName) => `
            <span class="tarbiyah-role-chip">
              ${escapeHTML(ROLE_LABELS[roleName] || roleName)}
            </span>
          `).join("")
        : `<span class="tarbiyah-role-muted">Belum memiliki Role</span>`;

      let controls = "";

      if (canManage) {
        const availableRoles = state.roles.filter(
          (role) => !assignedRoleNames.includes(role.name)
        );

        const options = availableRoles.map((role) => `
          <option value="${escapeHTML(role.name)}">
            ${escapeHTML(ROLE_LABELS[role.name] || role.name)}
          </option>
        `).join("");

        controls = `
          <div class="tarbiyah-role-actions">
            <select
              class="tarbiyah-role-select"
              data-action="select-role"
              aria-label="Pilih Role untuk ${name}"
            >
              <option value="">Pilih Role...</option>
              ${options}
            </select>

            <button
              type="button"
              class="tarbiyah-role-button"
              data-action="assign"
              data-user-id="${userId}"
              ${availableRoles.length ? "" : "disabled"}
            >
              Tambah Role
            </button>

            ${user.roles.map((assignment) => `
              <button
                type="button"
                class="tarbiyah-role-remove"
                data-action="revoke"
                data-user-id="${userId}"
                data-role-name="${escapeHTML(assignment.role_name)}"
              >
                Cabut ${escapeHTML(
                  ROLE_LABELS[assignment.role_name] ||
                  assignment.role_name
                )}
              </button>
            `).join("")}
          </div>
        `;
      }

      return `
        <article class="tarbiyah-role-user" data-user-id="${userId}">
          <div class="tarbiyah-role-user-info">
            <strong>${name}</strong>
            <small>${userId}</small>
          </div>

          <div class="tarbiyah-role-user-badges">
            ${roleBadges}
          </div>

          ${controls}
        </article>
      `;
    }).join("");
  }

  function injectStyles() {
    if ($("#tarbiyahRoleManagementStyles")) return;

    const style = document.createElement("style");
    style.id = "tarbiyahRoleManagementStyles";

    style.textContent = `
      #roleList .tarbiyah-role-message {
        padding: 14px;
        border-radius: 10px;
        margin: 10px 0;
        font-size: 14px;
      }

      #roleList .tarbiyah-role-message.error {
        color: #b91c1c;
        background: rgba(220, 38, 38, .08);
      }

      #roleList .tarbiyah-role-message.info,
      #roleList .tarbiyah-role-message.empty {
        color: inherit;
        background: rgba(128, 128, 128, .08);
      }

      #roleList .tarbiyah-role-user {
        padding: 14px;
        margin: 10px 0;
        border: 1px solid rgba(128,128,128,.2);
        border-radius: 12px;
        display: grid;
        gap: 10px;
      }

      #roleList .tarbiyah-role-user-info {
        display: grid;
        gap: 4px;
        min-width: 0;
      }

      #roleList .tarbiyah-role-user-info small {
        opacity: .65;
        overflow-wrap: anywhere;
      }

      #roleList .tarbiyah-role-user-badges,
      #roleList .tarbiyah-role-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }

      #roleList .tarbiyah-role-chip {
        display: inline-block;
        padding: 5px 10px;
        border-radius: 20px;
        font-size: 12px;
        background: rgba(16,185,129,.12);
        color: inherit;
      }

      #roleList .tarbiyah-role-muted {
        opacity: .6;
        font-size: 12px;
      }

      #roleList .tarbiyah-role-select,
      #roleList .tarbiyah-role-button,
      #roleList .tarbiyah-role-remove {
        min-height: 36px;
        border-radius: 8px;
        padding: 7px 10px;
        font: inherit;
      }

      #roleList .tarbiyah-role-select {
        max-width: 100%;
      }

      #roleList .tarbiyah-role-button {
        border: 0;
        background: #059669;
        color: white;
        cursor: pointer;
      }

      #roleList .tarbiyah-role-remove {
        border: 1px solid rgba(220,38,38,.4);
        background: transparent;
        color: #dc2626;
        cursor: pointer;
      }

      #roleList button:disabled {
        opacity: .45;
        cursor: not-allowed;
      }
    `;

    document.head.appendChild(style);
  }

  async function refresh() {
    if (state.loading) return;

    state.loading = true;

    setBadge("Memuat data...", "loading");
    setSummary("Sedang mengambil data Role...");
    setListMessage("Memuat daftar pengguna dan Role...");

    try {
      state.supabase = state.supabase || getClient();

      await verifyCurrentUser();

      const { list } = getElements();

      if (!list) {
        throw new Error(
          "Elemen #roleList tidak ditemukan. Periksa dashboard-admin.html."
        );
      }

      await Promise.all([
        loadRoles(),
        loadUsers()
      ]);

      renderUsers();

      setBadge(
        state.isSuperAdmin
          ? "Super Admin"
          : "Admin · Baca Saja",
        "success"
      );

      log("Data berhasil dimuat.", {
        version: VERSION,
        users: state.users.length,
        roles: state.roles.length,
        assignments: state.users.reduce(
          (total, user) => total + user.roles.length,
          0
        )
      });

    } catch (error) {
      errorLog("Gagal memuat Role Management:", error);

      setBadge("Gagal memuat data", "error");
      setSummary("Data Role tidak berhasil dimuat.");
      setListMessage(
        error.message || "Terjadi kesalahan saat memuat data Role.",
        "error"
      );

    } finally {
      state.loading = false;
    }
  }

  async function executeRoleAction(action, userId, roleName) {
    if (!state.isSuperAdmin) {
      throw new Error(
        "Hanya Super Admin yang dapat mengubah penetapan Role."
      );
    }

    if (!userId || !roleName) {
      throw new Error("Data pengguna atau Role tidak valid.");
    }

    const rpcName = action === "assign"
      ? "admin_assign_role"
      : "admin_revoke_role";

    const { data, error } = await state.supabase.rpc(
      rpcName,
      {
        p_user_id: userId,
        p_role_name: roleName
      }
    );

    if (error) throw error;

    if (action === "revoke" && data !== true) {
      throw new Error(
        "Permintaan pencabutan Role tidak berhasil dikonfirmasi oleh server."
      );
    }

    log("Operasi Role berhasil diproses:", {
      action,
      userId,
      roleName
    });

    await refresh();
  }

  // -----------------------------------------------------
  // BLOK 7A — KONFIRMASI TAMBAH / CABUT ROLE
  // Integrasi Modal Konfirmasi TARBIYAH
  // Validasi dan notifikasi tanpa browser alert()
  //
  // PERBAIKAN v2.0.1:
  // - Seluruh handler dibungkus try/finally.
  // - Flag data-processing selalu di-reset di finally.
  // - button.disabled dikembalikan ke false di finally
  //   (jika tombol masih ada di DOM).
  // -----------------------------------------------------

  async function handleListClick(event) {
    const button = event.target.closest(
      "button[data-action]"
    );

    if (!button) return;

    if (!state.isSuperAdmin) return;

    const action = button.dataset.action;
    const userId = button.dataset.userId;

    if (!["assign", "revoke"].includes(action)) return;

    // -------------------------------------------------
    // 1. CEGAH KLIK GANDA
    // -------------------------------------------------

    if (button.dataset.processing === "true") return;

    button.dataset.processing = "true";
    button.disabled = true;

    let resetButton = true;
    let roleSelect = null;
    let roleName = "";
    let card = null;
    let userName = "Pengguna terpilih";
    let roleLabel = "";
    let isAssign = action === "assign";

    try {
      // -----------------------------------------------
      // 2. VALIDASI DATA PENGGUNA
      // -----------------------------------------------

      card = button.closest(".tarbiyah-role-user");

      if (!card || !userId) {
        setBadge("Data pengguna tidak ditemukan.", "error");
        setSummary(
          "Operasi Role dibatalkan karena data pengguna tidak valid."
        );
        return;
      }

      // -----------------------------------------------
      // 3. AMBIL ROLE YANG DIPILIH
      // -----------------------------------------------

      roleName = button.dataset.roleName || "";

      if (isAssign) {
        roleSelect = card.querySelector(
          'select[data-action="select-role"]'
        );

        roleName = roleSelect?.value || "";
      }

      // -----------------------------------------------
      // 4. VALIDASI ROLE
      // -----------------------------------------------

      if (!roleName) {
        setBadge("Silakan pilih Role terlebih dahulu.", "warning");
        setSummary(
          "Penambahan Role belum dapat diproses. " +
          "Pilih Role terlebih dahulu."
        );
        roleSelect?.focus();
        return;
      }

      // -----------------------------------------------
      // 5. PERIKSA MODAL KONFIRMASI
      // -----------------------------------------------

      const confirmModal = window.TARBIYAH_ADMIN_CONFIRM;

      if (
        !confirmModal ||
        typeof confirmModal.show !== "function"
      ) {
        setBadge(
          "Komponen konfirmasi belum tersedia.",
          "error"
        );
        setSummary(
          "Operasi Role dibatalkan. Periksa admin-confirmation.js."
        );
        return;
      }

      // -----------------------------------------------
      // 6. SIAPKAN INFORMASI KONFIRMASI
      // -----------------------------------------------

      userName =
        card.querySelector(
          ".tarbiyah-role-user-info strong"
        )?.textContent?.trim() || "Pengguna terpilih";

      roleLabel = ROLE_LABELS[roleName] || roleName;

      // -----------------------------------------------
      // 7. TAMPILKAN MODAL KONFIRMASI
      // -----------------------------------------------

      let confirmed = false;

      try {
        confirmed = await confirmModal.show({
          eyebrow: "MANAJEMEN HAK AKSES",

          title: isAssign
            ? "Tambah Role"
            : "Cabut Role",

          message: isAssign
            ? "Anda akan menambahkan Role ini kepada pengguna yang dipilih. Pastikan Role dan identitas pengguna sudah benar."
            : "Anda akan mencabut Role dari pengguna yang dipilih. Pastikan tindakan ini memang diperlukan.",

          targetLabel: "Nama Pengguna",

          targetName: userName,

          notice: "Role yang diproses: " + roleLabel,

          icon: isAssign ? "+" : "−",

          variant: isAssign ? "normal" : "danger",

          confirmText: isAssign
            ? "Ya, Tambah Role"
            : "Ya, Cabut Role",

          cancelText: "Batal"
        });

      } catch (modalError) {
        errorLog(
          "Modal konfirmasi Role gagal:",
          modalError
        );
        setBadge(
          "Modal konfirmasi gagal dijalankan.",
          "error"
        );
        setSummary(
          "Operasi Role dibatalkan. Tidak ada perubahan data."
        );
        return;
      }

      if (!confirmed) {
        setBadge("Operasi Role dibatalkan.", "info");
        return;
      }

      // -----------------------------------------------
      // 8. PROSES RPC TAMBAH / CABUT ROLE
      // -----------------------------------------------

      setBadge(
        isAssign
          ? "Sedang menambahkan Role..."
          : "Sedang mencabut Role...",
        "info"
      );

      setSummary(
        "Mohon tunggu, perubahan hak akses sedang diproses."
      );

      await executeRoleAction(
        action,
        userId,
        roleName
      );

      // -----------------------------------------------
      // 9. NOTIFIKASI BERHASIL
      // -----------------------------------------------

      setBadge(
        isAssign
          ? "Role berhasil ditambahkan."
          : "Role berhasil dicabut.",
        "success"
      );

      setSummary(
        (isAssign
          ? "Role berhasil ditambahkan: "
          : "Role berhasil dicabut: ") +
        roleLabel +
        " — " +
        userName
      );

      // Setelah refresh(), tombol lama sudah tidak ada
      // di DOM. Tidak perlu reset ulang.
      resetButton = false;

    } catch (error) {
      errorLog("Operasi Role gagal:", error);

      setBadge(
        isAssign
          ? "Gagal menambahkan Role."
          : "Gagal mencabut Role.",
        "error"
      );

      setSummary(
        error?.message ||
        "Terjadi kesalahan saat memproses perubahan Role."
      );

    } finally {
      // -----------------------------------------------
      // 10. SELALU RESET STATUS TOMBOL
      // -----------------------------------------------

      if (resetButton && button.isConnected) {
        button.disabled = false;
      }

      if (button.isConnected) {
        delete button.dataset.processing;
      } else {
        // Tombol sudah diganti oleh render ulang;
        // pastikan tidak ada referensi yang tersisa.
        delete button.dataset.processing;
      }
    }
  }

  function bindEvents() {
    const { list } = getElements();

    if (!list || list.dataset.roleManagementBound === "true") {
      return;
    }

    list.addEventListener("click", handleListClick);
    list.dataset.roleManagementBound = "true";
  }

  async function initialize() {
    if (state.initialized) return;

    state.initialized = true;

    injectStyles();

    const elements = getElements();

    if (!elements.section) {
      warn("Bagian #roles tidak ditemukan.");
      return;
    }

    if (!elements.list) {
      errorLog("Elemen #roleList tidak ditemukan.");
      setBadge("Elemen HTML tidak ditemukan", "error");
      setSummary("Periksa elemen Role Management pada dashboard.");
      return;
    }

    bindEvents();

    try {
      state.supabase = getClient();
      await refresh();
    } catch (error) {
      errorLog("Inisialisasi gagal:", error);
      setBadge("Inisialisasi gagal", "error");
      setSummary(error.message);
      setListMessage(error.message, "error");
    }
  }

  window.TARBIYAH_ROLE_MANAGEMENT = {
    version: VERSION,
    refresh,
    getState() {
      return {
        version: VERSION,
        currentUser: state.currentUser,
        currentRole: state.currentRole,
        isSuperAdmin: state.isSuperAdmin,
        isAdmin: state.isAdmin,
        users: state.users.length,
        roles: state.roles.length,
        loading: state.loading
      };
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      initialize,
      { once: true }
    );
  } else {
    initialize();
  }

  log(`Role Management v${VERSION} siap.`);
})();

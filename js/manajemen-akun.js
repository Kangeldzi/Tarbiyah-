
/* ============================================================
   TARBIYAH — MANAJEMEN AKUN SUPER ADMIN
   File    : js/manajemen-akun.js
   Versi   : 2.0.0 FINAL TERPADU

   Fitur:
   - Menunggu sesi Auth Guard tanpa redirect prematur
   - Verifikasi role Super Admin
   - Menampilkan seluruh akun dari Edge Function
   - Tombol Nonaktifkan untuk seluruh akun yang memenuhi syarat
   - Aktivasi kembali akun nonaktif
   - Filter nama, email, status, dan role
   - Ringkasan akun
   - Riwayat audit
   - Konfirmasi dan alasan perubahan status
   - Tidak menyediakan penghapusan permanen

   Backend:
   - manage-account-directory
   - manage-account-status

   Keamanan:
   - Tidak menggunakan service_role di frontend
   - Tidak mengubah database secara langsung
   - Tidak mengubah status sebelum backend mengonfirmasi
============================================================ */

(() => {
  "use strict";

  // ---------------------------------------------------------
  // 1. PENCEGAH INISIALISASI GANDA
  // ---------------------------------------------------------

  if (window.__TARBIYAH_ACCOUNT_MANAGER_V2__) {
    console.warn("[TARBIYAH ACCOUNT] Script sudah aktif.");
    return;
  }

  window.__TARBIYAH_ACCOUNT_MANAGER_V2__ = {
    version: "2.0.0",
    initialized: false,
    authorized: false,
    status: "waiting-session"
  };

  // ---------------------------------------------------------
  // 2. KONFIGURASI
  // ---------------------------------------------------------

  const SUPER_ADMIN_ROLE_ID =
    "a5b51e62-4068-4a8d-835f-b14ff8af4b0c";

  const INITIAL_SUPER_ADMIN_ID =
    "efe7bc11-0f70-4abf-a30d-d02e2716a115";

  const DIRECTORY_FUNCTION =
    "manage-account-directory";

  const STATUS_FUNCTION =
    "manage-account-status";

  // ---------------------------------------------------------
  // 3. STATE
  // ---------------------------------------------------------

  const state = {
    client: null,
    user: null,
    accounts: [],
    selectedAccount: null,
    selectedAction: null,
    initialized: false,
    initializing: false,
    loadingAccounts: false,
    loadingAudit: false,
    submitting: false
  };

  // ---------------------------------------------------------
  // 4. HELPER DOM
  // ---------------------------------------------------------

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const el = {
    message: $("#accountMessage"),
    list: $("#accountList"),

    search: $("#accountSearch"),
    status: $("#statusFilter"),
    role: $("#roleFilter"),

    dialog: $("#statusDialog"),
    form: $("#statusForm"),
    reason: $("#statusReason"),
    dialogTitle: $("#dialogTitle"),
    dialogAccount: $("#dialogAccount"),
    confirm: $("#confirmStatus"),

    audit: $("#auditList"),

    total: $("#totalAccounts"),
    active: $("#activeAccounts"),
    inactive: $("#inactiveAccounts"),
    superAdmins: $("#superAdminAccounts"),

    refreshAccounts: $("#refreshAccounts"),
    refreshAudit: $("#refreshAudit"),
    cancelStatus: $("#cancelStatus"),
    toastRegion: $("#toastRegion")
  };

  // ---------------------------------------------------------
  // 5. VALIDASI ELEMEN HTML
  // ---------------------------------------------------------

  function validateElements() {
    const required = [
      ["accountMessage", el.message],
      ["accountList", el.list],
      ["accountSearch", el.search],
      ["statusFilter", el.status],
      ["roleFilter", el.role],
      ["statusDialog", el.dialog],
      ["statusForm", el.form],
      ["statusReason", el.reason],
      ["dialogTitle", el.dialogTitle],
      ["dialogAccount", el.dialogAccount],
      ["confirmStatus", el.confirm],
      ["auditList", el.audit]
    ];

    const missing = required
      .filter(([, element]) => !element)
      .map(([id]) => id);

    if (missing.length) {
      throw new Error(
        "Elemen HTML manajemen akun tidak ditemukan: " +
        missing.join(", ")
      );
    }
  }

  // ---------------------------------------------------------
  // 6. NOTIFIKASI
  // ---------------------------------------------------------

  function notify(message, type = "info") {
    if (!el.toastRegion) {
      console.log("[TARBIYAH ACCOUNT]", message);
      return;
    }

    const item = document.createElement("div");

    item.className = "toast";
    item.dataset.type = type;
    item.textContent = message;

    el.toastRegion.appendChild(item);

    window.setTimeout(() => {
      item.remove();
    }, 4500);
  }

  function setMessage(message) {
    if (el.message) {
      el.message.textContent = message;
    }
  }

  // ---------------------------------------------------------
  // 7. HELPER DATA
  // ---------------------------------------------------------

  function normalize(value) {
    return String(value ?? "")
      .trim()
      .toLowerCase();
  }

  function formatDate(value) {
    if (!value) return "Belum tersedia";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "Belum tersedia";
    }

    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Jakarta"
    }).format(date);
  }

  function roleLabel(role) {
    const labels = {
      super_admin: "SUPER ADMIN",
      admin: "ADMIN",
      mentor: "MENTOR",
      member: "ANGGOTA",
      registered_user: "PENGGUNA TERDAFTAR"
    };

    return labels[role] || role;
  }

  function appendText(parent, tag, className, value) {
    const node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    node.textContent = value ?? "";

    parent.appendChild(node);

    return node;
  }

  function getAccountRoles(account) {
    return Array.isArray(account?.roles)
      ? account.roles
      : [];
  }

  // ---------------------------------------------------------
  // 8. VALIDASI SUPABASE CLIENT
  // ---------------------------------------------------------

  function getClient() {
    const client = window.tarbiyahSupabase;

    if (
      !client ||
      !client.auth ||
      !client.from ||
      !client.functions ||
      typeof client.functions.invoke !== "function"
    ) {
      throw new Error(
        "Supabase Client belum siap. Periksa urutan script HTML."
      );
    }

    return client;
  }

  // ---------------------------------------------------------
  // 9. AMBIL SESI DARI AUTH GUARD
  // ---------------------------------------------------------

  function getGuardSession() {
    const session = window.TARBIYAH_SESSION;

    if (
      !session ||
      session.ready !== true ||
      !session.user ||
      !session.user.id
    ) {
      return null;
    }

    if (session.accountStatus !== "active") {
      return null;
    }

    return session;
  }

  // ---------------------------------------------------------
  // 10. VERIFIKASI SUPER ADMIN
  // ---------------------------------------------------------

  async function verifySuperAdmin() {
    state.client = getClient();

    const guarded = getGuardSession();

    if (!guarded) {
      throw new Error(
        "Sesi belum siap atau status akun tidak aktif."
      );
    }

    state.user = guarded.user;

    const { data, error } = await state.client
      .from("user_roles")
      .select("role_id")
      .eq("user_id", state.user.id);

    if (error) {
      console.error(
        "[TARBIYAH ACCOUNT] Pemeriksaan role gagal:",
        error
      );

      throw new Error(
        "Gagal memverifikasi role Super Admin: " +
        error.message
      );
    }

    const allowed = (data || []).some(
      row => row.role_id === SUPER_ADMIN_ROLE_ID
    );

    if (!allowed) {
      throw new Error(
        "Akses ditolak. Halaman ini khusus Super Admin."
      );
    }

    state.user = guarded.user;

    window.__TARBIYAH_ACCOUNT_MANAGER_V2__.authorized =
      true;

    console.info(
      "[TARBIYAH ACCOUNT] Super Admin terverifikasi:",
      state.user.id
    );

    return true;
  }

  // ---------------------------------------------------------
  // 11. PEMANGGIL EDGE FUNCTION DAFTAR AKUN
  // ---------------------------------------------------------

  async function invokeDirectory(action) {
    const { data, error } =
      await state.client.functions.invoke(
        DIRECTORY_FUNCTION,
        {
          body: { action }
        }
      );

    if (error) {
      throw new Error(
        data?.message ||
        error.message ||
        "Gagal menghubungi layanan direktori akun."
      );
    }

    if (!data || data.success !== true) {
      throw new Error(
        data?.message ||
        "Backend tidak mengonfirmasi permintaan direktori."
      );
    }

    return data;
  }

  // ---------------------------------------------------------
  // 12. RINGKASAN AKUN
  // ---------------------------------------------------------

  function updateSummary() {
    const accounts = state.accounts;

    const total = accounts.length;

    const active = accounts.filter(
      account => account.status === "active"
    ).length;

    const inactive = accounts.filter(
      account => account.status === "inactive"
    ).length;

    const superAdmins = accounts.filter(
      account => getAccountRoles(account)
        .includes("super_admin")
    ).length;

    if (el.total) el.total.textContent = total;
    if (el.active) el.active.textContent = active;
    if (el.inactive) el.inactive.textContent = inactive;
    if (el.superAdmins) el.superAdmins.textContent = superAdmins;
  }

  // ---------------------------------------------------------
  // 13. FILTER AKUN
  // ---------------------------------------------------------

  function getFilteredAccounts() {
    const query = normalize(el.search.value);
    const status = el.status.value;
    const role = el.role.value;

    return state.accounts.filter(account => {
      const searchable = [
        account.full_name,
        account.email,
        account.id,
        account.username
      ]
        .map(normalize)
        .join(" ");

      const matchQuery =
        !query || searchable.includes(query);

      const matchStatus =
        status === "all" || account.status === status;

      const roles = getAccountRoles(account);

      const matchRole =
        role === "all" || roles.includes(role);

      return matchQuery && matchStatus && matchRole;
    });
  }

  // ---------------------------------------------------------
  // 14. PERLINDUNGAN AKUN
  // ---------------------------------------------------------

  function canManageAccount(account) {
    if (!account || !account.id) return false;

    // Tidak boleh mengubah akun sendiri.
    if (account.id === state.user?.id) return false;

    // Lindungi Super Admin utama.
    if (account.id === INITIAL_SUPER_ADMIN_ID) return false;

    if (account.is_initial_super_admin === true) {
      return false;
    }

    // Lindungi seluruh akun Super Admin.
    if (
      getAccountRoles(account).includes("super_admin")
    ) {
      return false;
    }

    return true;
  }

  // ---------------------------------------------------------
  // 15. RENDER DAFTAR AKUN
  // ---------------------------------------------------------

  function renderAccounts() {
    const accounts = getFilteredAccounts();

    el.list.replaceChildren();

    if (!accounts.length) {
      appendText(
        el.list,
        "div",
        "message",
        "Tidak ada akun yang sesuai dengan pencarian atau filter."
      );

      return;
    }

    accounts.forEach(account => {
      const card = document.createElement("article");

      card.className = "account-card";
      card.dataset.userId = account.id;

      const details = document.createElement("div");

      appendText(
        details,
        "div",
        "account-name",
        account.full_name || "Nama belum tersedia"
      );

      appendText(
        details,
        "div",
        "account-email",
        account.email || "Email tidak tersedia"
      );

      appendText(
        details,
        "div",
        "account-id",
        "UUID: " + account.id
      );

      appendText(
        details,
        "div",
        "account-meta",
        "Terdaftar: " + formatDate(account.created_at)
      );

      appendText(
        details,
        "div",
        "account-meta",
        "Login terakhir: " + formatDate(account.last_sign_in_at)
      );

      const badges = document.createElement("div");

      badges.className = "account-badges";

      appendText(
        badges,
        "span",
        "account-badge " +
          (account.status === "active" ? "active" : "inactive"),
        account.status === "active" ? "AKTIF" : "NONAKTIF"
      );

      getAccountRoles(account).forEach(role => {
        appendText(
          badges,
          "span",
          "account-badge",
          roleLabel(role)
        );
      });

      details.appendChild(badges);

      if (account.status === "inactive") {
        appendText(
          details,
          "div",
          "account-meta",
          "Alasan terakhir: " +
            (account.status_reason || "Tidak tersedia")
        );

        appendText(
          details,
          "div",
          "account-meta",
          "Status diubah: " +
            formatDate(account.status_changed_at)
        );
      }

      const actions = document.createElement("div");

      actions.className = "account-actions";

      if (!canManageAccount(account)) {
        appendText(
          actions,
          "span",
          "account-badge",
          "DILINDUNGI"
        );
      } else {
        const button = document.createElement("button");

        button.type = "button";

        if (account.status === "active") {
          button.className = "deactivate";
          button.textContent = "Nonaktifkan";

          button.addEventListener("click", () => {
            openStatusDialog(account, "deactivate");
          });
        } else {
          button.className = "reactivate";
          button.textContent = "Aktifkan kembali";

          button.addEventListener("click", () => {
            openStatusDialog(account, "reactivate");
          });
        }

        actions.appendChild(button);
      }

      card.append(details, actions);

      el.list.appendChild(card);
    });
  }

  // ---------------------------------------------------------
  // 16. MEMUAT SELURUH AKUN
  // ---------------------------------------------------------

  async function loadAccounts() {
    if (state.loadingAccounts) return;

    state.loadingAccounts = true;

    setMessage("Memuat seluruh akun...");

    el.list.replaceChildren();

    try {
      const result = await invokeDirectory("list");

      if (!Array.isArray(result.accounts)) {
        throw new Error(
          "Format daftar akun dari backend tidak valid."
        );
      }

      state.accounts = result.accounts.map(account => ({
        ...account,
        roles: getAccountRoles(account)
      }));

      updateSummary();

      renderAccounts();

      setMessage(
        `Berhasil memuat ${state.accounts.length} akun.`
      );

      console.info(
        "[TARBIYAH ACCOUNT] Jumlah akun:",
        state.accounts.length
      );

      console.info(
        "[TARBIYAH ACCOUNT] Akun yang dapat dikelola:",
        state.accounts.filter(canManageAccount).length
      );

    } catch (error) {
      console.error(
        "[TARBIYAH ACCOUNT] Gagal memuat akun:",
        error
      );

      setMessage(error.message);

      notify(error.message, "error");

    } finally {
      state.loadingAccounts = false;
    }
  }

  // ---------------------------------------------------------
  // 17. BUKA DIALOG PERUBAHAN STATUS
  // ---------------------------------------------------------

  function openStatusDialog(account, action) {
    if (!canManageAccount(account)) {
      notify(
        "Akun ini dilindungi dan tidak dapat diubah.",
        "error"
      );

      return;
    }

    if (
      action !== "deactivate" &&
      action !== "reactivate"
    ) {
      return;
    }

    state.selectedAccount = account;
    state.selectedAction = action;

    el.reason.value = "";

    el.dialogTitle.textContent =
      action === "deactivate"
        ? "Nonaktifkan Akun"
        : "Aktifkan Kembali Akun";

    el.dialogAccount.textContent =
      `${account.full_name || "Tanpa nama"} — ` +
      `${account.email || "Tanpa email"} — ` +
      `UUID: ${account.id}`;

    el.confirm.textContent =
      action === "deactivate"
        ? "Nonaktifkan akun"
        : "Aktifkan kembali";

    el.confirm.disabled = false;

    if (!el.dialog.open) {
      el.dialog.showModal();
    }
  }

  // ---------------------------------------------------------
  // 18. KIRIM PERUBAHAN STATUS KE BACKEND
  // ---------------------------------------------------------

  async function submitStatus(event) {
    event.preventDefault();

    if (state.submitting) return;

    const account = state.selectedAccount;
    const action = state.selectedAction;
    const reason = el.reason.value.trim();

    if (!account || !action) {
      notify("Data akun belum dipilih.", "error");
      return;
    }

    if (!canManageAccount(account)) {
      notify(
        "Akun ini dilindungi dan tidak dapat diubah.",
        "error"
      );

      el.dialog.close();

      return;
    }

    if (reason.length < 5 || reason.length > 500) {
      notify(
        "Alasan wajib diisi antara 5 sampai 500 karakter.",
        "error"
      );

      el.reason.focus();

      return;
    }

    const confirmation =
      action === "deactivate"
        ? `Nonaktifkan akun ${account.full_name || account.email}?`
        : `Aktifkan kembali akun ${account.full_name || account.email}?`;

    if (!window.confirm(confirmation)) return;

    state.submitting = true;

    el.confirm.disabled = true;
    el.confirm.textContent = "Memproses...";

    try {
      const { data, error } =
        await state.client.functions.invoke(
          STATUS_FUNCTION,
          {
            body: {
              action,
              target_user_id: account.id,
              reason
            }
          }
        );

      if (error) {
        throw new Error(
          data?.message ||
          error.message ||
          "Permintaan perubahan status gagal."
        );
      }

      if (!data || data.success !== true) {
        throw new Error(
          data?.message ||
          "Backend belum mengonfirmasi perubahan status."
        );
      }

      el.dialog.close();

      notify(
        action === "deactivate"
          ? "Backend mengonfirmasi akun telah dinonaktifkan."
          : "Backend mengonfirmasi akun telah diaktifkan kembali.",
        "success"
      );

      state.selectedAccount = null;
      state.selectedAction = null;

      await loadAccounts();
      await loadAudit();

    } catch (error) {
      console.error(
        "[TARBIYAH ACCOUNT STATUS]",
        error
      );

      notify(error.message, "error");

    } finally {
      state.submitting = false;

      el.confirm.disabled = false;

      el.confirm.textContent =
        action === "deactivate"
          ? "Nonaktifkan akun"
          : "Aktifkan kembali";
    }
  }

  // ---------------------------------------------------------
  // 19. MEMUAT RIWAYAT AUDIT
  // ---------------------------------------------------------

  async function loadAudit() {
    if (state.loadingAudit) return;

    state.loadingAudit = true;

    el.audit.textContent = "Memuat riwayat audit...";

    try {
      const result = await invokeDirectory("audit");

      const records = Array.isArray(result.audit)
        ? result.audit
        : [];

      el.audit.replaceChildren();

      if (!records.length) {
        appendText(
          el.audit,
          "div",
          "message",
          "Belum ada catatan perubahan status akun."
        );

        return;
      }

      records.forEach(record => {
        const item = document.createElement("article");

        item.className = "audit-item";

        const actionLabel =
          record.action === "deactivated"
            ? "AKUN DINONAKTIFKAN"
            : "AKUN DIAKTIFKAN KEMBALI";

        appendText(
          item,
          "strong",
          "",
          actionLabel
        );

        appendText(
          item,
          "p",
          "",
          "Target UUID: " + record.target_user_id
        );

        appendText(
          item,
          "p",
          "",
          "Pelaksana UUID: " + record.actor_user_id
        );

        appendText(
          item,
          "p",
          "",
          "Alasan: " + (record.reason || "Tidak tersedia")
        );

        appendText(
          item,
          "small",
          "",
          formatDate(record.created_at)
        );

        el.audit.appendChild(item);
      });

    } catch (error) {
      console.error(
        "[TARBIYAH ACCOUNT AUDIT]",
        error
      );

      el.audit.textContent = error.message;

      notify(error.message, "error");

    } finally {
      state.loadingAudit = false;
    }
  }

  // ---------------------------------------------------------
  // 20. EVENT LISTENER HALAMAN
  // ---------------------------------------------------------

  function bindEvents() {
    el.refreshAccounts.addEventListener(
      "click",
      loadAccounts
    );

    el.refreshAudit.addEventListener(
      "click",
      loadAudit
    );

    el.search.addEventListener(
      "input",
      renderAccounts
    );

    el.status.addEventListener(
      "change",
      renderAccounts
    );

    el.role.addEventListener(
      "change",
      renderAccounts
    );

    el.form.addEventListener(
      "submit",
      submitStatus
    );

    el.cancelStatus.addEventListener(
      "click",
      () => {
        el.dialog.close();
      }
    );

    el.dialog.addEventListener(
      "click",
      event => {
        if (event.target === el.dialog) {
          el.dialog.close();
        }
      }
    );
  }

  // ---------------------------------------------------------
  // 21. INISIALISASI UTAMA
  // ---------------------------------------------------------

  async function initialize() {
    if (state.initialized || state.initializing) {
      return;
    }

    state.initializing = true;

    window.__TARBIYAH_ACCOUNT_MANAGER_V2__.status =
      "initializing";

    try {
      validateElements();

      await verifySuperAdmin();

      bindEvents();

      await loadAccounts();

      await loadAudit();

      state.initialized = true;

      window.__TARBIYAH_ACCOUNT_MANAGER_V2__.initialized =
        true;

      window.__TARBIYAH_ACCOUNT_MANAGER_V2__.status =
        "ready";

      document.body.classList.remove("auth-pending");

      console.info(
        "[TARBIYAH ACCOUNT MANAGER] Versi 2.0.0 aktif."
      );

    } catch (error) {
      console.error(
        "[TARBIYAH ACCOUNT MANAGER] Inisialisasi gagal:",
        error
      );

      window.__TARBIYAH_ACCOUNT_MANAGER_V2__.status =
        "error";

      window.__TARBIYAH_ACCOUNT_MANAGER_V2__.error =
        error.message;

      if (el.message) {
        setMessage(error.message);
      }

      if (el.list) {
        el.list.replaceChildren();

        appendText(
          el.list,
          "div",
          "message",
          error.message
        );
      }

      document.body.classList.remove("auth-pending");

      notify(error.message, "error");

      // Penting:
      // Jangan melakukan redirect manual ke login/dashboard.
      // Auth Guard tetap menjadi pengelola autentikasi.
      // Akses data tetap dilindungi oleh verifikasi Super Admin
      // dan otorisasi Edge Function di backend.

    } finally {
      state.initializing = false;
    }
  }

  // ---------------------------------------------------------
  // 22. MENUNGGU AUTH GUARD TANPA REDIRECT PREMATUR
  // ---------------------------------------------------------

  function waitForSession() {
    const session = getGuardSession();

    if (session) {
      initialize();
      return;
    }

    window.__TARBIYAH_ACCOUNT_MANAGER_V2__.status =
      "waiting-session";

    setMessage(
      "Menunggu verifikasi sesi dan status akun..."
    );

    // Jika sesi belum siap, tunggu event sesi valid.
    // Event authenticated:false tidak boleh memicu redirect
    // dari halaman ini.
    document.addEventListener(
      "tarbiyah:session-ready",
      event => {
        if (event.detail?.authenticated === true) {
          initialize();
        }
      }
    );

    document.addEventListener(
      "tarbiyah:auth-state-changed",
      event => {
        if (event.detail?.authenticated === true) {
          initialize();
        }

        // Tidak melakukan redirect ketika false.
        // Auth Guard menangani sesi yang tidak valid.
      }
    );

    // Periksa ulang state setelah listener terpasang,
    // untuk menghindari event yang terlewat.
    if (getGuardSession()) {
      initialize();
    }
  }

  // ---------------------------------------------------------
  // 23. MULAI
  // ---------------------------------------------------------

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      waitForSession,
      { once: true }
    );
  } else {
    waitForSession();
  }

})();

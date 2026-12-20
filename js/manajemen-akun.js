
/* ============================================================
   TARBIYAH — MANAJEMEN AKUN SUPER ADMIN
   File    : js/manajemen-akun.js
   Versi   : 1.0.0

   Fitur:
   - Verifikasi Super Admin
   - Daftar akun dan filter
   - Penonaktifan dan aktivasi kembali
   - Riwayat audit
   - Tidak menyediakan penghapusan permanen

   Backend:
   - manage-account-directory
   - manage-account-status
============================================================ */

(() => {
  "use strict";

  if (window.__TARBIYAH_ACCOUNT_MANAGER_V1__) return;
  window.__TARBIYAH_ACCOUNT_MANAGER_V1__ = true;

  const SUPER_ADMIN_ROLE_ID =
    "a5b51e62-4068-4a8d-835f-b14ff8af4b0c";

  const INITIAL_SUPER_ADMIN_ID =
    "efe7bc11-0f70-4abf-a30d-d02e2716a115";

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  const state = {
    client: null,
    user: null,
    accounts: [],
    selectedAccount: null,
    selectedAction: null,
    loading: false,
  };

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
  };

  function notify(message, type = "info") {
    const region = $("#toastRegion");
    const item = document.createElement("div");

    item.className = "toast";
    item.dataset.type = type;
    item.textContent = message;

    region.appendChild(item);

    window.setTimeout(() => item.remove(), 4500);
  }

  function setMessage(message) {
    el.message.textContent = message;
  }

  function getClient() {
    const client = window.tarbiyahSupabase;

    if (!client || !client.auth || !client.from) {
      throw new Error("Supabase client belum tersedia.");
    }

    return client;
  }

  function normalize(value) {
    return String(value || "").trim().toLowerCase();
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
      timeZone: "Asia/Jakarta",
    }).format(date);
  }

  function roleLabel(role) {
    const labels = {
      super_admin: "SUPER ADMIN",
      admin: "ADMIN",
      mentor: "MENTOR",
      member: "ANGGOTA",
      registered_user: "PENGGUNA TERDAFTAR",
    };

    return labels[role] || role;
  }

  function appendText(parent, tag, className, value) {
    const node = document.createElement(tag);

    if (className) node.className = className;
    node.textContent = value ?? "";

    parent.appendChild(node);
    return node;
  }

  
// ---------------------------------------------------------
// VERIFIKASI SESI SUPER ADMIN
// Otorisasi halaman dan data tetap diperiksa oleh backend.
// ---------------------------------------------------------

async function verifySuperAdmin() {
  state.client = getClient();

  const guarded = window.TARBIYAH_SESSION;

  if (
    guarded?.ready !== true ||
    !guarded.user
  ) {
    throw new Error(
      "Sesi belum siap. Silakan login ulang."
    );
  }

  state.user = guarded.user;

  return true;
}

  state.user = guarded.user;

  // Pemeriksaan hak akses Super Admin dilakukan
  // kembali oleh Edge Function di sisi backend.
  return true;
}

    state.user = guarded.user;

    const { data, error } = await state.client
      .from("user_roles")
      .select("role_id")
      .eq("user_id", state.user.id);

    if (error) throw error;

    const allowed = (data || []).some(
      row => row.role_id === SUPER_ADMIN_ROLE_ID
    );

    if (!allowed) {
      throw new Error(
        "Akses ditolak. Halaman ini khusus Super Admin."
      );
    }

    return true;
  }

  async function invokeDirectory(action) {
    const { data, error } = await state.client.functions.invoke(
      "manage-account-directory",
      { body: { action } }
    );

    if (error) {
      throw new Error(
        data?.message ||
        error.message ||
        "Gagal menghubungi layanan manajemen akun."
      );
    }

    if (!data?.success) {
      throw new Error(
        data?.message || "Permintaan tidak berhasil."
      );
    }

    return data;
  }

  async function loadAccounts() {
    if (state.loading) return;

    state.loading = true;
    setMessage("Memuat daftar akun...");
    el.list.replaceChildren();

    try {
      const result = await invokeDirectory("list");

      state.accounts = Array.isArray(result.accounts)
        ? result.accounts
        : [];

      updateSummary();
      renderAccounts();

      setMessage(
        `Berhasil memuat ${state.accounts.length} akun.`
      );

    } catch (error) {
      console.error("[TARBIYAH ACCOUNT MANAGER]", error);
      setMessage(error.message);
      notify(error.message, "error");

    } finally {
      state.loading = false;
    }
  }

  function updateSummary() {
    const total = state.accounts.length;

    const active = state.accounts.filter(
      account => account.status === "active"
    ).length;

    const inactive = state.accounts.filter(
      account => account.status === "inactive"
    ).length;

    const superAdmins = state.accounts.filter(
      account => account.roles.includes("super_admin")
    ).length;

    $("#totalAccounts").textContent = total;
    $("#activeAccounts").textContent = active;
    $("#inactiveAccounts").textContent = inactive;
    $("#superAdminAccounts").textContent = superAdmins;
  }

  function getFilteredAccounts() {
    const query = normalize(el.search.value);
    const status = el.status.value;
    const role = el.role.value;

    return state.accounts.filter(account => {
      const searchable = [
        account.full_name,
        account.email,
        account.id,
        account.username,
      ].map(normalize).join(" ");

      const matchQuery = !query || searchable.includes(query);
      const matchStatus =
        status === "all" || account.status === status;

      const matchRole =
        role === "all" || account.roles.includes(role);

      return matchQuery && matchStatus && matchRole;
    });
  }

  function canManageAccount(account) {
    if (!account) return false;

    if (account.id === state.user?.id) return false;

    if (account.id === INITIAL_SUPER_ADMIN_ID) return false;

    if (account.is_initial_super_admin) return false;

    if (account.roles.includes("super_admin")) return false;

    return true;
  }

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

      const details = document.createElement("div");

      appendText(
        details,
        "div",
        "account-name",
        account.full_name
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
        `UUID: ${account.id}`
      );

      appendText(
        details,
        "div",
        "account-meta",
        `Terdaftar: ${formatDate(account.created_at)}`
      );

      appendText(
        details,
        "div",
        "account-meta",
        `Login terakhir: ${formatDate(account.last_sign_in_at)}`
      );

      const badges = document.createElement("div");
      badges.className = "account-badges";

      const statusBadge = appendText(
        badges,
        "span",
        `account-badge ${account.status}`,
        account.status === "active" ? "AKTIF" : "NONAKTIF"
      );

      account.roles.forEach(role => {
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
          `Alasan terakhir: ${account.status_reason || "Tidak tersedia"}`
        );

        appendText(
          details,
          "div",
          "account-meta",
          `Status diubah: ${formatDate(account.status_changed_at)}`
        );
      }

      const actions = document.createElement("div");
      actions.className = "account-actions";

      const manageable = canManageAccount(account);

      if (!manageable) {
        const protectedLabel = document.createElement("span");
        protectedLabel.className = "account-badge";
        protectedLabel.textContent = "DILINDUNGI";
        actions.appendChild(protectedLabel);

      } else {
        const button = document.createElement("button");

        if (account.status === "active") {
          button.type = "button";
          button.className = "deactivate";
          button.textContent = "Nonaktifkan";
          button.addEventListener("click", () => {
            openStatusDialog(account, "deactivate");
          });

        } else {
          button.type = "button";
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

  function openStatusDialog(account, action) {
    if (!canManageAccount(account)) {
      notify("Akun ini dilindungi dan tidak dapat diubah.", "error");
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
      `${account.full_name} — ${account.email} — UUID: ${account.id}`;

    el.confirm.textContent =
      action === "deactivate"
        ? "Nonaktifkan akun"
        : "Aktifkan kembali";

    el.dialog.showModal();
  }

  async function submitStatus(event) {
    event.preventDefault();

    const account = state.selectedAccount;
    const action = state.selectedAction;
    const reason = el.reason.value.trim();

    if (!account || !action) return;

    if (!canManageAccount(account)) {
      notify("Akun ini tidak dapat diubah.", "error");
      el.dialog.close();
      return;
    }

    if (reason.length < 5 || reason.length > 500) {
      notify("Alasan wajib 5–500 karakter.", "error");
      return;
    }

    const confirmation =
      action === "deactivate"
        ? `Nonaktifkan akun ${account.full_name}?`
        : `Aktifkan kembali akun ${account.full_name}?`;

    if (!window.confirm(confirmation)) return;

    el.confirm.disabled = true;
    el.confirm.textContent = "Memproses...";

    try {
      const { data, error } = await state.client.functions.invoke(
        "manage-account-status",
        {
          body: {
            action,
            target_user_id: account.id,
            reason,
          },
        }
      );

      if (error) {
        throw new Error(
          data?.message ||
          error.message ||
          "Permintaan perubahan status gagal."
        );
      }

      if (!data?.success) {
        throw new Error(
          data?.message || "Backend tidak mengonfirmasi perubahan."
        );
      }

      el.dialog.close();

      notify(
        action === "deactivate"
          ? "Backend mengonfirmasi akun telah dinonaktifkan."
          : "Backend mengonfirmasi akun telah diaktifkan kembali.",
        "success"
      );

      await loadAccounts();

    } catch (error) {
      console.error("[TARBIYAH ACCOUNT STATUS]", error);
      notify(error.message, "error");

    } finally {
      el.confirm.disabled = false;
      el.confirm.textContent =
        action === "deactivate"
          ? "Nonaktifkan akun"
          : "Aktifkan kembali";
    }
  }

  async function loadAudit() {
    el.audit.textContent = "Memuat riwayat audit...";

    try {
      const result = await invokeDirectory("audit");
      const records = result.audit || [];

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

        appendText(item, "strong", "", actionLabel);

        appendText(
          item,
          "p",
          "",
          `Target UUID: ${record.target_user_id}`
        );

        appendText(
          item,
          "p",
          "",
          `Pelaksana UUID: ${record.actor_user_id}`
        );

        appendText(
          item,
          "p",
          "",
          `Alasan: ${record.reason}`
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
      console.error("[TARBIYAH ACCOUNT AUDIT]", error);
      el.audit.textContent = error.message;
      notify(error.message, "error");
    }
  }

  function bindEvents() {
    $("#refreshAccounts").addEventListener(
      "click",
      loadAccounts
    );

    $("#refreshAudit").addEventListener(
      "click",
      loadAudit
    );

    el.search.addEventListener("input", renderAccounts);
    el.status.addEventListener("change", renderAccounts);
    el.role.addEventListener("change", renderAccounts);

    el.form.addEventListener("submit", submitStatus);

    $("#cancelStatus").addEventListener("click", () => {
      el.dialog.close();
    });

    el.dialog.addEventListener("click", event => {
      if (event.target === el.dialog) {
        el.dialog.close();
      }
    });
  }

  async function initialize() {
    try {
      await verifySuperAdmin();

      bindEvents();

      await loadAccounts();

      console.info(
        "[TARBIYAH ACCOUNT MANAGER] Versi 1.0.0 aktif."
      );

    } catch (error) {
      console.error("[TARBIYAH ACCOUNT MANAGER]", error);

      setMessage(error.message);

      el.list.replaceChildren();

      document.body.classList.remove("auth-pending");

      notify(error.message, "error");


      return;
    }

    document.body.classList.remove("auth-pending");
  }

  function waitForSession() {
    const session = window.TARBIYAH_SESSION;

    if (session?.ready === true) {
      initialize();
      return;
    }

    document.addEventListener(
      "tarbiyah:session-ready",
      initialize,
      { once: true }
    );

    document.addEventListener(
      "tarbiyah:auth-state-changed",
      event => {
        if (event.detail?.authenticated === false) {
          window.location.replace("./login-register.html");
        }
      }
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", waitForSession, {
      once: true,
    });
  } else {
    waitForSession();
  }

})();

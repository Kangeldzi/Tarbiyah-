/* =========================================================
   TARBIYAH — DASHBOARD ADMIN
   File    : js/dashboard-admin.js
   Version : 1.0.0
   Fungsi  :
   - Validasi session dan hak akses Admin
   - Memuat identitas dan foto profil
   - Memuat statistik dashboard
   - Mengatur sidebar dan navigasi mobile
   - Mengatur status sistem dan service worker
   - Mengatur notifikasi dan Logout

   CATATAN:
   - Tidak mengatur ulang sistem tema universal.
   - Tidak mengubah logo, ikon, atau struktur HTML.
   - Tidak mengambil alih modul anggota, role, dan mentor.
   - Tidak mengubah database, RPC, atau RLS.
   ========================================================= */

(() => {
  "use strict";

  /* =======================================================
     1. KONFIGURASI
     ======================================================= */

  const VERSION = "1.0.0";
  const LOGIN_PAGE = "./login-register.html";
  const DASHBOARD_PAGE = "./dashboard.html";
  const AVATAR_BUCKET = "avatar";

  const ALLOWED_ROLES = ["super_admin", "admin"];

  const ROLE_LABELS = {
    super_admin: "Super Admin",
    admin: "Admin",
    mentor: "Mentor",
    member: "Anggota",
    registered_user: "Pengguna Terdaftar"
  };

  const state = {
    supabase: null,
    user: null,
    profile: null,
    roles: [],
    currentRole: null,
    initialized: false,
    loadingStats: false,
    toastTimer: null
  };

  const $ = (id) => document.getElementById(id);

  const setText = (id, value) => {
    const element = $(id);
    if (element) element.textContent = value ?? "";
  };

  const showElement = (id, visible = true) => {
    const element = $(id);
    if (element) element.hidden = !visible;
  };

  const log = (...args) => {
    console.info("[TARBIYAH ADMIN]", ...args);
  };

  const warn = (...args) => {
    console.warn("[TARBIYAH ADMIN]", ...args);
  };

  const error = (...args) => {
    console.error("[TARBIYAH ADMIN]", ...args);
  };

  /* =======================================================
     2. NOTIFIKASI / TOAST
     ======================================================= */

  function showToast(message, type = "info") {
    const toast = $("adminToast");

    if (!toast) {
      if (type === "error") {
        console.error(message);
      } else {
        console.info(message);
      }
      return;
    }

    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
    }

    toast.textContent = message;
    toast.hidden = false;

    toast.dataset.type = type;
    toast.classList.add("show");

    state.toastTimer = setTimeout(() => {
      toast.classList.remove("show");

      setTimeout(() => {
        toast.hidden = true;
      }, 250);
    }, 3200);
  }

  /* =======================================================
     3. KONEKSI SUPABASE
     ======================================================= */

  function getSupabase() {
    if (window.tarbiyahSupabase) {
      return window.tarbiyahSupabase;
    }

    return null;
  }

  async function waitForBackend(maxAttempts = 40) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const client = getSupabase();

      if (
        client &&
        client.auth &&
        typeof client.from === "function"
      ) {
        state.supabase = client;
        return client;
      }

      await new Promise(resolve => setTimeout(resolve, 250));
    }

    throw new Error(
      "Koneksi Supabase belum tersedia. Periksa konfigurasi backend."
    );
  }

  /* =======================================================
     4. SESSION AUTHENTICATION
     ======================================================= */

  async function getSession() {
    const auth = window.TARBIYAH_AUTH;

    if (auth && typeof auth.getSession === "function") {
      const result = await auth.getSession();

      if (result?.error) throw result.error;

      if (result?.data?.session !== undefined) {
        return result.data.session;
      }

      if (result?.session !== undefined) {
        return result.session;
      }
    }

    const { data, error: sessionError } =
      await state.supabase.auth.getSession();

    if (sessionError) throw sessionError;

    return data?.session || null;
  }

  async function requireAuthenticatedUser() {
    const session = await getSession();

    if (!session?.user?.id) {
      log("Session tidak ditemukan. Mengarahkan ke halaman login.");

      window.location.replace(LOGIN_PAGE);
      return null;
    }

    state.user = session.user;

    return session.user;
  }

  /* =======================================================
     5. PEMERIKSAAN ROLE
     ======================================================= */

  async function loadUserRoles(userId) {
    const { data, error: roleError } = await state.supabase
      .from("user_roles")
      .select(`
        role_id,
        roles (
          id,
          name
        )
      `)
      .eq("user_id", userId);

    if (roleError) throw roleError;

    const roles = (data || [])
      .map(item => {
        const relation = item.roles;

        if (Array.isArray(relation)) {
          return relation[0]?.name;
        }

        return relation?.name;
      })
      .filter(Boolean);

    state.roles = [...new Set(roles)];

    return state.roles;
  }

  function getPrimaryRole(roles) {
    if (roles.includes("super_admin")) {
      return "super_admin";
    }

    if (roles.includes("admin")) {
      return "admin";
    }

    return roles[0] || null;
  }

  async function authorizeAdmin() {
    const user = await requireAuthenticatedUser();

    if (!user) return false;

    const roles = await loadUserRoles(user.id);

    const hasAdminAccess = roles.some(role =>
      ALLOWED_ROLES.includes(role)
    );

    if (!hasAdminAccess) {
      warn("Pengguna tidak memiliki akses dashboard admin.");

      showToast(
        "Akses ditolak. Anda tidak memiliki hak akses Admin.",
        "error"
      );

      setTimeout(() => {
        window.location.replace(DASHBOARD_PAGE);
      }, 1200);

      return false;
    }

    state.currentRole = getPrimaryRole(roles);

    setText(
      "roleStatus",
      "Terverifikasi — " +
      (ROLE_LABELS[state.currentRole] || state.currentRole)
    );

    return true;
  }

  /* =======================================================
     6. MEMUAT PROFIL ADMIN
     ======================================================= */

  async function loadAdminProfile() {
    if (!state.user?.id) return null;

    const { data, error: profileError } = await state.supabase
      .from("profiles")
      .select(`
        id,
        full_name,
        username,
        avatar_path
      `)
      .eq("id", state.user.id)
      .maybeSingle();

    if (profileError) {
      warn("Profil tidak berhasil dimuat:", profileError.message);
      return null;
    }

    state.profile = data || null;

    return state.profile;
  }

  function getAdminName() {
    const profile = state.profile;

    return (
      profile?.full_name ||
      profile?.username ||
      state.user?.user_metadata?.full_name ||
      state.user?.email?.split("@")[0] ||
      "Administrator"
    );
  }

  function getRoleDisplay() {
    return ROLE_LABELS[state.currentRole] ||
      "Administrator";
  }

  async function getAvatarUrl() {
    const path = state.profile?.avatar_path;

    if (!path) return null;

    try {
      const { data, error: storageError } =
        await state.supabase.storage
          .from(AVATAR_BUCKET)
          .createSignedUrl(path, 3600);

      if (storageError) {
        warn("Foto profil tidak dapat diakses:", storageError.message);
        return null;
      }

      return data?.signedUrl || null;

    } catch (err) {
      warn("Gagal membuat URL foto profil:", err);
      return null;
    }
  }

  async function renderAdminIdentity() {
    const name = getAdminName();
    const role = getRoleDisplay();

    setText("adminName", name);
    setText("topName", name);
    setText("welcomeName", name);

    setText("adminRole", role);
    setText("topRole", role);

    const avatarUrl = await getAvatarUrl();

    if (!avatarUrl) return;

    const avatarIds = [
      "adminAvatar",
      "sidebarAvatarImg",
      "topAvatar",
      "topbarAvatarImg"
    ];

    avatarIds.forEach(id => {
      const element = $(id);

      if (!element) return;

      if (element.tagName === "IMG") {
        element.src = avatarUrl;
        element.alt = "Foto profil " + name;
      }
    });
  }

  /* =======================================================
     7. STATISTIK DASHBOARD
     ======================================================= */

  async function countTable(tableName) {
    const { count, error: countError } =
      await state.supabase
        .from(tableName)
        .select("*", {
          count: "exact",
          head: true
        });

    if (countError) {
      throw countError;
    }

    return Number(count || 0);
  }

  function renderStat(id, value) {
    setText(id, Number(value).toLocaleString("id-ID"));
  }

  async function loadDashboardStats() {
    if (state.loadingStats) return;

    state.loadingStats = true;

    const statElements = [
      "profilesCount",
      "membersCount",
      "userRolesCount",
      "rolesCount"
    ];

    statElements.forEach(id => setText(id, "…"));

    try {
      const results = await Promise.allSettled([
        countTable("profiles"),
        countTable("members"),
        countTable("user_roles"),
        countTable("roles")
      ]);

      const statIds = [
        "profilesCount",
        "membersCount",
        "userRolesCount",
        "rolesCount"
      ];

      const noteIds = [
        "profilesNote",
        "membersNote",
        "userRolesNote",
        "rolesNote"
      ];

      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          renderStat(statIds[index], result.value);
          setText(noteIds[index], "Data berhasil dimuat");
        } else {
          setText(statIds[index], "—");
          setText(noteIds[index], "Data tidak dapat diakses");

          warn(
            "Statistik " + statIds[index] + " gagal:",
            result.reason?.message || result.reason
          );
        }
      });

      const allSuccessful = results.every(
        result => result.status === "fulfilled"
      );

      setText(
        "systemStatus",
        allSuccessful
          ? "Sistem berjalan normal"
          : "Sebagian data tidak dapat diakses"
      );

      if (allSuccessful) {
        log("Statistik dashboard berhasil diperbarui.");
      }

    } catch (err) {
      error("Gagal memuat statistik:", err);

      setText("systemStatus", "Gagal memuat statistik");

      statElements.forEach(id => {
        if ($(id)?.textContent === "…") {
          setText(id, "—");
        }
      });

    } finally {
      state.loadingStats = false;
    }
  }

  /* =======================================================
     8. STATUS SISTEM
     ======================================================= */

  async function checkSystemStatus() {
    setText("supabaseStatus", "Terhubung");
    setText("authStatus", "Terverifikasi");

    setText(
      "roleStatus",
      ROLE_LABELS[state.currentRole] || "Terverifikasi"
    );

    try {
      if ("serviceWorker" in navigator) {
        const registration =
          await navigator.serviceWorker.getRegistration();

        setText(
          "workerStatus",
          registration
            ? "Service Worker terdaftar"
            : "Service Worker belum terdaftar"
        );
      } else {
        setText("workerStatus", "Tidak didukung browser");
      }
    } catch (err) {
      warn("Pemeriksaan Service Worker gagal:", err);
      setText("workerStatus", "Status tidak diketahui");
    }

    setText("currentYear", new Date().getFullYear());
  }

  /* =======================================================
     9. SIDEBAR MOBILE
     ======================================================= */

  function setSidebarOpen(open) {
    const sidebar = $("adminSidebar");
    const scrim = $("adminScrim");

    if (!sidebar) return;

    sidebar.classList.toggle("open", open);
    sidebar.classList.toggle("active", open);

    if (scrim) {
      scrim.hidden = !open;
      scrim.classList.toggle("active", open);
      scrim.classList.toggle("show", open);
    }

    document.body.classList.toggle("admin-sidebar-open", open);

    const toggle = $("menuToggle");

    if (toggle) {
      toggle.setAttribute("aria-expanded", String(open));
    }
  }

  function setupSidebar() {
    const menuToggle = $("menuToggle");
    const sidebarClose = $("sidebarClose");
    const scrim = $("adminScrim");
    const sidebar = $("adminSidebar");

    menuToggle?.addEventListener("click", () => {
      const isOpen =
        sidebar?.classList.contains("open") ||
        sidebar?.classList.contains("active");

      setSidebarOpen(!isOpen);
    });

    sidebarClose?.addEventListener("click", () => {
      setSidebarOpen(false);
    });

    scrim?.addEventListener("click", () => {
      setSidebarOpen(false);
    });

    sidebar?.querySelectorAll("a").forEach(link => {
      link.addEventListener("click", () => {
        setSidebarOpen(false);
      });
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
      }
    });
  }

  /* =======================================================
     10. REFRESH STATISTIK
     ======================================================= */

  function setupRefresh() {
    const refreshButton = $("refreshStats");

    refreshButton?.addEventListener("click", async () => {
      refreshButton.disabled = true;

      try {
        await loadDashboardStats();
        showToast("Statistik berhasil diperbarui.", "success");
      } catch (err) {
        showToast("Gagal memperbarui statistik.", "error");
      } finally {
        refreshButton.disabled = false;
      }
    });
  }

  /* =======================================================
     11. LOGOUT
     ======================================================= */

  async function logout() {
    const button = $("adminLogout");

    if (button) button.disabled = true;

    try {
      const auth = window.TARBIYAH_AUTH;

      if (auth && typeof auth.signOut === "function") {
        const result = await auth.signOut();

        if (result?.error) throw result.error;
      } else {
        const { error: logoutError } =
          await state.supabase.auth.signOut();

        if (logoutError) throw logoutError;
      }

      window.location.replace(LOGIN_PAGE);

    } catch (err) {
      error("Logout gagal:", err);

      showToast(
        "Logout gagal. Silakan coba kembali.",
        "error"
      );

      if (button) button.disabled = false;
    }
  }

  function setupLogout() {
    const button = $("adminLogout");

    button?.addEventListener("click", event => {
      event.preventDefault();
      logout();
    });
  }

  /* =======================================================
     12. PENCEGAHAN TAMPILAN AUTH-PENDING
     ======================================================= */

  function revealDashboard() {
    document.body.classList.remove("auth-pending");
    document.body.classList.add("admin-authenticated");
  }

  /* =======================================================
     13. INISIALISASI
     ======================================================= */

  async function initialize() {
    if (state.initialized) return;

    try {
      log("Memulai dashboard admin versi", VERSION);

      setText("systemStatus", "Menghubungkan sistem…");
      setText("supabaseStatus", "Menghubungkan…");
      setText("authStatus", "Memeriksa session…");
      setText("roleStatus", "Memeriksa hak akses…");

      await waitForBackend();

      if (window.TARBIYAH_BACKEND_READY === false) {
        throw new Error(
          "Backend TARBIYAH belum siap. Periksa konfigurasi Supabase."
        );
      }

      const authorized = await authorizeAdmin();

      if (!authorized) return;

      await loadAdminProfile();
      await renderAdminIdentity();

      setupSidebar();
      setupRefresh();
      setupLogout();

      await Promise.all([
        loadDashboardStats(),
        checkSystemStatus()
      ]);

      revealDashboard();

      state.initialized = true;

      log("Dashboard Admin berhasil diinisialisasi.");

    } catch (err) {
      error("Inisialisasi dashboard gagal:", err);

      setText("systemStatus", "Terjadi kesalahan sistem");
      setText("supabaseStatus", "Tidak tersedia");

      showToast(
        err?.message || "Dashboard gagal dimuat.",
        "error"
      );

      /*
       * Jika autentikasi atau backend gagal,
       * jangan tampilkan dashboard dalam kondisi
       * akses yang belum terverifikasi.
       */
      if (!state.user) {
        setTimeout(() => {
          window.location.replace(LOGIN_PAGE);
        }, 1800);
      }
    }
  }

  /* =======================================================
     14. PUBLIC API
     ======================================================= */

  window.TARBIYAH_ADMIN_DASHBOARD = {
    version: VERSION,

    refresh: loadDashboardStats,

    getState() {
      return {
        initialized: state.initialized,
        userId: state.user?.id || null,
        currentRole: state.currentRole,
        roles: [...state.roles]
      };
    },

    showToast
  };

  /* =======================================================
     15. START
     ======================================================= */

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      initialize,
      { once: true }
    );
  } else {
    initialize();
  }

})();

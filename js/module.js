
/* ============================================================
   TARBIYAH — MODULE INTEGRATION ENGINE
   File    : js/module.js
   Version : 2.0.0

   Tanggung jawab:
   - Registrasi dan metadata modul
   - Deteksi identitas halaman
   - Integrasi handler setiap modul
   - Pemeriksaan akses berbasis role
   - Status loading, success, error, empty
   - Pencarian konten modul
   - Refresh dan lifecycle modul
   - Event komunikasi antarmodul

   CATATAN:
   Engine tidak mengarang tabel, kolom, RPC,
   Storage bucket, maupun data dummy.
============================================================ */

(function (window, document) {
  "use strict";

  if (window.TARBIYAH_MODULE?.version === "2.0.0") {
    console.info("[TARBIYAH MODULE] Engine v2 sudah aktif.");
    return;
  }

  const VERSION = "2.0.0";

  const MODULES = {
    dashboard: {
      id: "dashboard",
      title: "Dashboard",
      description: "Ringkasan aktivitas dan informasi TARBIYAH.",
      icon: "layout-dashboard",
      url: "./dashboard.html",
      access: "member"
    },
    profil: {
      id: "profil",
      title: "Profil Anggota",
      description: "Informasi dan identitas anggota TARBIYAH.",
      icon: "user-round",
      url: "./profil-anggota.html",
      access: "member"
    },
    agenda: {
      id: "agenda",
      title: "Agenda TARBIYAH",
      description: "Jadwal kegiatan, kajian, dan pertemuan.",
      icon: "calendar-days",
      url: "./agenda-tarbiyah.html",
      access: "member"
    },
    pembelajaran: {
      id: "pembelajaran",
      title: "Pembelajaran",
      description: "Ruang pembelajaran dan pengembangan ilmu.",
      icon: "book-open",
      url: "./pembelajaran.html",
      access: "member"
    },
    materi: {
      id: "materi",
      title: "Materi Pembelajaran",
      description: "Kumpulan materi pembelajaran TARBIYAH.",
      icon: "book-text",
      url: "./materi-pembelajaran.html",
      access: "member"
    },
    kajian: {
      id: "kajian",
      title: "Kajian Islam",
      description: "Informasi dan dokumentasi kegiatan kajian.",
      icon: "book-open-check",
      url: "./pembelajaran.html",
      access: "member"
    },
    berita: {
      id: "berita",
      title: "Berita dan Pengumuman",
      description: "Informasi dan pengumuman komunitas.",
      icon: "newspaper",
      url: "./berita-pengumuman.html",
      access: "member"
    },
    galeri: {
      id: "galeri",
      title: "Galeri Foto dan Video",
      description: "Dokumentasi kegiatan TARBIYAH.",
      icon: "images",
      url: "./galeri-foto-video.html",
      access: "member"
    },
    diskusi: {
      id: "diskusi",
      title: "Diskusi TARBIYAH",
      description: "Ruang diskusi dan interaksi anggota.",
      icon: "messages-square",
      url: "./diskusi-tarbiyah.html",
      access: "member"
    },
    donasi: {
      id: "donasi",
      title: "Donasi dan Infaq",
      description: "Informasi donasi dan infaq komunitas.",
      icon: "hand-heart",
      url: "./donasi-infaq.html",
      access: "member"
    },
    presensi: {
      id: "presensi",
      title: "Presensi TARBIYAH",
      description: "Pencatatan kehadiran kegiatan.",
      icon: "clipboard-check",
      url: "./presensi-tarbiyah.html",
      access: "member"
    },
    kehadiran: {
      id: "kehadiran",
      title: "Riwayat Kehadiran",
      description: "Rekap kehadiran dan riwayat kajian anggota.",
      icon: "calendar-check",
      url: "./kehadiran.html",
      access: "member"
    },
    catatan: {
      id: "catatan",
      title: "Catatan dan Refleksi",
      description: "Catatan pribadi dan refleksi pembelajaran.",
      icon: "notebook-pen",
      url: "./catatan-refleksi.html",
      access: "member"
    },
    notifikasi: {
      id: "notifikasi",
      title: "Notifikasi",
      description: "Pemberitahuan aktivitas TARBIYAH.",
      icon: "bell",
      url: "./notifikasi.html",
      access: "member"
    },
    riwayat: {
      id: "riwayat",
      title: "Riwayat Aktivitas",
      description: "Riwayat aktivitas akun dan aplikasi.",
      icon: "history",
      url: "./riwayat-aktivitas.html",
      access: "member"
    },
    administrasi: {
      id: "administrasi",
      title: "Administrasi dan Pengaturan",
      description: "Pengaturan dan pengelolaan aplikasi.",
      icon: "settings",
      url: "./administrasi-pengaturan.html",
      access: "admin"
    }
  };

  const ALIASES = {
    tarbiyah: "dashboard",
    home: "dashboard",
    beranda: "dashboard",
    "profil-anggota": "profil",
    anggota: "profil",
    "agenda-tarbiyah": "agenda",
    jadwal: "agenda",
    "materi-pembelajaran": "materi",
    "materi-tarbiyah": "materi",
    "berita-pengumuman": "berita",
    pengumuman: "berita",
    "galeri-foto-video": "galeri",
    dokumentasi: "galeri",
    "diskusi-tarbiyah": "diskusi",
    "donasi-infaq": "donasi",
    infaq: "donasi",
    "presensi-tarbiyah": "presensi",
    presensi_tarbiyah: "presensi",
    "riwayat-kehadiran": "kehadiran",
    "catatan-refleksi": "catatan",
    "notifikasi-tarbiyah": "notifikasi",
    "riwayat-aktivitas": "riwayat",
    "administrasi-pengaturan": "administrasi",
    pengaturan: "administrasi"
  };

  const state = {
    initialized: false,
    currentModule: null,
    currentUser: null,
    currentRoles: [],
    modules: { ...MODULES },
    refreshHandlers: new Map(),
    accessHandlers: new Map(),
    searchHandlers: new Map(),
    activeRequest: null
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  function normalizeName(value) {
    if (!value || typeof value !== "string") return "";

    return value
      .trim()
      .toLowerCase()
      .replace(/\.html$/i, "")
      .replace(/[_\s]+/g, "-")
      .replace(/-+/g, "-");
  }

  function resolveModuleId(value) {
    const normalized = normalizeName(value);

    if (!normalized) return null;

    if (state.modules[normalized]) return normalized;

    return ALIASES[normalized] || null;
  }

  function dispatch(name, detail = {}) {
    document.dispatchEvent(
      new CustomEvent(name, { detail })
    );
  }

  function safeText(element, value) {
    if (!element) return;

    element.textContent =
      value === undefined || value === null
        ? ""
        : String(value);
  }

  function getModule(value) {
    const id = resolveModuleId(value);

    return id
      ? { ...state.modules[id] }
      : null;
  }

  function getAllModules() {
    return Object.values(state.modules).map(item => ({
      ...item
    }));
  }

  function registerModule(config) {
    if (!config || typeof config !== "object") {
      return {
        success: false,
        message: "Konfigurasi modul tidak valid."
      };
    }

    const id =
      resolveModuleId(config.id) ||
      normalizeName(config.id);

    if (!id) {
      return {
        success: false,
        message: "ID modul wajib diisi."
      };
    }

    const previous = state.modules[id] || {};

    state.modules[id] = {
      ...previous,
      ...config,
      id,
      title: config.title || previous.title || id,
      description:
        config.description ||
        previous.description ||
        "",
      access: config.access || previous.access || "member"
    };

    dispatch("tarbiyah:module-registered", {
      module: state.modules[id]
    });

    return {
      success: true,
      module: { ...state.modules[id] }
    };
  }

  function detectCurrentModule() {
    const candidates = [
      document.body?.dataset?.module,
      document.documentElement?.dataset?.module,
      document.body?.dataset?.currentModule,
      document.documentElement?.dataset?.currentModule,
      $("[data-module-page]")?.dataset?.modulePage,
      $('meta[name="tarbiyah-module"]')?.content,
      $('meta[name="module"]')?.content
    ];

    for (const candidate of candidates) {
      const id = resolveModuleId(candidate);
      if (id) return id;
    }

    const filename =
      window.location.pathname.split("/").pop();

    return resolveModuleId(filename);
  }

  function getCurrentModule() {
    return state.currentModule
      ? getModule(state.currentModule)
      : null;
  }

  function updatePageMetadata(module) {
    if (!module) return;

    document.title = `${module.title} | TARBIYAH`;

    safeText($("[data-module-title]"), module.title);
    safeText($("[data-page-title]"), module.title);
    safeText($("[data-module-description]"), module.description);
    safeText($("[data-page-description]"), module.description);
    safeText($("[data-module-breadcrumb]"), module.title);

    const icon = $("[data-module-icon]");

    if (icon && module.icon) {
      icon.dataset.icon = module.icon;
      icon.setAttribute("aria-label", module.title);
    }
  }

  function getContentContainer() {
    return $("[data-module-content]");
  }

  function setModuleStatus(status, message, target) {
    const container =
      typeof target === "string"
        ? $(target)
        : target || $("[data-module-status]");

    if (!container) return false;

    const allowed = [
      "loading",
      "success",
      "error",
      "empty",
      "info"
    ];

    const normalized = allowed.includes(status)
      ? status
      : "info";

    container.dataset.status = normalized;
    container.hidden = false;
    container.setAttribute("role", "status");
    safeText(container, message);

    return true;
  }

  function clearModuleStatus(target) {
    const container =
      typeof target === "string"
        ? $(target)
        : target || $("[data-module-status]");

    if (!container) return false;

    container.hidden = true;
    container.textContent = "";
    delete container.dataset.status;

    return true;
  }

  function showContentMessage(title, message, status = "info") {
    const container = getContentContainer();
    if (!container) return;

    const wrapper = document.createElement("div");
    wrapper.className = `module-content-empty module-status-${status}`;

    const heading = document.createElement("h2");
    heading.textContent = title;

    const paragraph = document.createElement("p");
    paragraph.textContent = message;

    wrapper.append(heading, paragraph);
    container.replaceChildren(wrapper);
  }

  function getSupabaseClient() {
    const client = window.tarbiyahSupabase;

    if (!client) {
      throw new Error("Supabase client belum tersedia.");
    }

    if (
      window.TARBIYAH_BACKEND_READY === false ||
      !client.auth ||
      !client.from
    ) {
      throw new Error("Backend TARBIYAH belum siap.");
    }

    return client;
  }

  async function getAuthenticatedUser() {
    const sessionState = window.TARBIYAH_SESSION;

    if (sessionState?.ready === true && sessionState.user?.id) {
      return sessionState.user;
    }

    const client = getSupabaseClient();
    const { data, error } = await client.auth.getUser();

    if (error) throw error;

    if (!data?.user) {
      throw new Error("Sesi login tidak ditemukan.");
    }

    return data.user;
  }

  async function loadCurrentRoles(user) {
    const client = getSupabaseClient();

    const { data, error } = await client
      .from("user_roles")
      .select("role_id, roles(name)")
      .eq("user_id", user.id);

    if (error) throw error;

    state.currentRoles = (data || [])
      .map(row => {
        const role = Array.isArray(row.roles)
          ? row.roles[0]
          : row.roles;

        return role?.name || "";
      })
      .filter(Boolean);

    return state.currentRoles;
  }

  function registerAccessHandler(name, handler) {
    if (!name || typeof handler !== "function") return false;

    state.accessHandlers.set(
      normalizeName(name),
      handler
    );

    return true;
  }

  async function checkAccess(moduleValue, user) {
    const module = getModule(moduleValue);

    if (!module) {
      return {
        allowed: false,
        reason: "Modul tidak ditemukan."
      };
    }

    if (module.access === "public") {
      return { allowed: true };
    }

    const handler = state.accessHandlers.get(
      normalizeName(module.access)
    );

    if (handler) {
      try {
        const result = await handler(
          user,
          module,
          state.currentRoles
        );

        return {
          allowed: Boolean(result),
          reason: result ? null : "Akses tidak diizinkan."
        };
      } catch (error) {
        console.error("[TARBIYAH MODULE] Access error:", error);

        return {
          allowed: false,
          reason: "Gagal memverifikasi hak akses."
        };
      }
    }

    if (module.access === "member") {
      return {
        allowed: Boolean(user),
        reason: user ? null : "Silakan login terlebih dahulu."
      };
    }

    if (module.access === "admin") {
      const allowed = state.currentRoles.some(role =>
        ["super_admin", "admin"].includes(role)
      );

      return {
        allowed,
        reason: allowed ? null : "Modul khusus Admin."
      };
    }

    return {
      allowed: false,
      reason: "Jenis akses belum dikenali."
    };
  }

  function registerRefreshHandler(moduleValue, handler) {
    const id = resolveModuleId(moduleValue);

    if (!id || typeof handler !== "function") return false;

    state.refreshHandlers.set(id, handler);
    return true;
  }

  function registerSearchHandler(moduleValue, handler) {
    const id = resolveModuleId(moduleValue);

    if (!id || typeof handler !== "function") return false;

    state.searchHandlers.set(id, handler);
    return true;
  }

  async function refresh(moduleValue, options = {}) {
    const id = resolveModuleId(
      moduleValue || state.currentModule
    );

    if (!id) {
      return {
        success: false,
        message: "Identitas modul tidak ditemukan."
      };
    }

    const handler = state.refreshHandlers.get(id);

    if (!handler) {
      dispatch("tarbiyah:module-refresh", {
        moduleId: id,
        handled: false
      });

      return {
        success: false,
        handled: false,
        message: "Handler modul belum didaftarkan."
      };
    }

    const requestId = Symbol(id);
    state.activeRequest = requestId;

    const container = getContentContainer();

    setModuleStatus(
      "loading",
      "Memuat informasi...",
      container
    );

    dispatch("tarbiyah:module-loading", {
      moduleId: id
    });

    try {
      const result = await handler({
        ...options,
        module: getModule(id),
        user: state.currentUser,
        roles: [...state.currentRoles],
        supabase: getSupabaseClient()
      });

      if (state.activeRequest !== requestId) {
        return {
          success: false,
          stale: true
        };
      }

      if (result?.empty === true) {
        showContentMessage(
          "Belum ada data",
          result.message || "Belum ada informasi yang tersedia.",
          "empty"
        );
      }

      clearModuleStatus(container);

      dispatch("tarbiyah:module-refresh", {
        moduleId: id,
        handled: true,
        result
      });

      return {
        success: true,
        handled: true,
        result
      };

    } catch (error) {
      if (state.activeRequest !== requestId) {
        return {
          success: false,
          stale: true
        };
      }

      console.error(
        `[TARBIYAH MODULE] Refresh ${id} gagal:`,
        error
      );

      showContentMessage(
        "Informasi belum berhasil dimuat",
        error.message || "Silakan coba kembali.",
        "error"
      );

      dispatch("tarbiyah:module-error", {
        moduleId: id,
        error
      });

      return {
        success: false,
        error
      };
    }
  }

  async function search(query, moduleValue) {
    const id = resolveModuleId(
      moduleValue || state.currentModule
    );

    if (!id) return false;

    const handler = state.searchHandlers.get(id);

    if (!handler) {
      dispatch("tarbiyah:module-search", {
        moduleId: id,
        query,
        handled: false
      });

      return false;
    }

    try {
      await handler(String(query || "").trim(), {
        module: getModule(id),
        user: state.currentUser,
        roles: [...state.currentRoles]
      });

      dispatch("tarbiyah:module-search", {
        moduleId: id,
        query,
        handled: true
      });

      return true;
    } catch (error) {
      console.error("[TARBIYAH MODULE] Search error:", error);
      return false;
    }
  }

  function navigate(moduleValue) {
    const module = getModule(moduleValue);

    if (!module?.url) return false;

    window.location.href = module.url;
    return true;
  }

  async function initialize(options = {}) {
    if (state.initialized && !options.force) {
      return getCurrentModule();
    }

    const id = resolveModuleId(
      options.module || detectCurrentModule()
    );

    if (!id) {
      console.info(
        "[TARBIYAH MODULE] Halaman bukan halaman modul terdaftar."
      );

      return null;
    }

    state.currentModule = id;

    const module = getModule(id);

    updatePageMetadata(module);

    document.documentElement.dataset.currentModule = id;

    if (document.body) {
      document.body.dataset.currentModule = id;
    }

    try {
      const user = await getAuthenticatedUser();

      state.currentUser = user;

      await loadCurrentRoles(user);

      const access = await checkAccess(id, user);

      if (!access.allowed) {
        showContentMessage(
          "Akses tidak tersedia",
          access.reason || "Kamu tidak memiliki izin membuka modul ini.",
          "error"
        );

        dispatch("tarbiyah:module-denied", {
          module,
          user
        });

        return module;
      }

      state.initialized = true;

      dispatch("tarbiyah:module-ready", {
        module,
        user,
        roles: [...state.currentRoles]
      });

      const result = await refresh(id);

      if (!result.handled) {
        showContentMessage(
          "Modul belum terhubung",
          "Mesin modul sudah aktif, tetapi fungsi data untuk halaman ini belum didaftarkan.",
          "info"
        );
      }

      return module;

    } catch (error) {
      console.error("[TARBIYAH MODULE] Initialization error:", error);

      showContentMessage(
        "Modul belum dapat dibuka",
        error.message || "Periksa koneksi dan sesi akun TARBIYAH.",
        "error"
      );

      dispatch("tarbiyah:module-error", {
        module,
        error
      });

      return module;
    }
  }

  function bindEvents() {
    if (document.documentElement.dataset.moduleEventsBound === "true") {
      return;
    }

    document.documentElement.dataset.moduleEventsBound = "true";

    document.addEventListener("click", event => {
      const refreshButton = event.target.closest(
        "[data-module-refresh]"
      );

      if (refreshButton) {
        event.preventDefault();

        refresh(
          refreshButton.dataset.moduleRefresh ||
          state.currentModule
        );

        return;
      }

      const navigateButton = event.target.closest(
        "[data-module-navigate]"
      );

      if (navigateButton) {
        event.preventDefault();
        navigate(navigateButton.dataset.moduleNavigate);
      }
    });

    const searchForm = $("[data-module-search-form]");

    if (searchForm) {
      searchForm.addEventListener("submit", event => {
        event.preventDefault();

        const input = $("[data-module-search]", searchForm);

        search(
          input?.value || "",
          state.currentModule
        );
      });
    }

    const primaryAction = $("[data-module-primary-action]");

    if (primaryAction) {
      primaryAction.addEventListener("click", () => {
        dispatch("tarbiyah:module-primary-action", {
          module: getCurrentModule(),
          user: state.currentUser
        });
      });
    }
  }

  const API = {
    version: VERSION,

    initialize,
    registerModule,
    getModule,
    getAllModules,
    getCurrentModule,
    resolveModuleId,
    detectCurrentModule,
    updatePageMetadata,

    setModuleStatus,
    clearModuleStatus,

    registerAccessHandler,
    checkAccess,

    registerRefreshHandler,
    registerSearchHandler,

    refresh,
    search,
    navigate,

    getState() {
      return {
        version: VERSION,
        currentModule: state.currentModule,
        currentUser: state.currentUser,
        currentRoles: [...state.currentRoles],
        registeredModules: Object.keys(state.modules),
        registeredRefreshHandlers: [...state.refreshHandlers.keys()]
      };
    }
  };

  window.TARBIYAH_MODULE = API;

  function start() {
    bindEvents();
    initialize();
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      start,
      { once: true }
    );
  } else {
    start();
  }

  console.info(
    `[TARBIYAH MODULE] Integration Engine aktif — v${VERSION}`
  );

})(window, document);

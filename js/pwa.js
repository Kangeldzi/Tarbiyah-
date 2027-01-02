
/**
 * ============================================================
 * TARBIYAH — PWA MANAGER
 * File   : js/pwa.js
 * Versi  : 1.0.0
 *
 * Fungsi:
 * - Registrasi Service Worker
 * - Instalasi PWA
 * - Deteksi mode standalone
 * - Update Service Worker
 * - Panduan instalasi manual
 * - Status koneksi online/offline
 * - Event komunikasi PWA
 *
 * Keamanan:
 * - Tidak menyimpan data pribadi ke Cache API.
 * - Tidak melakukan caching halaman autentikasi secara paksa.
 * - Kebijakan cache tetap diatur melalui service-worker.js.
 * ============================================================
 */

(function (window, document) {
  "use strict";

  if (window.TARBIYAH_PWA) {
    console.info("[TARBIYAH PWA] Manager sudah aktif.");
    return;
  }

  const VERSION = "1.0.0";

  /* ==========================================================
     1. KONFIGURASI
  ========================================================== */

  const CONFIG = {
    serviceWorkerPath: "./service-worker.js",

    selectors: {
      installButton: "[data-pwa-install]",
      installMessage: "[data-pwa-install-message]",
      updateButton: "[data-pwa-update]",
      offlineIndicator: "[data-pwa-offline]",
      onlineIndicator: "[data-pwa-online]",
      appStatus: "[data-pwa-status]"
    }
  };

  /* ==========================================================
     2. STATE
  ========================================================== */

  const state = {
    initialized: false,
    supported: "serviceWorker" in navigator,
    installed: false,
    standalone: false,
    online: navigator.onLine,

    installPrompt: null,
    registration: null,

    updating: false
  };

  /* ==========================================================
     3. UTILITAS
  ========================================================== */

  function dispatch(name, detail) {
    document.dispatchEvent(
      new CustomEvent(name, {
        detail: detail || {}
      })
    );
  }

  function query(selector) {
    return document.querySelector(selector);
  }

  function setVisible(element, visible) {
    if (!element) return;

    element.hidden = !visible;
  }

  function setMessage(message, type) {
    const element = query(
      CONFIG.selectors.installMessage
    );

    if (!element) return;

    element.textContent = message || "";
    element.dataset.status = type || "info";
    element.hidden = !message;
  }

  function isStandalone() {
    return (
      window.matchMedia?.("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function isIOS() {
    return /iphone|ipad|ipod/i.test(
      window.navigator.userAgent || ""
    );
  }

  function isAndroid() {
    return /android/i.test(
      window.navigator.userAgent || ""
    );
  }

  function isSecureContextSupported() {
    return (
      window.isSecureContext ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1"
    );
  }

  
  /* ==========================================================
     3A. BANNER INSTALASI GLOBAL
  ========================================================== */

  const INSTALL_BANNER_SESSION_KEY =
    "tarbiyah_pwa_install_dismissed_session";

  function createInstallBanner() {
    if (document.getElementById("tarbiyahPwaInstallBanner")) {
      return;
    }

    if (
      state.standalone ||
      state.installed ||
      sessionStorage.getItem(INSTALL_BANNER_SESSION_KEY) === "1"
    ) {
      return;
    }

    const style = document.createElement("style");

    style.id = "tarbiyahPwaBannerStyle";
    style.textContent = `
      #tarbiyahPwaInstallBanner {
        position: fixed;
        top: 12px;
        left: 12px;
        right: 12px;
        z-index: 99999;
        max-width: 560px;
        margin: 0 auto;
        padding: 14px;
        display: flex;
        align-items: center;
        gap: 12px;
        color: #ecfdf5;
        background: linear-gradient(135deg, #123d30, #0b251d);
        border: 1px solid rgba(52, 211, 153, .35);
        border-radius: 16px;
        box-shadow: 0 12px 35px rgba(0, 0, 0, .32);
        opacity: 0;
        transform: translateY(-130%);
        visibility: hidden;
        transition:
          transform .45s ease,
          opacity .35s ease,
          visibility .35s ease;
        font-family: inherit;
      }

      #tarbiyahPwaInstallBanner.is-visible {
        opacity: 1;
        transform: translateY(0);
        visibility: visible;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-icon {
        width: 43px;
        height: 43px;
        flex: 0 0 43px;
        display: grid;
        place-items: center;
        border-radius: 13px;
        background: rgba(52, 211, 153, .15);
        color: #6ee7b7;
        font-size: 23px;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-content {
        min-width: 0;
        flex: 1;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-title {
        margin: 0 0 4px;
        color: #ffffff;
        font-size: 14px;
        font-weight: 700;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-description {
        margin: 0;
        color: #c5e7d8;
        font-size: 11px;
        line-height: 1.5;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-action {
        flex: 0 0 auto;
        padding: 10px 12px;
        border: 0;
        border-radius: 10px;
        color: #063b29;
        background: #6ee7b7;
        font-size: 11px;
        font-weight: 800;
        cursor: pointer;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-close {
        position: absolute;
        top: 5px;
        right: 7px;
        width: 25px;
        height: 25px;
        border: 0;
        border-radius: 50%;
        color: #d1fae5;
        background: transparent;
        font-size: 19px;
        cursor: pointer;
      }

      #tarbiyahPwaInstallBanner .pwa-banner-action:active {
        transform: scale(.96);
      }

      @media (max-width: 380px) {
        #tarbiyahPwaInstallBanner {
          gap: 8px;
          padding: 12px;
        }

        #tarbiyahPwaInstallBanner .pwa-banner-icon {
          width: 36px;
          height: 36px;
          flex-basis: 36px;
          font-size: 20px;
        }

        #tarbiyahPwaInstallBanner .pwa-banner-action {
          padding: 9px 10px;
          font-size: 10px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        #tarbiyahPwaInstallBanner {
          transition: none;
        }
      }
    `;

    document.head.appendChild(style);

    const banner = document.createElement("section");

    banner.id = "tarbiyahPwaInstallBanner";
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Instal aplikasi TARBIYAH");

    banner.innerHTML = `
      <div class="pwa-banner-icon" aria-hidden="true">⬇</div>

      <div class="pwa-banner-content">
        <p class="pwa-banner-title">
          Pasang Aplikasi TARBIYAH
        </p>

        <p class="pwa-banner-description" data-pwa-banner-description>
          Akses pembelajaran dan komunitas lebih mudah langsung dari perangkat Anda.
        </p>
      </div>

      <button
        type="button"
        class="pwa-banner-action"
        data-pwa-install
      >
        Install
      </button>

      <button
        type="button"
        class="pwa-banner-close"
        data-pwa-banner-close
        aria-label="Tutup pemberitahuan"
      >
        ×
      </button>
    `;

    document.body.prepend(banner);

    const closeButton = banner.querySelector(
      "[data-pwa-banner-close]"
    );

    closeButton.addEventListener("click", () => {
      sessionStorage.setItem(
        INSTALL_BANNER_SESSION_KEY,
        "1"
      );

      banner.classList.remove("is-visible");
    });

    window.setTimeout(() => {
      if (
        !state.standalone &&
        !state.installed &&
        banner.isConnected
      ) {
        banner.classList.add("is-visible");
      }
    }, 700);
  }

  function hideInstallBanner() {
    const banner = document.getElementById(
      "tarbiyahPwaInstallBanner"
    );

    if (banner) {
      banner.classList.remove("is-visible");
    }
  }

  /* ==========================================================
     4. STATUS APLIKASI
  ========================================================== */

  function updateAppStatus() {
    state.standalone = isStandalone();

    const status = query(CONFIG.selectors.appStatus);

    if (status) {
      status.dataset.installed =
        state.standalone ? "true" : "false";

      status.dataset.online =
        state.online ? "true" : "false";

      status.textContent = state.standalone
        ? "Aplikasi TARBIYAH terpasang"
        : "TARBIYAH berjalan melalui browser";
    }

    updateInstallButton();

    dispatch("tarbiyah:pwa-status", {
      standalone: state.standalone,
      installed: state.installed,
      online: state.online
    });
  }

  /* ==========================================================
     5. STATUS ONLINE / OFFLINE
  ========================================================== */

  function updateConnectionStatus(online) {
    state.online = Boolean(online);

    setVisible(
      query(CONFIG.selectors.offlineIndicator),
      !state.online
    );

    setVisible(
      query(CONFIG.selectors.onlineIndicator),
      state.online
    );

    updateAppStatus();

    dispatch(
      state.online
        ? "tarbiyah:pwa-online"
        : "tarbiyah:pwa-offline",
      {
        online: state.online
      }
    );
  }

  function bindConnectionEvents() {
    window.addEventListener("online", () => {
      updateConnectionStatus(true);
    });

    window.addEventListener("offline", () => {
      updateConnectionStatus(false);
    });
  }

  /* ==========================================================
     6. DETEKSI INSTALASI
  ========================================================== */
  function bindInstallDetection() {
  state.standalone = isStandalone();

  if (state.standalone) {
    state.installed = true;
  }

  window.addEventListener("appinstalled", () => {
    state.installed = true;
    state.standalone = true;
    state.installPrompt = null;

    setMessage(
      "Alhamdulillah! TARBIYAH berhasil dipasang.",
      "success"
    );

    hideInstallBanner();
    updateInstallButton();

    dispatch("tarbiyah:pwa-installed", {});
  });

  window.addEventListener(
    "beforeinstallprompt",
    event => {
      event.preventDefault();

      if (state.standalone || state.installed) {
        return;
      }

      state.installPrompt = event;

      updateInstallButton();

      dispatch("tarbiyah:pwa-install-available", {});
    }
  );
}

  /* ==========================================================
     7. TOMBOL INSTALASI
  ========================================================== */

  /* ==========================================================
   7A. UPDATE TOMBOL INSTALASI
========================================================== */
function updateInstallButton() {
  const buttons = document.querySelectorAll(
    CONFIG.selectors.installButton
  );

  const canShowInstall = !state.standalone && !state.installed;

  buttons.forEach((button) => {
    button.hidden = !canShowInstall;
    button.disabled = !canShowInstall;

    button.setAttribute(
      "aria-label",
      "Instal aplikasi TARBIYAH"
    );

    // Perbarui teks tombol banner sesuai dukungan browser.
    if (button.closest("#tarbiyahPwaInstallBanner")) {
      button.textContent = state.installPrompt
        ? "Install Sekarang"
        : "Cara Install";
    }
  });

  // Banner tidak boleh tampil jika aplikasi sudah terpasang.
  if (state.standalone || state.installed) {
    hideInstallBanner();
  }
}

  async function installApp() {
    if (state.standalone) {
      setMessage(
        "TARBIYAH sudah berjalan sebagai aplikasi.",
        "success"
      );

      return {
        success: true,
        installed: true
      };
    }

    if (!state.installPrompt) {
  let instruction = "";

  if (isIOS()) {
    instruction =
      "Untuk memasang TARBIYAH di iPhone atau iPad:\n\n" +
      "1. Buka halaman TARBIYAH melalui Safari.\n" +
      "2. Tekan tombol Bagikan.\n" +
      "3. Pilih Tambahkan ke Layar Utama.\n" +
      "4. Tekan Tambahkan untuk menyelesaikan.";
  } else if (isAndroid()) {
    instruction =
      "Untuk memasang TARBIYAH di Android:\n\n" +
      "1. Buka menu browser (ikon ⋮).\n" +
      "2. Pilih Instal aplikasi atau Tambahkan ke layar utama.\n" +
      "3. Ikuti petunjuk yang muncul.";
  } else {
    instruction =
      "Untuk memasang TARBIYAH:\n\n" +
      "1. Buka menu browser.\n" +
      "2. Cari pilihan Instal aplikasi atau Tambahkan ke layar utama.\n" +
      "3. Ikuti petunjuk yang muncul jika tersedia.";
  }

  const description = document.querySelector(
    "[data-pwa-banner-description]"
  );

  if (description) {
    description.textContent = instruction;
  }

  const bannerButton = document.querySelector(
    "#tarbiyahPwaInstallBanner [data-pwa-install]"
  );

  if (bannerButton) {
    bannerButton.textContent = "Mengerti";
    bannerButton.dataset.pwaManualOpen = "1";
  } else {
    setMessage(instruction, "info");
  }

  dispatch("tarbiyah:pwa-install-unavailable", {
    platform: isIOS() ? "ios" : isAndroid() ? "android" : "other"
  });

  return false;
}

    const promptEvent = state.installPrompt;

    state.installPrompt = null;
    updateInstallButton();

    try {
      await promptEvent.prompt();

      const choice = await promptEvent.userChoice;

      if (choice?.outcome === "accepted") {
        setMessage(
          "Permintaan instalasi TARBIYAH diterima.",
          "success"
        );

        dispatch("tarbiyah:pwa-install-accepted", {});
      } else {
        setMessage(
          "Instalasi belum dilakukan. Anda dapat mencobanya kembali nanti.",
          "info"
        );

        dispatch("tarbiyah:pwa-install-dismissed", {});
      }

      return {
        success: true,
        outcome: choice?.outcome || "unknown"
      };

    } catch (error) {
      console.error(
        "[TARBIYAH PWA] Instalasi gagal:",
        error
      );

      setMessage(
        "Instalasi belum berhasil. Silakan coba kembali melalui menu browser.",
        "error"
      );

      return {
        success: false,
        error
      };

    } finally {
      updateInstallButton();
    }
  }

  /* ==========================================================
     8. EVENT TOMBOL INSTALASI
  ========================================================== */
function bindInstallButton() {
  document.addEventListener("click", event => {
    const target = event.target;

    if (!target || typeof target.closest !== "function") {
      return;
    }

    const button = target.closest(
      CONFIG.selectors.installButton
    );

    if (!button) return;

    event.preventDefault();

    // Tombol sedang menampilkan panduan instalasi manual.
    if (button.dataset.pwaManualOpen === "1") {
      button.dataset.pwaManualOpen = "0";

      try {
        sessionStorage.setItem(
          INSTALL_BANNER_SESSION_KEY,
          "1"
        );
      } catch (error) {
        console.warn(
          "[TARBIYAH PWA] Status penutupan banner tidak dapat disimpan."
        );
      }

      hideInstallBanner();
      return;
    }

    // Jalankan proses instalasi normal.
    installApp();
  });
}

  /* ==========================================================
     9. REGISTRASI SERVICE WORKER
  ========================================================== */

  async function registerServiceWorker() {
    if (!state.supported) {
      console.info(
        "[TARBIYAH PWA] Browser tidak mendukung Service Worker."
      );

      return {
        success: false,
        reason: "unsupported"
      };
    }

    if (!isSecureContextSupported()) {
      console.warn(
        "[TARBIYAH PWA] Service Worker memerlukan HTTPS atau localhost."
      );

      return {
        success: false,
        reason: "insecure-context"
      };
    }

    try {
      const registration =
        await navigator.serviceWorker.register(
          CONFIG.serviceWorkerPath,
          {
            scope: "./"
          }
        );

      state.registration = registration;

      bindServiceWorkerUpdate(registration);

      dispatch("tarbiyah:pwa-service-worker-ready", {
        registration
      });

      console.info(
        "[TARBIYAH PWA] Service Worker berhasil diregistrasi."
      );

      return {
        success: true,
        registration
      };

    } catch (error) {
      console.error(
        "[TARBIYAH PWA] Registrasi Service Worker gagal:",
        error
      );

      dispatch("tarbiyah:pwa-service-worker-error", {
        error
      });

      return {
        success: false,
        error
      };
    }
  }

  /* ==========================================================
     10. PEMBARUAN SERVICE WORKER
  ========================================================== */

  function bindServiceWorkerUpdate(registration) {
    if (!registration) return;

    registration.addEventListener(
      "updatefound",
      () => {
        const worker = registration.installing;

        if (!worker) return;

        worker.addEventListener(
          "statechange",
          () => {
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              dispatch(
                "tarbiyah:pwa-update-available",
                { registration }
              );

              showUpdateButton();
            }
          }
        );
      }
    );

    navigator.serviceWorker.addEventListener(
      "controllerchange",
      () => {
        if (state.updating) {
          window.location.reload();
        }
      }
    );
  }

  function showUpdateButton() {
    const button = query(
      CONFIG.selectors.updateButton
    );

    if (!button) return;

    button.hidden = false;
    button.disabled = false;
  }

  async function updateApp() {
    const registration = state.registration;

    if (!registration) {
      return {
        success: false,
        reason: "registration-unavailable"
      };
    }

    try {
      state.updating = true;

      await registration.update();

      if (registration.waiting) {
        registration.waiting.postMessage({
          type: "SKIP_WAITING"
        });

        return {
          success: true,
          waiting: true
        };
      }

      state.updating = false;

      return {
        success: true,
        waiting: false,
        message: "Pemeriksaan pembaruan selesai."
      };

    } catch (error) {
      state.updating = false;

      console.error(
        "[TARBIYAH PWA] Pembaruan gagal:",
        error
      );

      return {
        success: false,
        error
      };
    }
  }

  function bindUpdateButton() {
    document.addEventListener("click", event => {
      const button = event.target.closest(
        CONFIG.selectors.updateButton
      );

      if (!button) return;

      event.preventDefault();
      updateApp();
    });
  }

  /* ==========================================================
     11. INISIALISASI PWA
  ========================================================== */

  async function initialize(options) {
  if (state.initialized && !(options?.force)) {
    return {
      success: true,
      registration: state.registration
    };
  }

  // Deteksi status instalasi aplikasi.
  bindInstallDetection();

  // Aktifkan event tombol instalasi dan pembaruan.
  bindInstallButton();
  bindUpdateButton();
  bindConnectionEvents();

  // Buat banner global jika aplikasi belum terpasang.
  createInstallBanner();

  // Perbarui status seluruh tombol instalasi.
  updateInstallButton();

  // Perbarui status koneksi aplikasi.
  updateConnectionStatus(navigator.onLine);

  // Registrasi Service Worker.
  const registrationResult =
    await registerServiceWorker();

  state.initialized = true;

  dispatch("tarbiyah:pwa-ready", {
    registration: state.registration,
    supported: state.supported,
    online: state.online,
    standalone: state.standalone
  });

  return {
    success: true,
    registration: registrationResult
  };
}

  /* ==========================================================
     12. API PUBLIK
  ========================================================== */

  const API = {
    version: VERSION,

    state,

    initialize,
    installApp,
    updateApp,

    registerServiceWorker,

    isStandalone,
    isIOS,
    isAndroid,

    updateAppStatus,
    updateConnectionStatus,

    getRegistration() {
      return state.registration;
    },

    getState() {
      return {
        initialized: state.initialized,
        supported: state.supported,
        installed: state.installed,
        standalone: state.standalone,
        online: state.online,
        updating: state.updating
      };
    }
  };

  window.TARBIYAH_PWA = API;

  /* ==========================================================
     13. AUTO START
  ========================================================== */

  function start() {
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
    `[TARBIYAH PWA] Manager aktif — v${VERSION}`
  );

})(window, document);

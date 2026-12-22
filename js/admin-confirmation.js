
/* ============================================================
   TARBIYAH — SHARED ADMIN CONFIRMATION
   File    : js/admin-confirmation.js
   Version : 1.0.0

   Fungsi:
   - Menampilkan modal konfirmasi bersama.
   - Mendukung mode normal, warning, dan danger.
   - Menampilkan judul, pesan, target, dan peringatan.
   - Mengembalikan Promise<boolean>.
   - Tidak menjalankan query atau RPC Supabase.
   - Tidak mengubah data atau hak akses pengguna.

   Pemanggilan:
   const confirmed = await
     window.TARBIYAH_ADMIN_CONFIRM.show({...});

============================================================ */

(() => {
  "use strict";

  /* ==========================================================
     01. PENCEGAHAN INISIALISASI GANDA
  ========================================================== */

  if (window.__TARBIYAH_ADMIN_CONFIRM_V1__) {
    console.info(
      "[TARBIYAH ADMIN CONFIRM] Sudah aktif."
    );
    return;
  }

  window.__TARBIYAH_ADMIN_CONFIRM_V1__ = true;

  const VERSION = "1.0.0";

  /* ==========================================================
     02. REFERENSI ELEMEN HTML
  ========================================================== */

  const $ = id => document.getElementById(id);

  const elements = {
    modal: $("adminConfirmModal"),
    icon: $("adminConfirmIcon"),
    eyebrow: $("adminConfirmEyebrow"),
    title: $("adminConfirmTitle"),
    message: $("adminConfirmMessage"),
    target: $("adminConfirmTarget"),
    targetLabel: $("adminConfirmTargetLabel"),
    targetName: $("adminConfirmTargetName"),
    notice: $("adminConfirmNotice"),
    close: $("adminConfirmClose"),
    cancel: $("adminConfirmCancel"),
    submit: $("adminConfirmSubmit")
  };

  /* ==========================================================
     03. STATUS MODAL
  ========================================================== */

  const state = {
    initialized: false,
    pending: null,
    previousFocus: null,
    previousBodyOverflow: ""
  };

  /* ==========================================================
     04. VALIDASI ELEMEN
  ========================================================== */

  function validateElements() {
    const required = [
      "modal",
      "icon",
      "eyebrow",
      "title",
      "message",
      "target",
      "targetLabel",
      "targetName",
      "notice",
      "close",
      "cancel",
      "submit"
    ];

    const missing = required.filter(
      key => !elements[key]
    );

    if (missing.length) {
      console.error(
        "[TARBIYAH ADMIN CONFIRM] Elemen HTML tidak lengkap:",
        missing
      );

      return false;
    }

    return true;
  }

  /* ==========================================================
     05. RESET TAMPILAN MODAL
  ========================================================== */

  function resetModal() {
    elements.icon.className =
      "admin-confirm-icon";

    elements.icon.textContent = "?";

    elements.eyebrow.textContent =
      "KONFIRMASI ADMINISTRASI";

    elements.title.textContent =
      "Konfirmasi Tindakan";

    elements.message.textContent =
      "Periksa kembali tindakan sebelum melanjutkan.";

    elements.targetLabel.textContent =
      "Pengguna";

    elements.targetName.textContent = "—";

    elements.target.hidden = true;

    elements.notice.textContent = "";

    elements.notice.className =
      "admin-confirm-notice";

    elements.notice.hidden = true;

    elements.submit.className =
      "admin-confirm-submit";

    elements.submit.textContent =
      "Ya, Lanjutkan";

    elements.submit.disabled = false;

    elements.cancel.textContent = "Batal";

    elements.close.disabled = false;
    elements.cancel.disabled = false;
  }

  /* ==========================================================
     06. TUTUP MODAL
  ========================================================== */

  function finish(result = false) {
    if (!state.pending) return;

    const resolve = state.pending;

    state.pending = null;

    elements.modal.hidden = true;

    document.body.style.overflow =
      state.previousBodyOverflow;

    if (
      state.previousFocus &&
      typeof state.previousFocus.focus === "function"
    ) {
      state.previousFocus.focus();
    }

    state.previousFocus = null;

    resetModal();

    resolve(Boolean(result));
  }

  /* ==========================================================
     07. TAMPILKAN MODAL
  ========================================================== */

  function show(options = {}) {
    if (!validateElements()) {
      return Promise.resolve(false);
    }

    if (!state.initialized) {
      console.error(
        "[TARBIYAH ADMIN CONFIRM] Event belum diinisialisasi."
      );

      return Promise.resolve(false);
    }

    // Tutup permintaan sebelumnya jika modal dipanggil ulang.
    if (state.pending) {
      finish(false);
    }

    resetModal();

    const config = {
      eyebrow:
        options.eyebrow ||
        "KONFIRMASI ADMINISTRASI",

      title:
        options.title ||
        "Konfirmasi Tindakan",

      message:
        options.message ||
        "Periksa kembali tindakan sebelum melanjutkan.",

      targetLabel:
        options.targetLabel ||
        "Pengguna",

      targetName:
        options.targetName || "",

      notice:
        options.notice || "",

      icon:
        options.icon || "?",

      variant:
        options.variant || "normal",

      confirmText:
        options.confirmText ||
        "Ya, Lanjutkan",

      cancelText:
        options.cancelText ||
        "Batal"
    };

    /* --------------------------------------------------------
       ISI KONTEN — MENGGUNAKAN textContent
       Agar nama pengguna tidak dieksekusi sebagai HTML.
    -------------------------------------------------------- */

    elements.eyebrow.textContent =
      config.eyebrow;

    elements.title.textContent =
      config.title;

    elements.message.textContent =
      config.message;

    elements.icon.textContent =
      config.icon;

    elements.targetLabel.textContent =
      config.targetLabel;

    elements.targetName.textContent =
      config.targetName || "—";

    elements.target.hidden =
      !config.targetName;

    elements.submit.textContent =
      config.confirmText;

    elements.cancel.textContent =
      config.cancelText;

    /* --------------------------------------------------------
       VARIASI TAMPILAN
    -------------------------------------------------------- */

    if (
      ["warning", "danger"].includes(config.variant)
    ) {
      elements.icon.classList.add(
        config.variant
      );
    }

    if (config.variant === "danger") {
      elements.submit.classList.add("danger");
    }

    /* --------------------------------------------------------
       PESAN PERINGATAN
    -------------------------------------------------------- */

    if (config.notice) {
      elements.notice.textContent =
        config.notice;

      elements.notice.hidden = false;

      if (config.variant === "danger") {
        elements.notice.classList.add("danger");
      }
    }

    /* --------------------------------------------------------
       TAMPILKAN MODAL
    -------------------------------------------------------- */

    return new Promise(resolve => {
      state.pending = resolve;

      state.previousFocus =
        document.activeElement;

      state.previousBodyOverflow =
        document.body.style.overflow;

      document.body.style.overflow = "hidden";

      elements.modal.hidden = false;

      window.requestAnimationFrame(() => {
        elements.submit.focus();
      });
    });
  }

  /* ==========================================================
     08. EVENT HANDLER
  ========================================================== */

  function handleEscape(event) {
    if (
      event.key === "Escape" &&
      state.pending
    ) {
      event.preventDefault();
      finish(false);
    }
  }

  function handleKeyboard(event) {
    if (!state.pending || event.key !== "Tab") {
      return;
    }

    const focusable = [
      elements.close,
      elements.cancel,
      elements.submit
    ].filter(element => !element.disabled);

    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (
      event.shiftKey &&
      document.activeElement === first
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      document.activeElement === last
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ==========================================================
     09. PASANG EVENT SEKALI
  ========================================================== */

  function initialize() {
    if (state.initialized) return;

    if (!validateElements()) return;

    elements.close.addEventListener(
      "click",
      () => finish(false)
    );

    elements.cancel.addEventListener(
      "click",
      () => finish(false)
    );

    elements.submit.addEventListener(
      "click",
      () => finish(true)
    );

    elements.modal.addEventListener(
      "click",
      event => {
        if (event.target === elements.modal) {
          finish(false);
        }
      }
    );

    document.addEventListener(
      "keydown",
      handleEscape
    );

    document.addEventListener(
      "keydown",
      handleKeyboard
    );

    state.initialized = true;

    console.info(
      `[TARBIYAH ADMIN CONFIRM] v${VERSION} siap.`
    );
  }

  /* ==========================================================
     10. API PUBLIK
  ========================================================== */

  window.TARBIYAH_ADMIN_CONFIRM = {
    version: VERSION,

    show,

    close() {
      finish(false);
    },

    isOpen() {
      return Boolean(state.pending);
    }
  };

  /* ==========================================================
     11. INISIALISASI DOM
  ========================================================== */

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

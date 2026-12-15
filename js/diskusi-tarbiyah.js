
/* =========================================================
   TARBIYAH — MODUL DISKUSI
   BLOK 1 — INISIALISASI DAN HELPER UTAMA
   ---------------------------------------------------------
   Fungsi:
   1. Membuat namespace modul diskusi.
   2. Menghubungkan elemen HTML.
   3. Menyiapkan state aplikasi.
   4. Menyiapkan helper keamanan dan tampilan.
   5. Mengakses Supabase tanpa mengubah konfigurasi.
========================================================= */

(() => {
  "use strict";

  // -------------------------------------------------------
  // 1. NAMESPACE MODUL
  // -------------------------------------------------------

  if (window.TARBIYAH_DISKUSI) {
    console.warn("[TARBIYAH DISKUSI] Modul sudah diinisialisasi.");
    return;
  }

  const Diskusi = {};

  window.TARBIYAH_DISKUSI = Diskusi;


  // -------------------------------------------------------
  // 2. KONFIGURASI DASAR
  // -------------------------------------------------------

  Diskusi.config = {
    topicTable: "discussion_topics",
    commentTable: "discussion_comments",

    maxTitleLength: 150,
    maxContentLength: 10000,

    defaultTopicStatus: "published",
    defaultCommentStatus: "visible",

    searchDelay: 350
  };


  // -------------------------------------------------------
  // 3. REFERENSI ELEMEN HTML
  // -------------------------------------------------------

  Diskusi.dom = {
    year: document.querySelector("[data-current-year]"),

    searchForm: document.querySelector(
      "[data-discussion-search-form]"
    ),

    searchInput: document.querySelector(
      "[data-discussion-search]"
    ),

    searchCategory: document.querySelector(
      "[data-discussion-category]"
    ),

    discussionList: document.querySelector(
      "[data-discussion-list]"
    ),

    discussionForm: document.querySelector(
      "[data-discussion-form]"
    ),

    discussionMessage: document.querySelector(
      "[data-discussion-message]"
    ),

    discussionDetail: document.querySelector(
      "[data-discussion-detail]"
    ),

    detailTitle: document.querySelector(
      "[data-discussion-detail-title]"
    ),

    detailMeta: document.querySelector(
      "[data-discussion-detail-meta]"
    ),

    detailContent: document.querySelector(
      "[data-discussion-detail-content]"
    ),

    closeDetail: document.querySelector(
      "[data-discussion-close]"
    )
  };


  // -------------------------------------------------------
  // 4. STATE APLIKASI
  // -------------------------------------------------------

  Diskusi.state = {
    client: null,
    user: null,
    session: null,

    currentTopic: null,

    topics: [],
    comments: [],

    searchKeyword: "",
    selectedCategory: "",

    isLoading: false,
    isSubmitting: false,

    searchTimer: null,
    realtimeChannel: null
  };


  // -------------------------------------------------------
  // 5. HELPER — AKSES SUPABASE
  // -------------------------------------------------------

  Diskusi.getClient = function () {
    const client = window.tarbiyahSupabase;

    if (!client || !client.from || !client.auth) {
      console.error(
        "[TARBIYAH DISKUSI] Supabase client belum tersedia."
      );

      return null;
    }

    Diskusi.state.client = client;

    return client;
  };


  // -------------------------------------------------------
  // 6. HELPER — VALIDASI ELEMEN
  // -------------------------------------------------------

  Diskusi.hasElement = function (element) {
    return element instanceof HTMLElement;
  };


  // -------------------------------------------------------
  // 7. HELPER — MEMBERSIHKAN TEKS HTML
  // -------------------------------------------------------

  Diskusi.escapeHTML = function (value) {
    return String(value ?? "").replace(
      /[&<>"']/g,
      character => {
        const entities = {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;"
        };

        return entities[character];
      }
    );
  };


  // -------------------------------------------------------
  // 8. HELPER — NORMALISASI TEKS
  // -------------------------------------------------------

  Diskusi.normalizeText = function (value) {
    return String(value ?? "")
      .trim()
      .replace(/\s+/g, " ");
  };


  // -------------------------------------------------------
  // 9. HELPER — FORMAT TANGGAL
  // -------------------------------------------------------

  Diskusi.formatDate = function (value) {
    if (!value) {
      return "-";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "-";
    }

    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Jakarta"
    }).format(date);
  };


  // -------------------------------------------------------
  // 10. HELPER — PESAN STATUS
  // -------------------------------------------------------

  Diskusi.showMessage = function (message, type = "info") {
    const element = Diskusi.dom.discussionMessage;

    if (!element) {
      return;
    }

    element.textContent = message;

    element.dataset.messageType = type;
  };


  // -------------------------------------------------------
  // 11. HELPER — STATUS TAHUN FOOTER
  // -------------------------------------------------------

  if (Diskusi.dom.year) {
    Diskusi.dom.year.textContent = new Date().getFullYear();
  }


  // -------------------------------------------------------
  // 12. LOG INISIALISASI
  // -------------------------------------------------------

  console.info(
    "[TARBIYAH DISKUSI] Blok 1 berhasil dimuat."
  );

})();

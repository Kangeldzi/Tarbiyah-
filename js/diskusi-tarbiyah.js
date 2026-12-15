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

   // -------------------------------------------------------
  // 13. AUTENTIKASI DAN IDENTITAS PENGGUNA
  // -------------------------------------------------------

  Diskusi.state.roles = [];
  Diskusi.state.primaryRole = null;
  Diskusi.state.isAuthenticated = false;
  Diskusi.state.isModerator = false;


  // -------------------------------------------------------
  // 14. HELPER — MEMBACA ROLE PENGGUNA
  // -------------------------------------------------------

  Diskusi.loadUserRoles = async function (userId) {
    const client = Diskusi.getClient();

    if (!client || !userId) {
      return [];
    }

    try {
      const { data, error } = await client
        .from("user_roles")
        .select("role_id, roles(name)")
        .eq("user_id", userId);

      if (error) {
        console.warn(
          "[TARBIYAH DISKUSI] Role tidak dapat dibaca:",
          error.message
        );

        return [];
      }

      const roleNames = (data || [])
        .flatMap(row => {
          const relation = row.roles;

          if (Array.isArray(relation)) {
            return relation.map(item => item?.name);
          }

          return [relation?.name];
        })
        .filter(Boolean)
        .map(name => String(name).trim().toLowerCase());

      return [...new Set(roleNames)];

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Kesalahan membaca role:",
        error
      );

      return [];
    }
  };


  // -------------------------------------------------------
  // 15. HELPER — MENENTUKAN ROLE UTAMA
  // -------------------------------------------------------

  Diskusi.resolvePrimaryRole = function (roles) {
    const priority = [
      "super_admin",
      "admin",
      "mentor",
      "member"
    ];

    return priority.find(role => roles.includes(role)) || null;
  };


  // -------------------------------------------------------
  // 16. INISIALISASI AUTENTIKASI
  // -------------------------------------------------------

  Diskusi.initializeAuth = async function () {
    const client = Diskusi.getClient();

    if (!client) {
      Diskusi.showMessage(
        "Koneksi layanan belum tersedia. Silakan muat ulang halaman.",
        "error"
      );

      return false;
    }

    try {
      const { data, error } = await client.auth.getUser();

      if (error) {
        throw error;
      }

      const user = data?.user;

      if (!user) {
        Diskusi.state.user = null;
        Diskusi.state.session = null;
        Diskusi.state.isAuthenticated = false;

        Diskusi.showMessage(
          "Silakan masuk terlebih dahulu untuk menggunakan fitur diskusi.",
          "warning"
        );

        return false;
      }

      // Identitas berasal dari sesi autentikasi Supabase.
      Diskusi.state.user = user;
      Diskusi.state.isAuthenticated = true;

      // Ambil role untuk kebutuhan tampilan.
      // Hak akses sebenarnya tetap ditentukan oleh RLS.
      const roles = await Diskusi.loadUserRoles(user.id);

      Diskusi.state.roles = roles;
      Diskusi.state.primaryRole =
        Diskusi.resolvePrimaryRole(roles);

      Diskusi.state.isModerator = roles.some(role =>
        ["admin", "super_admin"].includes(role)
      );

      console.info(
        "[TARBIYAH DISKUSI] Autentikasi berhasil.",
        {
          userId: user.id,
          role: Diskusi.state.primaryRole
        }
      );

      return true;

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Autentikasi gagal:",
        error
      );

      Diskusi.state.user = null;
      Diskusi.state.isAuthenticated = false;

      Diskusi.showMessage(
        "Gagal memverifikasi sesi pengguna. Silakan muat ulang halaman.",
        "error"
      );

      return false;
    }
  };

  // -------------------------------------------------------
  // 17–18. AUTENTIKASI AWAL
  // -------------------------------------------------------
  // Pemantauan sesi dan inisialisasi akhir ditangani
  // oleh Blok 70–72.
  // Jangan memasang listener autentikasi kedua di sini.

  
  // -------------------------------------------------------
  // 19. HELPER — LABEL KATEGORI DISKUSI
  // -------------------------------------------------------

  Diskusi.getCategoryLabel = function (category) {
    const labels = {
      aqidah: "Aqidah",
      ibadah: "Ibadah",
      akhlak: "Akhlak",
      keluarga: "Keluarga",
      sosial: "Sosial",
      umum: "Umum"
    };

    return labels[category] || "Umum";
  };


  // -------------------------------------------------------
  // 20. MEMFILTER DAFTAR TOPIK
  // -------------------------------------------------------

  Diskusi.getFilteredTopics = function () {
    const keyword = String(
      Diskusi.state.searchKeyword || ""
    ).toLowerCase();

    const category = Diskusi.state.selectedCategory || "";

    return Diskusi.state.topics.filter(topic => {
      const title = String(topic.title || "").toLowerCase();
      const content = String(topic.content || "").toLowerCase();

      const matchesKeyword =
        !keyword ||
        title.includes(keyword) ||
        content.includes(keyword);

      const matchesCategory =
        !category ||
        topic.category === category;

      return matchesKeyword && matchesCategory;
    });
  };


  // -------------------------------------------------------
  // 21. RENDER DAFTAR TOPIK DISKUSI
  // -------------------------------------------------------

  Diskusi.renderTopics = function () {
    const container = Diskusi.dom.discussionList;

    if (!container) {
      console.warn(
        "[TARBIYAH DISKUSI] Elemen daftar topik tidak ditemukan."
      );

      return;
    }

    const topics = Diskusi.getFilteredTopics();

    if (!topics.length) {
      container.innerHTML = `
        <div class="discussion-empty">
          Belum ada topik yang sesuai dengan pencarian
          atau kategori yang dipilih.
        </div>
      `;

      return;
    }

    container.innerHTML = topics.map(topic => {
      const id = Diskusi.escapeHTML(topic.id);
      const title = Diskusi.escapeHTML(topic.title);
      const content = Diskusi.escapeHTML(
        String(topic.content || "").slice(0, 220)
      );

      const category = Diskusi.escapeHTML(
        Diskusi.getCategoryLabel(topic.category)
      );

      const date = Diskusi.escapeHTML(
        Diskusi.formatDate(topic.created_at)
      );

      const editedLabel = topic.edited_at
        ? " · Diedit"
        : "";

      return `
        <article class="discussion-card">

          <h4>${title}</h4>

          <p>${content}${String(topic.content || "").length > 220 ? "..." : ""}</p>

          <div class="discussion-meta">
            <span class="discussion-tag">${category}</span>
            <span>${date}${editedLabel}</span>
          </div>

          <button
            type="button"
            class="discussion-open"
            data-open-topic="${id}"
          >
            Buka Diskusi →
          </button>

        </article>
      `;
    }).join("");
  };


  // -------------------------------------------------------
  // 22. MEMUAT DATA TOPIK DARI SUPABASE
  // -------------------------------------------------------

  Diskusi.loadTopics = async function () {
    const client = Diskusi.getClient();
    const container = Diskusi.dom.discussionList;

    if (!client || !Diskusi.state.isAuthenticated) {
      Diskusi.showMessage(
        "Sesi pengguna belum tersedia.",
        "warning"
      );

      return false;
    }

    if (Diskusi.state.isLoading) {
      return false;
    }

    Diskusi.state.isLoading = true;

    if (container) {
      container.innerHTML = `
        <div class="discussion-empty">
          Memuat topik diskusi...
        </div>
      `;
    }

    try {
      const { data, error } = await client
        .from(Diskusi.config.topicTable)
        .select(`
          id,
          author_id,
          title,
          category,
          content,
          status,
          created_at,
          updated_at,
          edited_at,
          deleted_at
        `)
        .eq("status", "published")
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) {
        throw error;
      }

      Diskusi.state.topics = data || [];

      Diskusi.renderTopics();

      console.info(
        "[TARBIYAH DISKUSI] Topik berhasil dimuat:",
        Diskusi.state.topics.length
      );

      return true;

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Gagal memuat topik:",
        error
      );

      if (container) {
        container.innerHTML = `
          <div class="discussion-empty">
            Gagal memuat daftar diskusi.
            Silakan coba muat ulang halaman.
          </div>
        `;
      }

      Diskusi.showMessage(
        "Data diskusi belum berhasil dimuat: " +
        (error.message || "Terjadi kesalahan."),
        "error"
      );

      return false;

    } finally {
      Diskusi.state.isLoading = false;
    }
  };


  // -------------------------------------------------------
  // 23. PEMUATAN TOPIK
  // -------------------------------------------------------
  // Pemuatan awal ditangani oleh Blok 71–72.

   // -------------------------------------------------------
  // 24. HELPER — MENGAMBIL NILAI FORM TOPIK
  // -------------------------------------------------------

  Diskusi.getTopicFormData = function () {
    const form = Diskusi.dom.discussionForm;

    if (!form) {
      return null;
    }

    const formData = new FormData(form);

    return {
      title: Diskusi.normalizeText(formData.get("title")),
      category: String(formData.get("category") || "").trim(),
      content: String(formData.get("content") || "").trim()
    };
  };


  // -------------------------------------------------------
  // 25. VALIDASI FORM TOPIK
  // -------------------------------------------------------

  Diskusi.validateTopicForm = function (payload) {
    if (!payload) {
      return "Form topik tidak ditemukan.";
    }

    if (!payload.title) {
      return "Judul topik wajib diisi.";
    }

    if (payload.title.length > Diskusi.config.maxTitleLength) {
      return "Judul maksimal 150 karakter.";
    }

    const allowedCategories = [
      "aqidah",
      "ibadah",
      "akhlak",
      "keluarga",
      "sosial",
      "umum"
    ];

    if (!allowedCategories.includes(payload.category)) {
      return "Silakan pilih kategori diskusi yang valid.";
    }

    if (!payload.content) {
      return "Isi diskusi wajib diisi.";
    }

    if (payload.content.length > Diskusi.config.maxContentLength) {
      return "Isi diskusi maksimal 10.000 karakter.";
    }

    return null;
  };


  // -------------------------------------------------------
  // 26. STATUS TOMBOL FORM TOPIK
  // -------------------------------------------------------

  Diskusi.setTopicSubmitState = function (isSubmitting) {
    const form = Diskusi.dom.discussionForm;

    if (!form) {
      return;
    }

    const button = form.querySelector(
      'button[type="submit"]'
    );

    if (!button) {
      return;
    }

    button.disabled = isSubmitting;

    button.textContent = isSubmitting
      ? "Mengirim Topik..."
      : "Buat Topik Diskusi";
  };


  // -------------------------------------------------------
  // 27. MENYIMPAN TOPIK BARU
  // -------------------------------------------------------

  Diskusi.createTopic = async function (payload) {
    const client = Diskusi.getClient();
    const user = Diskusi.state.user;

    if (!client || !user || !Diskusi.state.isAuthenticated) {
      throw new Error(
        "Sesi pengguna tidak tersedia. Silakan masuk kembali."
      );
    }

    const validationError = Diskusi.validateTopicForm(payload);

    if (validationError) {
      throw new Error(validationError);
    }

    const topicData = {
      author_id: user.id,
      title: payload.title,
      category: payload.category,
      content: payload.content,
      status: Diskusi.config.defaultTopicStatus
    };

    const { data, error } = await client
      .from(Diskusi.config.topicTable)
      .insert(topicData)
      .select(`
        id,
        author_id,
        title,
        category,
        content,
        status,
        created_at,
        updated_at,
        edited_at,
        deleted_at
      `)
      .single();

    if (error) {
      throw error;
    }

    return data;
  };


  // -------------------------------------------------------
  // 28. EVENT SUBMIT FORM TOPIK
  // -------------------------------------------------------

  Diskusi.bindTopicForm = function () {
    const form = Diskusi.dom.discussionForm;

    if (!form || form.dataset.diskusiBound === "true") {
      return;
    }

    form.dataset.diskusiBound = "true";

    form.addEventListener("submit", async event => {
      event.preventDefault();

      if (Diskusi.state.isSubmitting) {
        return;
      }

      const payload = Diskusi.getTopicFormData();
      const validationError = Diskusi.validateTopicForm(payload);

      if (validationError) {
        Diskusi.showMessage(validationError, "warning");
        return;
      }

      Diskusi.state.isSubmitting = true;
      Diskusi.setTopicSubmitState(true);

      try {
        const topic = await Diskusi.createTopic(payload);

        // Tambahkan topik baru ke state.
        Diskusi.state.topics = [
          topic,
          ...Diskusi.state.topics.filter(
            item => item.id !== topic.id
          )
        ];

        Diskusi.renderTopics();

        form.reset();

        Diskusi.showMessage(
          "Topik diskusi berhasil diterbitkan.",
          "success"
        );

        console.info(
          "[TARBIYAH DISKUSI] Topik baru berhasil dibuat:",
          topic.id
        );

      } catch (error) {
        console.error(
          "[TARBIYAH DISKUSI] Gagal membuat topik:",
          error
        );

        Diskusi.showMessage(
          error.message || "Topik gagal disimpan.",
          "error"
        );

      } finally {
        Diskusi.state.isSubmitting = false;
        Diskusi.setTopicSubmitState(false);
      }
    });
  };


  // -------------------------------------------------------
  // 29. AKTIFKAN FORM TOPIK
  // -------------------------------------------------------

  Diskusi.bindTopicForm();

    // -------------------------------------------------------
  // 30. MENAMPILKAN PANEL DETAIL TOPIK
  // -------------------------------------------------------

  Diskusi.showTopicDetail = function (topic) {
    const detail = Diskusi.dom.discussionDetail;

    if (!detail || !topic) {
      return;
    }

    Diskusi.state.currentTopic = topic;

    if (Diskusi.dom.detailTitle) {
      Diskusi.dom.detailTitle.textContent =
        topic.title || "Detail Diskusi";
    }

    if (Diskusi.dom.detailMeta) {
      const category = Diskusi.getCategoryLabel(
        topic.category
      );

      const date = Diskusi.formatDate(
        topic.created_at
      );

      const edited = topic.edited_at
        ? " · Diedit"
        : "";

      Diskusi.dom.detailMeta.textContent =
        category + " · " + date + edited;
    }

    if (Diskusi.dom.detailContent) {
      Diskusi.dom.detailContent.textContent =
        topic.content || "";
    }

    detail.classList.add("is-visible");

    detail.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  };


  // -------------------------------------------------------
  // 31. MENGAMBIL DETAIL TOPIK DARI SUPABASE
  // -------------------------------------------------------

  Diskusi.openTopic = async function (topicId) {
    const client = Diskusi.getClient();

    if (!client || !Diskusi.state.isAuthenticated) {
      Diskusi.showMessage(
        "Sesi pengguna tidak tersedia.",
        "warning"
      );

      return false;
    }

    if (!topicId) {
      return false;
    }

    try {
      Diskusi.showMessage(
        "Memuat detail diskusi...",
        "info"
      );

      const { data, error } = await client
        .from(Diskusi.config.topicTable)
        .select(`
          id,
          author_id,
          title,
          category,
          content,
          status,
          created_at,
          updated_at,
          edited_at,
          deleted_at
        `)
        .eq("id", topicId)
        .eq("status", "published")
        .is("deleted_at", null)
        .maybeSingle();

      if (error) {
        throw error;
      }

      if (!data) {
        Diskusi.showMessage(
          "Topik tidak ditemukan atau tidak dapat diakses.",
          "warning"
        );

        return false;
      }

      Diskusi.showTopicDetail(data);

      Diskusi.showMessage(
        "Detail diskusi berhasil dimuat.",
        "success"
      );

      return true;

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Gagal membuka topik:",
        error
      );

      Diskusi.showMessage(
        error.message || "Gagal membuka detail diskusi.",
        "error"
      );

      return false;
    }
  };


  // -------------------------------------------------------
  // 32. EVENT KLIK TOMBOL BUKA DISKUSI
  // -------------------------------------------------------

  Diskusi.bindTopicOpen = function () {
    const container = Diskusi.dom.discussionList;

    if (!container || container.dataset.openBound === "true") {
      return;
    }

    container.dataset.openBound = "true";

    container.addEventListener("click", event => {
      const button = event.target.closest(
        "[data-open-topic]"
      );

      if (!button || !container.contains(button)) {
        return;
      }

      const topicId = button.dataset.openTopic;

      Diskusi.openTopic(topicId);
    });
  };


  // -------------------------------------------------------
  // 33. EVENT TUTUP DETAIL DISKUSI
  // -------------------------------------------------------

  Diskusi.bindTopicClose = function () {
    const button = Diskusi.dom.closeDetail;
    const detail = Diskusi.dom.discussionDetail;

    if (!button || button.dataset.closeBound === "true") {
      return;
    }

    button.dataset.closeBound = "true";

    button.addEventListener("click", () => {
      if (detail) {
        detail.classList.remove("is-visible");
      }

      Diskusi.state.currentTopic = null;
    });
  };


  // -------------------------------------------------------
  // 34. AKTIFKAN EVENT DETAIL TOPIK
  // -------------------------------------------------------

  Diskusi.bindTopicOpen();
  Diskusi.bindTopicClose();

   // -------------------------------------------------------
  // 35. MEMBUAT AREA KOMENTAR
  // -------------------------------------------------------

  Diskusi.ensureCommentArea = function () {
    const detail = Diskusi.dom.discussionDetail;
    const content = Diskusi.dom.detailContent;

    if (!detail || !content) {
      return null;
    }

    let section = detail.querySelector(
      "[data-discussion-comments]"
    );

    if (section) {
      return section;
    }

    section = document.createElement("section");
    section.dataset.discussionComments = "true";
    section.className = "discussion-comments";

    section.style.marginTop = "24px";
    section.style.paddingTop = "18px";
    section.style.borderTop = "1px solid var(--border-color)";

    const heading = document.createElement("h3");
    heading.textContent = "Komentar dan Balasan";
    heading.style.marginBottom = "14px";

    const list = document.createElement("div");
    list.dataset.discussionCommentList = "true";

    list.style.display = "grid";
    list.style.gap = "12px";

    section.appendChild(heading);
    section.appendChild(list);

    content.insertAdjacentElement("afterend", section);

    return section;
  };

  // -------------------------------------------------------
  // 36. MEMBUAT ELEMEN KOMENTAR
  // -------------------------------------------------------

  Diskusi.createCommentElement = function (comment) {
    const article = document.createElement("article");

    article.className = "discussion-comment";

    article.style.padding = "12px";
    article.style.border = "1px solid var(--border-color)";
    article.style.borderRadius = "11px";
    article.style.background = "var(--bg-primary)";

    // -----------------------------------------------------
    // IDENTITAS PENULIS KOMENTAR
    // -----------------------------------------------------

    const profile = Array.isArray(comment.author_profile)
      ? comment.author_profile[0]
      : comment.author_profile;

    const authorName =
      String(profile?.full_name || "").trim() || "Anggota";

    const meta = document.createElement("div");

    meta.className = "discussion-comment-meta";
    meta.textContent =
      authorName + " · " + Diskusi.formatDate(comment.created_at);

    meta.style.fontSize = "11px";
    meta.style.color = "var(--text-secondary)";
    meta.style.marginBottom = "8px";

    // -----------------------------------------------------
    // ISI KOMENTAR
    // -----------------------------------------------------

    const body = document.createElement("div");

    body.className = "discussion-comment-content";
    body.textContent = comment.content || "";

    body.style.fontSize = "13px";
    body.style.lineHeight = "1.7";
    body.style.whiteSpace = "pre-wrap";
    body.style.overflowWrap = "anywhere";

    // -----------------------------------------------------
    // STATUS EDIT KOMENTAR
    // -----------------------------------------------------

    if (comment.edited_at) {
      const edited = document.createElement("span");

      edited.textContent = " · Diedit";
      edited.style.fontSize = "11px";
      edited.style.color = "var(--text-secondary)";

      meta.appendChild(edited);
    }

    article.appendChild(meta);
    article.appendChild(body);

    return article;
  };

  // -------------------------------------------------------
  // 37. MENYUSUN KOMENTAR DAN BALASAN
  // -------------------------------------------------------

  Diskusi.renderComments = function () {
    const section = Diskusi.ensureCommentArea();

    if (!section) {
      return;
    }

    const list = section.querySelector(
      "[data-discussion-comment-list]"
    );

    if (!list) {
      return;
    }

    const comments = Diskusi.state.comments || [];

    list.replaceChildren();

    if (!comments.length) {
      const empty = document.createElement("div");

      empty.className = "discussion-empty";
      empty.textContent = "Belum ada komentar pada topik ini.";

      list.appendChild(empty);

      return;
    }

    const commentMap = new Map();
    const rootComments = [];

    comments.forEach(comment => {
      commentMap.set(comment.id, {
        ...comment,
        children: []
      });
    });

    commentMap.forEach(comment => {
      const parentId = comment.parent_comment_id;

      if (parentId && commentMap.has(parentId)) {
        commentMap.get(parentId).children.push(comment);
      } else {
        rootComments.push(comment);
      }
    });

    const appendCommentTree = (comment, parentElement, depth = 0) => {
      const article = Diskusi.createCommentElement(comment);

      if (depth > 0) {
        article.style.marginLeft = "18px";
        article.style.borderLeft = "3px solid var(--color-primary)";
      }

      parentElement.appendChild(article);

      comment.children.forEach(child => {
        appendCommentTree(child, parentElement, depth + 1);
      });
    };

    rootComments.forEach(comment => {
      appendCommentTree(comment, list);
    });
  };
  
  // -------------------------------------------------------
  // 38. MEMUAT KOMENTAR DARI SUPABASE
  // -------------------------------------------------------

  Diskusi.loadComments = async function (topicId) {
    const client = Diskusi.getClient();

    if (!client || !topicId) {
      return false;
    }

    try {
      const section = Diskusi.ensureCommentArea();

      if (section) {
        const list = section.querySelector(
          "[data-discussion-comment-list]"
        );

        if (list) {
          list.textContent = "Memuat komentar...";
        }
      }

      const { data, error } = await client
        .from(Diskusi.config.commentTable)
        .select(`
          id,
          topic_id,
          parent_comment_id,
          author_id,
          content,
          status,
          created_at,
          updated_at,
          edited_at,
          deleted_at,
          author_profile:profiles!discussion_comments_author_fk(
            full_name
          )
        `)
        .eq("topic_id", topicId)
        .eq("status", "visible")
        .is("deleted_at", null)
        .order("created_at", { ascending: true });

      if (error) {
        throw error;
      }

      // Pastikan hasil masih untuk topik yang sedang dibuka.
      if (
        !Diskusi.state.currentTopic ||
        Diskusi.state.currentTopic.id !== topicId
      ) {
        return false;
      }

      Diskusi.state.comments = data || [];

      Diskusi.renderComments();

      console.info(
        "[TARBIYAH DISKUSI] Komentar berhasil dimuat:",
        Diskusi.state.comments.length
      );

      return true;

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Gagal memuat komentar:",
        error
      );

      const section = Diskusi.ensureCommentArea();

      if (section) {
        const list = section.querySelector(
          "[data-discussion-comment-list]"
        );

        if (list) {
          list.textContent = "Komentar gagal dimuat.";
        }
      }

      return false;
    }
  };

  // -------------------------------------------------------
  // 39. INTEGRASI KOMENTAR DENGAN DETAIL TOPIK
  // -------------------------------------------------------

  const originalShowTopicDetail = Diskusi.showTopicDetail;

  Diskusi.showTopicDetail = function (topic) {
    originalShowTopicDetail(topic);

    Diskusi.state.comments = [];

    Diskusi.loadComments(topic.id);
  };

   // -------------------------------------------------------
  // 40. MEMBUAT FORM KOMENTAR DAN BALASAN
  // -------------------------------------------------------

  const originalEnsureCommentArea = Diskusi.ensureCommentArea;

  Diskusi.ensureCommentArea = function () {
    const section = originalEnsureCommentArea();

    if (!section) {
      return null;
    }

    if (!section.querySelector("[data-discussion-comment-form]")) {
      const form = document.createElement("form");

      form.dataset.discussionCommentForm = "true";
      form.className = "discussion-form";
      form.style.marginTop = "18px";

      form.innerHTML = `
        <div class="discussion-field">
          <label data-comment-form-label>
            Tulis Komentar
          </label>

          <textarea
            name="content"
            maxlength="10000"
            placeholder="Tuliskan komentar dengan bahasa yang baik..."
            required
          ></textarea>
        </div>

        <input
          type="hidden"
          name="parent_comment_id"
          value=""
        >

        <div
          data-comment-reply-indicator
          style="display:none; font-size:12px; color:var(--text-secondary);"
        >
          Sedang membalas komentar.
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button
            type="submit"
            class="discussion-submit"
            data-comment-submit
          >
            Kirim Komentar
          </button>

          <button
            type="button"
            class="discussion-close"
            data-comment-cancel
            style="display:none;"
          >
            Batal Membalas
          </button>
        </div>

        <div
          class="discussion-message"
          data-comment-message
          aria-live="polite"
        ></div>
      `;

      section.appendChild(form);

      Diskusi.bindCommentForm(section);
    }

    return section;
  };


  // -------------------------------------------------------
  // 41. HELPER — PESAN FORM KOMENTAR
  // -------------------------------------------------------

  Diskusi.showCommentMessage = function (message, type = "info") {
    const section = Diskusi.dom.discussionDetail;

    const element = section?.querySelector(
      "[data-comment-message]"
    );

    if (!element) {
      return;
    }

    element.textContent = message;
    element.dataset.messageType = type;
  };


  // -------------------------------------------------------
  // 42. MENGATUR MODE BALASAN
  // -------------------------------------------------------

  Diskusi.setReplyMode = function (commentId) {
    const section = Diskusi.dom.discussionDetail;

    const form = section?.querySelector(
      "[data-discussion-comment-form]"
    );

    if (!form) {
      return;
    }

    const parentInput = form.querySelector(
      '[name="parent_comment_id"]'
    );

    const label = form.querySelector(
      "[data-comment-form-label]"
    );

    const indicator = form.querySelector(
      "[data-comment-reply-indicator]"
    );

    const cancelButton = form.querySelector(
      "[data-comment-cancel]"
    );

    if (!parentInput) {
      return;
    }

    parentInput.value = commentId || "";

    if (commentId) {
      if (label) {
        label.textContent = "Tulis Balasan";
      }

      if (indicator) {
        indicator.textContent = "Sedang membalas komentar.";
        indicator.style.display = "block";
      }

      if (cancelButton) {
        cancelButton.style.display = "inline-flex";
      }
    } else {
      if (label) {
        label.textContent = "Tulis Komentar";
      }

      if (indicator) {
        indicator.style.display = "none";
      }

      if (cancelButton) {
        cancelButton.style.display = "none";
      }
    }

    const textarea = form.querySelector("textarea");

    if (textarea) {
      textarea.focus();
    }
  };


  // -------------------------------------------------------
  // 43. MEMBUAT TOMBOL BALAS PADA KOMENTAR
  // -------------------------------------------------------

  const originalCreateCommentElement =
    Diskusi.createCommentElement;

  Diskusi.createCommentElement = function (comment) {
    const article = originalCreateCommentElement(comment);

    const replyButton = document.createElement("button");

    replyButton.type = "button";
    replyButton.className = "discussion-open";
    replyButton.textContent = "Balas";
    replyButton.dataset.replyComment = comment.id;

    replyButton.style.display = "block";
    replyButton.style.marginTop = "8px";

    article.appendChild(replyButton);

    return article;
  };


  // -------------------------------------------------------
  // 44. MENYIMPAN KOMENTAR ATAU BALASAN
  // -------------------------------------------------------

  Diskusi.createComment = async function (content, parentCommentId = null) {
    const client = Diskusi.getClient();
    const user = Diskusi.state.user;
    const topic = Diskusi.state.currentTopic;

    if (!client || !user || !Diskusi.state.isAuthenticated) {
      throw new Error(
        "Sesi pengguna tidak tersedia. Silakan masuk kembali."
      );
    }

    if (!topic || !topic.id) {
      throw new Error(
        "Topik diskusi belum dipilih."
      );
    }

    const cleanContent = String(content || "").trim();

    if (!cleanContent) {
      throw new Error("Komentar tidak boleh kosong.");
    }

    if (cleanContent.length > Diskusi.config.maxContentLength) {
      throw new Error(
        "Komentar maksimal 10.000 karakter."
      );
    }

    const commentData = {
      topic_id: topic.id,
      parent_comment_id: parentCommentId || null,
      author_id: user.id,
      content: cleanContent,
      status: "visible"
    };

    const { data, error } = await client
      .from(Diskusi.config.commentTable)
      .insert(commentData)
      .select(`
        id,
        topic_id,
        parent_comment_id,
        author_id,
        content,
        status,
        created_at,
        updated_at,
        edited_at,
        deleted_at
      `)
      .single();

    if (error) {
      throw error;
    }

    return data;
  };


  // -------------------------------------------------------
  // 45. EVENT SUBMIT FORM KOMENTAR
  // -------------------------------------------------------

  Diskusi.bindCommentForm = function (section) {
    const form = section?.querySelector(
      "[data-discussion-comment-form]"
    );

    if (!form || form.dataset.bound === "true") {
      return;
    }

    form.dataset.bound = "true";

    form.addEventListener("submit", async event => {
      event.preventDefault();

      if (form.dataset.submitting === "true") {
        return;
      }

      const textarea = form.querySelector("textarea");

      const parentInput = form.querySelector(
        '[name="parent_comment_id"]'
      );

      const submitButton = form.querySelector(
        "[data-comment-submit]"
      );

      const content = textarea?.value.trim() || "";
      const parentCommentId = parentInput?.value || null;

      if (!content) {
        Diskusi.showCommentMessage(
          "Komentar tidak boleh kosong.",
          "warning"
        );

        return;
      }

      form.dataset.submitting = "true";

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Mengirim...";
      }

      try {
        await Diskusi.createComment(
          content,
          parentCommentId
        );

        form.reset();

        Diskusi.setReplyMode(null);

        Diskusi.showCommentMessage(
          "Komentar berhasil dikirim.",
          "success"
        );

        await Diskusi.loadComments(
          Diskusi.state.currentTopic.id
        );

      } catch (error) {
        console.error(
          "[TARBIYAH DISKUSI] Gagal mengirim komentar:",
          error
        );

        Diskusi.showCommentMessage(
          error.message || "Komentar gagal dikirim.",
          "error"
        );

      } finally {
        form.dataset.submitting = "false";

        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = "Kirim Komentar";
        }
      }
    });


    // -----------------------------------------------------
    // 46. EVENT BATAL MEMBALAS
    // -----------------------------------------------------

    const cancelButton = form.querySelector(
      "[data-comment-cancel]"
    );

    cancelButton?.addEventListener("click", () => {
      Diskusi.setReplyMode(null);

      Diskusi.showCommentMessage(
        "Mode balasan dibatalkan.",
        "info"
      );
    });


    // -----------------------------------------------------
    // 47. EVENT TOMBOL BALAS
    // -----------------------------------------------------

    section.addEventListener("click", event => {
      const button = event.target.closest(
        "[data-reply-comment]"
      );

      if (!button || !section.contains(button)) {
        return;
      }

      const commentId = button.dataset.replyComment;

      const exists = Diskusi.state.comments.some(
        comment => comment.id === commentId
      );

      if (!exists) {
        Diskusi.showCommentMessage(
          "Komentar yang akan dibalas tidak ditemukan.",
          "warning"
        );

        return;
      }

      Diskusi.setReplyMode(commentId);
    });
  };

    // -------------------------------------------------------
  // 48. MENAMBAHKAN TOMBOL EDIT DAN HAPUS KOMENTAR
  // -------------------------------------------------------

  const previousCreateCommentElement =
    Diskusi.createCommentElement;

  Diskusi.createCommentElement = function (comment) {
    const article = previousCreateCommentElement(comment);

    const user = Diskusi.state.user;

    const canManage =
      user &&
      (
        comment.author_id === user.id ||
        Diskusi.state.isModerator
      );

    if (!canManage) {
      return article;
    }

    const actionContainer = document.createElement("div");

    actionContainer.style.display = "flex";
    actionContainer.style.gap = "12px";
    actionContainer.style.flexWrap = "wrap";
    actionContainer.style.marginTop = "8px";

    const editButton = document.createElement("button");

    editButton.type = "button";
    editButton.className = "discussion-open";
    editButton.textContent = "Edit";
    editButton.dataset.editComment = comment.id;

    const deleteButton = document.createElement("button");

    deleteButton.type = "button";
    deleteButton.className = "discussion-open";
    deleteButton.textContent = "Hapus";
    deleteButton.dataset.deleteComment = comment.id;

    deleteButton.style.color = "#dc6464";

    actionContainer.appendChild(editButton);
    actionContainer.appendChild(deleteButton);

    article.appendChild(actionContainer);

    return article;
  };


  // -------------------------------------------------------
  // 49. VALIDASI HAK KELOLA KOMENTAR
  // -------------------------------------------------------

  Diskusi.canManageComment = function (comment) {
    const user = Diskusi.state.user;

    if (!user || !comment) {
      return false;
    }

    return (
      comment.author_id === user.id ||
      Diskusi.state.isModerator
    );
  };


  // -------------------------------------------------------
  // 50. MENGEDIT KOMENTAR
  // -------------------------------------------------------

  Diskusi.editComment = async function (commentId, newContent) {
    const client = Diskusi.getClient();

    const comment = Diskusi.state.comments.find(
      item => item.id === commentId
    );

    if (!client || !comment) {
      throw new Error("Komentar tidak ditemukan.");
    }

    if (!Diskusi.canManageComment(comment)) {
      throw new Error(
        "Anda tidak memiliki izin untuk mengedit komentar ini."
      );
    }

    const cleanContent = String(newContent || "").trim();

    if (!cleanContent) {
      throw new Error("Isi komentar tidak boleh kosong.");
    }

    if (cleanContent.length > Diskusi.config.maxContentLength) {
      throw new Error(
        "Komentar maksimal 10.000 karakter."
      );
    }

    const { error } = await client
      .from(Diskusi.config.commentTable)
      .update({
        content: cleanContent
      })
      .eq("id", commentId);

    if (error) {
      throw error;
    }

    return true;
  };


  // -------------------------------------------------------
  // 51. SOFT DELETE KOMENTAR
  // -------------------------------------------------------

  Diskusi.deleteComment = async function (commentId) {
    const client = Diskusi.getClient();

    const comment = Diskusi.state.comments.find(
      item => item.id === commentId
    );

    if (!client || !comment) {
      throw new Error("Komentar tidak ditemukan.");
    }

    if (!Diskusi.canManageComment(comment)) {
      throw new Error(
        "Anda tidak memiliki izin untuk menghapus komentar ini."
      );
    }

    // Hanya menandai waktu penghapusan.
    // Trigger database menangani deleted_by dan status.
    const { error } = await client
      .from(Diskusi.config.commentTable)
      .update({
        deleted_at: new Date().toISOString()
      })
      .eq("id", commentId);

    if (error) {
      throw error;
    }

    return true;
  };
  
  // -------------------------------------------------------
  // 52. EVENT EDIT DAN HAPUS KOMENTAR
  //     MODAL PROFESIONAL EDIT DAN HAPUS KOMENTAR
  // -------------------------------------------------------

  Diskusi.bindCommentManagement = function () {
    const section = Diskusi.dom.discussionDetail?.querySelector(
      "[data-discussion-comments]"
    );

    if (!section || section.dataset.managementBound === "true") {
      return;
    }

    section.dataset.managementBound = "true";

    // -----------------------------------------------------
    // STYLE MODAL
    // Menggunakan tampilan yang konsisten dengan Blok 62.
    // -----------------------------------------------------

    if (!document.getElementById("diskusi-topic-modal-style")) {
      const style = document.createElement("style");

      style.id = "diskusi-topic-modal-style";

      style.textContent = `
        .diskusi-topic-overlay {
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          background: rgba(0,0,0,.68);
          backdrop-filter: blur(5px);
          -webkit-backdrop-filter: blur(5px);
        }

        .diskusi-topic-modal {
          box-sizing: border-box;
          width: 100%;
          max-width: 520px;
          max-height: 90vh;
          overflow-y: auto;
          padding: 22px;
          border: 1px solid var(--border-color);
          border-radius: 18px;
          background: var(--bg-primary);
          color: var(--text-primary);
          box-shadow: 0 24px 70px rgba(0,0,0,.35);
          animation: diskusiModalIn .22s ease;
        }

        @keyframes diskusiModalIn {
          from {
            opacity: 0;
            transform: translateY(14px) scale(.98);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        .diskusi-modal-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 18px;
        }

        .diskusi-modal-title {
          margin: 0;
          font-size: 18px;
          font-weight: 700;
        }

        .diskusi-modal-description {
          margin: 7px 0 0;
          font-size: 12px;
          line-height: 1.6;
          color: var(--text-secondary);
        }

        .diskusi-modal-close {
          width: 34px;
          height: 34px;
          flex-shrink: 0;
          border: 1px solid var(--border-color);
          border-radius: 9px;
          background: var(--bg-secondary);
          color: var(--text-primary);
          font-size: 20px;
          cursor: pointer;
        }

        .diskusi-modal-field {
          display: block;
          margin-bottom: 15px;
        }

        .diskusi-modal-field label {
          display: block;
          margin-bottom: 7px;
          font-size: 12px;
          font-weight: 600;
        }

        .diskusi-modal-field textarea {
          box-sizing: border-box;
          display: block;
          width: 100%;
          min-height: 150px;
          padding: 12px;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          outline: none;
          resize: vertical;
          background: var(--bg-secondary);
          color: var(--text-primary);
          font: inherit;
          font-size: 13px;
          line-height: 1.6;
        }

        .diskusi-modal-field textarea:focus {
          border-color: var(--accent-color, #10b981);
          box-shadow: 0 0 0 3px rgba(16,185,129,.12);
        }

        .diskusi-modal-actions {
          display: flex;
          justify-content: flex-end;
          flex-wrap: wrap;
          gap: 9px;
          margin-top: 20px;
        }

        .diskusi-modal-button {
          min-height: 40px;
          padding: 10px 16px;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          background: var(--bg-secondary);
          color: var(--text-primary);
          font: inherit;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }

        .diskusi-modal-button:disabled {
          opacity: .55;
          cursor: not-allowed;
        }

        .diskusi-modal-primary {
          border-color: #059669;
          background: #059669;
          color: #fff;
        }

        .diskusi-modal-danger {
          border-color: #dc2626;
          background: #dc2626;
          color: #fff;
        }

        .diskusi-modal-error {
          display: none;
          margin-top: 12px;
          padding: 10px 12px;
          border: 1px solid rgba(220,38,38,.3);
          border-radius: 9px;
          background: rgba(220,38,38,.08);
          color: #ef4444;
          font-size: 12px;
          line-height: 1.5;
        }

        .diskusi-modal-error.show {
          display: block;
        }

        .diskusi-modal-warning {
          padding: 13px;
          border: 1px solid rgba(245,158,11,.3);
          border-radius: 11px;
          background: rgba(245,158,11,.08);
          font-size: 12px;
          line-height: 1.7;
        }

        @media(max-width:480px) {
          .diskusi-topic-modal {
            padding: 17px;
            border-radius: 15px;
          }

          .diskusi-modal-actions {
            flex-direction: column-reverse;
          }

          .diskusi-modal-button {
            width: 100%;
          }
        }
      `;

      document.head.appendChild(style);
    }

    // -----------------------------------------------------
    // HELPER MODAL
    // -----------------------------------------------------

    function createModal(title, description) {
      const overlay = document.createElement("div");

      overlay.className = "diskusi-topic-overlay";
      overlay.setAttribute("role", "presentation");

      const modal = document.createElement("section");

      modal.className = "diskusi-topic-modal";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-label", title);

      const header = document.createElement("div");
      header.className = "diskusi-modal-header";

      const headingWrap = document.createElement("div");

      const heading = document.createElement("h3");
      heading.className = "diskusi-modal-title";
      heading.textContent = title;

      const subtitle = document.createElement("p");
      subtitle.className = "diskusi-modal-description";
      subtitle.textContent = description;

      headingWrap.append(heading, subtitle);

      const closeButton = document.createElement("button");

      closeButton.type = "button";
      closeButton.className = "diskusi-modal-close";
      closeButton.textContent = "×";
      closeButton.setAttribute("aria-label", "Tutup modal");

      header.append(headingWrap, closeButton);

      const content = document.createElement("div");

      const error = document.createElement("div");

      error.className = "diskusi-modal-error";
      error.setAttribute("role", "alert");

      const actions = document.createElement("div");
      actions.className = "diskusi-modal-actions";

      modal.append(header, content, error, actions);
      overlay.appendChild(modal);

      const previousOverflow = document.body.style.overflow;

      let isClosed = false;

      function close() {
        if (isClosed) return;

        isClosed = true;

        document.removeEventListener("keydown", handleEscape);

        overlay.remove();

        document.body.style.overflow = previousOverflow;
      }

      function handleEscape(event) {
        if (event.key === "Escape") {
          close();
        }
      }

      closeButton.addEventListener("click", close);

      overlay.addEventListener("click", event => {
        if (event.target === overlay) {
          close();
        }
      });

      document.addEventListener("keydown", handleEscape);

      document.body.appendChild(overlay);
      document.body.style.overflow = "hidden";

      return {
        overlay,
        modal,
        content,
        error,
        actions,
        close
      };
    }

    function createButton(label, extraClass) {
      const button = document.createElement("button");

      button.type = "button";

      button.className =
        "diskusi-modal-button " + (extraClass || "");

      button.textContent = label;

      return button;
    }

    function showModalError(modal, message) {
      modal.error.textContent = message;
      modal.error.classList.add("show");
    }

    // -----------------------------------------------------
    // EVENT EDIT DAN HAPUS
    // -----------------------------------------------------

    section.addEventListener("click", async event => {
      const target = event.target;

      if (!target || typeof target.closest !== "function") {
        return;
      }

      // ===================================================
      // EDIT KOMENTAR / BALASAN
      // ===================================================

      const editButton = target.closest("[data-edit-comment]");

      if (editButton && section.contains(editButton)) {
        const commentId = editButton.dataset.editComment;

        const comment = Diskusi.state.comments.find(
          item => item.id === commentId
        );

        if (!comment || !Diskusi.canManageComment(comment)) {
          return;
        }

        const modal = createModal(
          "Edit Komentar",
          "Perbarui isi komentar atau balasan Anda."
        );

        const form = document.createElement("form");

        const field = document.createElement("div");
        field.className = "diskusi-modal-field";

        const label = document.createElement("label");
        label.textContent = "Isi Komentar";

        const textarea = document.createElement("textarea");

        textarea.required = true;
        textarea.value = comment.content || "";
        textarea.placeholder = "Tuliskan komentar...";

        field.append(label, textarea);
        form.appendChild(field);

        modal.content.appendChild(form);

        const cancelButton = createButton("Batal");

        const saveButton = createButton(
          "Simpan Perubahan",
          "diskusi-modal-primary"
        );

        saveButton.type = "submit";

        modal.actions.append(cancelButton, saveButton);

        // PENTING:
        // Tombol submit harus berada di dalam elemen form.
        form.appendChild(modal.actions);

        cancelButton.addEventListener("click", modal.close);

        form.addEventListener("submit", async submitEvent => {
          submitEvent.preventDefault();

          if (!Diskusi.canManageComment(comment)) {
            modal.close();
            return;
          }

          const newContent = textarea.value.trim();

          if (!newContent) {
            showModalError(
              modal,
              "Isi komentar wajib diisi."
            );

            textarea.focus();
            return;
          }

          saveButton.disabled = true;
          cancelButton.disabled = true;

          saveButton.textContent = "Menyimpan...";

          try {
            await Diskusi.editComment(
              commentId,
              newContent
            );

            modal.close();

            Diskusi.showCommentMessage(
              "Komentar berhasil diperbarui.",
              "success"
            );

            await Diskusi.loadComments(
              Diskusi.state.currentTopic.id
            );

          } catch (error) {
            console.error(
              "[TARBIYAH DISKUSI] Gagal mengedit komentar:",
              error
            );

            showModalError(
              modal,
              error.message || "Komentar gagal diperbarui."
            );

            Diskusi.showCommentMessage(
              error.message || "Komentar gagal diperbarui.",
              "error"
            );

            saveButton.disabled = false;
            cancelButton.disabled = false;

            saveButton.textContent = "Simpan Perubahan";
          }
        });

        textarea.focus();

        return;
      }

      // ===================================================
      // HAPUS KOMENTAR / BALASAN
      // ===================================================

      const deleteButton = target.closest("[data-delete-comment]");

      if (deleteButton && section.contains(deleteButton)) {
        const commentId = deleteButton.dataset.deleteComment;

        const comment = Diskusi.state.comments.find(
          item => item.id === commentId
        );

        if (!comment || !Diskusi.canManageComment(comment)) {
          return;
        }

        const modal = createModal(
          "Hapus Komentar?",
          "Periksa kembali sebelum melanjutkan."
        );

        const warning = document.createElement("div");

        warning.className = "diskusi-modal-warning";

        const warningTitle = document.createElement("strong");
        warningTitle.textContent = "Konfirmasi Penghapusan";

        const warningText = document.createElement("p");

        warningText.style.margin = "8px 0 0";

        warningText.textContent =
          "Komentar ini akan disembunyikan dari diskusi. " +
          "Data tetap tersimpan sebagai arsip historis dan tidak dihapus permanen.";

        warning.append(warningTitle, warningText);

        modal.content.appendChild(warning);

        const cancelButton = createButton("Batal");

        const confirmButton = createButton(
          "Ya, Hapus Komentar",
          "diskusi-modal-danger"
        );

        modal.actions.append(cancelButton, confirmButton);

        cancelButton.addEventListener("click", modal.close);

        confirmButton.addEventListener("click", async () => {
          if (!Diskusi.canManageComment(comment)) {
            modal.close();
            return;
          }

          confirmButton.disabled = true;
          cancelButton.disabled = true;

          confirmButton.textContent = "Menghapus...";

          try {
            await Diskusi.deleteComment(commentId);

            modal.close();

            Diskusi.showCommentMessage(
              "Komentar berhasil dihapus.",
              "success"
            );

            await Diskusi.loadComments(
              Diskusi.state.currentTopic.id
            );

          } catch (error) {
            console.error(
              "[TARBIYAH DISKUSI] Gagal menghapus komentar:",
              error
            );

            showModalError(
              modal,
              error.message || "Komentar gagal dihapus."
            );

            Diskusi.showCommentMessage(
              error.message || "Komentar gagal dihapus.",
              "error"
            );

            confirmButton.disabled = false;
            cancelButton.disabled = false;

            confirmButton.textContent = "Ya, Hapus Komentar";
          }
        });
      }
    });
  };


  // -------------------------------------------------------
  // 53. AKTIFKAN PENGELOLAAN KOMENTAR
  // -------------------------------------------------------

  const previousRenderComments = Diskusi.renderComments;

  Diskusi.renderComments = function () {
    previousRenderComments();

    Diskusi.bindCommentManagement();
  };

    // -------------------------------------------------------
  // 54. EVENT FORM PENCARIAN
  // -------------------------------------------------------

  Diskusi.bindSearchForm = function () {
    const form = Diskusi.dom.searchForm;

    if (!form || form.dataset.searchBound === "true") {
      return;
    }

    form.dataset.searchBound = "true";

    form.addEventListener("submit", event => {
      event.preventDefault();

      Diskusi.state.searchKeyword =
        Diskusi.normalizeText(
          Diskusi.dom.searchInput?.value
        ).toLowerCase();

      Diskusi.renderTopics();
    });
  };


  // -------------------------------------------------------
  // 55. EVENT INPUT PENCARIAN
  // -------------------------------------------------------

  Diskusi.bindSearchInput = function () {
    const input = Diskusi.dom.searchInput;

    if (!input || input.dataset.searchBound === "true") {
      return;
    }

    input.dataset.searchBound = "true";

    input.addEventListener("input", () => {
      clearTimeout(Diskusi.state.searchTimer);

      Diskusi.state.searchTimer = setTimeout(() => {
        Diskusi.state.searchKeyword =
          Diskusi.normalizeText(input.value).toLowerCase();

        Diskusi.renderTopics();
      }, Diskusi.config.searchDelay);
    });
  };


  // -------------------------------------------------------
  // 56. EVENT FILTER KATEGORI
  // -------------------------------------------------------

  Diskusi.bindCategoryFilter = function () {
    const select = Diskusi.dom.searchCategory;

    if (!select || select.dataset.filterBound === "true") {
      return;
    }

    select.dataset.filterBound = "true";

    select.addEventListener("change", () => {
      Diskusi.state.selectedCategory = select.value || "";

      Diskusi.renderTopics();
    });
  };


  // -------------------------------------------------------
  // 57. RESET PENCARIAN DAN FILTER
  // -------------------------------------------------------

  Diskusi.resetTopicFilters = function () {
    Diskusi.state.searchKeyword = "";
    Diskusi.state.selectedCategory = "";

    if (Diskusi.dom.searchInput) {
      Diskusi.dom.searchInput.value = "";
    }

    if (Diskusi.dom.searchCategory) {
      Diskusi.dom.searchCategory.value = "";
    }

    Diskusi.renderTopics();
  };


  // -------------------------------------------------------
  // 58. AKTIFKAN PENCARIAN DAN FILTER
  // -------------------------------------------------------

  Diskusi.bindSearchForm();
  Diskusi.bindSearchInput();
  Diskusi.bindCategoryFilter();

    // -------------------------------------------------------
  // 59. HAK AKSES PENGELOLAAN TOPIK
  // -------------------------------------------------------

  Diskusi.canManageTopic = function (topic) {
    const user = Diskusi.state.user;

    if (!topic || !user) {
      return false;
    }

    return (
      topic.author_id === user.id ||
      Diskusi.state.isModerator === true
    );
  };


  // -------------------------------------------------------
  // 60. UPDATE TOPIK
  // -------------------------------------------------------

  Diskusi.updateTopic = async function (topicId, payload) {
    const client = Diskusi.getClient();

    if (!client || !Diskusi.state.user) {
      throw new Error("Sesi pengguna tidak tersedia.");
    }

    const { data, error } = await client
      .from(Diskusi.config.topicTable)
      .update({
        title: payload.title,
        category: payload.category,
        content: payload.content
      })
      .eq("id", topicId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      throw new Error(
        "Topik tidak berhasil diperbarui. Periksa hak akses Anda."
      );
    }

    return data;
  };


  // -------------------------------------------------------
  // 61. SOFT DELETE TOPIK
  // -------------------------------------------------------

  Diskusi.deleteTopic = async function (topicId) {
    const client = Diskusi.getClient();

    if (!client || !Diskusi.state.user) {
      throw new Error("Sesi pengguna tidak tersedia.");
    }

    const { data, error } = await client
      .from(Diskusi.config.topicTable)
      .update({
        deleted_at: new Date().toISOString()
      })
      .eq("id", topicId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      throw new Error(
        "Topik tidak berhasil dihapus. Periksa hak akses Anda."
      );
    }

    return data;
  };

  // -------------------------------------------------------
  // 62. TAMPILKAN TOMBOL PENGELOLAAN TOPIK
  //     MODAL EDIT DAN HAPUS TOPIK
  // -------------------------------------------------------

  Diskusi.renderTopicManagement = function (topic) {
    const detail = Diskusi.dom.detail;

    if (!detail || !topic) return;

    const oldPanel = detail.querySelector(
      "[data-topic-management]"
    );

    if (oldPanel) oldPanel.remove();

    if (!Diskusi.canManageTopic(topic)) return;

    // -----------------------------------------------------
    // STYLE MODAL
    // -----------------------------------------------------

    if (!document.getElementById("diskusi-topic-modal-style")) {
      const style = document.createElement("style");

      style.id = "diskusi-topic-modal-style";

      style.textContent = `
        .diskusi-topic-overlay {
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          background: rgba(0,0,0,.68);
          backdrop-filter: blur(5px);
          -webkit-backdrop-filter: blur(5px);
        }

        .diskusi-topic-modal {
          width: 100%;
          max-width: 520px;
          max-height: 90vh;
          overflow-y: auto;
          padding: 22px;
          border: 1px solid var(--border-color);
          border-radius: 18px;
          background: var(--bg-primary);
          color: var(--text-primary);
          box-shadow: 0 24px 70px rgba(0,0,0,.35);
          animation: diskusiModalIn .22s ease;
        }

        @keyframes diskusiModalIn {
          from {
            opacity: 0;
            transform: translateY(14px) scale(.98);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        .diskusi-modal-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 18px;
        }

        .diskusi-modal-title {
          margin: 0;
          font-size: 18px;
          font-weight: 700;
        }

        .diskusi-modal-description {
          margin: 7px 0 0;
          font-size: 12px;
          line-height: 1.6;
          color: var(--text-secondary);
        }

        .diskusi-modal-close {
          width: 34px;
          height: 34px;
          flex-shrink: 0;
          border: 1px solid var(--border-color);
          border-radius: 9px;
          background: var(--bg-secondary);
          color: var(--text-primary);
          font-size: 20px;
          cursor: pointer;
        }

        .diskusi-modal-field {
          display: block;
          margin-bottom: 15px;
        }

        .diskusi-modal-field label {
          display: block;
          margin-bottom: 7px;
          font-size: 12px;
          font-weight: 600;
        }

        .diskusi-modal-field input,
        .diskusi-modal-field select,
        .diskusi-modal-field textarea {
          box-sizing: border-box;
          width: 100%;
          padding: 12px;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          outline: none;
          background: var(--bg-secondary);
          color: var(--text-primary);
          font: inherit;
          font-size: 13px;
        }

        .diskusi-modal-field textarea {
          min-height: 150px;
          resize: vertical;
          line-height: 1.6;
        }

        .diskusi-modal-field input:focus,
        .diskusi-modal-field select:focus,
        .diskusi-modal-field textarea:focus {
          border-color: var(--accent-color, #10b981);
          box-shadow: 0 0 0 3px rgba(16,185,129,.12);
        }

        .diskusi-modal-actions {
          display: flex;
          justify-content: flex-end;
          flex-wrap: wrap;
          gap: 9px;
          margin-top: 20px;
        }

        .diskusi-modal-button {
          min-height: 40px;
          padding: 10px 16px;
          border: 1px solid var(--border-color);
          border-radius: 10px;
          background: var(--bg-secondary);
          color: var(--text-primary);
          font: inherit;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }

        .diskusi-modal-button:disabled {
          opacity: .55;
          cursor: not-allowed;
        }

        .diskusi-modal-primary {
          border-color: #059669;
          background: #059669;
          color: #fff;
        }

        .diskusi-modal-danger {
          border-color: #dc2626;
          background: #dc2626;
          color: #fff;
        }

        .diskusi-modal-error {
          display: none;
          margin-top: 12px;
          padding: 10px 12px;
          border: 1px solid rgba(220,38,38,.3);
          border-radius: 9px;
          background: rgba(220,38,38,.08);
          color: #ef4444;
          font-size: 12px;
          line-height: 1.5;
        }

        .diskusi-modal-error.show {
          display: block;
        }

        .diskusi-modal-warning {
          padding: 13px;
          border: 1px solid rgba(245,158,11,.3);
          border-radius: 11px;
          background: rgba(245,158,11,.08);
          font-size: 12px;
          line-height: 1.7;
        }

        @media(max-width:480px) {
          .diskusi-topic-modal {
            padding: 17px;
            border-radius: 15px;
          }

          .diskusi-modal-actions {
            flex-direction: column-reverse;
          }

          .diskusi-modal-button {
            width: 100%;
          }
        }
      `;

      document.head.appendChild(style);
    }

    // -----------------------------------------------------
    // HELPER MODAL
    // -----------------------------------------------------

    function createModal(title, description) {
      const overlay = document.createElement("div");

      overlay.className = "diskusi-topic-overlay";
      overlay.setAttribute("role", "presentation");

      const modal = document.createElement("section");

      modal.className = "diskusi-topic-modal";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-label", title);

      const header = document.createElement("div");
      header.className = "diskusi-modal-header";

      const headingWrap = document.createElement("div");

      const heading = document.createElement("h3");
      heading.className = "diskusi-modal-title";
      heading.textContent = title;

      const subtitle = document.createElement("p");
      subtitle.className = "diskusi-modal-description";
      subtitle.textContent = description;

      headingWrap.append(heading, subtitle);

      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = "diskusi-modal-close";
      closeButton.textContent = "×";
      closeButton.setAttribute("aria-label", "Tutup modal");

      header.append(headingWrap, closeButton);

      const content = document.createElement("div");

      const error = document.createElement("div");
      error.className = "diskusi-modal-error";
      error.setAttribute("role", "alert");

      const actions = document.createElement("div");
      actions.className = "diskusi-modal-actions";

      modal.append(header, content, error, actions);
      overlay.appendChild(modal);

      const previousOverflow = document.body.style.overflow;

      function close() {
        document.removeEventListener("keydown", handleEscape);
        overlay.remove();
        document.body.style.overflow = previousOverflow;
      }

      function handleEscape(event) {
        if (event.key === "Escape") close();
      }

      closeButton.addEventListener("click", close);

      overlay.addEventListener("click", event => {
        if (event.target === overlay) close();
      });

      document.addEventListener("keydown", handleEscape);

      document.body.appendChild(overlay);
      document.body.style.overflow = "hidden";

      return {
        overlay,
        modal,
        content,
        error,
        actions,
        close
      };
    }

    function createButton(label, extraClass) {
      const button = document.createElement("button");

      button.type = "button";
      button.className =
        "diskusi-modal-button " + (extraClass || "");

      button.textContent = label;

      return button;
    }

    function showModalError(modal, message) {
      modal.error.textContent = message;
      modal.error.classList.add("show");
    }

    // -----------------------------------------------------
    // TOMBOL PENGELOLAAN TOPIK
    // -----------------------------------------------------

    const panel = document.createElement("div");

    panel.dataset.topicManagement = "true";

    panel.style.cssText = [
      "display:flex",
      "flex-wrap:wrap",
      "gap:10px",
      "margin-top:16px",
      "padding:12px 0"
    ].join(";");

    const editButton = createButton(
      "✏️ Edit Topik",
      "diskusi-modal-primary"
    );

    editButton.dataset.editTopic = "true";

    const deleteButton = createButton(
      "🗑 Hapus Topik",
      "diskusi-modal-danger"
    );

    deleteButton.dataset.deleteTopic = "true";

    // Tombol pada panel menggunakan ukuran yang nyaman di HP.
    panel.append(editButton, deleteButton);

    const commentArea = detail.querySelector(
      "[data-discussion-comments]"
    );

    if (commentArea) {
      detail.insertBefore(panel, commentArea);
    } else {
      detail.appendChild(panel);
    }

    // -----------------------------------------------------
    // EVENT EDIT DAN HAPUS
    // -----------------------------------------------------

    panel.addEventListener("click", async event => {
      const button = event.target.closest("button");

      if (!button || button.disabled) return;

      // ===================================================
      // EDIT TOPIK
      // ===================================================

      if (button.matches("[data-edit-topic]")) {
        if (!Diskusi.canManageTopic(topic)) return;

        const categorySelect = Diskusi.dom.searchCategory;

        const categoryOptions = categorySelect
          ? Array.from(categorySelect.options)
              .filter(option => option.value)
              .map(option => option.value)
          : [];

        const modal = createModal(
          "Edit Topik Diskusi",
          "Perbarui judul, kategori, dan isi topik Anda."
        );

        const form = document.createElement("form");

        // JUDUL
        const titleWrap = document.createElement("div");
        titleWrap.className = "diskusi-modal-field";

        const titleLabel = document.createElement("label");
        titleLabel.textContent = "Judul Topik";

        const titleInput = document.createElement("input");
        titleInput.type = "text";
        titleInput.maxLength = Diskusi.config.maxTitleLength;
        titleInput.required = true;
        titleInput.value = topic.title || "";
        titleInput.placeholder = "Masukkan judul topik";

        titleWrap.append(titleLabel, titleInput);

        // KATEGORI
        const categoryWrap = document.createElement("div");
        categoryWrap.className = "diskusi-modal-field";

        const categoryLabel = document.createElement("label");
        categoryLabel.textContent = "Kategori";

        const categoryInput = document.createElement("select");
        categoryInput.required = true;

        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "Pilih kategori";

        categoryInput.appendChild(placeholder);

        categoryOptions.forEach(value => {
          const option = document.createElement("option");

          option.value = value;
          option.textContent = value;

          categoryInput.appendChild(option);
        });

        categoryInput.value = topic.category || "";

        categoryWrap.append(categoryLabel, categoryInput);

        // ISI TOPIK
        const contentWrap = document.createElement("div");
        contentWrap.className = "diskusi-modal-field";

        const contentLabel = document.createElement("label");
        contentLabel.textContent = "Isi Topik";

        const contentInput = document.createElement("textarea");
        contentInput.required = true;
        contentInput.maxLength = Diskusi.config.maxContentLength;
        contentInput.value = topic.content || "";
        contentInput.placeholder = "Tuliskan isi topik diskusi...";

        contentWrap.append(contentLabel, contentInput);

        form.append(titleWrap, categoryWrap, contentWrap);

        modal.content.appendChild(form);

        // TOMBOL MODAL
        const cancelButton = createButton("Batal");
        const saveButton = createButton(
          "Simpan Perubahan",
          "diskusi-modal-primary"
        );

        saveButton.type = "submit";

        modal.actions.append(cancelButton, saveButton);
        // Pastikan tombol aksi menjadi bagian dari form.
        form.appendChild(modal.actions);
         
        cancelButton.addEventListener("click", modal.close);

        form.addEventListener("submit", async submitEvent => {
          submitEvent.preventDefault();

          if (!Diskusi.canManageTopic(topic)) {
            modal.close();
            return;
          }

          const payload = {
            title: Diskusi.normalizeText(titleInput.value),
            category: Diskusi.normalizeText(categoryInput.value),
            content: String(contentInput.value).trim()
          };

          // VALIDASI JUDUL
          if (!payload.title) {
            showModalError(modal, "Judul topik wajib diisi.");
            titleInput.focus();
            return;
          }

          if (
            payload.title.length >
            Diskusi.config.maxTitleLength
          ) {
            showModalError(modal, "Judul topik terlalu panjang.");
            titleInput.focus();
            return;
          }

          // VALIDASI KATEGORI
          if (!categoryOptions.includes(payload.category)) {
            showModalError(modal, "Silakan pilih kategori yang valid.");
            categoryInput.focus();
            return;
          }

          // VALIDASI ISI
          if (
            !payload.content ||
            payload.content.length >
            Diskusi.config.maxContentLength
          ) {
            showModalError(
              modal,
              "Isi topik wajib diisi dan tidak boleh melebihi batas karakter."
            );

            contentInput.focus();
            return;
          }

          saveButton.disabled = true;
          cancelButton.disabled = true;

          saveButton.textContent = "Menyimpan...";

          try {
            await Diskusi.updateTopic(topic.id, payload);

            modal.close();

            Diskusi.showMessage(
              "Topik berhasil diperbarui.",
              "success"
            );

            await Diskusi.loadTopics();
            await Diskusi.openTopic(topic.id);

          } catch (error) {
            console.error(
              "[TARBIYAH DISKUSI] Gagal edit topik:",
              error
            );

            showModalError(
              modal,
              error.message || "Gagal memperbarui topik."
            );

            saveButton.disabled = false;
            cancelButton.disabled = false;
            saveButton.textContent = "Simpan Perubahan";
          }
        });

        titleInput.focus();
        return;
      }

      // ===================================================
      // HAPUS TOPIK
      // ===================================================

      if (button.matches("[data-delete-topic]")) {
        if (!Diskusi.canManageTopic(topic)) return;

        const modal = createModal(
          "Hapus Topik Diskusi?",
          "Periksa kembali topik sebelum melanjutkan."
        );

        const warning = document.createElement("div");

        warning.className = "diskusi-modal-warning";

        const warningTitle = document.createElement("strong");
        warningTitle.textContent = topic.title || "Topik tanpa judul";

        const warningText = document.createElement("p");
        warningText.style.margin = "8px 0 0";
        warningText.textContent =
          "Topik ini akan disembunyikan melalui soft delete. " +
          "Data tidak dihapus secara permanen.";

        warning.append(warningTitle, warningText);

        modal.content.appendChild(warning);

        const cancelButton = createButton("Batal");

        const confirmButton = createButton(
          "Ya, Hapus Topik",
          "diskusi-modal-danger"
        );

        modal.actions.append(cancelButton, confirmButton);

        cancelButton.addEventListener("click", modal.close);

        confirmButton.addEventListener("click", async () => {
          if (!Diskusi.canManageTopic(topic)) {
            modal.close();
            return;
          }

          confirmButton.disabled = true;
          cancelButton.disabled = true;

          confirmButton.textContent = "Menghapus...";

          try {
            await Diskusi.deleteTopic(topic.id);

            Diskusi.state.currentTopic = null;

            if (Diskusi.dom.detail) {
              Diskusi.dom.detail.hidden = true;
            }

            modal.close();

            await Diskusi.loadTopics();

            Diskusi.showMessage(
              "Topik berhasil dihapus.",
              "success"
            );

          } catch (error) {
            console.error(
              "[TARBIYAH DISKUSI] Gagal hapus topik:",
              error
            );

            showModalError(
              modal,
              error.message || "Gagal menghapus topik."
            );

            confirmButton.disabled = false;
            cancelButton.disabled = false;
            confirmButton.textContent = "Ya, Hapus Topik";
          }
        });
      }
    });
  };

  // -------------------------------------------------------
  // 63. INTEGRASI PENGELOLAAN KE DETAIL TOPIK
  // -------------------------------------------------------

  Diskusi.originalShowTopicDetailManagement =
    Diskusi.showTopicDetail;

  Diskusi.showTopicDetail = function (topic) {
    Diskusi.originalShowTopicDetailManagement(topic);

    Diskusi.renderTopicManagement(topic);
  };

    // -------------------------------------------------------
  // 64. REALTIME: REFRESH TOPIK
  // -------------------------------------------------------

  Diskusi.handleRealtimeTopic = async function () {
    try {
      await Diskusi.loadTopics();

      const currentTopic = Diskusi.state.currentTopic;

      if (!currentTopic) return;

      const client = Diskusi.getClient();

      const { data, error } = await client
        .from(Diskusi.config.topicTable)
        .select("*")
        .eq("id", currentTopic.id)
        .is("deleted_at", null)
        .maybeSingle();

      if (error) throw error;

      if (!data || data.status !== "published") {
        Diskusi.state.currentTopic = null;

        if (Diskusi.dom.detail) {
          Diskusi.dom.detail.hidden = true;
        }

        return;
      }

      await Diskusi.openTopic(data.id);

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Realtime topik gagal diperbarui:",
        error
      );
    }
  };


  // -------------------------------------------------------
  // 65. REALTIME: REFRESH KOMENTAR
  // -------------------------------------------------------

  Diskusi.handleRealtimeComment = async function () {
    const currentTopic = Diskusi.state.currentTopic;

    if (!currentTopic) return;

    try {
      await Diskusi.loadComments(currentTopic.id);

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Realtime komentar gagal diperbarui:",
        error
      );
    }
  };


  // -------------------------------------------------------
  // 66. AKTIFKAN REALTIME SUPABASE
  // -------------------------------------------------------

  Diskusi.startRealtime = function () {
    const client = Diskusi.getClient();

    if (!client || !Diskusi.state.isAuthenticated) {
      return;
    }

    if (Diskusi.state.realtimeChannel) {
      return;
    }

    if (typeof client.channel !== "function") {
      console.warn(
        "[TARBIYAH DISKUSI] Realtime tidak tersedia."
      );
      return;
    }

    const channel = client
      .channel("tarbiyah-diskusi-realtime")

      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: Diskusi.config.topicTable
        },
        () => {
          Diskusi.handleRealtimeTopic();
        }
      )

      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: Diskusi.config.commentTable
        },
        () => {
          Diskusi.handleRealtimeComment();
        }
      )

      .subscribe(status => {
        if (status === "SUBSCRIBED") {
          console.info(
            "[TARBIYAH DISKUSI] Realtime aktif."
          );
        }

        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          console.warn(
            "[TARBIYAH DISKUSI] Status Realtime:",
            status
          );
        }
      });

    Diskusi.state.realtimeChannel = channel;
  };


  // -------------------------------------------------------
  // 67. HENTIKAN REALTIME SAAT HALAMAN DITUTUP
  // -------------------------------------------------------

  Diskusi.stopRealtime = async function () {
    const client = Diskusi.getClient();
    const channel = Diskusi.state.realtimeChannel;

    if (!client || !channel) return;

    Diskusi.state.realtimeChannel = null;

    try {
      await client.removeChannel(channel);

    } catch (error) {
      console.warn(
        "[TARBIYAH DISKUSI] Gagal menghentikan Realtime:",
        error
      );
    }
  };


  // -------------------------------------------------------
  // 68. INTEGRASI REALTIME DENGAN AUTENTIKASI
  // -------------------------------------------------------

  Diskusi.startRealtime();

  window.addEventListener(
    "pagehide",
    () => {
      Diskusi.stopRealtime();
    },
    { once: true }
  );

 
  // -------------------------------------------------------
  // 69. SINKRONISASI ELEMEN DOM
  // -------------------------------------------------------

  // Menyamakan nama properti DOM yang digunakan oleh
  // blok-blok sebelumnya.
  Diskusi.dom.list = Diskusi.dom.discussionList;
  Diskusi.dom.detail = Diskusi.dom.discussionDetail;


  // -------------------------------------------------------
  // 70. PEMULIHAN DETAIL DISKUSI
  // -------------------------------------------------------

  // Pastikan panel detail dapat dibuka kembali setelah
  // sebelumnya disembunyikan ketika topik dihapus/logout.
  Diskusi.originalShowTopicDetailFinal =
    Diskusi.showTopicDetail;

  Diskusi.showTopicDetail = function (topic) {
    const detail = Diskusi.dom.discussionDetail;

    if (detail) {
      detail.hidden = false;
    }

    if (typeof Diskusi.originalShowTopicDetailFinal === "function") {
      return Diskusi.originalShowTopicDetailFinal(topic);
    }
  };


  // -------------------------------------------------------
  // 71. PEMBERSIHAN STATE SAAT LOGOUT
  // -------------------------------------------------------

  Diskusi.clearPrivateState = async function () {
    Diskusi.state.isAuthenticated = false;
    Diskusi.state.user = null;
    Diskusi.state.session = null;
    Diskusi.state.roles = [];
    Diskusi.state.primaryRole = null;
    Diskusi.state.isModerator = false;

    Diskusi.state.topics = [];
    Diskusi.state.comments = [];
    Diskusi.state.currentTopic = null;

    await Diskusi.stopRealtime();

    if (Diskusi.dom.discussionList) {
      Diskusi.dom.discussionList.replaceChildren();
    }

    if (Diskusi.dom.discussionDetail) {
      Diskusi.dom.discussionDetail.classList.remove("is-visible");
      Diskusi.dom.discussionDetail.hidden = true;
    }
  };


  // -------------------------------------------------------
  // 72. AUTENTIKASI FINAL DAN REALTIME
  // -------------------------------------------------------

  // Mencegah proses autentikasi berjalan bersamaan.
  Diskusi.state.authRefreshPromise = null;

  Diskusi.refreshAuthentication = function () {
    if (Diskusi.state.authRefreshPromise) {
      return Diskusi.state.authRefreshPromise;
    }

    Diskusi.state.authRefreshPromise = (async function () {
      try {
        const isAuthenticated = await Diskusi.initializeAuth();

        if (!isAuthenticated) {
          await Diskusi.clearPrivateState();
          return false;
        }

        await Diskusi.loadTopics();
        Diskusi.startRealtime();

        return true;

      } catch (error) {
        console.error(
          "[Diskusi] Gagal menyegarkan autentikasi:",
          error
        );

        await Diskusi.clearPrivateState();
        return false;
      }
    })().finally(function () {
      Diskusi.state.authRefreshPromise = null;
    });

    return Diskusi.state.authRefreshPromise;
  };


  // Menangani perubahan sesi setelah callback Supabase selesai.
  Diskusi.handleFinalAuthChange = async function (event) {
    if (event === "SIGNED_OUT") {
      await Diskusi.clearPrivateState();
      return;
    }

    if (
      event === "SIGNED_IN" ||
      event === "USER_UPDATED"
    ) {
      await Diskusi.refreshAuthentication();
    }
  };


  // Pasang satu listener autentikasi saja.
  Diskusi.bindFinalAuthListener = function () {
    if (Diskusi.state.finalAuthListenerBound) {
      return;
    }

    const client = Diskusi.getClient();

    if (!client || !client.auth) {
      console.error(
        "[Diskusi] Supabase Auth belum tersedia."
      );
      return;
    }

    Diskusi.state.finalAuthListenerBound = true;

    client.auth.onAuthStateChange(function (event) {
      // Jangan menjalankan operasi Supabase Auth langsung
      // di dalam callback onAuthStateChange.
      setTimeout(function () {
        Diskusi.handleFinalAuthChange(event);
      }, 0);
    });
  };


  // Inisialisasi akhir hanya satu kali.
  Diskusi.initializeFinal = function () {
    if (Diskusi.state.finalInitialized) {
      return;
    }

    Diskusi.state.finalInitialized = true;

    Diskusi.bindFinalAuthListener();

    Diskusi.refreshAuthentication();
  };

  
  // -------------------------------------------------------
  // 73. SISTEM ARSIP DAN PEMULIHAN TOPIK
  // -------------------------------------------------------

  // -------------------------------------------------------
  // 73.1 STATE ARSIP
  // -------------------------------------------------------

  Diskusi.state.archivedTopics = [];
  Diskusi.state.isArchiveView = false;
  Diskusi.state.isLoadingArchive = false;
  Diskusi.state.isRestoringTopic = false;


  // -------------------------------------------------------
  // 73.2 MEMUAT DAFTAR TOPIK TERHAPUS
  // -------------------------------------------------------

  Diskusi.loadArchivedTopics = async function () {
    const client = Diskusi.getClient();
    const container = Diskusi.dom.discussionList;

    if (
      !client ||
      !Diskusi.state.isAuthenticated ||
      !Diskusi.state.isModerator
    ) {
      Diskusi.showMessage(
        "Anda tidak memiliki akses ke arsip topik.",
        "warning"
      );

      return false;
    }

    if (Diskusi.state.isLoadingArchive) {
      return false;
    }

    Diskusi.state.isLoadingArchive = true;

    if (container) {
      container.innerHTML = `
        <div class="discussion-empty">
          Memuat arsip topik...
        </div>
      `;
    }

    try {
      const { data, error } = await client
        .from(Diskusi.config.topicTable)
        .select(`
          id,
          author_id,
          title,
          category,
          content,
          status,
          created_at,
          updated_at,
          edited_at,
          deleted_at
        `)
        .not("deleted_at", "is", null)
        .order("deleted_at", {
          ascending: false
        })
        .limit(100);

      if (error) {
        throw error;
      }

      Diskusi.state.archivedTopics = data || [];

      Diskusi.renderArchivedTopics();

      console.info(
        "[TARBIYAH DISKUSI] Arsip berhasil dimuat:",
        Diskusi.state.archivedTopics.length
      );

      return true;

    } catch (error) {
      console.error(
        "[TARBIYAH DISKUSI] Gagal memuat arsip:",
        error
      );

      if (container) {
        container.innerHTML = `
          <div class="discussion-empty">
            Arsip gagal dimuat.
            Silakan periksa hak akses dan koneksi.
          </div>
        `;
      }

      Diskusi.showMessage(
        "Gagal memuat arsip: " +
        (error.message || "Terjadi kesalahan."),
        "error"
      );

      return false;

    } finally {
      Diskusi.state.isLoadingArchive = false;
    }
  };


  // -------------------------------------------------------
  // 73.3 RENDER DAFTAR ARSIP
  // -------------------------------------------------------

  Diskusi.renderArchivedTopics = function () {
    const container = Diskusi.dom.discussionList;

    if (!container) {
      return;
    }

    if (!Diskusi.state.isModerator) {
      container.innerHTML = `
        <div class="discussion-empty">
          Akses arsip tidak diizinkan.
        </div>
      `;

      return;
    }

    const topics = Diskusi.state.archivedTopics || [];

    let content = `
      <div class="discussion-archive-toolbar">
        <h3>Arsip Topik Terhapus</h3>

        <button
          type="button"
          class="discussion-open"
          data-back-topic-list
        >
          ← Kembali ke Diskusi
        </button>
      </div>
    `;

    if (!topics.length) {
      content += `
        <div class="discussion-empty">
          Belum ada topik yang diarsipkan.
        </div>
      `;

      container.innerHTML = content;
      return;
    }

    content += topics.map(topic => {
      const id = Diskusi.escapeHTML(topic.id);

      const title = Diskusi.escapeHTML(
        topic.title || "Tanpa Judul"
      );

      const excerpt = Diskusi.escapeHTML(
        String(topic.content || "").slice(0, 220)
      );

      const category = Diskusi.escapeHTML(
        Diskusi.getCategoryLabel(topic.category)
      );

      const createdDate = Diskusi.escapeHTML(
        Diskusi.formatDate(topic.created_at)
      );

      const deletedDate = Diskusi.escapeHTML(
        Diskusi.formatDate(topic.deleted_at)
      );

      const status = Diskusi.escapeHTML(
        topic.status || "-"
      );

      return `
        <article class="discussion-card">

          <h4>${title}</h4>

          <p>
            ${excerpt}
            ${String(topic.content || "").length > 220 ? "..." : ""}
          </p>

          <div class="discussion-meta">
            <span class="discussion-tag">
              ${category}
            </span>

            <span>
              Dibuat: ${createdDate}
            </span>

            <span>
              Dihapus: ${deletedDate}
            </span>

            <span>
              Status: ${status}
            </span>
          </div>

          <button
            type="button"
            class="discussion-open"
            data-restore-topic="${id}"
          >
            Pulihkan Topik
          </button>

        </article>
      `;
    }).join("");

    container.innerHTML = content;
  };


  // -------------------------------------------------------
  // 73.4 MEMULIHKAN TOPIK
  // -------------------------------------------------------

  Diskusi.restoreTopic = async function (topicId) {
    const client = Diskusi.getClient();

    if (
      !client ||
      !Diskusi.state.isAuthenticated ||
      !Diskusi.state.isModerator
    ) {
      throw new Error(
        "Anda tidak memiliki hak akses untuk memulihkan topik."
      );
    }

    if (!topicId) {
      throw new Error("ID topik tidak valid.");
    }

    if (Diskusi.state.isRestoringTopic) {
      return false;
    }

    Diskusi.state.isRestoringTopic = true;

    try {
      const { data, error } = await client
        .from(Diskusi.config.topicTable)
        .update({
          deleted_at: null
        })
        .eq("id", topicId)
        .not("deleted_at", "is", null)
        .select("id")
        .maybeSingle();

      if (error) {
        throw error;
      }

      if (!data) {
        throw new Error(
          "Topik tidak ditemukan atau tidak dapat dipulihkan. Periksa hak akses Anda."
        );
      }

      console.info(
        "[TARBIYAH DISKUSI] Topik berhasil dipulihkan:",
        topicId
      );

      return true;

    } finally {
      Diskusi.state.isRestoringTopic = false;
    }
  };


  // -------------------------------------------------------
  // 73.5 INTEGRASI TAMPILAN ARSIP
  // -------------------------------------------------------

  Diskusi.originalRenderTopicsArchive =
    Diskusi.renderTopics;

  Diskusi.renderTopics = function () {

    // Jika sedang membuka arsip,
    // tampilkan daftar arsip.
    if (Diskusi.state.isArchiveView) {
      Diskusi.renderArchivedTopics();
      return;
    }

    // Tampilkan daftar topik aktif seperti sebelumnya.
    Diskusi.originalRenderTopicsArchive();

    // Tombol arsip hanya untuk Admin dan Super Admin.
    if (
      !Diskusi.state.isModerator ||
      !Diskusi.dom.discussionList
    ) {
      return;
    }

    // Hindari pemasangan tombol berulang.
    if (
      Diskusi.dom.discussionList.querySelector(
        "[data-toggle-topic-archive]"
      )
    ) {
      return;
    }

    Diskusi.dom.discussionList.insertAdjacentHTML(
      "afterbegin",
      `
        <div class="discussion-archive-toolbar">

          <button
            type="button"
            class="discussion-open"
            data-toggle-topic-archive
          >
            Arsip Topik Terhapus
          </button>

        </div>
      `
    );
  };


  // -------------------------------------------------------
  // 73.6 EVENT TOMBOL ARSIP DAN PEMULIHAN
  // -------------------------------------------------------

  Diskusi.bindArchiveEvents = function () {
    const container = Diskusi.dom.discussionList;

    if (
      !container ||
      container.dataset.archiveEventsBound === "true"
    ) {
      return;
    }

    container.dataset.archiveEventsBound = "true";

    container.addEventListener("click", async function (event) {

      // Buka arsip.
      const archiveButton = event.target.closest(
        "[data-toggle-topic-archive]"
      );

      if (archiveButton) {
        event.preventDefault();
        event.stopPropagation();

        if (!Diskusi.state.isModerator) {
          return;
        }

        Diskusi.state.isArchiveView = true;

        await Diskusi.loadArchivedTopics();

        return;
      }


      // Kembali ke daftar diskusi aktif.
      const backButton = event.target.closest(
        "[data-back-topic-list]"
      );

      if (backButton) {
        event.preventDefault();
        event.stopPropagation();

        Diskusi.state.isArchiveView = false;

        await Diskusi.loadTopics();

        return;
      }


      // Pulihkan topik.
      const restoreButton = event.target.closest(
        "[data-restore-topic]"
      );

      if (restoreButton) {
        event.preventDefault();
        event.stopPropagation();

        if (
          !Diskusi.state.isModerator ||
          Diskusi.state.isRestoringTopic
        ) {
          return;
        }

        const topicId =
          restoreButton.getAttribute("data-restore-topic");

        const confirmed = window.confirm(
          "Pulihkan topik ini ke daftar diskusi?"
        );

        if (!confirmed) {
          return;
        }

        restoreButton.disabled = true;

        restoreButton.textContent = "Memulihkan...";

        try {
          await Diskusi.restoreTopic(topicId);

          Diskusi.showMessage(
            "Topik berhasil dipulihkan.",
            "success"
          );

          // Perbarui daftar topik aktif.
          await Diskusi.loadTopics();

          // Kembali ke tampilan arsip.
          Diskusi.state.isArchiveView = true;

          // Perbarui daftar arsip.
          await Diskusi.loadArchivedTopics();

        } catch (error) {
          console.error(
            "[TARBIYAH DISKUSI] Gagal memulihkan topik:",
            error
          );

          Diskusi.showMessage(
            error.message || "Topik gagal dipulihkan.",
            "error"
          );

          restoreButton.disabled = false;

          restoreButton.textContent = "Pulihkan Topik";
        }
      }

    });
  };


  // -------------------------------------------------------
  // 73.7 PEMASANGAN EVENT ARSIP
  // -------------------------------------------------------

  Diskusi.bindArchiveEvents();

  
// =======================================================
// BLOK 74 — UI PROFESIONAL ARSIP & KONFIRMASI PEMULIHAN
// =======================================================


// -------------------------------------------------------
// 74.1 STYLE TOMBOL ARSIP DAN PEMULIHAN
// -------------------------------------------------------

(function injectArchiveProfessionalStyles() {
  if (document.getElementById("diskusi-archive-pro-style")) {
    return;
  }

  const style = document.createElement("style");
  style.id = "diskusi-archive-pro-style";

  style.textContent = `
    /* TOMBOL ARSIP TOPIK */
    [data-toggle-topic-archive] {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 9px !important;
      width: fit-content !important;
      max-width: 100% !important;
      min-height: 44px !important;
      margin: 0 0 18px 0 !important;
      padding: 11px 17px !important;
      border: 1px solid rgba(16, 185, 129, .35) !important;
      border-radius: 12px !important;
      background: linear-gradient(
        135deg,
        #047857,
        #059669
      ) !important;
      color: #ffffff !important;
      font-size: 13px !important;
      font-weight: 700 !important;
      letter-spacing: .2px !important;
      line-height: 1.3 !important;
      text-decoration: none !important;
      cursor: pointer !important;
      box-shadow: 0 5px 16px rgba(5, 150, 105, .20) !important;
      transition: all .22s ease !important;
    }

    [data-toggle-topic-archive]::before {
      content: "▣";
      font-size: 17px;
      line-height: 1;
    }

    [data-toggle-topic-archive]:hover {
      background: linear-gradient(
        135deg,
        #065f46,
        #047857
      ) !important;
      transform: translateY(-2px);
      box-shadow: 0 8px 20px rgba(5, 150, 105, .28) !important;
    }

    [data-toggle-topic-archive]:active {
      transform: scale(.97);
    }


    /* TOMBOL PULIHKAN TOPIK */
    [data-restore-topic] {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 8px !important;
      min-height: 38px !important;
      margin-top: 12px !important;
      padding: 9px 15px !important;
      border: 1px solid rgba(16, 185, 129, .35) !important;
      border-radius: 10px !important;
      background: rgba(16, 185, 129, .12) !important;
      color: #059669 !important;
      font-size: 12px !important;
      font-weight: 700 !important;
      cursor: pointer !important;
      transition: all .2s ease !important;
    }

    [data-restore-topic]::before {
      content: "↶";
      font-size: 17px;
      line-height: 1;
    }

    [data-restore-topic]:hover {
      background: #059669 !important;
      color: #ffffff !important;
      border-color: #059669 !important;
      transform: translateY(-1px);
      box-shadow: 0 5px 13px rgba(5, 150, 105, .18);
    }

    [data-restore-topic]:disabled {
      opacity: .55 !important;
      cursor: not-allowed !important;
      transform: none !important;
    }


    /* MODAL KONFIRMASI PEMULIHAN */
    .tarbiyah-restore-overlay {
      position: fixed;
      inset: 0;
      z-index: 99999;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(2, 6, 23, .72);
      backdrop-filter: blur(7px);
      -webkit-backdrop-filter: blur(7px);
      animation: tarbiyahRestoreFade .2s ease;
    }

    .tarbiyah-restore-modal {
      width: 100%;
      max-width: 410px;
      padding: 26px 23px 22px;
      border: 1px solid rgba(148, 163, 184, .22);
      border-radius: 20px;
      background: var(--card-bg, #111827);
      color: var(--text-primary, #f8fafc);
      box-shadow: 0 24px 70px rgba(0, 0, 0, .35);
      text-align: center;
      animation: tarbiyahRestorePop .24s ease;
    }

    .tarbiyah-restore-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 62px;
      height: 62px;
      margin: 0 auto 17px;
      border: 1px solid rgba(16, 185, 129, .25);
      border-radius: 18px;
      background: rgba(16, 185, 129, .12);
      color: #10b981;
      font-size: 29px;
    }

    .tarbiyah-restore-modal h3 {
      margin: 0 0 10px;
      font-size: 19px;
      font-weight: 800;
      color: var(--text-primary, #f8fafc);
    }

    .tarbiyah-restore-modal p {
      margin: 0;
      color: var(--text-secondary, #94a3b8);
      font-size: 13px;
      line-height: 1.7;
    }

    .tarbiyah-restore-actions {
      display: flex;
      gap: 10px;
      margin-top: 24px;
    }

    .tarbiyah-restore-actions button {
      flex: 1;
      min-height: 43px;
      padding: 10px 12px;
      border-radius: 11px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      transition: all .2s ease;
    }

    .tarbiyah-restore-cancel {
      border: 1px solid var(--border-color, #334155);
      background: transparent;
      color: var(--text-primary, #e2e8f0);
    }

    .tarbiyah-restore-cancel:hover {
      background: rgba(148, 163, 184, .12);
    }

    .tarbiyah-restore-confirm {
      border: 1px solid #059669;
      background: linear-gradient(135deg, #047857, #059669);
      color: #ffffff;
      box-shadow: 0 4px 12px rgba(5, 150, 105, .2);
    }

    .tarbiyah-restore-confirm:hover {
      background: #047857;
      transform: translateY(-1px);
    }

    .tarbiyah-restore-confirm:disabled,
    .tarbiyah-restore-cancel:disabled {
      opacity: .55;
      cursor: not-allowed;
      transform: none;
    }

    @keyframes tarbiyahRestoreFade {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @keyframes tarbiyahRestorePop {
      from {
        opacity: 0;
        transform: translateY(12px) scale(.97);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
    }

    @media (max-width: 420px) {
      .tarbiyah-restore-modal {
        padding: 23px 17px 18px;
      }

      .tarbiyah-restore-actions {
        flex-direction: column-reverse;
      }

      .tarbiyah-restore-actions button {
        width: 100%;
      }
    }
  `;

  document.head.appendChild(style);
})();


// -------------------------------------------------------
// 74.2 MODAL KONFIRMASI PEMULIHAN TOPIK
// -------------------------------------------------------

Diskusi.showRestoreConfirmation = function (topicId) {
  return new Promise(resolve => {
    const oldModal = document.querySelector(
      ".tarbiyah-restore-overlay"
    );

    if (oldModal) oldModal.remove();

    const overlay = document.createElement("div");
    overlay.className = "tarbiyah-restore-overlay";

    overlay.innerHTML = `
      <div
        class="tarbiyah-restore-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tarbiyah-restore-title"
      >
        <div class="tarbiyah-restore-icon">↶</div>

        <h3 id="tarbiyah-restore-title">
          Pulihkan Topik?
        </h3>

        <p>
          Topik yang dipulihkan akan dikeluarkan dari daftar arsip.
          Tindakan ini tidak menghapus isi maupun riwayat topik.
          Anda yakin ingin melanjutkan?
        </p>

        <div class="tarbiyah-restore-actions">
          <button
            type="button"
            class="tarbiyah-restore-cancel"
            data-restore-cancel
          >
            Batal
          </button>

          <button
            type="button"
            class="tarbiyah-restore-confirm"
            data-restore-confirm
          >
            Ya, Pulihkan Topik
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const cancelButton = overlay.querySelector(
      "[data-restore-cancel]"
    );

    const confirmButton = overlay.querySelector(
      "[data-restore-confirm]"
    );

    let finished = false;

    const finish = value => {
      if (finished) return;
      finished = true;
      overlay.remove();
      resolve(value);
    };

    cancelButton.addEventListener("click", () => {
      finish(false);
    });

    overlay.addEventListener("click", event => {
      if (event.target === overlay) {
        finish(false);
      }
    });

    confirmButton.addEventListener("click", async () => {
      confirmButton.disabled = true;
      cancelButton.disabled = true;
      confirmButton.textContent = "Memulihkan...";

      try {
        await Diskusi.restoreTopic(topicId);

        finish(true);

        Diskusi.state.isArchiveView = true;

        await Diskusi.loadArchivedTopics();

        if (typeof Diskusi.loadTopics === "function") {
          await Diskusi.loadTopics();
        }

        Diskusi.renderArchivedTopics();

      } catch (error) {
        console.error(
          "[DISKUSI] Gagal memulihkan topik:",
          error
        );

        confirmButton.disabled = false;
        cancelButton.disabled = false;
        confirmButton.textContent = "Coba Lagi";

        const message = overlay.querySelector("p");

        if (message) {
          message.textContent =
            "Topik belum berhasil dipulihkan. Silakan coba kembali.";
          message.style.color = "#ef4444";
        }
      }
    });

    cancelButton.focus();
  });
};


// -------------------------------------------------------
// 74.3 INTERCEPT TOMBOL PULIHKAN
// Menggantikan konfirmasi bawaan browser tanpa mengubah
// fungsi restoreTopic() dan tanpa memasang ulang listener
// lama dari Blok 73.
// -------------------------------------------------------

(function bindProfessionalRestoreConfirmation() {
  const list = Diskusi.dom.discussionList;

  if (!list || list.dataset.proRestoreBound === "true") {
    return;
  }

  list.dataset.proRestoreBound = "true";

  list.addEventListener("click", async event => {
    const target =
      event.target instanceof Element
        ? event.target
        : null;

    if (!target) return;

    const restoreButton = target.closest(
      "[data-restore-topic]"
    );

    if (!restoreButton) return;

    const topicId = restoreButton.dataset.restoreTopic;

    if (!topicId) return;

    // Hentikan listener lama yang menggunakan window.confirm.
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (
      !Diskusi.state.isAuthenticated ||
      !Diskusi.state.isModerator
    ) {
      return;
    }

    await Diskusi.showRestoreConfirmation(topicId);

  }, true);
})();

  
// -------------------------------------------------------
// 74.4 TOMBOL KEMBALI KE DISKUSI
// Samakan desain dengan tombol Arsip Topik Terhapus
// -------------------------------------------------------

(function styleBackToDiscussionButton() {
  const style = document.getElementById(
    "diskusi-archive-pro-style"
  );

  if (!style) {
    console.warn(
      "[DISKUSI] Style utama Blok 74 tidak ditemukan."
    );
    return;
  }

  style.textContent += `

    /* TOMBOL KEMBALI KE DISKUSI */
    [data-back-topic-list] {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 9px !important;
      width: fit-content !important;
      max-width: 100% !important;
      min-height: 44px !important;
      margin: 0 0 18px 0 !important;
      padding: 11px 17px !important;
      border: 1px solid rgba(16, 185, 129, .35) !important;
      border-radius: 12px !important;
      background: linear-gradient(
        135deg,
        #047857,
        #059669
      ) !important;
      color: #ffffff !important;
      font-size: 13px !important;
      font-weight: 700 !important;
      letter-spacing: .2px !important;
      line-height: 1.3 !important;
      text-decoration: none !important;
      cursor: pointer !important;
      box-shadow: 0 5px 16px rgba(5, 150, 105, .20) !important;
      transition: all .22s ease !important;
    }

    [data-back-topic-list]::before {
      content: "←";
      font-size: 19px;
      line-height: 1;
    }

    [data-back-topic-list]:hover {
      background: linear-gradient(
        135deg,
        #065f46,
        #047857
      ) !important;
      color: #ffffff !important;
      transform: translateY(-2px);
      box-shadow: 0 8px 20px rgba(5, 150, 105, .28) !important;
    }

    [data-back-topic-list]:active {
      transform: scale(.97);
    }
  `;
})();

  // Jalankan inisialisasi akhir.
  Diskusi.initializeFinal();


})();

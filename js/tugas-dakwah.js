
/* =========================================================
   TARBIYAH — TUGAS DAKWAH
   File    : js/tugas-dakwah.js
   Version : 1.0.1

   Fitur:
   - Membuat tugas dakwah
   - Menambahkan peserta internal maupun eksternal
   - Menghitung jumlah peserta berdasarkan status
   - Menampilkan daftar tugas sesuai RLS Supabase
   - Mengubah status peserta melalui RPC
   - Menghapus peserta melalui RPC
   - Filter dan pencarian tugas
   - Tidak melakukan INSERT/UPDATE/DELETE langsung ke tabel
   - Penyimpanan dilakukan melalui RPC
   ========================================================= */

(function () {
  "use strict";

  /* =======================================================
     KONFIGURASI
     ======================================================= */

  const CONFIG = {
    moduleName: "TUGAS DAKWAH",
    table: "dakwah_tasks",
    participantRelation: "dakwah_task_participants",

    createRpc: "create_dakwah_task",
    updateStatusRpc: "update_dakwah_participant_status",
    deleteParticipantRpc: "delete_dakwah_task_participant",

    timezoneOffset: "+07:00",
    maxParticipants: 100,
    minNameLength: 2,
    maxNameLength: 150
  };

  const STATUS = {
    invited: {
      label: "Diajak",
      className: "invited"
    },

    interested: {
      label: "Tertarik",
      className: "interested"
    },

    joined: {
      label: "Bergabung",
      className: "joined"
    }
  };

  /* =======================================================
     STATE
     ======================================================= */

  let supabase = null;
  let currentUser = null;
  let currentRole = "";

  let tasks = [];

  let isSubmitting = false;
  let isLoading = false;

  /* =======================================================
     DOM HELPER
     ======================================================= */

  function getElement(id) {
    return document.getElementById(id);
  }

  function getParticipantInputs() {
    return Array.from(
      document.querySelectorAll(
        '#participantInputs input[name="participantName"]'
      )
    );
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, function (char) {
      const entities = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
      };

      return entities[char];
    });
  }

  function showAlert(message, type = "info") {
    const alertElement = getElement("dakwahAlert");

    if (!alertElement) return;

    alertElement.className = "";
    alertElement.textContent = message;

    alertElement.classList.add("show", type);
    alertElement.setAttribute("role", "alert");
  }

  function hideAlert() {
    const alertElement = getElement("dakwahAlert");

    if (!alertElement) return;

    alertElement.className = "";
    alertElement.textContent = "";
  }

  function setLoading(show, message = "Memuat data...") {
    const loadingElement = getElement("dakwahLoading");

    if (!loadingElement) return;

    loadingElement.textContent = message;
    loadingElement.classList.toggle("show", Boolean(show));
  }

  function setButtonLoading(button, loading, loadingText) {
    if (!button) return;

    if (loading) {
      if (button.dataset.originalText === undefined) {
        button.dataset.originalText = button.textContent;
      }

      button.disabled = true;

      if (loadingText) {
        button.textContent = loadingText;
      }
    } else {
      button.disabled = false;

      if (button.dataset.originalText !== undefined) {
        button.textContent = button.dataset.originalText;
        delete button.dataset.originalText;
      }
    }
  }

  /* =======================================================
     ERROR HANDLER
     ======================================================= */

  function getErrorMessage(error) {
    if (!error) {
      return "Terjadi kesalahan yang tidak diketahui.";
    }

    if (typeof error === "string") {
      return error;
    }

    return (
      error.message ||
      error.details ||
      error.hint ||
      "Terjadi kesalahan saat memproses permintaan."
    );
  }

  function logError(context, error) {
    console.error(
      `[TARBIYAH ${CONFIG.moduleName}] ${context}:`,
      error
    );
  }

  /* =======================================================
     ROLE NORMALIZATION
     ======================================================= */

  function normalizeRole(role) {
    return String(role || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
  }

  function isAdmin() {
    return [
      "admin",
      "super_admin"
    ].includes(currentRole);
  }

  function canManageTask(task) {
    if (!currentUser || !task) return false;

    if (isAdmin()) return true;

    return task.created_by === currentUser.id;
  }

  /* =======================================================
     AUTHENTICATION
     ======================================================= */

  async function initializeSession() {
    if (!window.tarbiyahSupabase) {
      throw new Error(
        "Koneksi Supabase TARBIYAH belum tersedia. Periksa supabase-client.js."
      );
    }

    supabase = window.tarbiyahSupabase;

    const {
      data: sessionData,
      error: sessionError
    } = await supabase.auth.getSession();

    if (sessionError) {
      throw sessionError;
    }

    const session = sessionData?.session;

    if (!session?.user) {
      throw new Error(
        "Sesi pengguna tidak ditemukan. Silakan login kembali."
      );
    }

    currentUser = session.user;

    await loadCurrentRole();

    return currentUser;
  }

  async function loadCurrentRole() {
    currentRole = "";

    const {
      data,
      error
    } = await supabase
      .from("user_roles")
      .select("roles(name)")
      .eq("user_id", currentUser.id);

    if (error) {
      logError("Gagal membaca role pengguna", error);

      throw new Error(
        "Tidak dapat memverifikasi hak akses akun. Periksa konfigurasi user_roles."
      );
    }

    const roleNames = (data || [])
      .map(function (item) {
        return normalizeRole(item?.roles?.name);
      })
      .filter(Boolean);

    if (roleNames.includes("super_admin")) {
      currentRole = "super_admin";
    } else if (roleNames.includes("admin")) {
      currentRole = "admin";
    } else if (roleNames.includes("mentor")) {
      currentRole = "mentor";
    } else if (roleNames.includes("anggota")) {
      currentRole = "anggota";
    } else if (roleNames.includes("member")) {
      currentRole = "anggota";
    }

    if (!currentRole) {
      throw new Error(
        "Role akun belum terdaftar atau belum memiliki izin menggunakan modul Tugas Dakwah."
      );
    }
  }

  /* =======================================================
     DATE / TIME
     ======================================================= */

  function getDayName(dateValue) {
    if (!dateValue) return "";

    const date = new Date(dateValue + "T12:00:00");

    if (Number.isNaN(date.getTime())) {
      return "";
    }

    const days = [
      "Minggu",
      "Senin",
      "Selasa",
      "Rabu",
      "Kamis",
      "Jumat",
      "Sabtu"
    ];

    return days[date.getDay()];
  }

  function updateActivityDay() {
    const dateInput = getElement("activityDate");
    const dayInput = getElement("activityDay");

    if (!dateInput || !dayInput) return;

    dayInput.value = getDayName(dateInput.value);
  }

  function createActivityTimestamp(dateValue, timeValue) {
    if (!dateValue || !timeValue) {
      throw new Error(
        "Tanggal dan waktu kegiatan wajib diisi."
      );
    }

    const dateTime =
      `${dateValue}T${timeValue}:00${CONFIG.timezoneOffset}`;

    const parsedDate = new Date(dateTime);

    if (Number.isNaN(parsedDate.getTime())) {
      throw new Error(
        "Format tanggal atau waktu kegiatan tidak valid."
      );
    }

    return parsedDate.toISOString();
  }

  function formatDate(dateValue) {
    if (!dateValue) return "-";

    const date = new Date(dateValue);

    if (Number.isNaN(date.getTime())) {
      return "-";
    }

    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "long",
      year: "numeric"
    }).format(date);
  }

  function formatTime(dateValue) {
    if (!dateValue) return "-";

    const date = new Date(dateValue);

    if (Number.isNaN(date.getTime())) {
      return "-";
    }

    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date) + " WIB";
  }

  function formatDay(dateValue) {
    if (!dateValue) return "-";

    const date = new Date(dateValue);

    if (Number.isNaN(date.getTime())) {
      return "-";
    }

    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      weekday: "long"
    }).format(date);
  }

  /* =======================================================
     PARTICIPANT FORM
     ======================================================= */

  function createParticipantRow(value = "") {
    const container = getElement("participantInputs");

    if (!container) return;

    const currentCount = getParticipantInputs().length;

    if (currentCount >= CONFIG.maxParticipants) {
      showAlert(
        `Maksimal ${CONFIG.maxParticipants} peserta dalam satu tugas.`,
        "warning"
      );

      return;
    }

    const row = document.createElement("div");
    row.className = "dakwah-participant-row";

    const input = document.createElement("input");

    input.type = "text";
    input.name = "participantName";
    input.placeholder = "Nama orang yang diajak";
    input.autocomplete = "off";
    input.maxLength = CONFIG.maxNameLength;
    input.value = value;

    const removeButton = document.createElement("button");

    removeButton.type = "button";
    removeButton.className = "dakwah-remove-participant";
    removeButton.setAttribute("aria-label", "Hapus peserta");
    removeButton.textContent = "×";

    removeButton.addEventListener("click", function () {
      const rows = container.querySelectorAll(
        ".dakwah-participant-row"
      );

      if (rows.length <= 1) {
        input.value = "";
        updateParticipantCount();
        return;
      }

      row.remove();
      updateParticipantCount();
    });

    row.appendChild(input);
    row.appendChild(removeButton);

    container.appendChild(row);

    updateParticipantCount();

    input.focus();
  }

  function updateParticipantCount() {
    const countElement = getElement("participantCount");

    const count = getParticipantInputs()
      .filter(function (input) {
        return input.value.trim() !== "";
      })
      .length;

    if (countElement) {
      countElement.textContent = `${count} peserta`;
    }
  }

  function collectParticipants() {
    const inputs = getParticipantInputs();

    const names = inputs
      .map(function (input) {
        return input.value.trim().replace(/\s+/g, " ");
      })
      .filter(Boolean);

    if (names.length < 1) {
      throw new Error(
        "Tambahkan minimal satu nama peserta."
      );
    }

    if (names.length > CONFIG.maxParticipants) {
      throw new Error(
        `Maksimal ${CONFIG.maxParticipants} peserta.`
      );
    }

    const normalizedNames = new Set();

    names.forEach(function (name) {
      if (name.length < CONFIG.minNameLength) {
        throw new Error(
          `Nama "${name}" terlalu pendek. Minimal ${CONFIG.minNameLength} karakter.`
        );
      }

      if (name.length > CONFIG.maxNameLength) {
        throw new Error(
          `Nama peserta maksimal ${CONFIG.maxNameLength} karakter.`
        );
      }

      const key = name.toLocaleLowerCase("id-ID");

      if (normalizedNames.has(key)) {
        throw new Error(
          `Nama peserta "${name}" tercatat lebih dari satu kali.`
        );
      }

      normalizedNames.add(key);
    });

    return names;
  }

  /* =======================================================
     FORM VALIDATION
     ======================================================= */

  function validateTaskForm() {
    const date = getElement("activityDate")?.value;
    const time = getElement("activityTime")?.value;

    const location = (
      getElement("activityLocation")?.value || ""
    ).trim();

    const notes = (
      getElement("activityNotes")?.value || ""
    ).trim();

    if (!date) {
      throw new Error("Tanggal kegiatan wajib diisi.");
    }

    if (!time) {
      throw new Error("Waktu kegiatan wajib diisi.");
    }

    if (!location) {
      throw new Error("Lokasi kegiatan wajib diisi.");
    }

    const participants = collectParticipants();

    const activityAt = createActivityTimestamp(date, time);

    return {
      activityAt,
      location,
      notes,
      participants
    };
  }

  /* =======================================================
     CREATE TASK
     ======================================================= */

  async function handleCreateTask(event) {
    event.preventDefault();

    if (isSubmitting) return;

    hideAlert();

    const submitButton = getElement("submitDakwah");

    try {
      if (!supabase || !currentUser) {
        throw new Error(
          "Sesi pengguna belum siap. Muat ulang halaman."
        );
      }

      const formData = validateTaskForm();

      isSubmitting = true;

      setButtonLoading(
        submitButton,
        true,
        "Menyimpan..."
      );

      /*
       * SQL create_dakwah_task membaca:
       * v_item->>'name'
       *
       * Karena itu format JSON harus:
       * [{ name: "Nama Peserta" }]
       */

      const rpcParticipants = formData.participants.map(
        function (name) {
          return {
            name: name
          };
        }
      );

      const {
        data,
        error
      } = await supabase.rpc(
        CONFIG.createRpc,
        {
          p_activity_at: formData.activityAt,
          p_location: formData.location,
          p_notes: formData.notes || null,
          p_participants: rpcParticipants
        }
      );

      if (error) {
        throw error;
      }

      if (data?.success === false) {
        throw new Error(
          data.message || "Tugas dakwah gagal disimpan."
        );
      }

      const form = getElement("dakwahForm");

      if (form) {
        form.reset();
      }

      resetParticipantInputs();
      updateActivityDay();

      showAlert(
        "Tugas dakwah berhasil disimpan.",
        "success"
      );

      await loadTasks();

      window.scrollTo({
        top: 0,
        behavior: "smooth"
      });

    } catch (error) {
      logError("Gagal membuat tugas dakwah", error);

      showAlert(
        getErrorMessage(error),
        "error"
      );

    } finally {
      isSubmitting = false;

      setButtonLoading(
        submitButton,
        false
      );
    }
  }

  function resetParticipantInputs() {
    const container = getElement("participantInputs");

    if (!container) return;

    container.innerHTML = "";

    createParticipantRow();
    updateParticipantCount();
  }

  /* =======================================================
     LOAD TASKS
     ======================================================= */

  async function loadTasks() {
    if (!supabase || isLoading) return;

    isLoading = true;

    setLoading(
      true,
      "Memuat daftar tugas dakwah..."
    );

    const listElement = getElement("dakwahList");

    if (listElement) {
      listElement.innerHTML = "";
    }

    try {
      /*
       * SELECT hanya membaca data.
       * Supabase RLS menentukan data yang boleh terlihat.
       */

      const {
        data,
        error
      } = await supabase
        .from(CONFIG.table)
        .select(`
          id,
          created_by,
          activity_at,
          location,
          notes,
          created_at,
          dakwah_task_participants (
            id,
            invited_name,
            member_id,
            invitation_status,
            joined_at,
            created_at
          )
        `)
        .order("activity_at", {
          ascending: false
        });

      if (error) {
        throw error;
      }

      tasks = Array.isArray(data) ? data : [];

      renderTasks();
      updateStatistics();

    } catch (error) {
      logError("Gagal memuat tugas dakwah", error);

      tasks = [];

      renderTasks();
      updateStatistics();

      showAlert(
        "Gagal memuat daftar tugas: " +
        getErrorMessage(error),
        "error"
      );

    } finally {
      isLoading = false;
      setLoading(false);
    }
  }

  /* =======================================================
     TASK STATISTICS
     ======================================================= */

  function getTaskParticipants(task) {
    return Array.isArray(task?.dakwah_task_participants)
      ? task.dakwah_task_participants
      : [];
  }

  function getParticipantStatus(participant) {
    const status = String(
      participant?.invitation_status || "invited"
    ).toLowerCase();

    return STATUS[status] ? status : "invited";
  }

  function calculateStatistics() {
    const stats = {
      tasks: tasks.length,
      invited: 0,
      interested: 0,
      joined: 0
    };

    tasks.forEach(function (task) {
      getTaskParticipants(task).forEach(
        function (participant) {
          const status = getParticipantStatus(participant);

          if (status === "invited") {
            stats.invited++;
          } else if (status === "interested") {
            stats.interested++;
          } else if (status === "joined") {
            stats.joined++;
          }
        }
      );
    });

    return stats;
  }

  function updateStatistics() {
    const stats = calculateStatistics();

    const taskElement = getElement("statTasks");
    const invitedElement = getElement("statInvited");
    const interestedElement = getElement("statInterested");
    const joinedElement = getElement("statJoined");

    if (taskElement) {
      taskElement.textContent = stats.tasks;
    }

    if (invitedElement) {
      invitedElement.textContent = stats.invited;
    }

    if (interestedElement) {
      interestedElement.textContent = stats.interested;
    }

    if (joinedElement) {
      joinedElement.textContent = stats.joined;
    }
  }

  /* =======================================================
     TASK FILTER
     ======================================================= */

  function getFilteredTasks() {
    const searchValue = (
      getElement("searchDakwah")?.value || ""
    ).trim().toLocaleLowerCase("id-ID");

    const statusValue = (
      getElement("filterDakwahStatus")?.value || ""
    ).toLowerCase();

    return tasks.filter(function (task) {
      const participants = getTaskParticipants(task);

      const searchableText = [
        task.location,
        task.notes,
        formatDate(task.activity_at),

        ...participants.map(function (participant) {
          return participant.invited_name;
        })
      ]
        .join(" ")
        .toLocaleLowerCase("id-ID");

      const matchesSearch =
        !searchValue ||
        searchableText.includes(searchValue);

      const matchesStatus =
        !statusValue ||
        participants.some(function (participant) {
          return getParticipantStatus(participant) === statusValue;
        });

      return matchesSearch && matchesStatus;
    });
  }

  /* =======================================================
     RENDER TASKS
     ======================================================= */

  function renderTasks() {
    const listElement = getElement("dakwahList");

    if (!listElement) return;

    const filteredTasks = getFilteredTasks();

    if (!filteredTasks.length) {
      const hasTasks = tasks.length > 0;

      listElement.innerHTML = `
        <div class="dakwah-empty">
          <span class="dakwah-empty-icon">📋</span>

          <h3>
            ${
              hasTasks
                ? "Tidak ada hasil yang cocok"
                : "Belum ada tugas dakwah"
            }
          </h3>

          <p>
            ${
              hasTasks
                ? "Coba ubah kata pencarian atau filter status."
                : "Tugas dakwah yang dibuat akan ditampilkan di sini."
            }
          </p>
        </div>
      `;

      return;
    }

    listElement.innerHTML = filteredTasks
      .map(renderTaskCard)
      .join("");

    bindTaskStatusEvents();
  }

  function renderTaskCard(task) {
    const participants = getTaskParticipants(task);

    const counts = {
      invited: 0,
      interested: 0,
      joined: 0
    };

    participants.forEach(function (participant) {
      const status = getParticipantStatus(participant);
      counts[status]++;
    });

    const canManage = canManageTask(task);

    const participantHTML = participants
      .map(function (participant) {
        return renderParticipant(
          participant,
          task,
          canManage
        );
      })
      .join("");

    const notesHTML = task.notes
      ? `
        <p class="dakwah-task-notes">
          ${escapeHTML(task.notes)}
        </p>
      `
      : "";

    return `
      <article
        class="dakwah-task-card"
        data-task-id="${escapeHTML(task.id)}"
      >

        <div class="dakwah-task-header">

          <div>
            <h3 class="dakwah-task-title">
              Kegiatan Dakwah
            </h3>

            <div class="dakwah-task-meta">

              <span>
                📅 ${escapeHTML(formatDay(task.activity_at))},
                ${escapeHTML(formatDate(task.activity_at))}
              </span>

              <span>
                🕒 ${escapeHTML(formatTime(task.activity_at))}
              </span>

              <span>
                📍 ${escapeHTML(task.location || "-")}
              </span>

            </div>
          </div>

        </div>

        <div class="dakwah-task-body">

          ${notesHTML}

          <div class="dakwah-task-counts">

            <span class="dakwah-count-chip invited">
              Diajak: ${counts.invited}
            </span>

            <span class="dakwah-count-chip interested">
              Tertarik: ${counts.interested}
            </span>

            <span class="dakwah-count-chip joined">
              Bergabung: ${counts.joined}
            </span>

          </div>

          <div class="dakwah-participant-list">

            ${
              participantHTML ||
              `
                <p class="dakwah-task-notes">
                  Belum ada peserta.
                </p>
              `
            }

          </div>

        </div>

      </article>
    `;
  }

  /* =======================================================
     RENDER PARTICIPANT
     ======================================================= */

  function renderParticipant(participant, task, canManage) {
    const status = getParticipantStatus(participant);
    const statusInfo = STATUS[status];

    const participantId = escapeHTML(participant.id);

    const name = escapeHTML(
      participant.invited_name || "Tanpa nama"
    );

    /*
     * Pengelola tugas:
     * - Dapat mengubah status peserta
     * - Dapat menghapus peserta
     */

    if (canManage) {
      return `
        <div
          class="dakwah-participant-item"
          data-participant-id="${participantId}"
        >

          <span class="dakwah-participant-name">
            ${name}
          </span>

          <select
            class="dakwah-status-control"
            data-action="update-status"
            data-participant-id="${participantId}"
            aria-label="Ubah status ${name}"
          >

            <option
              value="invited"
              ${status === "invited" ? "selected" : ""}
            >
              Diajak
            </option>

            <option
              value="interested"
              ${status === "interested" ? "selected" : ""}
            >
              Tertarik
            </option>

            <option
              value="joined"
              ${status === "joined" ? "selected" : ""}
            >
              Bergabung
            </option>

          </select>

          <button
            type="button"
            class="dakwah-delete-participant"
            data-action="delete-participant"
            data-participant-id="${participantId}"
            data-participant-name="${name}"
            aria-label="Hapus ${name}"
          >
            Hapus
          </button>

        </div>
      `;
    }

    /*
     * Tampilan peserta biasa:
     * Hanya dapat melihat nama dan status.
     */

    return `
      <div
        class="dakwah-participant-item"
        data-participant-id="${participantId}"
      >

        <span class="dakwah-participant-name">
          ${name}
        </span>

        <span class="dakwah-participant-status ${statusInfo.className}">
          ${statusInfo.label}
        </span>

      </div>
    `;
  }

  /* =======================================================
     BIND STATUS AND DELETE EVENTS
     ======================================================= */

  function bindTaskStatusEvents() {
    const controls = document.querySelectorAll(
      '#dakwahList [data-action="update-status"]'
    );

    controls.forEach(function (control) {
      control.addEventListener(
        "change",
        handleParticipantStatusChange
      );
    });

    const deleteButtons = document.querySelectorAll(
      '#dakwahList [data-action="delete-participant"]'
    );

    deleteButtons.forEach(function (button) {
      button.addEventListener(
        "click",
        handleDeleteParticipant
      );
    });
  }

   /* =======================================================
   DELETE PARTICIPANT — MODAL KONFIRMASI TARBIYAH
   ======================================================= */

let pendingDeleteButton = null;
let pendingDeleteParticipantId = null;

function closeDeleteConfirm() {
  const modal = getElement("dakwahDeleteConfirm");

  if (!modal) return;

  modal.classList.remove("show");
  modal.setAttribute("aria-hidden", "true");

  document.body.style.overflow = "";

  pendingDeleteButton = null;
  pendingDeleteParticipantId = null;
}

function openDeleteConfirm(button) {
  const modal = getElement("dakwahDeleteConfirm");
  const nameElement = getElement("dakwahDeleteParticipantName");
  const cancelButton = getElement("dakwahDeleteCancel");
  const proceedButton = getElement("dakwahDeleteProceed");

  if (!modal || !nameElement || !cancelButton || !proceedButton) {
    showAlert(
      "Komponen konfirmasi hapus tidak ditemukan.",
      "error"
    );
    return;
  }

  pendingDeleteButton = button;
  pendingDeleteParticipantId = button.dataset.participantId;

  nameElement.textContent =
    button.dataset.participantName || "Peserta tanpa nama";

  proceedButton.disabled = false;
  proceedButton.innerHTML =
    '<i class="fas fa-trash-alt"></i> Ya, Hapus';

  modal.classList.add("show");
  modal.setAttribute("aria-hidden", "false");

  document.body.style.overflow = "hidden";

  cancelButton.focus();
}

async function handleDeleteParticipant(event) {
  const button = event.currentTarget;

  const participantId = button.dataset.participantId;

  if (!participantId) {
    showAlert(
      "ID peserta tidak ditemukan.",
      "error"
    );
    return;
  }

  openDeleteConfirm(button);
}

async function confirmDeleteParticipant() {
  const button = pendingDeleteButton;
  const participantId = pendingDeleteParticipantId;

  const proceedButton = getElement("dakwahDeleteProceed");
  const cancelButton = getElement("dakwahDeleteCancel");

  if (!button || !participantId || !proceedButton) {
    closeDeleteConfirm();
    return;
  }

  proceedButton.disabled = true;
  cancelButton.disabled = true;

  proceedButton.innerHTML =
    '<i class="fas fa-spinner fa-spin"></i> Menghapus...';

  try {
    const {
      data,
      error
    } = await supabase.rpc(
      CONFIG.deleteParticipantRpc,
      {
        p_participant_id: participantId
      }
    );

    if (error) {
      throw error;
    }

    if (data?.success === false) {
      throw new Error(
        data.message || "Peserta gagal dihapus."
      );
    }

    closeDeleteConfirm();

    showAlert(
      "Peserta berhasil dihapus dari daftar dakwah.",
      "success"
    );

    await loadTasks();

  } catch (error) {
    logError(
      "Gagal menghapus peserta dakwah",
      error
    );

    closeDeleteConfirm();

    showAlert(
      "Penghapusan gagal: " + getErrorMessage(error),
      "error"
    );

  } finally {
    if (cancelButton) {
      cancelButton.disabled = false;
    }

    if (proceedButton) {
      proceedButton.disabled = false;
      proceedButton.innerHTML =
        '<i class="fas fa-trash-alt"></i> Ya, Hapus';
    }
  }
}

  /* =======================================================
     UPDATE PARTICIPANT STATUS
     ======================================================= */

  async function handleParticipantStatusChange(event) {
    const control = event.currentTarget;

    const participantId = control.dataset.participantId;
    const newStatus = control.value;

    const taskCard = control.closest(".dakwah-task-card");
    const taskId = taskCard?.dataset.taskId;

    const task = tasks.find(function (item) {
      return item.id === taskId;
    });

    if (!task || !canManageTask(task)) {
      showAlert(
        "Anda tidak memiliki izin mengubah status peserta.",
        "error"
      );

      renderTasks();
      return;
    }

    if (!STATUS[newStatus]) {
      showAlert(
        "Status peserta tidak valid.",
        "error"
      );

      renderTasks();
      return;
    }

    control.disabled = true;

    try {
      /*
       * RPC:
       * update_dakwah_participant_status(
       *   p_participant_id uuid,
       *   p_status text,
       *   p_member_id uuid default null
       * )
       *
       * member_id tetap null karena versi awal
       * belum menghubungkan peserta ke akun anggota.
       */

      const {
        data,
        error
      } = await supabase.rpc(
        CONFIG.updateStatusRpc,
        {
          p_participant_id: participantId,
          p_status: newStatus,
          p_member_id: null
        }
      );

      if (error) {
        throw error;
      }

      if (data?.success === false) {
        throw new Error(
          data.message || "Status peserta gagal diperbarui."
        );
      }

      showAlert(
        "Status peserta berhasil diperbarui.",
        "success"
      );

      await loadTasks();

    } catch (error) {
      logError(
        "Gagal memperbarui status peserta",
        error
      );

      showAlert(
        "Status tidak berhasil diperbarui: " +
        getErrorMessage(error),
        "error"
      );

      renderTasks();

    } finally {
      control.disabled = false;
    }
  }

  /* =======================================================
     EVENT LISTENERS — FORM
     ======================================================= */

  function bindFormEvents() {
    const form = getElement("dakwahForm");

    if (form) {
      form.addEventListener(
        "submit",
        handleCreateTask
      );
    }

    const addButton = getElement("addParticipant");

    if (addButton) {
      addButton.addEventListener("click", function () {
        hideAlert();
        createParticipantRow();
      });
    }

    const resetButton = getElement("resetDakwahForm");

    if (resetButton) {
      resetButton.addEventListener("click", function () {
        window.setTimeout(function () {
          resetParticipantInputs();
          updateActivityDay();
          hideAlert();
        }, 0);
      });
    }

    const dateInput = getElement("activityDate");

    if (dateInput) {
      dateInput.addEventListener(
        "change",
        updateActivityDay
      );

      dateInput.addEventListener(
        "input",
        updateActivityDay
      );
    }

    const participantContainer = getElement(
      "participantInputs"
    );

    if (participantContainer) {
      participantContainer.addEventListener(
        "input",
        function (event) {
          if (
            event.target.matches(
              'input[name="participantName"]'
            )
          ) {
            updateParticipantCount();
          }
        }
      );
    }
  }

  /* =======================================================
     EVENT LISTENERS — HISTORY
     ======================================================= */

  function bindHistoryEvents() {
    const searchInput = getElement("searchDakwah");

    if (searchInput) {
      searchInput.addEventListener(
        "input",
        renderTasks
      );
    }

    const statusFilter = getElement(
      "filterDakwahStatus"
    );

    if (statusFilter) {
      statusFilter.addEventListener(
        "change",
        renderTasks
      );
    }

    const refreshButton = getElement("refreshDakwah");

    if (refreshButton) {
      refreshButton.addEventListener(
        "click",
        async function () {
          hideAlert();
          await loadTasks();
        }
      );
    }
  }

   /* =======================================================
   EVENT LISTENERS — DELETE CONFIRMATION MODAL
   ======================================================= */

function bindDeleteConfirmEvents() {
  const cancelButton = getElement("dakwahDeleteCancel");
  const proceedButton = getElement("dakwahDeleteProceed");
  const modal = getElement("dakwahDeleteConfirm");

  if (cancelButton) {
    cancelButton.addEventListener(
      "click",
      closeDeleteConfirm
    );
  }

  if (proceedButton) {
    proceedButton.addEventListener(
      "click",
      confirmDeleteParticipant
    );
  }

  if (modal) {
    modal.addEventListener("click", function (event) {
      if (event.target === modal) {
        closeDeleteConfirm();
      }
    });
  }

  document.addEventListener("keydown", function (event) {
    if (
      event.key === "Escape" &&
      modal?.classList.contains("show")
    ) {
      closeDeleteConfirm();
    }
  });
}
   
  /* =======================================================
     INITIALIZATION
     ======================================================= */

  async function initializeDakwahModule() {
    try {
      await initializeSession();

      bindFormEvents();
      bindHistoryEvents();
      bindDeleteConfirmEvents();

      updateActivityDay();

      if (getParticipantInputs().length === 0) {
        createParticipantRow();
      }

      updateParticipantCount();

      await loadTasks();

      console.info(
        `[TARBIYAH] ${CONFIG.moduleName} berhasil diinisialisasi.`,
        {
          userId: currentUser.id,
          role: currentRole
        }
      );

    } catch (error) {
      logError(
        "Inisialisasi modul gagal",
        error
      );

      setLoading(false);

      showAlert(
        getErrorMessage(error),
        "error"
      );
    }
  }

  /* =======================================================
     START
     ======================================================= */

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      initializeDakwahModule,
      { once: true }
    );
  } else {
    initializeDakwahModule();
  }

})();

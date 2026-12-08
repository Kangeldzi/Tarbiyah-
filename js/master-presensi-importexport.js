/* =========================================================
   TARBIYAH — PRESENSI IMPORT EXCEL
   Version: 1.1.0
   Akses: Admin dan Super Admin saja

   Fitur:
   - Template Excel
   - Import Excel
   - Validasi dan pratinjau data
   - Pencegahan duplikat dalam file
   - Laporan hasil import
   - Sinkronisasi agenda
   - Tidak menyediakan Export Presensi
   - Export/Download Presensi ditangani presensi-download.js

   Tidak mengubah QR Scanner / Dashboard / API lama.
   ========================================================= */

(function () {
  "use strict";

  const CONFIG = {
    functionName: "member-attendance-excel-import",
    pageSize: 1000,
    maxRows: 500,
    xlsxUrl:
      "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js",
    timezone: "Asia/Jakarta"
  };

  const state = {
    initialized: false,
    busy: false,
    rows: [],
    results: [],
    xlsxPromise: null,
    accessChecked: false,
    accessAllowed: false
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  /* =========================================================
     1. SUPABASE DAN AKSES
     ========================================================= */

  function getSupabase() {
    if (
      !window.TARBIYAH_BACKEND_READY ||
      !window.tarbiyahSupabase
    ) {
      throw new Error("Koneksi Supabase belum siap.");
    }

    return window.tarbiyahSupabase;
  }

  async function checkImportAccess(force = false) {
    if (
      state.accessChecked &&
      !force
    ) {
      return state.accessAllowed;
    }

    const supabase = getSupabase();

    const {
      data: userData,
      error: userError
    } = await supabase.auth.getUser();

    if (userError) {
      throw userError;
    }

    const user = userData?.user;

    if (!user) {
      state.accessChecked = true;
      state.accessAllowed = false;
      return false;
    }

    const {
      data: roles,
      error: roleError
    } = await supabase
      .from("user_roles")
      .select("role_id, roles(name)")
      .eq("user_id", user.id);

    if (roleError) {
      throw roleError;
    }

    const roleNames = (roles || [])
      .map(item => {
        const role = item.roles;

        if (Array.isArray(role)) {
          return role[0]?.name;
        }

        return role?.name;
      })
      .filter(Boolean)
      .map(name => String(name).trim().toLowerCase());

    // Mentor dan Anggota tidak memiliki hak Import.
    state.accessAllowed = roleNames.some(role =>
      ["admin", "super_admin"].includes(role)
    );

    state.accessChecked = true;

    return state.accessAllowed;
  }

  async function requireImportAccess() {
    const allowed = await checkImportAccess(true);

    if (!allowed) {
      throw new Error(
        "Akses ditolak. Import Excel hanya dapat dilakukan oleh Admin dan Super Admin."
      );
    }
  }

  /* =========================================================
     2. UTILITAS
     ========================================================= */

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    })[char]);
  }

  function showMessage(message, type = "info") {
    const output = $("#pe-message");

    if (!output) return;

    output.className = "pe-message " + type;
    output.textContent = message;
    output.hidden = false;
  }

  function hideMessage() {
    const output = $("#pe-message");

    if (output) {
      output.hidden = true;
    }
  }

  function setBusy(value) {
    state.busy = Boolean(value);

    document.querySelectorAll(
      "#presensi-import-export [data-pe-action]"
    ).forEach(button => {
      button.disabled = state.busy;
    });

    const status = $("#pe-progress");

    if (status) {
      status.hidden = !state.busy;

      status.textContent = state.busy
        ? "Sedang memproses. Mohon tunggu..."
        : "";
    }
  }

  function formatJakartaDate(value) {
    if (!value) return "-";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "-";
    }

    return new Intl.DateTimeFormat("id-ID", {
      timeZone: CONFIG.timezone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
  }

  /* =========================================================
     3. LOAD LIBRARY EXCEL
     ========================================================= */

  function loadXLSX() {
    if (window.XLSX) {
      return Promise.resolve(window.XLSX);
    }

    if (state.xlsxPromise) {
      return state.xlsxPromise;
    }

    state.xlsxPromise = new Promise((resolve, reject) => {
      let script = document.querySelector(
        'script[data-tarbiyah-xlsx]'
      );

      if (script) {
        if (window.XLSX) {
          resolve(window.XLSX);
          return;
        }

        script.addEventListener("load", () => {
          if (window.XLSX) {
            resolve(window.XLSX);
          } else {
            reject(
              new Error("Library Excel tidak tersedia.")
            );
          }
        }, { once: true });

        script.addEventListener("error", () => {
          reject(
            new Error("Library Excel gagal dimuat.")
          );
        }, { once: true });

        return;
      }

      script = document.createElement("script");

      script.src = CONFIG.xlsxUrl;
      script.async = true;
      script.dataset.tarbiyahXlsx = "true";

      script.onload = () => {
        if (!window.XLSX) {
          reject(
            new Error("Library Excel tidak tersedia.")
          );
          return;
        }

        resolve(window.XLSX);
      };

      script.onerror = () => {
        reject(
          new Error(
            "Library Excel gagal dimuat. Periksa koneksi internet."
          )
        );
      };

      document.head.appendChild(script);
    }).catch(error => {
      state.xlsxPromise = null;
      throw error;
    });

    return state.xlsxPromise;
  }

  /* =========================================================
     4. AGENDA
     ========================================================= */

  function getAgendaSelect() {
    return $("#pe-agenda");
  }

  function syncAgendas() {
    const source = $("#presensi-agenda-select");
    const target = getAgendaSelect();

    if (!source || !target) return;

    const previous = target.value;

    target.innerHTML = "";

    Array.from(source.options).forEach(option => {
      const copy = document.createElement("option");

      copy.value = option.value;
      copy.textContent = option.textContent;

      target.appendChild(copy);
    });

    if (
      previous &&
      Array.from(target.options).some(
        option => option.value === previous
      )
    ) {
      target.value = previous;
    } else {
      target.value = source.value || "";
    }
  }

  function selectedAgendaId() {
    return getAgendaSelect()?.value || "";
  }

  /* =========================================================
     5. TAMPILAN
     ========================================================= */

  function renderUI() {
    if (state.initialized) return;

    const historyBody = $("[data-attendance-history]");

    if (!historyBody) {
      console.warn(
        "[TARBIYAH PRESENSI] Area riwayat tidak ditemukan."
      );
      return;
    }

    const historySection =
      historyBody.closest("section") ||
      historyBody.closest(".section") ||
      historyBody.parentElement;

    if (!historySection?.parentNode) {
      console.warn(
        "[TARBIYAH PRESENSI] Lokasi pemasangan tidak ditemukan."
      );
      return;
    }

    const panel = document.createElement("section");

    panel.id = "presensi-import-export";
    panel.className = "pe-section";

    panel.innerHTML = `
      <div class="pe-card">

        <div class="pe-heading">
          <div>
            <span class="pe-eyebrow">
              ADMINISTRASI PRESENSI
            </span>

            <h2>Import Excel</h2>

            <p>
              Masukkan data presensi anggota melalui file Excel.
            </p>
          </div>

          <span class="pe-icon">📊</span>
        </div>

        <div class="pe-field">
          <label for="pe-agenda">
            Pilih Agenda
          </label>

          <select id="pe-agenda">
            <option value="">
              Memuat daftar agenda...
            </option>
          </select>
        </div>

        <div class="pe-actions">
          <button
            type="button"
            data-pe-action="template"
            class="pe-button pe-secondary"
          >
            📄 Template Excel
          </button>
        </div>

        <div class="pe-divider"></div>

        <div class="pe-import-heading">
          <div>
            <h3>Import Data Presensi</h3>

            <p>
              Pilih file Excel (.xlsx atau .xls) sesuai template.
            </p>
          </div>
        </div>

        <label class="pe-upload" for="pe-file">
          <span class="pe-upload-icon">📁</span>

          <strong>Pilih File Excel</strong>

          <small>
            Format .xlsx atau .xls, maksimal 500 baris data
          </small>

          <input
            id="pe-file"
            type="file"
            accept=".xlsx,.xls"
          />
        </label>

        <div
          id="pe-file-name"
          class="pe-file-name"
          hidden
        ></div>

        <div id="pe-preview" hidden>

          <div class="pe-preview-heading">
            <h3>Pratinjau Data</h3>
            <span id="pe-row-count"></span>
          </div>

          <div class="pe-table-wrap">
            <table class="pe-table">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Nomor Anggota</th>
                  <th>Nama</th>
                  <th>Status</th>
                  <th>Waktu</th>
                  <th>Validasi</th>
                </tr>
              </thead>

              <tbody id="pe-preview-body"></tbody>
            </table>
          </div>

          <div id="pe-preview-summary"></div>

          <button
            type="button"
            data-pe-action="import"
            id="pe-import-button"
            class="pe-button pe-primary"
            disabled
          >
            Import Data Presensi
          </button>

        </div>

        <div id="pe-progress" hidden></div>

        <div
          id="pe-message"
          class="pe-message"
          hidden
        ></div>

        <div id="pe-results" hidden>

          <h3>Hasil Import</h3>

          <div class="pe-result-grid">
            <div>
              <strong id="pe-success-count">0</strong>
              <span>Berhasil</span>
            </div>

            <div>
              <strong id="pe-duplicate-count">0</strong>
              <span>Duplikat</span>
            </div>

            <div>
              <strong id="pe-failed-count">0</strong>
              <span>Gagal</span>
            </div>
          </div>

          <div class="pe-table-wrap">
            <table class="pe-table">
              <thead>
                <tr>
                  <th>Baris</th>
                  <th>Nomor Anggota</th>
                  <th>Status</th>
                  <th>Hasil</th>
                  <th>Keterangan</th>
                </tr>
              </thead>

              <tbody id="pe-results-body"></tbody>
            </table>
          </div>

          <button
            type="button"
            data-pe-action="result-export"
            class="pe-button pe-secondary"
          >
            Unduh Laporan Import
          </button>

        </div>

      </div>
    `;

    const style = document.createElement("style");

    style.id = "presensi-import-export-style";

    style.textContent = `
      .pe-section {
        margin: 24px 0;
        color: var(--text-primary, inherit);
      }

      .pe-card {
        padding: 22px;
        border: 1px solid var(--border-color, rgba(128,128,128,.2));
        border-radius: 18px;
        background: var(--card-bg, var(--surface, transparent));
        box-shadow: 0 8px 28px rgba(0,0,0,.06);
      }

      .pe-heading,
      .pe-preview-heading,
      .pe-import-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
      }

      .pe-heading h2 {
        margin: 5px 0;
        font-size: 1.3rem;
      }

      .pe-heading p,
      .pe-import-heading p {
        margin: 5px 0 16px;
        opacity: .7;
        font-size: .88rem;
      }

      .pe-eyebrow {
        font-size: .7rem;
        font-weight: 800;
        letter-spacing: 1.2px;
        color: var(--primary, #10b981);
      }

      .pe-icon {
        font-size: 2rem;
      }

      .pe-field {
        display: grid;
        gap: 8px;
        margin: 14px 0;
      }

      .pe-field label {
        font-size: .85rem;
        font-weight: 700;
      }

      .pe-field select {
        width: 100%;
        min-height: 44px;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid var(--border-color, #ccc);
        color: inherit;
        background: var(--input-bg, transparent);
      }

      .pe-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }

      .pe-button {
        min-height: 43px;
        padding: 10px 15px;
        border: 0;
        border-radius: 10px;
        font-weight: 700;
        cursor: pointer;
        transition: .2s ease;
      }

      .pe-button:disabled {
        opacity: .45;
        cursor: not-allowed;
      }

      .pe-button:hover:not(:disabled) {
        transform: translateY(-1px);
        filter: brightness(1.06);
      }

      .pe-secondary {
        color: var(--text-primary, inherit);
        background: var(--surface-secondary, rgba(128,128,128,.14));
        border: 1px solid var(--border-color, rgba(128,128,128,.2));
      }

      .pe-primary {
        width: 100%;
        margin-top: 16px;
        color: white;
        background: var(--primary, #059669);
      }

      .pe-divider {
        height: 1px;
        margin: 22px 0;
        background: var(--border-color, rgba(128,128,128,.2));
      }

      .pe-import-heading h3,
      .pe-preview-heading h3 {
        margin: 0;
        font-size: 1rem;
      }

      .pe-upload {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 7px;
        padding: 24px 12px;
        text-align: center;
        border: 2px dashed var(--border-color, #999);
        border-radius: 13px;
        cursor: pointer;
      }

      .pe-upload:hover {
        border-color: var(--primary, #10b981);
      }

      .pe-upload-icon {
        font-size: 2rem;
      }

      .pe-upload small {
        opacity: .65;
      }

      .pe-upload input {
        max-width: 100%;
        margin-top: 8px;
      }

      .pe-file-name {
        margin-top: 10px;
        font-size: .85rem;
        overflow-wrap: anywhere;
      }

      .pe-preview-heading {
        margin: 20px 0 12px;
      }

      .pe-table-wrap {
        width: 100%;
        overflow-x: auto;
        margin-top: 12px;
      }

      .pe-table {
        width: 100%;
        min-width: 620px;
        border-collapse: collapse;
        font-size: .8rem;
      }

      .pe-table th,
      .pe-table td {
        padding: 10px;
        text-align: left;
        border-bottom: 1px solid var(--border-color, rgba(128,128,128,.2));
      }

      .pe-table th {
        font-weight: 800;
        background: var(--surface-secondary, rgba(128,128,128,.1));
      }

      .pe-valid {
        color: #059669;
        font-weight: 700;
      }

      .pe-invalid {
        color: #dc2626;
        font-weight: 700;
      }

      .pe-duplicate {
        color: #d97706;
        font-weight: 700;
      }

      .pe-message {
        margin-top: 14px;
        padding: 12px;
        border-radius: 10px;
        font-size: .85rem;
        overflow-wrap: anywhere;
      }

      .pe-message.success {
        color: #047857;
        background: rgba(16,185,129,.12);
      }

      .pe-message.error {
        color: #b91c1c;
        background: rgba(239,68,68,.1);
      }

      .pe-message.info {
        background: var(--surface-secondary, rgba(128,128,128,.1));
      }

      #pe-progress {
        margin-top: 12px;
        font-size: .85rem;
        opacity: .75;
      }

      .pe-result-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 10px;
        margin-top: 14px;
      }

      .pe-result-grid > div {
        display: grid;
        gap: 4px;
        padding: 14px 8px;
        text-align: center;
        border-radius: 10px;
        background: var(--surface-secondary, rgba(128,128,128,.1));
      }

      .pe-result-grid strong {
        font-size: 1.5rem;
      }

      .pe-result-grid span {
        font-size: .75rem;
        opacity: .7;
      }

      #pe-results {
        margin-top: 24px;
      }

      @media(max-width:600px) {
        .pe-card {
          padding: 15px;
        }

        .pe-actions {
          display: grid;
          grid-template-columns: 1fr;
        }

        .pe-result-grid strong {
          font-size: 1.25rem;
        }
      }
    `;

    if (!$("#presensi-import-export-style")) {
      document.head.appendChild(style);
    }

    historySection.parentNode.insertBefore(
      panel,
      historySection
    );

    state.initialized = true;

    syncAgendas();
    bindEvents();
  }

  /* =========================================================
     6. PEMBACAAN DATA EXCEL
     ========================================================= */

  function normalizeHeader(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_");
  }

  function getCell(row, aliases) {
    for (const alias of aliases) {
      if (
        Object.prototype.hasOwnProperty.call(row, alias)
      ) {
        return row[alias];
      }
    }

    return "";
  }

  function normalizeStatus(value) {
    const status = String(value || "")
      .trim()
      .toLowerCase();

    const aliases = {
      hadir: "hadir",
      present: "hadir",
      izin: "izin",
      ijin: "izin",
      sakit: "sakit",
      sick: "sakit",
      alpa: "alpa",
      alfa: "alpa",
      absent: "alpa"
    };

    return aliases[status] || "";
  }

  /*
   * Membentuk timestamp dengan offset WIB (+07:00).
   * Tanggal Excel tidak dianggap sebagai UTC.
   */

  function makeJakartaISO(
    year,
    month,
    day,
    hour = 0,
    minute = 0,
    second = 0
  ) {
    const values = [
      year,
      month,
      day,
      hour,
      minute,
      second
    ].map(Number);

    const [
      y, m, d, h, min, sec
    ] = values;

    if (
      !Number.isInteger(y) ||
      !Number.isInteger(m) ||
      !Number.isInteger(d) ||
      !Number.isInteger(h) ||
      !Number.isInteger(min) ||
      !Number.isInteger(sec)
    ) {
      return "";
    }

    if (
      m < 1 || m > 12 ||
      d < 1 || d > 31 ||
      h < 0 || h > 23 ||
      min < 0 || min > 59 ||
      sec < 0 || sec > 59
    ) {
      return "";
    }

    const check = new Date(
      Date.UTC(y, m - 1, d, h, min, sec)
    );

    if (
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== m - 1 ||
      check.getUTCDate() !== d
    ) {
      return "";
    }

    const pad = number =>
      String(number).padStart(2, "0");

    return (
      `${String(y).padStart(4, "0")}-` +
      `${pad(m)}-${pad(d)}T` +
      `${pad(h)}:${pad(min)}:${pad(sec)}+07:00`
    );
  }

  function parseExcelDate(value) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      return "";
    }

    // Tanggal Excel berbentuk serial number.
    if (typeof value === "number" && window.XLSX) {
      const parsed = window.XLSX.SSF.parse_date_code(value);

      if (!parsed) return "";

      return makeJakartaISO(
        parsed.y,
        parsed.m,
        parsed.d,
        parsed.H || 0,
        parsed.M || 0,
        Math.floor(parsed.S || 0)
      );
    }

    // Tanggal yang sudah menjadi objek Date.
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) {
        return "";
      }

      return makeJakartaISO(
        value.getFullYear(),
        value.getMonth() + 1,
        value.getDate(),
        value.getHours(),
        value.getMinutes(),
        value.getSeconds()
      );
    }

    const text = String(value).trim();

    if (!text) return "";

    // Format DD/MM/YYYY atau DD-MM-YYYY.
    const localMatch = text.match(
      /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
    );

    if (localMatch) {
      const [
        ,
        day,
        month,
        year,
        hour = "0",
        minute = "0",
        second = "0"
      ] = localMatch;

      return makeJakartaISO(
        year,
        month,
        day,
        hour,
        minute,
        second
      );
    }

    // Format YYYY-MM-DD atau YYYY-MM-DD HH:mm.
    const isoLocalMatch = text.match(
      /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
    );

    if (isoLocalMatch) {
      const [
        ,
        year,
        month,
        day,
        hour = "0",
        minute = "0",
        second = "0"
      ] = isoLocalMatch;

      return makeJakartaISO(
        year,
        month,
        day,
        hour,
        minute,
        second
      );
    }

    // ISO dengan zona waktu eksplisit.
    const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(text);

    if (hasTimezone) {
      const date = new Date(text);

      return Number.isNaN(date.getTime())
        ? ""
        : date.toISOString();
    }

    return "";
  }

  function parseRows(sheet) {
    const rawRows = window.XLSX.utils.sheet_to_json(
      sheet,
      {
        defval: "",
        raw: true
      }
    );

    if (!rawRows.length) {
      throw new Error(
        "File Excel tidak memiliki data."
      );
    }

    if (rawRows.length > CONFIG.maxRows) {
      throw new Error(
        "Maksimal " + CONFIG.maxRows +
        " baris dalam satu import."
      );
    }

    const seen = new Set();

    return rawRows.map((source, index) => {
      const row = {};

      Object.keys(source).forEach(key => {
        row[normalizeHeader(key)] = source[key];
      });

      const memberNumber = String(
        getCell(row, [
          "nomor_anggota",
          "member_number",
          "no_anggota"
        ]) || ""
      ).trim();

      const fullName = String(
        getCell(row, [
          "nama_anggota",
          "full_name",
          "nama"
        ]) || ""
      ).trim();

      const status = normalizeStatus(
        getCell(row, [
          "status",
          "attendance_status"
        ])
      );

      const rawTime = getCell(row, [
        "waktu",
        "attended_at",
        "tanggal_kehadiran",
        "tanggal_waktu"
      ]);

      const reason = String(
        getCell(row, [
          "alasan",
          "reason",
          "keterangan"
        ]) || ""
      ).trim();

      const attendedAt =
        status === "hadir"
          ? parseExcelDate(rawTime)
          : "";

      const errors = [];

      if (!memberNumber) {
        errors.push("Nomor anggota kosong");
      }

      if (!status) {
        errors.push("Status tidak valid");
      }

      if (
        status === "hadir" &&
        !attendedAt
      ) {
        errors.push(
          "Waktu HADIR wajib diisi atau format tanggal tidak valid"
        );
      }

      if (
        ["izin", "sakit"].includes(status) &&
        !reason
      ) {
        errors.push("Alasan wajib diisi");
      }

      const duplicateKey = memberNumber.toLowerCase();

      if (
        memberNumber &&
        seen.has(duplicateKey)
      ) {
        errors.push(
          "Nomor anggota duplikat dalam file"
        );
      }

      if (memberNumber) {
        seen.add(duplicateKey);
      }

      return {
        rowNumber: index + 2,
        member_number: memberNumber,
        full_name: fullName,
        status,
        attended_at: attendedAt,
        reason,
        errors
      };
    });
  }

  /* =========================================================
     7. PRATINJAU
     ========================================================= */

  function renderPreview() {
    const preview = $("#pe-preview");
    const body = $("#pe-preview-body");
    const summary = $("#pe-preview-summary");
    const count = $("#pe-row-count");
    const importButton = $("#pe-import-button");

    if (!preview || !body) return;

    preview.hidden = false;
    body.innerHTML = "";

    let valid = 0;
    let invalid = 0;

    state.rows.forEach(row => {
      const isValid = row.errors.length === 0;

      if (isValid) {
        valid++;
      } else {
        invalid++;
      }

      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td>${row.rowNumber}</td>

        <td>
          ${escapeHTML(row.member_number)}
        </td>

        <td>
          ${escapeHTML(row.full_name)}
        </td>

        <td>
          ${escapeHTML(row.status.toUpperCase())}
        </td>

        <td>
          ${escapeHTML(
            row.attended_at
              ? formatJakartaDate(row.attended_at)
              : "-"
          )}
        </td>

        <td class="${isValid ? "pe-valid" : "pe-invalid"}">
          ${
            isValid
              ? "Valid"
              : escapeHTML(row.errors.join(", "))
          }
        </td>
      `;

      body.appendChild(tr);
    });

    if (count) {
      count.textContent =
        state.rows.length + " baris";
    }

    if (summary) {
      summary.textContent =
        "Valid: " + valid +
        " | Perlu diperbaiki: " + invalid;
    }

    if (importButton) {
      importButton.disabled =
        invalid > 0 || valid === 0;
    }
  }

  /* =========================================================
     8. MEMBACA FILE
     ========================================================= */

  async function handleFile(file) {
    hideMessage();

    state.rows = [];
    state.results = [];

    const preview = $("#pe-preview");
    const results = $("#pe-results");
    const fileName = $("#pe-file-name");

    if (preview) preview.hidden = true;
    if (results) results.hidden = true;

    if (fileName) {
      fileName.hidden = true;
      fileName.textContent = "";
    }

    if (!file) return;

    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      showMessage(
        "Format file harus .xlsx atau .xls.",
        "error"
      );
      return;
    }

    try {
      await loadXLSX();

      const buffer = await file.arrayBuffer();

      const workbook = window.XLSX.read(
        buffer,
        {
          type: "array",
          cellDates: false
        }
      );

      const firstSheetName = workbook.SheetNames[0];

      const sheet = workbook.Sheets[firstSheetName];

      if (!sheet) {
        throw new Error(
          "Worksheet Excel tidak ditemukan."
        );
      }

      state.rows = parseRows(sheet);

      if (fileName) {
        fileName.hidden = false;
        fileName.textContent =
          "File dipilih: " + file.name;
      }

      renderPreview();

      showMessage(
        "File berhasil dibaca. Periksa pratinjau sebelum melakukan import.",
        "success"
      );

    } catch (error) {
      state.rows = [];

      if (preview) {
        preview.hidden = true;
      }

      showMessage(
        error.message || "File Excel gagal dibaca.",
        "error"
      );
    }
  }

  /* =========================================================
     9. TEMPLATE EXCEL
     ========================================================= */

  function downloadWorkbook(workbook, filename) {
    window.XLSX.writeFile(workbook, filename);
  }

  async function downloadTemplate() {
    await loadXLSX();

    const rows = [
      [
        "nomor_anggota",
        "nama_anggota",
        "status",
        "waktu",
        "alasan"
      ],
      [
        "ANG-TRB-000001",
        "Contoh Nama Anggota",
        "hadir",
        "2026-12-06 08:15",
        ""
      ],
      [
        "ANG-TRB-000002",
        "Contoh Nama Anggota",
        "izin",
        "",
        "Ada keperluan keluarga"
      ],
      [
        "ANG-TRB-000003",
        "Contoh Nama Anggota",
        "sakit",
        "",
        "Sedang sakit"
      ],
      [
        "ANG-TRB-000004",
        "Contoh Nama Anggota",
        "alpa",
        "",
        ""
      ]
    ];

    const sheet = window.XLSX.utils.aoa_to_sheet(rows);

    sheet["!cols"] = [
      { wch: 22 },
      { wch: 28 },
      { wch: 14 },
      { wch: 22 },
      { wch: 35 }
    ];

    const workbook = window.XLSX.utils.book_new();

    window.XLSX.utils.book_append_sheet(
      workbook,
      sheet,
      "Data Presensi"
    );

    const guide = window.XLSX.utils.aoa_to_sheet([
      ["PETUNJUK IMPORT PRESENSI TARBIYAH"],
      [""],
      ["1. Jangan mengubah nama kolom pada sheet Data Presensi."],
      ["2. Nomor anggota wajib sesuai dengan database TARBIYAH."],
      ["3. Gunakan format nomor anggota ANG-TRB-000001."],
      ["4. Nama anggota digunakan untuk pemeriksaan tambahan oleh backend."],
      ["5. Status hanya: hadir, izin, sakit, atau alpa."],
      ["6. Waktu wajib diisi untuk status hadir."],
      ["7. Format waktu: YYYY-MM-DD HH:mm atau DD/MM/YYYY HH:mm."],
      ["8. Waktu pada file diperlakukan sebagai waktu WIB."],
      ["9. Waktu izin, sakit, dan alpa diabaikan."],
      ["10. Alasan wajib diisi untuk izin dan sakit."],
      ["11. Alpa boleh tanpa alasan."],
      ["12. Satu anggota hanya boleh tercatat sekali pada satu agenda."],
      ["13. Pilih agenda pada halaman Presensi sebelum import."],
      ["14. Ganti seluruh data contoh dengan data sebenarnya."],
      ["15. Data presensi yang sudah tercatat tidak boleh ditimpa."]
    ]);

    guide["!cols"] = [{ wch: 105 }];

    window.XLSX.utils.book_append_sheet(
      workbook,
      guide,
      "Petunjuk"
    );

    downloadWorkbook(
      workbook,
      "Template_Import_Presensi_TARBIYAH.xlsx"
    );
  }

  /* =========================================================
     10. PROSES IMPORT
     ========================================================= */

  async function importRows() {
    if (state.busy) return;

    const agendaId = selectedAgendaId();

    if (!agendaId) {
      showMessage(
        "Silakan pilih agenda terlebih dahulu.",
        "error"
      );
      return;
    }

    if (!state.rows.length) {
      showMessage(
        "Belum ada data Excel yang dibaca.",
        "error"
      );
      return;
    }

    if (state.rows.some(row => row.errors.length)) {
      showMessage(
        "Perbaiki semua baris yang tidak valid sebelum import.",
        "error"
      );
      return;
    }

    const confirmed = window.confirm(
      "Import " + state.rows.length +
      " baris ke agenda yang dipilih?\n\n" +
      "Data yang sudah tercatat tidak boleh ditimpa."
    );

    if (!confirmed) return;

    try {
      setBusy(true);
      hideMessage();

      // Validasi ulang role sebelum menjalankan Import.
      await requireImportAccess();

      const supabase = getSupabase();

      const payloadRows = state.rows.map(row => ({
        member_number: row.member_number,
        full_name: row.full_name,
        status: row.status,
        attended_at: row.attended_at,
        reason: row.reason
      }));

      const {
        data,
        error
      } = await supabase.functions.invoke(
        CONFIG.functionName,
        {
          body: {
            agenda_id: agendaId,
            rows: payloadRows
          }
        }
      );

      if (error) {
        throw new Error(
          error.message || "Permintaan import gagal."
        );
      }

      if (!data || data.success !== true) {
        throw new Error(
          data?.message ||
          "Backend menolak proses import."
        );
      }

      state.results = Array.isArray(data.results)
        ? data.results
        : [];

      renderResults(data);

      showMessage(
        data.message || "Pemrosesan import selesai.",
        "success"
      );

      // Memperbarui dashboard dan riwayat presensi.
      window.dispatchEvent(
        new CustomEvent("tarbiyah:attendance-updated")
      );

    } catch (error) {
      console.error(
        "[TARBIYAH PRESENSI] Import:",
        error
      );

      showMessage(
        error.message || "Import gagal diproses.",
        "error"
      );

    } finally {
      setBusy(false);
    }
  }

  /* =========================================================
     11. HASIL IMPORT
     ========================================================= */

  function renderResults(data) {
    const results = $("#pe-results");

    if (results) {
      results.hidden = false;
    }

    $("#pe-success-count").textContent =
      data.success_count ?? 0;

    $("#pe-duplicate-count").textContent =
      data.duplicate_count ?? 0;

    $("#pe-failed-count").textContent =
      data.failed_count ?? 0;

    const body = $("#pe-results-body");

    if (!body) return;

    body.innerHTML = "";

    state.results.forEach(result => {
      const tr = document.createElement("tr");

      const isDuplicate =
        result.code === "duplicate_attendance";

      const resultLabel = isDuplicate
        ? "Duplikat"
        : result.success
          ? "Berhasil"
          : "Gagal";

      const resultClass = isDuplicate
        ? "pe-duplicate"
        : result.success
          ? "pe-valid"
          : "pe-invalid";

      tr.innerHTML = `
        <td>${escapeHTML(result.row ?? "-")}</td>

        <td>
          ${escapeHTML(result.member_number || "-")}
        </td>

        <td>
          ${escapeHTML((result.status || "").toUpperCase())}
        </td>

        <td class="${resultClass}">
          ${resultLabel}
        </td>

        <td>
          ${escapeHTML(result.message || "")}
        </td>
      `;

      body.appendChild(tr);
    });
  }

  /* =========================================================
     12. UNDUH LAPORAN HASIL IMPORT
     ========================================================= */

  async function downloadImportReport() {
    await loadXLSX();

    if (!state.results.length) {
      showMessage(
        "Belum ada laporan import.",
        "error"
      );
      return;
    }

    const rows = [
      [
        "baris_excel",
        "nomor_anggota",
        "status",
        "hasil",
        "kode",
        "keterangan"
      ]
    ];

    state.results.forEach(item => {
      rows.push([
        item.row ?? "",
        item.member_number ?? "",
        item.status ?? "",
        item.success ? "Berhasil" : "Tidak berhasil",
        item.code ?? "",
        item.message ?? ""
      ]);
    });

    const sheet = window.XLSX.utils.aoa_to_sheet(rows);

    sheet["!cols"] = [
      { wch: 12 },
      { wch: 22 },
      { wch: 14 },
      { wch: 18 },
      { wch: 28 },
      { wch: 45 }
    ];

    const workbook = window.XLSX.utils.book_new();

    window.XLSX.utils.book_append_sheet(
      workbook,
      sheet,
      "Hasil Import"
    );

    downloadWorkbook(
      workbook,
      "Laporan_Import_Presensi_TARBIYAH.xlsx"
    );
  }

  /* =========================================================
     13. EVENT
     ========================================================= */

  function bindEvents() {
    const fileInput = $("#pe-file");

    fileInput?.addEventListener("change", event => {
      handleFile(event.target.files?.[0]);
    });

    $("#presensi-import-export")?.addEventListener(
      "click",
      event => {
        const button = event.target.closest(
          "[data-pe-action]"
        );

        if (!button || button.disabled) return;

        const action = button.dataset.peAction;

        if (action === "template") {
          downloadTemplate().catch(error => {
            showMessage(
              error.message || "Template gagal dibuat.",
              "error"
            );
          });
        }

        if (action === "import") {
          importRows();
        }

        if (action === "result-export") {
          downloadImportReport().catch(error => {
            showMessage(
              error.message || "Laporan gagal diunduh.",
              "error"
            );
          });
        }
      }
    );

    $("#presensi-agenda-select")?.addEventListener(
      "change",
      syncAgendas
    );
  }

  /* =========================================================
     14. INITIALIZATION
     ========================================================= */

  async function initialize() {
    if (state.initialized) return;

    try {
      const allowed = await checkImportAccess();

      if (!allowed) {
        console.info(
          "[TARBIYAH PRESENSI] Pengguna tidak memiliki hak Import."
        );
        return;
      }

      renderUI();

    } catch (error) {
      console.error(
        "[TARBIYAH PRESENSI] Initialization failed:",
        error
      );
    }
  }

  /* =========================================================
     15. API PUBLIK
     ========================================================= */

  window.TARBIYAH_PRESENSI_IMPORT_EXPORT = {
    initialize,
    syncAgendas,
    checkImportAccess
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

})();

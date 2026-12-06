
/* =========================================================
   TARBIYAH — PRESENSI IMPORT & EXPORT EXCEL
   Version: 1.0.0
   Akses: Admin dan Super Admin
   Tidak mengubah QR Scanner / Dashboard / API lama
========================================================= */

(function () {
  "use strict";

  const CONFIG = {
    functionName: "member-attendance-excel-import",
    table: "kajian_attendance",
    pageSize: 1000,
    maxRows: 500,
    xlsxUrl:
      "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"
  };

  const state = {
    initialized: false,
    busy: false,
    rows: [],
    results: [],
    xlsxReady: false
  };

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  function getSupabase() {
    if (
      !window.TARBIYAH_BACKEND_READY ||
      !window.tarbiyahSupabase
    ) {
      throw new Error("Koneksi Supabase belum siap.");
    }

    return window.tarbiyahSupabase;
  }

  function getApi() {
    return window.TARBIYAH_PRESENSI_API || null;
  }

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
    if (output) output.hidden = true;
  }

  function setBusy(value) {
    state.busy = value;

    document.querySelectorAll(
      "[data-pe-action]"
    ).forEach(button => {
      button.disabled = value;
    });

    const status = $("#pe-progress");
    if (status) {
      status.hidden = !value;
      status.textContent = value
        ? "Sedang memproses. Mohon tunggu..."
        : "";
    }
  }

  function loadXLSX() {
    if (window.XLSX) {
      state.xlsxReady = true;
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const existing = document.querySelector(
        'script[data-tarbiyah-xlsx]'
      );

      if (existing) {
        existing.addEventListener("load", () => {
          state.xlsxReady = true;
          resolve();
        }, { once: true });

        existing.addEventListener("error", () => {
          reject(new Error("Library Excel gagal dimuat."));
        }, { once: true });

        return;
      }

      const script = document.createElement("script");
      script.src = CONFIG.xlsxUrl;
      script.async = true;
      script.dataset.tarbiyahXlsx = "true";

      script.onload = () => {
        if (!window.XLSX) {
          reject(new Error("Library Excel tidak tersedia."));
          return;
        }

        state.xlsxReady = true;
        resolve();
      };

      script.onerror = () => {
        reject(new Error(
          "Library Excel gagal dimuat. Periksa koneksi internet."
        ));
      };

      document.head.appendChild(script);
    });
  }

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
      Array.from(target.options).some(o => o.value === previous)
    ) {
      target.value = previous;
    } else {
      target.value = source.value || "";
    }
  }

  function selectedAgendaId() {
    return getAgendaSelect()?.value || "";
  }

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

    if (!historySection || !historySection.parentNode) {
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
            <span class="pe-eyebrow">ADMINISTRASI PRESENSI</span>
            <h2>Import & Export Excel</h2>
            <p>
              Kelola data kehadiran anggota melalui file Excel.
            </p>
          </div>
          <span class="pe-icon">📊</span>
        </div>

        <div class="pe-field">
          <label for="pe-agenda">Pilih Agenda</label>
          <select id="pe-agenda">
            <option value="">Memuat daftar agenda...</option>
          </select>
        </div>

        <div class="pe-actions">
          <button type="button" data-pe-action="template"
            class="pe-button pe-secondary">
            <span>📄</span> Template Excel
          </button>

          <button type="button" data-pe-action="export"
            class="pe-button pe-secondary">
            <span>⬇️</span> Export Excel
          </button>
        </div>

        <div class="pe-divider"></div>

        <div class="pe-import-heading">
          <div>
            <h3>Import Data Presensi</h3>
            <p>
              Pilih file Excel (.xlsx, .xls) sesuai template.
            </p>
          </div>
        </div>

        <label class="pe-upload" for="pe-file">
          <span class="pe-upload-icon">📁</span>
          <strong>Pilih File Excel</strong>
          <small>Format .xlsx atau .xls, maksimal 500 baris data</small>
          <input
            id="pe-file"
            type="file"
            accept=".xlsx,.xls"
          />
        </label>

        <div id="pe-file-name" class="pe-file-name" hidden></div>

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
        <div id="pe-message" class="pe-message" hidden></div>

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

  function normalizeHeader(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_");
  }

  function getCell(row, aliases) {
    for (const alias of aliases) {
      if (Object.prototype.hasOwnProperty.call(row, alias)) {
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

  function parseExcelDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value.toISOString();
    }

    if (typeof value === "number" && window.XLSX) {
      const parsed = window.XLSX.SSF.parse_date_code(value);

      if (!parsed) return "";

      const date = new Date(
        parsed.y,
        parsed.m - 1,
        parsed.d,
        parsed.H || 0,
        parsed.M || 0,
        parsed.S || 0
      );

      return Number.isNaN(date.getTime())
        ? ""
        : date.toISOString();
    }

    const text = String(value || "").trim();
    if (!text) return "";

    // Format tanggal lokal: DD/MM/YYYY HH:mm
    const match = text.match(
      /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/
    );

    if (match) {
      const [, day, month, year, hour = "0", minute = "0"] = match;

      const date = new Date(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute)
      );

      if (
        date.getFullYear() !== Number(year) ||
        date.getMonth() !== Number(month) - 1 ||
        date.getDate() !== Number(day)
      ) {
        return "";
      }

      return date.toISOString();
    }

    const date = new Date(text);

    return Number.isNaN(date.getTime())
      ? ""
      : date.toISOString();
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
      throw new Error("File Excel tidak memiliki data.");
    }

    if (rawRows.length > CONFIG.maxRows) {
      throw new Error(
        "Maksimal " + CONFIG.maxRows + " baris dalam satu import."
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
        getCell(row, ["status", "attendance_status"])
      );

      const rawTime = getCell(row, [
        "waktu",
        "attended_at",
        "tanggal_kehadiran",
        "tanggal_waktu"
      ]);

      const reason = String(
        getCell(row, ["alasan", "reason", "keterangan"]) || ""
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
        errors.push("Waktu HADIR wajib diisi");
      }

      if (
        ["izin", "sakit"].includes(status) &&
        !reason
      ) {
        errors.push("Alasan wajib diisi");
      }

      const duplicateKey = memberNumber.toLowerCase();

      if (memberNumber && seen.has(duplicateKey)) {
        errors.push("Nomor anggota duplikat dalam file");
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

      if (isValid) valid++;
      else invalid++;

      const tr = document.createElement("tr");

      tr.innerHTML = `
        <td>${row.rowNumber}</td>
        <td>${escapeHTML(row.member_number)}</td>
        <td>${escapeHTML(row.full_name)}</td>
        <td>${escapeHTML(row.status.toUpperCase())}</td>
        <td>${escapeHTML(
          row.attended_at
            ? new Date(row.attended_at).toLocaleString("id-ID")
            : "-"
        )}</td>
        <td class="${isValid ? "pe-valid" : "pe-invalid"}">
          ${isValid ? "Valid" : escapeHTML(row.errors.join(", "))}
        </td>
      `;

      body.appendChild(tr);
    });

    count.textContent =
      state.rows.length + " baris";

    summary.textContent =
      "Valid: " + valid +
      " | Perlu diperbaiki: " + invalid;

    importButton.disabled = invalid > 0 || valid === 0;
  }

  async function handleFile(file) {
    hideMessage();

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
          cellDates: true
        }
      );

      const sheet = workbook.Sheets[workbook.SheetNames[0]];

      if (!sheet) {
        throw new Error("Worksheet Excel tidak ditemukan.");
      }

      state.rows = parseRows(sheet);

      $("#pe-file-name").hidden = false;
      $("#pe-file-name").textContent =
        "File dipilih: " + file.name;

      $("#pe-results").hidden = true;

      renderPreview();

      showMessage(
        "File berhasil dibaca. Periksa pratinjau sebelum melakukan import.",
        "success"
      );
    } catch (error) {
      state.rows = [];
      $("#pe-preview").hidden = true;

      showMessage(
        error.message || "File Excel gagal dibaca.",
        "error"
      );
    }
  }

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
        "TRB-0001",
        "Contoh Nama Anggota",
        "hadir",
        "2026-12-06 08:15",
        ""
      ],
      [
        "TRB-0002",
        "Contoh Nama Anggota",
        "izin",
        "",
        "Ada keperluan keluarga"
      ],
      [
        "TRB-0003",
        "Contoh Nama Anggota",
        "sakit",
        "",
        "Sedang sakit"
      ],
      [
        "TRB-0004",
        "Contoh Nama Anggota",
        "alpa",
        "",
        ""
      ]
    ];

    const sheet = window.XLSX.utils.aoa_to_sheet(rows);

    sheet["!cols"] = [
      { wch: 20 },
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
      ["3. Nama anggota digunakan untuk pemeriksaan tambahan."],
      ["4. Status hanya: hadir, izin, sakit, atau alpa."],
      ["5. Waktu wajib diisi untuk status hadir."],
      ["6. Waktu izin, sakit, dan alpa diabaikan."],
      ["7. Alasan wajib diisi untuk izin dan sakit."],
      ["8. Alpa boleh tanpa alasan."],
      ["9. Satu anggota hanya boleh tercatat sekali pada satu agenda."],
      ["10. Pilih agenda pada halaman Presensi sebelum import."],
      ["11. Contoh data di sheet pertama harus diganti dengan data sebenarnya."]
    ]);

    guide["!cols"] = [{ wch: 95 }];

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

  async function importRows() {
    if (state.busy) return;

    const agendaId = selectedAgendaId();

    if (!agendaId) {
      showMessage("Silakan pilih agenda terlebih dahulu.", "error");
      return;
    }

    if (!state.rows.length) {
      showMessage("Belum ada data Excel yang dibaca.", "error");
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
      "Data yang sudah tercatat tidak akan ditimpa."
    );

    if (!confirmed) return;

    try {
      setBusy(true);
      hideMessage();

      const api = getApi();

      if (!api || !(await api.isAttendanceAdmin())) {
        throw new Error(
          "Akses ditolak. Hanya Admin dan Super Admin yang dapat melakukan import."
        );
      }

      const supabase = getSupabase();

      const payloadRows = state.rows.map(row => ({
        member_number: row.member_number,
        full_name: row.full_name,
        status: row.status,
        attended_at: row.attended_at,
        reason: row.reason
      }));

      const { data, error } = await supabase.functions.invoke(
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
          data?.message || "Backend menolak proses import."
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

      // Perbarui dashboard dan riwayat yang sudah ada.
      window.dispatchEvent(
        new CustomEvent("tarbiyah:attendance-updated")
      );

    } catch (error) {
      showMessage(
        error.message || "Import gagal diproses.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  }

  function renderResults(data) {
    $("#pe-results").hidden = false;

    $("#pe-success-count").textContent =
      data.success_count ?? 0;

    $("#pe-duplicate-count").textContent =
      data.duplicate_count ?? 0;

    $("#pe-failed-count").textContent =
      data.failed_count ?? 0;

    const body = $("#pe-results-body");
    body.innerHTML = "";

    state.results.forEach(result => {
      const tr = document.createElement("tr");

      const resultLabel =
        result.code === "duplicate_attendance"
          ? "Duplikat"
          : result.success
            ? "Berhasil"
            : "Gagal";

      const resultClass =
        result.code === "duplicate_attendance"
          ? "pe-duplicate"
          : result.success
            ? "pe-valid"
            : "pe-invalid";

      tr.innerHTML = `
        <td>${escapeHTML(result.row)}</td>
        <td>${escapeHTML(result.member_number || "-")}</td>
        <td>${escapeHTML((result.status || "").toUpperCase())}</td>
        <td class="${resultClass}">${resultLabel}</td>
        <td>${escapeHTML(result.message || "")}</td>
      `;

      body.appendChild(tr);
    });
  }

  async function downloadImportReport() {
    await loadXLSX();

    if (!state.results.length) {
      showMessage("Belum ada laporan import.", "error");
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

  async function downloadExport() {
    if (state.busy) return;

    const agendaId = selectedAgendaId();

    if (!agendaId) {
      showMessage("Silakan pilih agenda terlebih dahulu.", "error");
      return;
    }

    try {
      setBusy(true);
      hideMessage();

      await loadXLSX();

      const api = getApi();

      if (!api || !(await api.isAttendanceAdmin())) {
        throw new Error(
          "Hanya Admin dan Super Admin yang dapat melakukan export."
        );
      }

      const supabase = getSupabase();

      // Ambil seluruh data presensi agenda secara bertahap.
      let attendance = [];
      let from = 0;

      while (true) {
        const { data, error } = await supabase
          .from(CONFIG.table)
          .select(`
            id,
            agenda_id,
            member_id,
            attended_at,
            created_at,
            attendance_method,
            manual_reason,
            attendance_status
          `)
          .eq("agenda_id", agendaId)
          .order("attended_at", { ascending: true })
          .range(from, from + CONFIG.pageSize - 1);

        if (error) throw error;

        attendance = attendance.concat(data || []);

        if (!data || data.length < CONFIG.pageSize) break;

        from += CONFIG.pageSize;
      }

      const memberIds = [
        ...new Set(attendance.map(item => item.member_id))
      ];

      const members = [];

      for (let i = 0; i < memberIds.length; i += 100) {
        const batch = memberIds.slice(i, i + 100);

        if (!batch.length) continue;

        const { data, error } = await supabase
          .from("members")
          .select("id,user_id,member_number")
          .in("id", batch);

        if (error) throw error;

        members.push(...(data || []));
      }

      const userIds = [
        ...new Set(members.map(item => item.user_id))
      ];

      const profiles = [];

      for (let i = 0; i < userIds.length; i += 100) {
        const batch = userIds.slice(i, i + 100);

        if (!batch.length) continue;

        const { data, error } = await supabase
          .from("profiles")
          .select("id,full_name,phone")
          .in("id", batch);

        if (error) throw error;

        profiles.push(...(data || []));
      }

      const memberMap = new Map(
        members.map(item => [item.id, item])
      );

      const profileMap = new Map(
        profiles.map(item => [item.id, item])
      );

      const rows = attendance.map((item, index) => {
        const member = memberMap.get(item.member_id) || {};
        const profile = profileMap.get(member.user_id) || {};

        return {
          no: index + 1,
          nomor_anggota: member.member_number || "",
          nama_anggota: profile.full_name || "",
          telepon: profile.phone || "",
          status: item.attendance_status || "hadir",
          waktu: item.attended_at
            ? new Date(item.attended_at).toLocaleString("id-ID")
            : "",
          metode: item.attendance_method || "",
          alasan: item.manual_reason || "",
          attendance_id: item.id
        };
      });

      const sheet = window.XLSX.utils.json_to_sheet(rows);

      sheet["!cols"] = [
        { wch: 7 },
        { wch: 18 },
        { wch: 28 },
        { wch: 18 },
        { wch: 12 },
        { wch: 23 },
        { wch: 14 },
        { wch: 35 },
        { wch: 38 }
      ];

      const workbook = window.XLSX.utils.book_new();

      window.XLSX.utils.book_append_sheet(
        workbook,
        sheet,
        "Riwayat Presensi"
      );

      downloadWorkbook(
        workbook,
        "Export_Presensi_TARBIYAH_" +
          new Date().toISOString().slice(0, 10) +
          ".xlsx"
      );

      showMessage(
        "Export berhasil. " + rows.length +
        " catatan presensi telah disiapkan.",
        "success"
      );

    } catch (error) {
      showMessage(
        error.message || "Export gagal diproses.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  }

  function bindEvents() {
    const fileInput = $("#pe-file");

    fileInput?.addEventListener("change", event => {
      handleFile(event.target.files?.[0]);
    });

    $("#presensi-import-export")?.addEventListener(
      "click",
      event => {
        const button = event.target.closest("[data-pe-action]");
        if (!button || button.disabled) return;

        const action = button.dataset.peAction;

        if (action === "template") {
          downloadTemplate().catch(error =>
            showMessage(error.message, "error")
          );
        }

        if (action === "export") {
          downloadExport();
        }

        if (action === "import") {
          importRows();
        }

        if (action === "result-export") {
          downloadImportReport().catch(error =>
            showMessage(error.message, "error")
          );
        }
      }
    );

    $("#presensi-agenda-select")?.addEventListener(
      "change",
      syncAgendas
    );
  }

  async function initialize() {
    if (state.initialized) return;

    try {
      const api = getApi();

      if (!api) {
        console.warn(
          "[TARBIYAH PRESENSI] API belum tersedia."
        );
        return;
      }

      const allowed = await api.isAttendanceAdmin();

      if (!allowed) {
        return;
      }

      renderUI();
    } catch (error) {
      console.error(
        "[TARBIYAH PRESENSI] Import/Export initialization failed:",
        error
      );
    }
  }

  window.TARBIYAH_PRESENSI_IMPORT_EXPORT = {
    initialize,
    syncAgendas
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize);
  } else {
    initialize();
  }

})();

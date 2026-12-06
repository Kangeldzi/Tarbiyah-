/**
 * TARBIYAH — Unduh Laporan Presensi, role-based
 * Super Admin/Admin: seluruh data; Mentor: anggota binaan;
 * Anggota: data sendiri. Data hanya dibaca melalui Edge Function.
 */
(() => {
  "use strict";
  if (window.__TARBIYAH_PRESENSI_DOWNLOAD_V100__) return;
  window.__TARBIYAH_PRESENSI_DOWNLOAD_V100__ = true;

  const EDGE = "member-attendance-export";
  const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
  const $ = (s, r = document) => r.querySelector(s);
  const state = { role: null, agendas: [], busy: false, xlsxPromise: null };

  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
  const roleName = role => ({ super_admin: "Super Admin", admin: "Admin", mentor: "Mentor", member: "Anggota" })[role] || role;
  const statusName = status => ({ hadir: "HADIR", izin: "IZIN", sakit: "SAKIT", alpa: "ALPA" })[String(status || "").toLowerCase()] || String(status || "-").toUpperCase();
  const dateText = value => {
    if (!value) return "-";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "-" : new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta", day: "2-digit", month: "long", year: "numeric"
    }).format(d);
  };
  const dateTimeText = value => {
    if (!value) return "-";
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "-" : new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta", day: "2-digit", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit", hour12: false
    }).format(d) + " WIB";
  };
  function supabase() {
    if (!window.tarbiyahSupabase?.functions?.invoke) throw new Error("Koneksi Supabase belum siap.");
    return window.tarbiyahSupabase;
  }
  function api() {
    const value = window.TARBIYAH_PRESENSI_API;
    if (!value?.getCurrentRoles || !value?.getAgendas) throw new Error("API Presensi belum tersedia.");
    return value;
  }
  function resolveRole(roles) {
    const list = (roles || []).map(x => String(x).toLowerCase());
    if (list.includes("super_admin")) return "super_admin";
    if (list.includes("admin")) return "admin";
    if (list.includes("mentor")) return "mentor";
    if (list.includes("member") || list.includes("anggota")) return "member";
    return null;
  }
  function styles() {
    if ($("#tarbiyah-presensi-download-style")) return;
    const s = document.createElement("style");
    s.id = "tarbiyah-presensi-download-style";
    s.textContent = `
      .pd-panel{margin:18px 0;padding:18px;border:1px solid var(--border-color);border-radius:17px;background:var(--bg-secondary);color:var(--text-primary)}
      .pd-head{display:flex;gap:12px;align-items:flex-start;margin-bottom:14px}.pd-icon{width:44px;height:44px;flex:0 0 44px;display:grid;place-items:center;border-radius:13px;background:rgba(16,185,129,.12);color:#10b981;font-size:23px}
      .pd-head h3{margin:0 0 5px;font-size:17px}.pd-head p,.pd-note{margin:0;color:var(--text-secondary);font-size:12px;line-height:1.65}.pd-role{display:inline-block;margin-top:7px;padding:4px 9px;border-radius:20px;background:rgba(16,185,129,.12);color:var(--color-primary);font-size:10px;font-weight:700}
      .pd-field{display:grid;gap:7px;margin:14px 0}.pd-field label{font-size:12px;font-weight:700}.pd-field select{width:100%;min-height:46px;padding:11px 13px;border:1px solid var(--border-color);border-radius:11px;background:var(--bg-primary);color:var(--text-primary);font:inherit}
      .pd-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}.pd-btn{min-height:46px;padding:11px 13px;border:1px solid transparent;border-radius:11px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}.pd-btn:disabled{opacity:.45;cursor:not-allowed}.pd-primary{background:#059669;color:#fff}.pd-secondary{border-color:var(--border-color);background:var(--bg-primary);color:var(--text-primary)}
      .pd-message{margin-top:12px;padding:11px 13px;border-radius:10px;background:var(--bg-primary);color:var(--text-secondary);font-size:12px;line-height:1.6}.pd-message.error{color:#ef4444;border:1px solid rgba(239,68,68,.25)}.pd-message.success{color:#10b981;border:1px solid rgba(16,185,129,.25)}
      @media(max-width:420px){.pd-panel{padding:14px}.pd-actions{grid-template-columns:1fr}}@media print{.pd-panel{display:none!important}}
    `;
    document.head.appendChild(s);
  }
  function insertPanel() {
    const body = $("tbody[data-attendance-history]");
    const section = body?.closest("section.attendance-panel");
    if (!section || $("#tarbiyah-presensi-download")) return;
    const panel = document.createElement("section");
    panel.id = "tarbiyah-presensi-download";
    panel.className = "pd-panel";
    panel.innerHTML = `
      <div class="pd-head"><div class="pd-icon" aria-hidden="true">⇩</div><div>
        <h3>Unduh Laporan Presensi</h3><p>Unduh atau cetak data kehadiran sesuai hak akses akun Anda.</p><span class="pd-role" data-pd-role></span>
      </div></div>
      <div class="pd-field"><label for="pd-agenda">Pilih agenda kajian</label><select id="pd-agenda" required><option value="">Memuat agenda...</option></select></div>
      <p class="pd-note" data-pd-scope></p>
      <div class="pd-actions"><button type="button" class="pd-btn pd-primary" data-pd-export disabled>⇩ Unduh Excel</button><button type="button" class="pd-btn pd-secondary" data-pd-print disabled>⎙ Cetak / PDF</button></div>
      <div class="pd-message" data-pd-message role="status" aria-live="polite">Pilih agenda untuk mengaktifkan tombol unduh dan cetak.</div>`;
    section.parentNode.insertBefore(panel, section);
    $("[data-pd-role]", panel).textContent = roleName(state.role);
    $("[data-pd-scope]", panel).textContent = ({
      super_admin: "Cakupan: seluruh data presensi TARBIYAH.",
      admin: "Cakupan: data presensi sesuai kewenangan Admin.",
      mentor: "Cakupan: hanya anggota binaan yang ditugaskan kepada Anda.",
      member: "Cakupan: hanya riwayat presensi akun Anda sendiri."
    })[state.role];
    $("#pd-agenda", panel).addEventListener("change", buttons);
    $("[data-pd-export]", panel).addEventListener("click", exportExcel);
    $("[data-pd-print]", panel).addEventListener("click", printReport);
  }
  function message(text, type = "") {
    const el = $("[data-pd-message]");
    if (!el) return;
    el.className = "pd-message" + (type ? " " + type : "");
    el.textContent = text;
  }
  function buttons() {
    const selected = $("#pd-agenda")?.value;
    const disabled = !selected || state.busy;
    if ($("[data-pd-export]")) $("[data-pd-export]").disabled = disabled;
    if ($("[data-pd-print]")) $("[data-pd-print]").disabled = disabled;
  }
  function busy(value) {
    state.busy = value;
    buttons();
    if ($("[data-pd-export]")) $("[data-pd-export]").textContent = value ? "Memproses..." : "⇩ Unduh Excel";
    if ($("[data-pd-print]")) $("[data-pd-print]").textContent = value ? "Memproses..." : "⎙ Cetak / PDF";
  }
  async function loadAgendas() {
    state.agendas = await api().getAgendas({ includeCompleted: true });
    const select = $("#pd-agenda");
    if (!select) return;
    select.innerHTML = [
      `<option value="">-- Pilih agenda --</option>`,
      `<option value="all">Semua agenda dalam cakupan akses saya</option>`,
      ...state.agendas.map(a => `<option value="${esc(a.id)}">${esc(a.title)} — ${esc(dateText(a.starts_at))}</option>`)
    ].join("");
    buttons();
  }
  async function fetchRecords() {
    const value = $("#pd-agenda")?.value;
    if (!value) throw new Error("Silakan pilih agenda terlebih dahulu.");
    const agendaId = value === "all" ? null : value;
    const { data, error } = await supabase().functions.invoke(EDGE, { body: { agenda_id: agendaId } });
    if (error) throw new Error(error.message || "Gagal mengambil laporan presensi.");
    const result = data?.data && !data.success ? data.data : data;
    if (!result?.success) throw new Error(result?.message || "Respons laporan tidak valid.");
    const map = new Map(state.agendas.map(a => [a.id, a]));
    let rows = Array.isArray(result.records) ? result.records : [];
    if (agendaId) rows = rows.filter(r => r.agenda_id === agendaId);
    return rows.map(r => ({ ...r, agenda_title: r.agenda_title || map.get(r.agenda_id)?.title || "Agenda tidak tersedia" }));
  }
  function rowsForSheet(records) {
    return records.map((r, i) => ({
      "No": i + 1,
      "Nomor Anggota": r.member_number || "-",
      "Nama Anggota": r.full_name || "-",
      "Agenda": r.agenda_title || "-",
      "Tanggal Agenda": dateText(r.agenda_starts_at),
      "Waktu Presensi (WIB)": dateTimeText(r.attended_at),
      "Status": statusName(r.attendance_status),
      "Metode": String(r.attendance_method || "-").toUpperCase(),
      "Keterangan": r.manual_reason || "-"
    }));
  }
  function loadXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = XLSX_URL; script.async = true;
      script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error("Pustaka Excel gagal dimuat."));
      script.onerror = () => reject(new Error("Pustaka Excel gagal dimuat. Periksa koneksi internet."));
      document.head.appendChild(script);
    });
    return state.xlsxPromise;
  }
  async function exportExcel() {
    if (state.busy) return;
    busy(true); message("Mengambil data sesuai hak akses akun...");
    try {
      const records = await fetchRecords();
      if (!records.length) { message("Belum ada data presensi untuk pilihan ini.", "error"); return; }
      const XLSX = await loadXLSX();
      const sheet = XLSX.utils.json_to_sheet(rowsForSheet(records));
      sheet["!cols"] = [{wch:6},{wch:18},{wch:28},{wch:32},{wch:20},{wch:26},{wch:14},{wch:14},{wch:34}];
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "Presensi");
      const name = ($( "#pd-agenda")?.selectedOptions?.[0]?.textContent || "Presensi").trim().replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60);
      XLSX.writeFile(book, `TARBIYAH-Presensi-${name}.xlsx`);
      message(`Berhasil menyiapkan ${records.length} baris data presensi.`, "success");
    } catch (e) { console.error("[PRESENSI DOWNLOAD]", e); message(e.message || "Gagal mengunduh laporan.", "error"); }
    finally { busy(false); }
  }
  function printHTML(records) {
    const rows = rowsForSheet(records).map(r => `<tr><td>${r["No"]}</td><td>${esc(r["Nomor Anggota"])}</td><td>${esc(r["Nama Anggota"])}</td><td>${esc(r["Agenda"])}</td><td>${esc(r["Waktu Presensi (WIB)"])}</td><td>${esc(r["Status"])}</td><td>${esc(r["Metode"])}</td><td>${esc(r["Keterangan"])}</td></tr>`).join("");
    const title = $("#pd-agenda")?.selectedOptions?.[0]?.textContent?.trim() || "Laporan Presensi";
    return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Laporan Presensi TARBIYAH</title><style>body{font-family:Arial,sans-serif;color:#17221d;margin:24px}h1{font-size:20px;margin:0 0 6px}p{font-size:12px;color:#53635b;margin:4px 0 16px}table{width:100%;border-collapse:collapse;font-size:10px}th,td{border:1px solid #aab7af;padding:7px;text-align:left;vertical-align:top}th{background:#e8f2ed}.sign{display:flex;justify-content:space-between;margin-top:48px;font-size:11px}@media print{body{margin:10mm}@page{size:landscape;margin:10mm}}</style></head><body><h1>LAPORAN PRESENSI TARBIYAH</h1><p>${esc(title)} · Dicetak ${esc(dateTimeText(new Date().toISOString()))}</p><p>Total data: ${records.length} · Zona waktu: Asia/Jakarta (WIB)</p><table><thead><tr><th>No</th><th>Nomor Anggota</th><th>Nama Anggota</th><th>Agenda</th><th>Waktu Presensi</th><th>Status</th><th>Metode</th><th>Keterangan</th></tr></thead><tbody>${rows}</tbody></table><div class="sign"><div>Mengetahui,<br><br><br>(____________________)</div><div>Petugas Presensi,<br><br><br>(____________________)</div></div></body></html>`;
  }
  async function printReport() {
    if (state.busy) return;
    const win = window.open("", "_blank");
    if (!win) { message("Pop-up diblokir. Izinkan pop-up untuk halaman TARBIYAH.", "error"); return; }
    busy(true); message("Menyiapkan dokumen cetak...");
    try {
      const records = await fetchRecords();
      if (!records.length) { win.close(); message("Belum ada data presensi untuk pilihan ini.", "error"); return; }
      win.document.open(); win.document.write(printHTML(records)); win.document.close();
      win.focus();
      window.setTimeout(() => { try { win.print(); } catch (printError) { console.warn("[PRESENSI PRINT]", printError); } }, 350);
      message(`Dokumen cetak berisi ${records.length} baris. Pilih Simpan sebagai PDF pada dialog cetak.`, "success");
    } catch (e) { win.close(); console.error("[PRESENSI DOWNLOAD]", e); message(e.message || "Gagal menyiapkan dokumen.", "error"); }
    finally { busy(false); }
  }
  async function init() {
    try {
      state.role = resolveRole(await api().getCurrentRoles());
      if (!state.role) return;
      styles(); insertPanel();
      if (!$("#tarbiyah-presensi-download")) return;
      await loadAgendas();
    } catch (e) {
      console.error("[PRESENSI DOWNLOAD]", e);
      if ($("#tarbiyah-presensi-download")) message(e.message || "Panel unduh gagal dimuat.", "error");
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  window.TARBIYAH_PRESENSI_DOWNLOAD = Object.freeze({ version: "1.0.0", refresh: init });
})();

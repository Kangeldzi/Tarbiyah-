
/**
 * ============================================================
 * TARBIYAH — PEMBELAJARAN
 * File: js/pembelajaran.js
 * Fungsi:
 * - Mengambil program pembelajaran dari Supabase
 * - Mengambil materi terbaru dari Supabase
 * - Mengirim data ke LearningPage yang sudah ada
 * - Mempertahankan desain dan filter halaman
 * ============================================================
 */

(function (window, document) {
  "use strict";

  const TABLE_PROGRAMS = "learning_programs";
  const TABLE_MATERIALS = "learning_materials";
  const WAIT_LIMIT = 15000;

  let supabase = null;

  function log(...args) {
    console.info("[TARBIYAH PEMBELAJARAN]", ...args);
  }

  function showError(message) {
    console.error("[TARBIYAH PEMBELAJARAN]", message);

    const target =
      document.querySelector("[data-learning-status]") ||
      document.querySelector("[data-learning-programs]");

    if (target) {
      target.textContent = message;
    }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function waitForClient() {
    const started = Date.now();

    while (Date.now() - started < WAIT_LIMIT) {
      const client = window.tarbiyahSupabase;

      if (
        client &&
        client.auth &&
        typeof client.from === "function"
      ) {
        supabase = client;
        return client;
      }

      await wait(250);
    }

    throw new Error(
      "Supabase belum tersedia. Periksa konfigurasi backend TARBIYAH."
    );
  }

  async function waitForLearningPage() {
    const started = Date.now();

    while (Date.now() - started < WAIT_LIMIT) {
      if (
        window.LearningPage &&
        typeof window.LearningPage.setPrograms === "function" &&
        typeof window.LearningPage.setMaterials === "function"
      ) {
        return window.LearningPage;
      }

      await wait(100);
    }

    throw new Error(
      "LearningPage belum tersedia. Periksa script pembelajaran.html."
    );
  }

  async function loadPrograms() {
    const { data, error } = await supabase
      .from(TABLE_PROGRAMS)
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false });

    if (error) throw error;

    return data || [];
  }

  async function loadMaterials() {
    const { data, error } = await supabase
      .from(TABLE_MATERIALS)
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(8);

    if (error) throw error;

    return data || [];
  }

  async function refresh() {
    const page = await waitForLearningPage();

    const [programs, materials] = await Promise.all([
      loadPrograms(),
      loadMaterials()
    ]);

    page.setPrograms(programs);
    page.setMaterials(materials);

    log("Data berhasil dimuat.", {
      jumlahProgram: programs.length,
      jumlahMateri: materials.length
    });

    return {
      programs,
      materials
    };
  }

  async function init() {
    try {
      log("Memulai koneksi database...");

      await waitForClient();
      await refresh();

      log("Integrasi pembelajaran berhasil dijalankan.");
    } catch (error) {
      showError(
        error?.message ||
        "Gagal memuat data pembelajaran dari database."
      );
    }
  }

  window.TARBIYAH_LEARNING = {
    refresh,
    loadPrograms,
    loadMaterials
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, {
      once: true
    });
  } else {
    init();
  }

})(window, document);

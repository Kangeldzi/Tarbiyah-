
/**
 * ============================================================
 * TARBIYAH — OPERATION SETTINGS HELPER
 * File    : js/tarbiyah-operation-settings.js
 * Version : 1.0.0
 *
 * Fungsi:
 * - Membaca jam operasional dari Supabase app_settings.
 * - Menggunakan zona waktu Asia/Jakarta.
 * - Mendukung jam operasional lintas tengah malam.
 * - Memeriksa apakah waktu berada dalam jam operasional.
 * - Memeriksa agenda tanpa melarang agenda di luar jam.
 * - Menyediakan API untuk modul agenda lain.
 *
 * Tidak mengubah agenda-kajian.js v3.1.
 * ============================================================
 */

(function (window) {
  "use strict";

  if (window.TARBIYAH_OPERATION_SETTINGS) {
    console.info("[TARBIYAH OPERATION] Helper sudah tersedia.");
    return;
  }

  const VERSION = "1.0.0";
  const TIMEZONE = "Asia/Jakarta";
  const SETTING_KEY = "general";

  const DEFAULT_SETTINGS = {
    enabled: true,
    start_time: "07:00",
    end_time: "17:00",
    timezone: TIMEZONE
  };

  let settings = { ...DEFAULT_SETTINGS };
  let initialized = false;
  let loadingPromise = null;
  let lastError = null;

  function getSupabase() {
    return (
      window.tarbiyahSupabase ||
      window.TARBIYAH_SUPABASE ||
      window.supabaseClient ||
      null
    );
  }

  function normalizeTime(value, fallback) {
    const time = String(value || "").trim();

    return /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      ? time
      : fallback;
  }

  function normalizeSettings(value) {
    const source = value && typeof value === "object"
      ? value
      : {};

    return {
      enabled: source.enabled !== false,
      start_time: normalizeTime(
        source.start_time,
        DEFAULT_SETTINGS.start_time
      ),
      end_time: normalizeTime(
        source.end_time,
        DEFAULT_SETTINGS.end_time
      ),
      timezone: TIMEZONE
    };
  }

  function getJakartaParts(date) {
    const value = date instanceof Date ? date : new Date(date);

    if (Number.isNaN(value.getTime())) {
      throw new Error("Tanggal atau waktu tidak valid.");
    }

    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: TIMEZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    }).formatToParts(value);

    const result = {};

    parts.forEach((part) => {
      if (part.type !== "literal") {
        result[part.type] = part.value;
      }
    });

    return {
      year: Number(result.year),
      month: Number(result.month),
      day: Number(result.day),
      hour: Number(result.hour),
      minute: Number(result.minute)
    };
  }

  function getMinuteOfDay(date) {
    const parts = getJakartaParts(date);
    return parts.hour * 60 + parts.minute;
  }

  function toMinutes(time) {
    const [hour, minute] = time.split(":").map(Number);
    return hour * 60 + minute;
  }

  function isWithinOperatingHours(date = new Date()) {
    if (!settings.enabled) return true;

    const now = getMinuteOfDay(date);
    const start = toMinutes(settings.start_time);
    const end = toMinutes(settings.end_time);

    // Jam mulai dan selesai sama berarti operasional 24 jam.
    if (start === end) return true;

    // Operasional normal, misalnya 07:00–17:00.
    if (start < end) {
      return now >= start && now < end;
    }

    // Operasional melewati tengah malam, misalnya 19:00–06:00.
    return now >= start || now < end;
  }

  function checkAgenda(startValue, endValue) {
    const start = new Date(startValue);
    const end = new Date(endValue);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime())
    ) {
      throw new Error("Waktu mulai atau selesai agenda tidak valid.");
    }

    if (end <= start) {
      throw new Error("Waktu selesai harus setelah waktu mulai.");
    }

    const startInside = isWithinOperatingHours(start);
    const endInside = isWithinOperatingHours(end);

    return {
      valid: true,
      allowed: true,
      outsideOperatingHours: !(startInside && endInside),
      startInsideOperatingHours: startInside,
      endInsideOperatingHours: endInside,
      message: !(startInside && endInside)
        ? "Agenda berada di luar jam operasional reguler. Agenda khusus tetap diperbolehkan."
        : "Agenda berada dalam jam operasional."
    };
  }

  async function load(options = {}) {
    if (loadingPromise && !options.force) {
      return loadingPromise;
    }

    loadingPromise = (async () => {
      const client = getSupabase();

      if (!client) {
        throw new Error("Supabase client TARBIYAH belum tersedia.");
      }

      const { data, error } = await client
        .from("app_settings")
        .select("setting_value")
        .eq("setting_key", SETTING_KEY)
        .maybeSingle();

      if (error) throw error;

      const operation = data?.setting_value?.operation;

      settings = normalizeSettings(operation);
      initialized = true;
      lastError = null;

      console.info(
        "[TARBIYAH OPERATION] Pengaturan berhasil dimuat.",
        settings
      );

      return getSettings();
    })();

    try {
      return await loadingPromise;
    } catch (error) {
      lastError = error;
      console.error(
        "[TARBIYAH OPERATION] Gagal memuat pengaturan:",
        error
      );
      throw error;
    } finally {
      loadingPromise = null;
    }
  }

  function getSettings() {
    return {
      ...settings,
      initialized,
      version: VERSION
    };
  }

  function getStatus(date = new Date()) {
    return {
      enabled: settings.enabled,
      isOpen: isWithinOperatingHours(date),
      start_time: settings.start_time,
      end_time: settings.end_time,
      timezone: TIMEZONE,
      initialized
    };
  }

  async function refresh() {
    return load({ force: true });
  }

  window.TARBIYAH_OPERATION_SETTINGS = Object.freeze({
    version: VERSION,
    timezone: TIMEZONE,

    load,
    refresh,
    getSettings,
    getStatus,
    isWithinOperatingHours,
    checkAgenda,

    getLastError() {
      return lastError;
    }
  });

  // Muat pengaturan ketika helper dipasang.
  load().catch(() => {
    console.warn(
      "[TARBIYAH OPERATION] Menggunakan nilai default sementara."
    );
  });

})(window);

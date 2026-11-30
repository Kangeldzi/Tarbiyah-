
/**
 * TARBIYAH — ADMINISTRASI PENGATURAN
 * Versi 1.0.0
 * Backend: Supabase / public.app_settings
 * Zona waktu: Asia/Jakarta
 */
(function (window, document) {
  "use strict";

  if (window.TARBIYAH_ADMIN_SETTINGS) return;

  const TABLE = "app_settings";
  const KEY = "general";
  const DEFAULTS = {
    identity: {
      name: "TARBIYAH",
      description:
        "Pembelajaran Muslim dan komunitas untuk belajar, bertumbuh, dan berukhuwah.",
      logo_url: "./assets/icons/icon-192.png"
    },
    operation: {
      timezone: "Asia/Jakarta",
      enabled: true,
      start_time: "07:00",
      end_time: "17:00"
    },
    notifications: {
      enabled: true,
      agenda: true,
      announcement: true,
      activity: true
    }
  };

  let client = null;
  let currentUser = null;
  let settings = structuredClone(DEFAULTS);
  let loading = false;

  const $ = (selector, root = document) =>
    root.querySelector(selector);

  function getClient() {
    return (
      window.tarbiyahSupabase ||
      window.TARBIYAH_SUPABASE ||
      window.supabaseClient ||
      null
    );
  }

  function notify(message, type = "info") {
    let box = $("#tarbiyahSettingsNotice");

    if (!box) {
      box = document.createElement("div");
      box.id = "tarbiyahSettingsNotice";
      box.setAttribute("role", "status");
      box.style.cssText =
        "position:fixed;right:16px;bottom:20px;z-index:99999;" +
        "max-width:calc(100% - 32px);padding:13px 18px;" +
        "border-radius:12px;background:#123f35;color:#fff;" +
        "box-shadow:0 8px 25px #0002;font-size:14px;";
      document.body.appendChild(box);
    }

    box.textContent = message;
    box.style.background =
      type === "error" ? "#991b1b" : "#123f35";

    box.hidden = false;

    clearTimeout(box._timer);
    box._timer = setTimeout(() => {
      box.hidden = true;
    }, 4500);
  }

  function mergeSettings(value) {
    const result = structuredClone(DEFAULTS);

    if (!value || typeof value !== "object") return result;

    for (const section of Object.keys(result)) {
      if (
        value[section] &&
        typeof value[section] === "object"
      ) {
        result[section] = {
          ...result[section],
          ...value[section]
        };
      }
    }

    return result;
  }

  async function getUser() {
    if (window.TARBIYAH_SESSION?.user) {
      return window.TARBIYAH_SESSION.user;
    }

    const { data, error } = await client.auth.getSession();

    if (error) throw error;

    return data?.session?.user || null;
  }

  async function loadSettings() {
    const { data, error } = await client
      .from(TABLE)
      .select("setting_value, updated_at, updated_by")
      .eq("setting_key", KEY)
      .maybeSingle();

    if (error) throw error;

    settings = mergeSettings(data?.setting_value);

    return data;
  }

  async function saveSettings(nextSettings) {
    if (loading) return;

    loading = true;

    try {
      const payload = mergeSettings(nextSettings);

      const { error } = await client
        .from(TABLE)
        .upsert(
          {
            setting_key: KEY,
            setting_value: payload,
            updated_at: new Date().toISOString(),
            updated_by: currentUser.id
          },
          { onConflict: "setting_key" }
        );

      if (error) throw error;

      settings = payload;
      notify("Pengaturan berhasil disimpan ke Supabase.", "success");

      document.dispatchEvent(
        new CustomEvent("tarbiyah:settings-updated", {
          detail: { settings: structuredClone(settings) }
        })
      );

      return true;
    } catch (error) {
      console.error("[TARBIYAH SETTINGS]", error);

      const message = String(error?.message || "").toLowerCase();

      if (
        message.includes("row-level security") ||
        message.includes("permission denied") ||
        message.includes("violates row-level")
      ) {
        notify(
          "Tidak memiliki izin menyimpan. Fitur ini hanya untuk Super Admin.",
          "error"
        );
      } else {
        notify(
          "Gagal menyimpan pengaturan: " +
            (error?.message || "Kesalahan tidak diketahui"),
          "error"
        );
      }

      return false;
    } finally {
      loading = false;
    }
  }

  function createPanels() {
    if ($("#tarbiyahOperationSettings")) return;

    const identityForm = $("#identityForm");
    const anchor =
      identityForm?.closest("section") ||
      identityForm?.parentElement ||
      $("main") ||
      document.body;

    const host = document.createElement("div");
    host.id = "tarbiyahAdditionalSettings";
    host.style.cssText =
      "display:grid;gap:18px;margin-top:22px;";

    host.innerHTML = `
      <section id="tarbiyahOperationSettings"
        class="settings-card"
        style="padding:22px;border-radius:16px;
        background:var(--card-bg,#fff);
        border:1px solid var(--border-color,#ddd);">

        <h2 style="margin-top:0">🕒 Jam Operasional</h2>
        <p style="opacity:.75">
          Atur jam operasional awal TARBIYAH.
          Agenda khusus di luar jam ini tetap dapat dibuat
          melalui pengaturan agenda tersendiri.
        </p>

        <label style="display:flex;gap:10px;align-items:center;margin:16px 0">
          <input type="checkbox" id="opEnabled">
          Aktifkan pengaturan jam operasional
        </label>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px">
          <label>
            <span>Jam mulai</span>
            <input id="opStart" type="time" value="07:00"
              style="display:block;width:100%;margin-top:7px;padding:11px;border-radius:9px">
          </label>

          <label>
            <span>Jam selesai</span>
            <input id="opEnd" type="time" value="17:00"
              style="display:block;width:100%;margin-top:7px;padding:11px;border-radius:9px">
          </label>
        </div>

        <p style="font-size:12px;opacity:.7">
          Zona waktu: Asia/Jakarta (WIB).
          Waktu selesai yang lebih awal dari waktu mulai
          dapat digunakan untuk rentang operasional lintas tengah malam.
        </p>

        <button type="button" id="saveOperation"
          style="padding:11px 18px;border:0;border-radius:9px;
          background:#087f5b;color:white;cursor:pointer">
          Simpan Jam Operasional
        </button>
      </section>

      <section id="tarbiyahNotificationSettings"
        class="settings-card"
        style="padding:22px;border-radius:16px;
        background:var(--card-bg,#fff);
        border:1px solid var(--border-color,#ddd);">

        <h2 style="margin-top:0">🔔 Preferensi Notifikasi</h2>
        <p style="opacity:.75">
          Simpan preferensi kategori notifikasi aplikasi.
          Pengiriman notifikasi tetap memerlukan integrasi
          kanal notifikasi terkait.
        </p>

        <div style="display:grid;gap:15px;margin:18px 0">
          <label><input type="checkbox" id="notifEnabled"> Aktifkan notifikasi</label>
          <label><input type="checkbox" id="notifAgenda"> Agenda dan kajian</label>
          <label><input type="checkbox" id="notifAnnouncement"> Pengumuman</label>
          <label><input type="checkbox" id="notifActivity"> Aktivitas</label>
        </div>

        <button type="button" id="saveNotifications"
          style="padding:11px 18px;border:0;border-radius:9px;
          background:#087f5b;color:white;cursor:pointer">
          Simpan Preferensi Notifikasi
        </button>
      </section>

      <section
        style="padding:16px;border-radius:12px;
        background:var(--card-bg,#fff);
        border:1px solid var(--border-color,#ddd)">
        <small style="opacity:.7">
          Pengaturan disimpan pada Supabase.
          Perubahan hak akses dan penyimpanan tetap dilindungi RLS.
        </small>
        <p id="settingsLastUpdated" style="font-size:12px;opacity:.7"></p>
      </section>
    `;

    anchor.insertAdjacentElement("afterend", host);

    $("#saveOperation").addEventListener("click", async () => {
      const start = $("#opStart").value;
      const end = $("#opEnd").value;

      if ($("#opEnabled").checked && (!start || !end)) {
        notify("Jam mulai dan jam selesai harus diisi.", "error");
        return;
      }

      const next = mergeSettings(settings);

      next.operation = {
        ...next.operation,
        enabled: $("#opEnabled").checked,
        timezone: "Asia/Jakarta",
        start_time: start,
        end_time: end
      };

      await saveSettings(next);
    });

    $("#saveNotifications").addEventListener("click", async () => {
      const next = mergeSettings(settings);

      next.notifications = {
        enabled: $("#notifEnabled").checked,
        agenda: $("#notifAgenda").checked,
        announcement: $("#notifAnnouncement").checked,
        activity: $("#notifActivity").checked
      };

      await saveSettings(next);
    });
  }

  function renderSettings(data) {
    const operation = settings.operation;
    const notifications = settings.notifications;
    const identity = settings.identity;

    $("#opEnabled").checked = !!operation.enabled;
    $("#opStart").value = operation.start_time || "07:00";
    $("#opEnd").value = operation.end_time || "17:00";

    $("#notifEnabled").checked = !!notifications.enabled;
    $("#notifAgenda").checked = !!notifications.agenda;
    $("#notifAnnouncement").checked = !!notifications.announcement;
    $("#notifActivity").checked = !!notifications.activity;

    const name = $("#appName");
    const description = $("#appDescription");

    if (name) name.value = identity.name || "TARBIYAH";
    if (description) {
      description.value = identity.description || "";
    }

    const previewName = $("#previewAppName");
    if (previewName) {
      previewName.textContent = identity.name || "TARBIYAH";
    }

    const preview = $("#logoPreview");
    if (preview && identity.logo_url) {
      preview.src = identity.logo_url;
    }

    const updated = $("#settingsLastUpdated");
    if (updated) {
      updated.textContent = data?.updated_at
        ? "Terakhir diperbarui: " +
          new Date(data.updated_at).toLocaleString("id-ID", {
            timeZone: "Asia/Jakarta"
          }) + " WIB"
        : "Pengaturan awal";
    }
  }

  function interceptIdentityForm() {
    const form = $("#identityForm");
    if (!form || form.dataset.supabaseSettingsBound) return;

    form.dataset.supabaseSettingsBound = "true";

    form.addEventListener(
      "submit",
      async event => {
        event.preventDefault();
        event.stopImmediatePropagation();

        const name = $("#appName")?.value.trim();
        const description = $("#appDescription")?.value.trim();

        if (!name) {
          notify("Nama aplikasi harus diisi.", "error");
          return;
        }

        const next = mergeSettings(settings);

        next.identity = {
          ...next.identity,
          name,
          description: description || ""
        };

        const saved = await saveSettings(next);

        if (saved) {
          const preview = $("#previewAppName");
          if (preview) preview.textContent = name;
        }
      },
      true
    );

    const reset = $("#resetIdentity");

    if (reset) {
      reset.addEventListener("click", async event => {
        event.preventDefault();

        const next = mergeSettings(settings);
        next.identity = structuredClone(DEFAULTS.identity);

        const saved = await saveSettings(next);

        if (saved) renderSettings(null);
      }, true);
    }
  }

  async function init() {
    try {
      client = getClient();

      if (!client) {
        throw new Error("Supabase client belum tersedia.");
      }

      currentUser = await getUser();

      if (!currentUser) {
        throw new Error("Sesi pengguna tidak ditemukan.");
      }

      createPanels();
      interceptIdentityForm();

      const data = await loadSettings();
      renderSettings(data);

      window.TARBIYAH_ADMIN_SETTINGS = {
        version: "1.0.0",
        getSettings: () => structuredClone(settings),
        refresh: async () => {
          const result = await loadSettings();
          renderSettings(result);
          return structuredClone(settings);
        },
        save: saveSettings
      };

      console.info("[TARBIYAH SETTINGS] Supabase terhubung.");
    } catch (error) {
      console.error("[TARBIYAH SETTINGS INIT]", error);
      notify(
        "Pengaturan belum dapat dimuat: " +
          (error?.message || "Periksa koneksi Supabase."),
        "error"
      );
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})(window, document);

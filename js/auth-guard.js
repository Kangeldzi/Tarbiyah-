
/* =========================================================
   TARBIYAH — AUTH GUARD
   File   : js/auth-guard.js
   Versi  : 2.1.0

   Fungsi:
   1. Memeriksa sesi autentikasi Supabase.
   2. Melindungi halaman internal.
   3. Memeriksa status akun melalui Edge Function.
   4. Memblokir akun berstatus inactive.
   5. Menolak akses jika pemeriksaan status gagal.
   6. Pemeriksaan status akun berkala setiap 60 detik.
   7. Pemeriksaan ulang ketika tab/aplikasi aktif.
   8. Menangani perubahan status autentikasi.
   9. Mempertahankan API dan event global TARBIYAH.
   ========================================================= */

(() => {
  "use strict";

  if (window.__TARBIYAH_AUTH_GUARD_INITIALIZED__) return;
  window.__TARBIYAH_AUTH_GUARD_INITIALIZED__ = true;

  // ---------------------------------------------------------
  // 1. KONFIGURASI
  // ---------------------------------------------------------

  const CONFIG = window.TARBIYAH_CONFIG || {};

  const LOGIN_PAGE =
    CONFIG.LOGIN_PAGE || "./login-register.html";

  const SESSION_EVENT = "tarbiyah:session-ready";

  const STATUS_FUNCTION = "check-account-status";

  // Pemeriksaan berkala setiap 60 detik.
  const RECHECK_INTERVAL_MS = 60 * 1000;

  // Mencegah pemeriksaan berulang terlalu rapat
  // ketika focus dan visibilitychange terjadi bersamaan.
  const RECHECK_COOLDOWN_MS = 5000;

  let authSubscription = null;
  let initializationPromise = null;

  let periodicCheckTimer = null;
  let periodicCheckPromise = null;

  let redirecting = false;
  let sessionEventDispatched = false;
  let signOutInProgress = false;

  let verificationSequence = 0;
  let lastPeriodicCheckAt = 0;

  let lastAccountStatus = "unknown";

  // ---------------------------------------------------------
  // 2. STATUS SESI GLOBAL
  // ---------------------------------------------------------

  window.TARBIYAH_SESSION = {
    ready: false,
    user: null,
    session: null,
    accountStatus: "unknown"
  };

  window.TARBIYAH_AUTH_READY = false;

  // ---------------------------------------------------------
  // 3. CLASS STATUS PEMERIKSAAN AUTENTIKASI
  // ---------------------------------------------------------

  function setPendingState(isPending) {
    const html = document.documentElement;
    const body = document.body;

    if (isPending) {
      html?.classList.add("auth-check-pending");

      body?.classList.add(
        "auth-check-pending",
        "auth-pending"
      );

      return;
    }

    html?.classList.remove("auth-check-pending");

    body?.classList.remove(
      "auth-check-pending",
      "auth-pending"
    );
  }

  setPendingState(true);

  // ---------------------------------------------------------
  // 4. NORMALISASI HASIL SESSION
  // ---------------------------------------------------------

  function normalizeSessionResult(result) {
    if (!result) return null;

    if (
      Object.prototype.hasOwnProperty.call(result, "data")
    ) {
      if (result.error) {
        throw result.error;
      }

      return result.data?.session || null;
    }

    return result.session || result;
  }

  // ---------------------------------------------------------
  // 5. HELPER HALAMAN LOGIN
  // ---------------------------------------------------------

  function isLoginPage() {
    const currentPage =
      window.location.pathname.split("/").pop();

    const loginPageName =
      LOGIN_PAGE
        .split("?")[0]
        .split("#")[0]
        .split("/")
        .pop();

    return currentPage === loginPageName;
  }

  // ---------------------------------------------------------
  // 6. REDIRECT KE HALAMAN LOGIN
  // ---------------------------------------------------------

  function redirectToLogin(reason = "") {
    if (redirecting) return;

    if (isLoginPage()) {
      setPendingState(false);
      return;
    }

    redirecting = true;

    setPendingState(false);

    try {
      const loginUrl = new URL(
        LOGIN_PAGE,
        window.location.href
      );

      if (reason) {
        loginUrl.searchParams.set(
          "account_status",
          reason
        );
      }

      window.location.replace(loginUrl.toString());

    } catch (error) {
      console.error(
        "[TARBIYAH] Gagal mengarahkan ke halaman login:",
        error
      );

      window.location.replace(LOGIN_PAGE);
    }
  }

  // ---------------------------------------------------------
  // 7. EVENT STATUS SESI
  // ---------------------------------------------------------

  function dispatchSessionReady(
    authenticated,
    user = null,
    session = null,
    eventName = "INITIAL_SESSION",
    accountStatus = "unknown"
  ) {
    if (!sessionEventDispatched) {
      sessionEventDispatched = true;

      document.dispatchEvent(
        new CustomEvent(SESSION_EVENT, {
          detail: {
            ready: true,
            authenticated,
            user,
            session,
            event: eventName,
            accountStatus
          }
        })
      );

      return;
    }

    document.dispatchEvent(
      new CustomEvent("tarbiyah:auth-state-changed", {
        detail: {
          authenticated,
          user,
          session,
          event: eventName,
          accountStatus
        }
      })
    );
  }

  // ---------------------------------------------------------
  // 8. UPDATE SESSION GLOBAL
  // ---------------------------------------------------------

  function updateSession(
    session,
    eventName = "INITIAL_SESSION",
    accountStatus = "active"
  ) {
    const validSession =
      session && session.user ? session : null;

    lastAccountStatus = validSession
      ? accountStatus
      : "unknown";

    window.TARBIYAH_SESSION = {
      ready: true,
      user: validSession?.user || null,
      session: validSession,
      accountStatus: lastAccountStatus
    };

    window.TARBIYAH_AUTH_READY = true;

    setPendingState(false);

    dispatchSessionReady(
      Boolean(validSession),
      validSession?.user || null,
      validSession,
      eventName,
      lastAccountStatus
    );

    return validSession;
  }

  // ---------------------------------------------------------
  // 9. STATUS SESI TIDAK TERAUTENTIKASI
  // ---------------------------------------------------------

  function handleUnauthenticated(
    eventName = "SIGNED_OUT"
  ) {
    verificationSequence++;

    stopPeriodicAccountChecks();

    if (signOutInProgress) {
      if (
        lastAccountStatus !== "inactive" &&
        lastAccountStatus !== "verification_failed"
      ) {
        lastAccountStatus = "unknown";
      }
    } else {
      lastAccountStatus = "unknown";
    }

    window.TARBIYAH_SESSION = {
      ready: true,
      user: null,
      session: null,
      accountStatus: lastAccountStatus
    };

    window.TARBIYAH_AUTH_READY = true;

    setPendingState(false);

    dispatchSessionReady(
      false,
      null,
      null,
      eventName,
      lastAccountStatus
    );

    if (!signOutInProgress) {
      redirectToLogin();
    }
  }

  // ---------------------------------------------------------
  // 10. AMBIL MODUL AUTENTIKASI
  // ---------------------------------------------------------

  function getAuthModule() {
    if (
      !window.TARBIYAH_AUTH ||
      typeof window.TARBIYAH_AUTH.getSession !== "function"
    ) {
      throw new Error(
        "TARBIYAH_AUTH.getSession() tidak tersedia. " +
        "Periksa urutan pemuatan auth.js."
      );
    }

    return window.TARBIYAH_AUTH;
  }

  // ---------------------------------------------------------
  // 11. PERIKSA SUPABASE CLIENT
  // ---------------------------------------------------------

  function getSupabaseClient() {
    const supabase = window.tarbiyahSupabase;

    if (
      !supabase ||
      !supabase.functions ||
      typeof supabase.functions.invoke !== "function"
    ) {
      throw new Error(
        "Supabase Functions tidak tersedia. " +
        "Periksa pemuatan Supabase Client."
      );
    }

    return supabase;
  }

  // ---------------------------------------------------------
  // 12. PEMERIKSAAN STATUS AKUN KE BACKEND
  // ---------------------------------------------------------

  async function checkAccountStatus() {
    const supabase = getSupabaseClient();

    const { data, error } =
      await supabase.functions.invoke(
        STATUS_FUNCTION,
        {
          body: {}
        }
      );

    if (error) {
      throw new Error(
        "Pemeriksaan status akun gagal: " +
        (error.message || "Kesalahan server.")
      );
    }

    if (!data || data.success !== true) {
      throw new Error(
        data?.message ||
        "Respons pemeriksaan status akun tidak valid."
      );
    }

    if (
      data.authenticated !== true ||
      data.allowed !== true ||
      data.account_status !== "active"
    ) {
      const accountError = new Error(
        data.message ||
        "Akun tidak diizinkan mengakses TARBIYAH."
      );

      accountError.accountStatus =
        data.account_status || "unknown";

      throw accountError;
    }

    return {
      status: "active",
      userId: data.user_id || null,
      message: data.message || "Status akun aktif."
    };
  }

  // ---------------------------------------------------------
  // 13. LOGOUT LOKAL
  // ---------------------------------------------------------

  async function signOutLocal() {
    try {
      const supabase = window.tarbiyahSupabase;

      if (
        supabase?.auth &&
        typeof supabase.auth.signOut === "function"
      ) {
        await supabase.auth.signOut({
          scope: "local"
        });
      }

    } catch (error) {
      console.warn(
        "[TARBIYAH] Pembersihan sesi lokal:",
        error
      );
    }
  }

  // ---------------------------------------------------------
  // 14. HENTIKAN PEMERIKSAAN BERKALA
  // ---------------------------------------------------------

  function stopPeriodicAccountChecks() {
    if (periodicCheckTimer !== null) {
      window.clearInterval(periodicCheckTimer);
      periodicCheckTimer = null;
    }

    lastPeriodicCheckAt = 0;
  }

  // ---------------------------------------------------------
  // 15. BLOKIR AKUN
  // ---------------------------------------------------------

  async function blockAccount(
    reason,
    eventName = "ACCOUNT_STATUS_BLOCKED"
  ) {
    verificationSequence++;

    stopPeriodicAccountChecks();

    const blockedStatus =
      reason === "inactive"
        ? "inactive"
        : "verification_failed";

    lastAccountStatus = blockedStatus;

    signOutInProgress = true;

    window.TARBIYAH_SESSION = {
      ready: true,
      user: null,
      session: null,
      accountStatus: blockedStatus
    };

    window.TARBIYAH_AUTH_READY = true;

    setPendingState(false);

    dispatchSessionReady(
      false,
      null,
      null,
      eventName,
      blockedStatus
    );

    console.warn(
      "[TARBIYAH] Akses akun diblokir:",
      blockedStatus
    );

    await signOutLocal();

    signOutInProgress = false;

    redirectToLogin(blockedStatus);
  }

  // ---------------------------------------------------------
  // 16. VERIFIKASI SESSION AWAL / PERUBAHAN AUTH
  // ---------------------------------------------------------

  async function verifyAndApplySession(
    session,
    eventName = "INITIAL_SESSION"
  ) {
    const validSession =
      session && session.user ? session : null;

    if (!validSession) {
      handleUnauthenticated(eventName);
      return false;
    }

    const currentSequence = ++verificationSequence;

    setPendingState(true);

    stopPeriodicAccountChecks();

    window.TARBIYAH_SESSION = {
      ready: false,
      user: validSession.user,
      session: validSession,
      accountStatus: "checking"
    };

    try {
      const result = await checkAccountStatus();

      if (currentSequence !== verificationSequence) {
        return false;
      }

      if (
        result.userId &&
        result.userId !== validSession.user.id
      ) {
        throw new Error(
          "Identitas akun pada hasil pemeriksaan tidak cocok."
        );
      }

      updateSession(
        validSession,
        eventName,
        "active"
      );

      startPeriodicAccountChecks();

      console.info(
        "[TARBIYAH] Auth Guard v2.1.0 berhasil. " +
        "Akun aktif:",
        validSession.user.email ||
        validSession.user.id
      );

      return true;

    } catch (error) {
      if (currentSequence !== verificationSequence) {
        return false;
      }

      console.error(
        "[TARBIYAH] Verifikasi status akun gagal:",
        error
      );

      const accountStatus =
        error.accountStatus === "inactive"
          ? "inactive"
          : "verification_failed";

      await blockAccount(
        accountStatus,
        accountStatus === "inactive"
          ? "ACCOUNT_INACTIVE"
          : "ACCOUNT_STATUS_CHECK_FAILED"
      );

      return false;
    }
  }

  // ---------------------------------------------------------
  // 17. PEMERIKSAAN STATUS AKUN BERKALA
  // ---------------------------------------------------------

  async function recheckAccountStatus(
    source = "PERIODIC"
  ) {
    // Hindari pemeriksaan ganda.
    if (periodicCheckPromise) {
      return periodicCheckPromise;
    }

    const currentSession =
      window.TARBIYAH_SESSION;

    // Hanya periksa sesi yang sudah lolos verifikasi awal.
    if (
      !currentSession?.ready ||
      !currentSession?.user ||
      currentSession.accountStatus !== "active"
    ) {
      return false;
    }

    if (redirecting || signOutInProgress) {
      return false;
    }

    const now = Date.now();

    if (
      source !== "PERIODIC" &&
      now - lastPeriodicCheckAt < RECHECK_COOLDOWN_MS
    ) {
      return false;
    }

    const checkedUserId =
      currentSession.user.id;

    lastPeriodicCheckAt = now;

    periodicCheckPromise = (async () => {
      try {
        const result = await checkAccountStatus();

        // Pastikan pengguna belum berganti akun
        // ketika permintaan backend berlangsung.
        const latestSession =
          window.TARBIYAH_SESSION;

        if (
          !latestSession?.user ||
          latestSession.user.id !== checkedUserId
        ) {
          return false;
        }

        if (
          result.userId &&
          result.userId !== checkedUserId
        ) {
          throw new Error(
            "Identitas akun hasil pemeriksaan tidak cocok."
          );
        }

        if (
          latestSession.accountStatus !== "active"
        ) {
          return false;
        }

        console.info(
          "[TARBIYAH] Pemeriksaan status berkala berhasil:",
          {
            source,
            userId: checkedUserId,
            accountStatus: "active"
          }
        );

        return true;

      } catch (error) {
        console.error(
          "[TARBIYAH] Pemeriksaan status berkala gagal:",
          error
        );

        const accountStatus =
          error.accountStatus === "inactive"
            ? "inactive"
            : "verification_failed";

        await blockAccount(
          accountStatus,
          accountStatus === "inactive"
            ? "ACCOUNT_INACTIVE"
            : "ACCOUNT_STATUS_RECHECK_FAILED"
        );

        return false;

      } finally {
        periodicCheckPromise = null;
      }
    })();

    return periodicCheckPromise;
  }

  // ---------------------------------------------------------
  // 18. MULAI PEMERIKSAAN BERKALA
  // ---------------------------------------------------------

  function startPeriodicAccountChecks() {
    stopPeriodicAccountChecks();

    if (
      !window.TARBIYAH_SESSION?.ready ||
      !window.TARBIYAH_SESSION?.user ||
      window.TARBIYAH_SESSION.accountStatus !== "active"
    ) {
      return;
    }

    periodicCheckTimer = window.setInterval(() => {
      if (
        document.visibilityState === "hidden"
      ) {
        return;
      }

      void recheckAccountStatus("PERIODIC");

    }, RECHECK_INTERVAL_MS);

    console.info(
      "[TARBIYAH] Pemeriksaan status akun berkala aktif. " +
      "Interval: 60 detik."
    );
  }

  // ---------------------------------------------------------
  // 19. PERIKSA KETIKA TAB KEMBALI AKTIF
  // ---------------------------------------------------------

  function handleVisibilityChange() {
    if (
      document.visibilityState !== "visible"
    ) {
      return;
    }

    void recheckAccountStatus("VISIBILITY_CHANGE");
  }

  function handleWindowFocus() {
    void recheckAccountStatus("WINDOW_FOCUS");
  }

  document.addEventListener(
    "visibilitychange",
    handleVisibilityChange
  );

  window.addEventListener(
    "focus",
    handleWindowFocus
  );

// ---------------------------------------------------------
// 20. LISTENER PERUBAHAN AUTH SUPABASE
// ---------------------------------------------------------

function subscribeToAuthChanges(auth) {
  if (
    authSubscription ||
    typeof auth.onAuthStateChange !== "function"
  ) {
    return;
  }

  authSubscription = auth.onAuthStateChange(
    (event, session) => {

      // SIGNED_OUT tetap diproses secara normal.
      if (event === "SIGNED_OUT") {
        handleUnauthenticated(event);
        return;
      }

      // INITIAL_SESSION kosong tidak boleh langsung
      // dianggap logout sebelum getSession() selesai.
      if (
        event === "INITIAL_SESSION" &&
        (!session || !session.user)
      ) {
        console.info(
          "[TARBIYAH] INITIAL_SESSION kosong diterima. " +
          "Menunggu hasil pemeriksaan getSession()."
        );

        return;
      }

      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED" ||
        event === "INITIAL_SESSION"
      ) {
        void verifyAndApplySession(
          session,
          event
        );
      }
    }
  );
}

  // ---------------------------------------------------------
  // 21. INISIALISASI AUTH GUARD
  // ---------------------------------------------------------

  async function initializeAuthGuard() {
    if (initializationPromise) {
      return initializationPromise;
    }

    initializationPromise = (async () => {
      try {
        const auth = getAuthModule();

        subscribeToAuthChanges(auth);

        const result = await auth.getSession();

        const session =
          normalizeSessionResult(result);

        if (!session?.user) {
          handleUnauthenticated("NO_SESSION");
          return false;
        }

        return await verifyAndApplySession(
          session,
          "INITIAL_SESSION"
        );

      } catch (error) {
        console.error(
          "[TARBIYAH] Auth Guard gagal:",
          error
        );

        if (window.TARBIYAH_SESSION?.user) {
          await blockAccount(
            "verification_failed",
            "AUTH_CHECK_FAILED"
          );
        } else {
          handleUnauthenticated(
            "AUTH_CHECK_FAILED"
          );
        }

        return false;
      }
    })();

    return initializationPromise;
  }

  // ---------------------------------------------------------
  // 22. MULAI SETELAH DOM SIAP
  // ---------------------------------------------------------

  function start() {
    setPendingState(true);

    initializeAuthGuard();
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      start,
      { once: true }
    );
  } else {
    start();
  }

  // ---------------------------------------------------------
  // 23. API GLOBAL UNTUK MODUL LAIN
  // ---------------------------------------------------------

  window.TARBIYAH_AUTH_GUARD = {
    initialize: initializeAuthGuard,

    getSession() {
      return window.TARBIYAH_SESSION;
    },

    isAuthenticated() {
      return Boolean(
        window.TARBIYAH_SESSION?.ready &&
        window.TARBIYAH_SESSION?.user &&
        window.TARBIYAH_SESSION?.accountStatus === "active"
      );
    },

    isAccountActive() {
      return Boolean(
        window.TARBIYAH_SESSION?.ready &&
        window.TARBIYAH_SESSION?.accountStatus === "active"
      );
    },

    getAccountStatus() {
      return window.TARBIYAH_SESSION?.accountStatus ||
        "unknown";
    },

    async checkAccountStatus() {
      if (!window.TARBIYAH_SESSION?.user) {
        return {
          success: false,
          allowed: false,
          account_status: "unknown"
        };
      }

      try {
        const result = await checkAccountStatus();

        return {
          success: true,
          allowed: true,
          account_status: result.status,
          user_id: result.userId
        };

      } catch (error) {
        console.error(
          "[TARBIYAH] Pemeriksaan status manual gagal:",
          error
        );

        return {
          success: false,
          allowed: false,
          account_status:
            error.accountStatus || "verification_failed",
          message: error.message
        };
      }
    },

    async recheckAccountStatus() {
      return await recheckAccountStatus("MANUAL");
    }
  };

  console.info(
    "[TARBIYAH] Auth Guard v2.1.0 dimuat."
  );

})();

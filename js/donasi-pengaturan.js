
/* =========================================================
   TARBIYAH — DONASI & INFAQ
   Modul Pengaturan Rekening dan E-Wallet
   File    : js/donasi-pengaturan.js
   Version : 1.0.0
   ========================================================= */

(function () {
    "use strict";

    // -----------------------------------------------------
    // 1. KONFIGURASI MODUL
    // -----------------------------------------------------

    const CONFIG = {
        TABLE: "donation_payment_methods",

        PAGE_TITLE: "Pengaturan Pembayaran Donasi",

        ALLOWED_ROLES: [
            "admin",
            "super_admin"
        ],

        PROVIDER_TYPES: {
            BANK: "bank",
            E_WALLET: "e_wallet"
        },

        DEFAULT_SORT_ORDER: 0,

        MAX_ACCOUNT_NUMBER_LENGTH: 50,
        MAX_PROVIDER_NAME_LENGTH: 80,
        MAX_ACCOUNT_NAME_LENGTH: 120,
        MAX_DESCRIPTION_LENGTH: 250,

        DEBUG: true
    };


    // -----------------------------------------------------
    // 2. STATUS MODUL
    // -----------------------------------------------------

    const STATUS = {
        INITIALIZING: "initializing",
        READY: "ready",
        LOADING: "loading",
        SAVING: "saving",
        ERROR: "error",
        DENIED: "denied"
    };


    // -----------------------------------------------------
    // 3. STATE MODUL
    // -----------------------------------------------------

    const STATE = {
        status: STATUS.INITIALIZING,

        supabase: null,

        session: null,

        currentUser: null,

        currentRole: null,

        paymentMethods: [],

        filteredMethods: [],

        editingId: null,

        selectedProviderType: "all",

        selectedStatus: "all",

        isLoading: false,

        isSaving: false,

        initialized: false,

        // -------------------------------------------------
        // STATE LOGO BANK / E-WALLET
        // -------------------------------------------------

        selectedLogoFile: null,

        existingLogoPath: null,

        removeExistingLogo: false,

        logoPreviewObjectUrl: null
    };


    // -----------------------------------------------------
    // 4. REFERENSI DOM
    // -----------------------------------------------------

    const DOM = {};


    // -----------------------------------------------------
    // 5. LOGGER MODUL
    // -----------------------------------------------------

    function logInfo(message, data = null) {
        if (!CONFIG.DEBUG) return;

        console.info(
            "[TARBIYAH DONASI]",
            message,
            data ?? ""
        );
    }


    function logError(message, error = null) {
        console.error(
            "[TARBIYAH DONASI ERROR]",
            message,
            error ?? ""
        );
    }


    // -----------------------------------------------------
    // 6. NORMALISASI ROLE
    // -----------------------------------------------------

    function normalizeRole(role) {
        return String(role || "")
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, "_");
    }


    // -----------------------------------------------------
    // 7. HELPER DASAR
    // -----------------------------------------------------

    function getElement(selector) {
        return document.querySelector(selector);
    }


    function getElements(selector) {
        return Array.from(
            document.querySelectorAll(selector)
        );
    }


    function escapeHTML(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }


    function getErrorMessage(error) {
        if (!error) {
            return "Terjadi kesalahan yang tidak diketahui.";
        }

        return (
            error.message ||
            error.details ||
            error.hint ||
            "Terjadi kesalahan saat memproses permintaan."
        );
    }


    // -----------------------------------------------------
    // 7A. HELPER LOGO BANK / E-WALLET
    // -----------------------------------------------------

    const LOGO_CONFIG = {
        BUCKET: "donation-payment-logos",

        MAX_SIZE: 1024 * 1024,

        ALLOWED_TYPES: [
            "image/png",
            "image/jpeg",
            "image/webp"
        ]
    };


    // -----------------------------------------------------
    // 7A.1 STATUS LOGO
    // -----------------------------------------------------

    function setLogoStatus(message = "", type = "info") {
        const element = DOM.paymentMethodLogoStatus;

        if (!element) return;

        element.textContent = String(message || "");

        element.classList.remove(
            "is-error",
            "is-success"
        );

        if (type === "error") {
            element.classList.add("is-error");
        }

        if (type === "success") {
            element.classList.add("is-success");
        }
    }


    // -----------------------------------------------------
    // 7A.2 BERSIHKAN OBJECT URL PREVIEW
    // -----------------------------------------------------

    function revokeLogoPreviewObjectUrl() {
        if (!STATE.logoPreviewObjectUrl) return;

        URL.revokeObjectURL(
            STATE.logoPreviewObjectUrl
        );

        STATE.logoPreviewObjectUrl = null;
    }


    // -----------------------------------------------------
    // 7A.3 TAMPILKAN PREVIEW LOGO
    // -----------------------------------------------------

    function showLogoPreview(imageUrl) {
        if (
            !DOM.paymentMethodLogoPreview ||
            !DOM.paymentMethodLogoImage
        ) {
            return;
        }

        if (!imageUrl) {
            DOM.paymentMethodLogoImage.removeAttribute("src");

            DOM.paymentMethodLogoPreview.hidden = true;

            return;
        }

        DOM.paymentMethodLogoImage.src = imageUrl;

        DOM.paymentMethodLogoPreview.hidden = false;
    }


    // -----------------------------------------------------
    // 7A.4 RESET PILIHAN LOGO BARU
    // -----------------------------------------------------

    function resetSelectedLogo() {
        revokeLogoPreviewObjectUrl();

        STATE.selectedLogoFile = null;

        if (DOM.paymentMethodLogo) {
            DOM.paymentMethodLogo.value = "";
        }
    }
    
    // -----------------------------------------------------
    // 7A.5 VALIDASI FILE LOGO
    // Kompatibel dengan file picker Android
    // -----------------------------------------------------

    function validateLogoFile(file) {
        if (!file) {
            return {
                valid: false,
                message: "Pilih file logo terlebih dahulu."
            };
        }

        if (file.size <= 0) {
            return {
                valid: false,
                message: "File logo kosong atau tidak valid."
            };
        }

        if (file.size > LOGO_CONFIG.MAX_SIZE) {
            return {
                valid: false,
                message: "Ukuran logo maksimal 1 MB."
            };
        }

        const fileName = String(file.name || "")
            .trim()
            .toLowerCase();

        const rawMime = String(file.type || "")
            .trim()
            .toLowerCase();

        const extensionMap = {
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp"
        };

        const extension = Object.keys(extensionMap)
            .find(ext => fileName.endsWith(ext));

        if (!extension) {
            return {
                valid: false,
                message: "Format logo harus PNG, JPEG, atau WebP."
            };
        }

        const expectedMime = extensionMap[extension];

        const acceptedMimes = expectedMime === "image/jpeg"
            ? ["image/jpeg", "image/jpg", "image/pjpeg"]
            : [expectedMime];

        // MIME kosong diperbolehkan jika ekstensi valid.
        if (
            rawMime &&
            !acceptedMimes.includes(rawMime)
        ) {
            return {
                valid: false,
                message: "Format file tidak sesuai dengan ekstensi gambar."
            };
        }

        return {
            valid: true,
            message: "",
            mimeType: expectedMime,
            extension: extension.substring(1)
        };
    }


    // -----------------------------------------------------
    // 7A.6 PROSES PEMILIHAN FILE LOGO
    // Mengambil File dari event.target.files
    // -----------------------------------------------------

    function handleLogoFileSelection(event) {
        const input = event?.target;

        const file = input?.files?.[0] || null;

        if (!file) return false;

        const validation = validateLogoFile(file);

        if (!validation.valid) {
            resetSelectedLogo();

            setLogoStatus(
                validation.message,
                "error"
            );

            return false;
        }

        try {
            resetSelectedLogo();

            STATE.selectedLogoFile = file;

            STATE.removeExistingLogo = false;

            const previewUrl = URL.createObjectURL(file);

            STATE.logoPreviewObjectUrl = previewUrl;

            showLogoPreview(previewUrl);

            setLogoStatus(
                "Logo berhasil dipilih dan siap diunggah setelah formulir disimpan.",
                "success"
            );

            return true;

        } catch (error) {
            resetSelectedLogo();

            setLogoStatus(
                "Gagal menampilkan preview logo.",
                "error"
            );

            logError(
                "Gagal membuat preview logo:",
                error
            );

            return false;
        }
    }


    // -----------------------------------------------------
    // 7A.7 TANDAI LOGO LAMA UNTUK DIHAPUS
    // -----------------------------------------------------

    function markExistingLogoForRemoval() {
        resetSelectedLogo();

        STATE.removeExistingLogo = true;

        STATE.existingLogoPath = null;

        showLogoPreview(null);

        setLogoStatus(
            "Logo lama akan dihapus setelah formulir disimpan.",
            "info"
        );
    }

    // -----------------------------------------------------
    // 7B. UPLOAD DAN PENGELOLAAN STORAGE LOGO
    // -----------------------------------------------------


    // -----------------------------------------------------
    // 7B.1 MEMBUAT NAMA FILE UNIK
    // -----------------------------------------------------

    function createLogoStoragePath(methodId, file) {
        if (!methodId || !file) {
            throw new Error(
                "ID rekening atau file logo tidak tersedia."
            );
        }

        const extensionMap = {
            "image/png": "png",
            "image/jpeg": "jpg",
            "image/webp": "webp"
        };

        const extension = extensionMap[file.type];

        if (!extension) {
            throw new Error(
                "Format file logo tidak didukung."
            );
        }

        const uniqueId = (
            window.crypto &&
            typeof window.crypto.randomUUID === "function"
        )
            ? window.crypto.randomUUID()
            : (
                Date.now().toString(36) +
                "-" +
                Math.random().toString(36).slice(2)
            );

        return (
            methodId +
            "/" +
            uniqueId +
            "." +
            extension
        );
    }


    // -----------------------------------------------------
    // 7B.2 MENGHAPUS OBJEK LOGO DARI STORAGE
    // -----------------------------------------------------

    async function deleteLogoStorageObject(storagePath) {
        if (!storagePath) return;

        const {
            error
        } = await STATE.supabase
            .storage
            .from(LOGO_CONFIG.BUCKET)
            .remove([storagePath]);

        if (error) {
            throw error;
        }

        logInfo(
            "Objek logo berhasil dihapus dari Storage:",
            storagePath
        );
    }


    // -----------------------------------------------------
    // 7B.3 MENGUNGGAH FILE LOGO
    // -----------------------------------------------------

    async function uploadLogoStorageObject(methodId, file) {
        ensureAdminAccess();

        const validation = validateLogoFile(file);

        if (!validation.valid) {
            throw new Error(validation.message);
        }

        const storagePath = createLogoStoragePath(
            methodId,
            file
        );

        const {
            data,
            error
        } = await STATE.supabase
            .storage
            .from(LOGO_CONFIG.BUCKET)
            .upload(
                storagePath,
                file,
                {
                    cacheControl: "3600",
                    upsert: false,
                    contentType: file.type
                }
            );

        if (error) {
            throw error;
        }

        if (!data || !data.path) {
            throw new Error(
                "Supabase tidak mengembalikan lokasi file logo."
            );
        }

        logInfo(
            "Logo berhasil diunggah:",
            data.path
        );

        return data.path;
    }


    // -----------------------------------------------------
    // 7B.4 MEMPERBARUI LOGO_PATH DI DATABASE
    // -----------------------------------------------------

    async function updatePaymentMethodLogoPath(
        methodId,
        logoPath
    ) {
        ensureAdminAccess();

        if (!methodId) {
            throw new Error(
                "ID rekening untuk menyimpan logo tidak ditemukan."
            );
        }

        const payload = {
            logo_path: logoPath || null,
            updated_by: STATE.currentUser.id,
            updated_at: new Date().toISOString()
        };

        const {
            data,
            error
        } = await STATE.supabase
            .from(CONFIG.TABLE)
            .update(payload)
            .eq("id", methodId)
            .select("id, logo_path")
            .single();

        if (error) {
            throw error;
        }

        if (!data || data.id !== methodId) {
            throw new Error(
                "Perubahan lokasi logo tidak dapat dikonfirmasi."
            );
        }

        logInfo(
            "Kolom logo_path berhasil diperbarui:",
            data
        );

        return data;
    }


    // -----------------------------------------------------
    // 7B.5 MENYIMPAN PERUBAHAN LOGO REKENING
    // -----------------------------------------------------

    async function savePaymentMethodLogo(methodId) {
        ensureAdminAccess();

        if (!methodId) {
            throw new Error(
                "ID rekening tidak tersedia untuk proses logo."
            );
        }

        const oldLogoPath =
            STATE.existingLogoPath || null;

        const selectedFile =
            STATE.selectedLogoFile || null;

        const shouldRemoveLogo =
            STATE.removeExistingLogo === true;

        // Tidak ada perubahan logo.
        if (!selectedFile && !shouldRemoveLogo) {
            return {
                changed: false,
                logo_path: oldLogoPath
            };
        }


        // -------------------------------------------------
        // KASUS 1: PENGGUNA MEMINTA MENGHAPUS LOGO LAMA
        // -------------------------------------------------

        if (shouldRemoveLogo) {
            await updatePaymentMethodLogoPath(
                methodId,
                null
            );

            if (oldLogoPath) {
                try {
                    await deleteLogoStorageObject(
                        oldLogoPath
                    );
                } catch (deleteError) {
                    logError(
                        "logo_path sudah dikosongkan, tetapi file logo lama gagal dihapus dari Storage:",
                        deleteError
                    );

                    showAlert(
                        "Logo berhasil dilepas dari rekening, tetapi file lama gagal dibersihkan dari Storage. Periksa Storage Supabase.",
                        "warning"
                    );
                }
            }

            STATE.existingLogoPath = null;
            STATE.removeExistingLogo = false;

            return {
                changed: true,
                logo_path: null
            };
        }


        // -------------------------------------------------
        // KASUS 2: PENGGUNA MENGUNGGAH LOGO BARU
        // -------------------------------------------------

        let newLogoPath = null;

        try {
            newLogoPath = await uploadLogoStorageObject(
                methodId,
                selectedFile
            );

            await updatePaymentMethodLogoPath(
                methodId,
                newLogoPath
            );

        } catch (error) {
            // Rollback file baru jika update database gagal.
            if (newLogoPath) {
                try {
                    await deleteLogoStorageObject(
                        newLogoPath
                    );
                } catch (rollbackError) {
                    logError(
                        "Rollback file logo baru gagal:",
                        rollbackError
                    );
                }
            }

            throw error;
        }


        // -------------------------------------------------
        // HAPUS LOGO LAMA SETELAH DATABASE BERHASIL
        // -------------------------------------------------

        if (
            oldLogoPath &&
            oldLogoPath !== newLogoPath
        ) {
            try {
                await deleteLogoStorageObject(
                    oldLogoPath
                );
            } catch (deleteError) {
                logError(
                    "Logo baru tersimpan, tetapi logo lama gagal dihapus:",
                    deleteError
                );

                showAlert(
                    "Logo baru berhasil disimpan, tetapi file logo lama gagal dibersihkan dari Storage.",
                    "warning"
                );
            }
        }

        STATE.existingLogoPath = newLogoPath;
        STATE.removeExistingLogo = false;

        return {
            changed: true,
            logo_path: newLogoPath
        };
    }
   
    // -----------------------------------------------------
    // 8. VALIDASI AKSES ADMIN
    // -----------------------------------------------------

    function isAdmin() {
        return CONFIG.ALLOWED_ROLES.includes(
            normalizeRole(STATE.currentRole)
        );
    }


    // -----------------------------------------------------
    // 9. VALIDASI STATUS MODUL
    // -----------------------------------------------------

    function setStatus(status) {
        STATE.status = status;

        logInfo("Status modul berubah:", status);
    }


    // -----------------------------------------------------
    // 10. PEMERIKSAAN KETERSEDIAAN SUPABASE
    // -----------------------------------------------------

    function getSupabaseClient() {
        const client = window.tarbiyahSupabase;

        if (!client) {
            throw new Error(
                "Koneksi Supabase TARBIYAH belum tersedia."
            );
        }

        return client;
    }


    
    // -----------------------------------------------------
    // 11. NOTIFIKASI
    // -----------------------------------------------------

    function showAlert(message, type = "info") {
        const alertBox =
            DOM.alert ||
            getElement("#donationSettingsAlert");

        if (!alertBox) {
            console[type === "error" ? "error" : "log"](
                "[TARBIYAH DONASI]",
                message
            );
            return;
        }

        const allowedTypes = [
            "success",
            "error",
            "warning",
            "info"
        ];

        const alertType = allowedTypes.includes(type)
            ? type
            : "info";

        alertBox.textContent = String(message || "");

        alertBox.className =
            "donation-settings-alert is-visible alert-" +
            alertType;

        alertBox.hidden = false;

        alertBox.setAttribute("role", "alert");
        alertBox.setAttribute("aria-live", "polite");
    }


    function hideAlert() {
        const alertBox =
            DOM.alert ||
            getElement("#donationSettingsAlert");

        if (!alertBox) return;

        alertBox.textContent = "";

        alertBox.className =
            "donation-settings-alert";

        alertBox.hidden = true;
    }


    // -----------------------------------------------------
    // 12. STATUS LOADING
    // -----------------------------------------------------

    function setLoading(isLoading, message = "Memuat data...") {
        STATE.isLoading = Boolean(isLoading);

        const loadingElement =
            DOM.loading ||
            getElement("#donationSettingsLoading");

        const contentElement =
            DOM.content ||
            getElement("#donationSettingsContent");

        if (loadingElement) {
            loadingElement.hidden = !STATE.isLoading;

            const messageElement =
                loadingElement.querySelector(
                    "[data-loading-message]"
                );

            if (messageElement) {
                messageElement.textContent = message;
            }
        }

        if (contentElement) {
            contentElement.setAttribute(
                "aria-busy",
                String(STATE.isLoading)
            );
        }
    }


    // -----------------------------------------------------
    // 13. STATUS TOMBOL
    // -----------------------------------------------------

    function setButtonLoading(
        button,
        isLoading,
        loadingText = "Menyimpan..."
    ) {
        if (!button) return;

        if (isLoading) {
            if (!button.dataset.originalText) {
                button.dataset.originalText =
                    button.textContent.trim();
            }

            button.disabled = true;

            button.setAttribute(
                "aria-busy",
                "true"
            );

            button.textContent = loadingText;

            return;
        }

        button.disabled = false;

        button.removeAttribute("aria-busy");

        if (button.dataset.originalText) {
            button.textContent =
                button.dataset.originalText;

            delete button.dataset.originalText;
        }
    }


    // -----------------------------------------------------
    // 14. FORMAT NOMOR REKENING
    // -----------------------------------------------------

    function normalizeAccountNumber(value) {
        return String(value || "")
            .trim()
            .replace(/\s+/g, "");
    }


    // -----------------------------------------------------
    // 15. FORMAT LABEL JENIS PEMBAYARAN
    // -----------------------------------------------------

    function getProviderTypeLabel(type) {
        switch (normalizeRole(type)) {
            case CONFIG.PROVIDER_TYPES.BANK:
                return "Bank";

            case CONFIG.PROVIDER_TYPES.E_WALLET:
                return "E-Wallet";

            default:
                return "Tidak diketahui";
        }
    }


    // -----------------------------------------------------
    // 16. FORMAT STATUS REKENING
    // -----------------------------------------------------

    function getActiveStatusLabel(isActive) {
        return isActive
            ? "Aktif"
            : "Nonaktif";
    }


    // -----------------------------------------------------
    // 17. FORMAT TANGGAL
    // -----------------------------------------------------

    function formatDate(value) {
        if (!value) return "-";

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            return "-";
        }

        return new Intl.DateTimeFormat("id-ID", {
            day: "2-digit",
            month: "long",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Asia/Jakarta"
        }).format(date);
    }


    // -----------------------------------------------------
    // 18. RESET STATUS FORM
    // -----------------------------------------------------

    function resetEditingState() {
        STATE.editingId = null;

        STATE.isSaving = false;
    }


    // -----------------------------------------------------
    // 19. PEMBERSIHAN INPUT
    // -----------------------------------------------------

    function cleanInput(value) {
        return String(value ?? "").trim();
    }


    
    // -----------------------------------------------------
    // 20. INISIALISASI REFERENSI DOM
    // -----------------------------------------------------

    function initDOM() {
        DOM.alert = getElement(
            "#donationSettingsAlert"
        );

        DOM.loading = getElement(
            "#donationSettingsLoading"
        );

        DOM.content = getElement(
            "#donationSettingsContent"
        );

        DOM.form = getElement(
            "#donationMethodForm"
        );

        DOM.formTitle = getElement(
            "#donationMethodFormTitle"
        );

        DOM.formSubmit = getElement(
            "#donationMethodSubmit"
        );

        DOM.formCancel = getElement(
            "#donationMethodCancel"
        );

        DOM.formReset = getElement(
            "#donationMethodReset"
        );

        DOM.methodId = getElement(
            "#donationMethodId"
        );

        DOM.providerType = getElement(
            "#providerType"
        );

        DOM.providerName = getElement(
            "#providerName"
        );

        DOM.accountNumber = getElement(
            "#accountNumber"
        );

        DOM.accountName = getElement(
            "#accountName"
        );

        DOM.branch = getElement(
            "#accountBranch"
        );

        DOM.description = getElement(
            "#accountDescription"
        );

        // -------------------------------------------------
        // REFERENSI DOM LOGO BANK / E-WALLET
        // -------------------------------------------------

        DOM.paymentMethodLogo = getElement(
            "#paymentMethodLogo"
        );

        DOM.paymentMethodLogoPreview = getElement(
            "#paymentMethodLogoPreview"
        );

        DOM.paymentMethodLogoImage = getElement(
            "#paymentMethodLogoImage"
        );

        DOM.removePaymentMethodLogo = getElement(
            "#removePaymentMethodLogo"
        );

        DOM.paymentMethodLogoStatus = getElement(
            "#paymentMethodLogoStatus"
        );
       
        DOM.sortOrder = getElement(
            "#sortOrder"
        );

        DOM.methodList = getElement(
            "#donationMethodList"
        );

        DOM.methodCount = getElement(
            "#donationMethodCount"
        );

        DOM.filterType = getElement(
            "#filterProviderType"
        );

        DOM.filterStatus = getElement(
            "#filterMethodStatus"
        );

        DOM.emptyState = getElement(
            "#donationMethodEmpty"
        );

        DOM.userInfo = getElement(
            "#donationSettingsUserInfo"
        );

        DOM.pageAccess = getElement(
            "#donationSettingsAccess"
        );

        DOM.pageContent = getElement(
            "#donationSettingsContent"
        );

        DOM.refreshButton = getElement(
            "#refreshDonationMethods"
        );

        DOM.formSection = getElement(
            "#donationMethodFormSection"
        );

        DOM.listSection = getElement(
            "#donationMethodListSection"
        );

        logInfo("Referensi DOM berhasil diinisialisasi.");
    }


    // -----------------------------------------------------
    // 21. PEMERIKSAAN ELEMEN WAJIB
    // -----------------------------------------------------

    function validateDOM() {
        const requiredElements = [
            {
                name: "Form pengaturan",
                element: DOM.form
            },
            {
                name: "Jenis penyedia pembayaran",
                element: DOM.providerType
            },
            {
                name: "Nama bank atau e-wallet",
                element: DOM.providerName
            },
            {
                name: "Nomor rekening atau nomor e-wallet",
                element: DOM.accountNumber
            },
            {
                name: "Daftar rekening",
                element: DOM.methodList
            }
        ];

        const missingElements = requiredElements
            .filter(item => !item.element)
            .map(item => item.name);

        if (missingElements.length > 0) {
            const message =
                "Komponen halaman belum lengkap: " +
                missingElements.join(", ");

            logError(message);

            showAlert(message, "error");

            return false;
        }

        return true;
    }


    // -----------------------------------------------------
    // 22. PENGATURAN TAMPILAN AKSES
    // -----------------------------------------------------

    function showAccessDenied(message) {
        setStatus(STATUS.DENIED);

        if (DOM.pageAccess) {
            DOM.pageAccess.hidden = false;
            DOM.pageAccess.textContent = message;
        }

        if (DOM.pageContent) {
            DOM.pageContent.hidden = true;
        }

        showAlert(message, "error");
    }


    function showAuthorizedPage() {
        if (DOM.pageAccess) {
            DOM.pageAccess.hidden = true;
        }

        if (DOM.pageContent) {
            DOM.pageContent.hidden = false;
        }

        if (DOM.userInfo && STATE.currentUser) {
            DOM.userInfo.textContent =
                STATE.currentUser.email ||
                "Administrator TARBIYAH";
        }
    }

    // -----------------------------------------------------
    // 23. PEMBERSIHAN FORM + RESET LOGO
    // -----------------------------------------------------

    function clearForm() {
        // Reset seluruh input form.
        if (DOM.form) {
            DOM.form.reset();
        }

        // Bersihkan ID rekening.
        if (DOM.methodId) {
            DOM.methodId.value = "";
        }

        // Kembalikan urutan default.
        if (DOM.sortOrder) {
            DOM.sortOrder.value =
                CONFIG.DEFAULT_SORT_ORDER;
        }

        // ---------------------------------------------
        // RESET STATE LOGO
        // ---------------------------------------------

        STATE.selectedLogoFile = null;
        STATE.existingLogoPath = null;
        STATE.removeExistingLogo = false;

        // Hapus URL preview sementara.
        revokeLogoPreviewObjectUrl();

        // Kosongkan input file.
        if (DOM.paymentMethodLogo) {
            DOM.paymentMethodLogo.value = "";
        }

        // Sembunyikan preview logo.
        if (DOM.paymentMethodLogoPreview) {
            DOM.paymentMethodLogoPreview.hidden = true;
        }

        // Bersihkan gambar preview.
        if (DOM.paymentMethodLogoImage) {
            DOM.paymentMethodLogoImage.removeAttribute("src");
            DOM.paymentMethodLogoImage.alt = "Preview logo";
        }

        // Bersihkan status logo.
        setLogoStatus("");

        // ---------------------------------------------
        // RESET MODE EDITING
        // ---------------------------------------------

        resetEditingState();

        if (DOM.formTitle) {
            DOM.formTitle.textContent =
                "Tambah Rekening Pembayaran";
        }

        if (DOM.formSubmit) {
            DOM.formSubmit.textContent =
                "Simpan Rekening";
        }

        if (DOM.formCancel) {
            DOM.formCancel.hidden = true;
        }

        hideAlert();
    }

    // -----------------------------------------------------
    // 24. MODE FORM TAMBAH
    // -----------------------------------------------------

    function setCreateMode() {
        clearForm();

        STATE.editingId = null;

        if (DOM.formTitle) {
            DOM.formTitle.textContent =
                "Tambah Rekening Pembayaran";
        }

        if (DOM.formSubmit) {
            DOM.formSubmit.textContent =
                "Simpan Rekening";
        }

        if (DOM.formCancel) {
            DOM.formCancel.hidden = true;
        }
    }


    
    // -----------------------------------------------------
    // 25. AMBIL SESSION SUPABASE
    // -----------------------------------------------------

    async function getCurrentSession() {
        try {
            STATE.supabase = getSupabaseClient();

            const {
                data,
                error
            } = await STATE.supabase.auth.getSession();

            if (error) {
                throw error;
            }

            if (!data || !data.session) {
                STATE.session = null;
                STATE.currentUser = null;

                return null;
            }

            STATE.session = data.session;
            STATE.currentUser = data.session.user;

            return data.session;

        } catch (error) {
            logError(
                "Gagal mengambil session Supabase.",
                error
            );

            throw error;
        }
    }


    // -----------------------------------------------------
    // 26. AMBIL ROLE PENGGUNA
    // -----------------------------------------------------

    async function getCurrentUserRole(userId) {
        if (!userId) {
            throw new Error(
                "ID pengguna tidak ditemukan."
            );
        }

        const {
            data,
            error
        } = await STATE.supabase
            .from("user_roles")
            .select("roles(name)")
            .eq("user_id", userId);

        if (error) {
            logError(
                "Gagal mengambil role pengguna.",
                error
            );

            throw error;
        }

        if (!Array.isArray(data) || data.length === 0) {
            return null;
        }

        const roles = data
            .map(item => {
                const roleData = item?.roles;

                if (Array.isArray(roleData)) {
                    return roleData.map(
                        role => normalizeRole(role?.name)
                    );
                }

                return normalizeRole(roleData?.name);
            })
            .flat()
            .filter(Boolean);

        // Prioritaskan Super Admin jika pengguna
        // memiliki lebih dari satu role.

        if (roles.includes("super_admin")) {
            return "super_admin";
        }

        if (roles.includes("admin")) {
            return "admin";
        }

        if (roles.includes("mentor")) {
            return "mentor";
        }

        if (roles.includes("anggota")) {
            return "anggota";
        }

        return roles[0] || null;
    }


    // -----------------------------------------------------
    // 27. VALIDASI HAK AKSES ADMIN
    // -----------------------------------------------------

    async function validateAdminAccess() {
        try {
            const session = await getCurrentSession();

            if (!session || !STATE.currentUser) {
                showAccessDenied(
                    "Sesi login tidak ditemukan. Silakan masuk kembali menggunakan akun TARBIYAH."
                );

                return false;
            }

            const role = await getCurrentUserRole(
                STATE.currentUser.id
            );

            STATE.currentRole = role;

            if (!isAdmin()) {
                showAccessDenied(
                    "Akses ditolak. Halaman pengaturan pembayaran hanya dapat diakses oleh Admin dan Super Admin."
                );

                logInfo(
                    "Akses ditolak untuk role:",
                    role
                );

                return false;
            }

            showAuthorizedPage();

            logInfo(
                "Akses administrator berhasil diverifikasi:",
                role
            );

            return true;

        } catch (error) {
            logError(
                "Pemeriksaan hak akses gagal.",
                error
            );

            showAccessDenied(
                "Tidak dapat memverifikasi hak akses. Silakan muat ulang halaman atau hubungi Super Admin."
            );

            return false;
        }
    }


    // -----------------------------------------------------
    // 28. PEMERIKSAAN SESSION BERULANG
    // -----------------------------------------------------

    function bindAuthStateListener() {
        if (!STATE.supabase) return;

        STATE.supabase.auth.onAuthStateChange(
            (event, session) => {
                if (
                    event === "SIGNED_OUT" ||
                    !session
                ) {
                    STATE.session = null;
                    STATE.currentUser = null;
                    STATE.currentRole = null;

                    showAccessDenied(
                        "Sesi login telah berakhir. Silakan masuk kembali."
                    );

                    return;
                }

                if (event === "SIGNED_IN") {
                    logInfo(
                        "Perubahan status autentikasi:",
                        event
                    );
                }
            }
        );
    }


    // -----------------------------------------------------
    // 29. PEMERIKSAAN AKSES SEBELUM OPERASI
    // -----------------------------------------------------

    function ensureAdminAccess() {
        if (!STATE.currentUser || !isAdmin()) {
            throw new Error(
                "Aksi ditolak. Hanya Admin dan Super Admin yang diizinkan."
            );
        }

        if (!STATE.supabase) {
            throw new Error(
                "Koneksi Supabase belum tersedia."
            );
        }

        return true;
    }


    
    // -----------------------------------------------------
    // 30. MENGAMBIL DATA REKENING
    // -----------------------------------------------------

    async function loadPaymentMethods({
        silent = false
    } = {}) {
        try {
            ensureAdminAccess();

            if (!silent) {
                setLoading(
                    true,
                    "Memuat daftar rekening pembayaran..."
                );
            }

            const {
                data,
                error
            } = await STATE.supabase
                .from(CONFIG.TABLE)
                .select(`
                       id,
                       provider_type,
                       provider_name,
                       account_number,
                       account_name,
                       branch,
                       description,
                       logo_path,
                       is_active,
                       sort_order,
                       created_at,
                       updated_at
                       `)
                .order("sort_order", {
                    ascending: true
                })
                .order("created_at", {
                    ascending: true
                });

            if (error) {
                throw error;
            }

            STATE.paymentMethods = Array.isArray(data)
                ? data
                : [];

            applyFilters();

            logInfo(
                "Data rekening berhasil dimuat:",
                STATE.paymentMethods.length
            );

            return STATE.paymentMethods;

        } catch (error) {
            logError(
                "Gagal memuat data rekening.",
                error
            );

            if (!silent) {
                showAlert(
                    "Gagal memuat daftar rekening: " +
                    getErrorMessage(error),
                    "error"
                );
            }

            throw error;

        } finally {
            if (!silent) {
                setLoading(false);
            }
        }
    }


    // -----------------------------------------------------
    // 31. FILTER JENIS PEMBAYARAN DAN STATUS
    // -----------------------------------------------------

    function applyFilters() {
        let methods = [
            ...STATE.paymentMethods
        ];

        if (
            STATE.selectedProviderType !== "all"
        ) {
            methods = methods.filter(method =>
                method.provider_type ===
                STATE.selectedProviderType
            );
        }

        if (STATE.selectedStatus === "active") {
            methods = methods.filter(
                method => method.is_active === true
            );
        }

        if (STATE.selectedStatus === "inactive") {
            methods = methods.filter(
                method => method.is_active === false
            );
        }

        STATE.filteredMethods = methods;

        updateMethodCount();

        renderPaymentMethods();

        return methods;
    }


    // -----------------------------------------------------
    // 32. MEMPERBARUI JUMLAH REKENING
    // -----------------------------------------------------

    function updateMethodCount() {
        if (!DOM.methodCount) return;

        const total = STATE.paymentMethods.length;

        const active = STATE.paymentMethods.filter(
            method => method.is_active === true
        ).length;

        const inactive = total - active;

        DOM.methodCount.textContent =
            `${STATE.filteredMethods.length} ditampilkan ` +
            `| ${total} total ` +
            `| ${active} aktif ` +
            `| ${inactive} nonaktif`;
    }


    // -----------------------------------------------------
    // 33. MEMBUAT TAMPILAN KOSONG
    // -----------------------------------------------------

    function renderEmptyState() {
        if (DOM.emptyState) {
            DOM.emptyState.hidden = false;

            DOM.emptyState.textContent =
                STATE.paymentMethods.length === 0
                    ? "Belum ada rekening pembayaran yang terdaftar."
                    : "Tidak ada rekening yang sesuai dengan filter.";
        }

        if (DOM.methodList) {
            DOM.methodList.innerHTML = "";
        }
    }


    // -----------------------------------------------------
    // 34. MENYEMBUNYIKAN TAMPILAN KOSONG
    // -----------------------------------------------------

    function hideEmptyState() {
        if (DOM.emptyState) {
            DOM.emptyState.hidden = true;
        }
    }

    // -----------------------------------------------------
    // 35. RENDER DAFTAR REKENING + LOGO BANK / E-WALLET
    // -----------------------------------------------------

    function renderPaymentMethods() {
        if (!DOM.methodList) return;

        if (STATE.filteredMethods.length === 0) {
            renderEmptyState();
            return;
        }

        hideEmptyState();

        DOM.methodList.innerHTML =
            STATE.filteredMethods
                .map(method => {
                    const id = escapeHTML(method.id);

                    const providerName = escapeHTML(
                        method.provider_name
                    );

                    const accountNumber = escapeHTML(
                        method.account_number
                    );

                    const accountName = escapeHTML(
                        method.account_name || "-"
                    );

                    const branch = escapeHTML(
                        method.branch || "-"
                    );

                    const description = escapeHTML(
                        method.description || "-"
                    );

                    const typeLabel = escapeHTML(
                        getProviderTypeLabel(
                            method.provider_type
                        )
                    );

                    const statusLabel = escapeHTML(
                        getActiveStatusLabel(
                            method.is_active
                        )
                    );

                    const statusClass = method.is_active
                        ? "is-active"
                        : "is-inactive";

                    const sortOrder = Number.isFinite(
                        Number(method.sort_order)
                    )
                        ? Number(method.sort_order)
                        : 0;

                    const updatedAt = escapeHTML(
                        formatDate(method.updated_at)
                    );

                    const toggleLabel = method.is_active
                        ? "Nonaktifkan"
                        : "Aktifkan";

                    // -------------------------------------
                    // URL LOGO REKENING
                    // -------------------------------------

                    let logoMarkup = `
                        <div class="donation-method-logo-placeholder">
                            <span>
                                ${method.provider_type === "bank" ? "🏦" : "💳"}
                            </span>
                        </div>
                    `;

                    if (method.logo_path) {
                        try {
                            const { data } = STATE.supabase
                                .storage
                                .from(LOGO_CONFIG.BUCKET)
                                .getPublicUrl(method.logo_path);

                            const logoUrl = data?.publicUrl;

                            if (logoUrl) {
                                logoMarkup = `
                                    <div class="donation-method-logo">
                                        <img
                                            src="${escapeHTML(logoUrl)}"
                                            alt="Logo ${providerName}"
                                            loading="lazy"
                                            onerror="
                                                this.style.display='none';
                                                this.parentElement.classList.add('logo-error');
                                            "
                                        >
                                    </div>
                                `;
                            }
                        } catch (logoError) {
                            logError(
                                "Gagal membuat URL logo rekening.",
                                logoError
                            );
                        }
                    }

                    return `
                        <article
                            class="donation-method-card ${statusClass}"
                            data-method-id="${id}"
                        >
                            <div class="donation-method-card__header">

                                <div class="donation-method-card__identity">

                                    ${logoMarkup}

                                    <div class="donation-method-card__title">
                                        <span class="donation-method-type">
                                            ${typeLabel}
                                        </span>

                                        <h3 class="donation-method-name">
                                            ${providerName}
                                        </h3>
                                    </div>

                                </div>

                                <span class="donation-method-status ${statusClass}">
                                    ${statusLabel}
                                </span>

                            </div>

                            <div class="donation-method-card__body">

                                <p>
                                    <strong>Nomor:</strong>
                                    <span>${accountNumber}</span>
                                </p>

                                <p>
                                    <strong>Atas Nama:</strong>
                                    <span>${accountName}</span>
                                </p>

                                <p>
                                    <strong>Cabang:</strong>
                                    <span>${branch}</span>
                                </p>

                                <p>
                                    <strong>Keterangan:</strong>
                                    <span>${description}</span>
                                </p>

                                <p>
                                    <strong>Urutan:</strong>
                                    <span>${sortOrder}</span>
                                </p>

                                <p>
                                    <strong>Diperbarui:</strong>
                                    <span>${updatedAt}</span>
                                </p>

                            </div>

                            <div class="donation-method-card__actions">

                                <button
                                    type="button"
                                    class="btn-edit-method"
                                    data-action="edit"
                                    data-id="${id}"
                                >
                                    Edit
                                </button>

                                <button
                                    type="button"
                                    class="btn-toggle-method"
                                    data-action="toggle"
                                    data-id="${id}"
                                    data-active="${method.is_active}"
                                >
                                    ${toggleLabel}
                                </button>

                            </div>

                        </article>
                    `;
                })
                .join("");
    }


    // -----------------------------------------------------
    // 36. MENGAMBIL SATU REKENING BERDASARKAN ID
    // -----------------------------------------------------

    function findPaymentMethod(methodId) {
        if (!methodId) return null;

        return STATE.paymentMethods.find(
            method => String(method.id) ===
                String(methodId)
        ) || null;
    }
   
// -----------------------------------------------------
// 37. VALIDASI DATA FORM
// -----------------------------------------------------

function validatePaymentMethodForm() {
    const providerType = cleanInput(
        DOM.providerType?.value
    );

    const providerName = cleanInput(
        DOM.providerName?.value
    );

    // Normalisasi menghapus spasi di antara karakter nomor.
    // Contoh: "0852 1848 3129" menjadi "085218483129".
    const accountNumber = normalizeAccountNumber(
        cleanInput(DOM.accountNumber?.value)
    );

    const accountName = cleanInput(
        DOM.accountName?.value
    );

    const branch = cleanInput(
        DOM.branch?.value
    );

    const description = cleanInput(
        DOM.description?.value
    );

    const sortOrderValue = cleanInput(
        DOM.sortOrder?.value
    );

    if (
        !Object.values(CONFIG.PROVIDER_TYPES)
            .includes(providerType)
    ) {
        throw new Error(
            "Pilih jenis pembayaran Bank atau E-Wallet."
        );
    }

    if (!providerName) {
        throw new Error(
            "Nama bank atau penyedia E-Wallet wajib diisi."
        );
    }

    if (
        providerName.length >
        CONFIG.MAX_PROVIDER_NAME_LENGTH
    ) {
        throw new Error(
            "Nama penyedia pembayaran terlalu panjang."
        );
    }

    if (!accountNumber) {
        throw new Error(
            "Nomor rekening atau nomor E-Wallet wajib diisi."
        );
    }

    if (
        accountNumber.length >
        CONFIG.MAX_ACCOUNT_NUMBER_LENGTH
    ) {
        throw new Error(
            "Nomor rekening atau E-Wallet terlalu panjang."
        );
    }

    // Izinkan angka, huruf, tanda +, titik, dan tanda hubung.
    // Spasi sudah dihapus oleh normalizeAccountNumber().
    if (!/^[a-zA-Z0-9+.-]+$/.test(accountNumber)) {
        throw new Error(
            "Nomor rekening hanya boleh berisi angka, huruf, +, titik, atau tanda hubung."
        );
    }

    if (
        accountName.length >
        CONFIG.MAX_ACCOUNT_NAME_LENGTH
    ) {
        throw new Error(
            "Nama pemilik rekening terlalu panjang."
        );
    }

    if (
        branch.length >
        CONFIG.MAX_DESCRIPTION_LENGTH
    ) {
        throw new Error(
            "Nama cabang terlalu panjang."
        );
    }

    if (
        description.length >
        CONFIG.MAX_DESCRIPTION_LENGTH
    ) {
        throw new Error(
            "Keterangan terlalu panjang."
        );
    }

    const sortOrder = sortOrderValue === ""
        ? CONFIG.DEFAULT_SORT_ORDER
        : Number(sortOrderValue);

    if (
        !Number.isInteger(sortOrder) ||
        sortOrder < 0
    ) {
        throw new Error(
            "Urutan tampilan harus berupa bilangan bulat nol atau lebih."
        );
    }

    return {
        provider_type: providerType,
        provider_name: providerName,
        account_number: accountNumber,
        account_name: accountName || null,
        branch: branch || null,
        description: description || null,
        sort_order: sortOrder
    };
}
    // -----------------------------------------------------
    // 38. MENGISI FORM DENGAN DATA REKENING + LOGO
    // -----------------------------------------------------

    function populatePaymentMethodForm(method) {
        if (!method) {
            throw new Error(
                "Data rekening yang akan diedit tidak ditemukan."
            );
        }

        if (!DOM.form) {
            throw new Error(
                "Form pengaturan rekening tidak ditemukan."
            );
        }

        // ---------------------------------------------
        // ISI DATA REKENING
        // ---------------------------------------------

        DOM.methodId.value = method.id;

        DOM.providerType.value =
            method.provider_type || "";

        DOM.providerName.value =
            method.provider_name || "";

        DOM.accountNumber.value =
            method.account_number || "";

        if (DOM.accountName) {
            DOM.accountName.value =
                method.account_name || "";
        }

        if (DOM.branch) {
            DOM.branch.value =
                method.branch || "";
        }

        if (DOM.description) {
            DOM.description.value =
                method.description || "";
        }

        if (DOM.sortOrder) {
            DOM.sortOrder.value =
                Number(method.sort_order) || 0;
        }

        // ---------------------------------------------
        // SIAPKAN STATE LOGO
        // ---------------------------------------------

        STATE.selectedLogoFile = null;
        STATE.existingLogoPath = method.logo_path || null;
        STATE.removeExistingLogo = false;

        revokeLogoPreviewObjectUrl();

        if (DOM.paymentMethodLogo) {
            DOM.paymentMethodLogo.value = "";
        }

        if (DOM.paymentMethodLogoImage) {
            DOM.paymentMethodLogoImage.removeAttribute("src");
            DOM.paymentMethodLogoImage.alt =
                "Logo " + (method.provider_name || "rekening pembayaran");
        }

        if (DOM.paymentMethodLogoPreview) {
            DOM.paymentMethodLogoPreview.hidden = true;
        }

        setLogoStatus("");

        // ---------------------------------------------
        // TAMPILKAN LOGO YANG SUDAH TERSIMPAN
        // ---------------------------------------------

        if (STATE.existingLogoPath) {
            try {
                const {
                    data,
                    error
                } = STATE.supabase
                    .storage
                    .from(LOGO_CONFIG.BUCKET)
                    .getPublicUrl(STATE.existingLogoPath);

                if (error) {
                    throw error;
                }

                const logoUrl = data && data.publicUrl;

                if (!logoUrl) {
                    throw new Error(
                        "URL publik logo tidak berhasil diperoleh."
                    );
                }

                if (DOM.paymentMethodLogoImage) {
                    DOM.paymentMethodLogoImage.src = logoUrl;
                    DOM.paymentMethodLogoImage.alt =
                        "Logo " + (method.provider_name || "rekening pembayaran");
                }

                if (DOM.paymentMethodLogoPreview) {
                    DOM.paymentMethodLogoPreview.hidden = false;
                }

                setLogoStatus(
                    "Logo rekening saat ini berhasil dimuat.",
                    "success"
                );

            } catch (logoError) {
                logError(
                    "Gagal menampilkan logo rekening.",
                    logoError
                );

                setLogoStatus(
                    "Logo tersimpan, tetapi gagal ditampilkan. Periksa konfigurasi Storage.",
                    "error"
                );
            }

        } else {
            setLogoStatus(
                "Rekening ini belum memiliki logo."
            );
        }

        // ---------------------------------------------
        // MODE EDIT
        // ---------------------------------------------

        STATE.editingId = method.id;

        if (DOM.formTitle) {
            DOM.formTitle.textContent =
                "Edit Rekening Pembayaran";
        }

        if (DOM.formSubmit) {
            DOM.formSubmit.textContent =
                "Simpan Perubahan";
        }

        if (DOM.formCancel) {
            DOM.formCancel.hidden = false;
        }

        hideAlert();

        if (DOM.formSection) {
            DOM.formSection.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }

        logInfo(
            "Form edit rekening disiapkan:",
            method.id
        );
    }

    // -----------------------------------------------------
    // 39. MEMULAI PROSES EDIT REKENING
    // -----------------------------------------------------

    function startEditPaymentMethod(methodId) {
        try {
            ensureAdminAccess();

            const method = findPaymentMethod(methodId);

            if (!method) {
                throw new Error(
                    "Rekening tidak ditemukan atau datanya belum dimuat."
                );
            }

            populatePaymentMethodForm(method);

        } catch (error) {
            logError(
                "Gagal membuka form edit rekening.",
                error
            );

            showAlert(
                getErrorMessage(error),
                "error"
            );
        }
    }


    // -----------------------------------------------------
    // 40. MEMBATALKAN PROSES EDIT
    // -----------------------------------------------------

    function cancelEditPaymentMethod() {
        setCreateMode();

        showAlert(
            "Proses edit dibatalkan. Tidak ada perubahan data.",
            "info"
        );
    }


    // -----------------------------------------------------
    // 41. MENGAMBIL DATA FORM UNTUK DISIMPAN
    // -----------------------------------------------------

    function getPaymentMethodFormData() {
        ensureAdminAccess();

        return validatePaymentMethodForm();
    }


   
    // -----------------------------------------------------
    // 42. MENYIAPKAN DATA REKENING BARU
    // -----------------------------------------------------

    function buildInsertPayload(formData) {
        ensureAdminAccess();

        return {
            provider_type: formData.provider_type,
            provider_name: formData.provider_name,
            account_number: formData.account_number,
            account_name: formData.account_name,
            branch: formData.branch,
            description: formData.description,
            sort_order: formData.sort_order,

            is_active: true,

            created_by: STATE.currentUser.id,
            updated_by: STATE.currentUser.id,

            updated_at: new Date().toISOString()
        };
    }


    // -----------------------------------------------------
    // 43. MENYIAPKAN DATA PERUBAHAN REKENING
    // -----------------------------------------------------

    function buildUpdatePayload(formData) {
        ensureAdminAccess();

        return {
            provider_type: formData.provider_type,
            provider_name: formData.provider_name,
            account_number: formData.account_number,
            account_name: formData.account_name,
            branch: formData.branch,
            description: formData.description,
            sort_order: formData.sort_order,

            updated_by: STATE.currentUser.id,
            updated_at: new Date().toISOString()
        };
    }


    // -----------------------------------------------------
    // 44. MENAMBAHKAN REKENING BARU
    // -----------------------------------------------------

    async function createPaymentMethod(formData) {
        ensureAdminAccess();

        const payload = buildInsertPayload(formData);

        const {
            data,
            error
        } = await STATE.supabase
            .from(CONFIG.TABLE)
            .insert(payload)
            .select()
            .single();

        if (error) {
            throw error;
        }

        if (!data || !data.id) {
            throw new Error(
                "Supabase tidak mengembalikan data rekening yang berhasil dibuat."
            );
        }

        logInfo(
            "Rekening baru berhasil ditambahkan:",
            data.id
        );

        return data;
    }


    // -----------------------------------------------------
    // 45. MEMPERBARUI REKENING
    // -----------------------------------------------------

    async function updatePaymentMethod(methodId, formData) {
        ensureAdminAccess();

        if (!methodId) {
            throw new Error(
                "ID rekening untuk diperbarui tidak ditemukan."
            );
        }

        const existingMethod =
            findPaymentMethod(methodId);

        if (!existingMethod) {
            throw new Error(
                "Rekening yang akan diperbarui tidak ditemukan dalam daftar."
            );
        }

        const payload = buildUpdatePayload(formData);

        const {
            data,
            error
        } = await STATE.supabase
            .from(CONFIG.TABLE)
            .update(payload)
            .eq("id", methodId)
            .select()
            .single();

        if (error) {
            throw error;
        }

        if (!data || !data.id) {
            throw new Error(
                "Perubahan rekening tidak dapat dikonfirmasi dari Supabase."
            );
        }

        logInfo(
            "Rekening berhasil diperbarui:",
            data.id
        );

        return data;
    }
   
    // -----------------------------------------------------
    // 46. PROSES SIMPAN FORM REKENING + LOGO
    // -----------------------------------------------------

    async function submitPaymentMethodForm(event) {
        if (event) {
            event.preventDefault();
        }

        if (STATE.isSaving) return;

        const submitButton = DOM.formSubmit;

        const isEditing = Boolean(STATE.editingId);

        let methodSaved = false;

        let savedMethod = null;

        try {
            ensureAdminAccess();

            hideAlert();

            const formData =
                getPaymentMethodFormData();

            STATE.isSaving = true;

            setButtonLoading(
                submitButton,
                true,
                isEditing
                    ? "Menyimpan perubahan..."
                    : "Menambahkan rekening..."
            );


            // -------------------------------------------------
            // 46.1 SIMPAN DATA REKENING
            // -------------------------------------------------

            if (isEditing) {
                savedMethod = await updatePaymentMethod(
                    STATE.editingId,
                    formData
                );

            } else {
                savedMethod = await createPaymentMethod(
                    formData
                );
            }

            if (!savedMethod || !savedMethod.id) {
                throw new Error(
                    "ID rekening tidak tersedia setelah penyimpanan."
                );
            }

            methodSaved = true;


            // -------------------------------------------------
            // 46.2 PASTIKAN ID REKENING TERSIMPAN DI FORM
            // -------------------------------------------------

            STATE.editingId = savedMethod.id;

            STATE.existingLogoPath =
                savedMethod.logo_path || null;

            STATE.removeExistingLogo = false;

            if (DOM.methodId) {
                DOM.methodId.value = savedMethod.id;
            }


            // -------------------------------------------------
            // 46.3 PROSES LOGO JIKA DIPILIH / DIHAPUS
            // -------------------------------------------------

            const logoResult = await savePaymentMethodLogo(
                savedMethod.id
            );


            // -------------------------------------------------
            // 46.4 MUAT ULANG DAFTAR REKENING
            // -------------------------------------------------

            await loadPaymentMethods({
                silent: true
            });


            // -------------------------------------------------
            // 46.5 BERSIHKAN FORM SETELAH BERHASIL
            // -------------------------------------------------

            clearForm();

            setLogoStatus(
                logoResult.changed
                    ? "Data rekening dan logo berhasil disimpan."
                    : "Data rekening berhasil disimpan.",
                "success"
            );

            showAlert(
                isEditing
                    ? "Perubahan rekening berhasil disimpan."
                    : "Rekening pembayaran baru berhasil ditambahkan.",
                "success"
            );

            logInfo(
                "Penyimpanan rekening dan proses logo selesai:",
                {
                    id: savedMethod.id,
                    logoChanged: logoResult.changed,
                    logoPath: logoResult.logo_path
                }
            );

        } catch (error) {
            logError(
                "Proses penyimpanan rekening atau logo gagal.",
                error
            );

            const message = getErrorMessage(error);

            if (methodSaved) {
                showAlert(
                    "Data rekening berhasil disimpan, tetapi proses logo gagal: " +
                    message +
                    " Silakan periksa logo lalu tekan Simpan Perubahan untuk mencoba kembali.",
                    "warning"
                );

                // Pertahankan mode edit agar pengguna tidak
                // membuat rekening duplikat saat mencoba ulang.
                if (savedMethod && savedMethod.id) {
                    STATE.editingId = savedMethod.id;

                    if (DOM.methodId) {
                        DOM.methodId.value = savedMethod.id;
                    }
                }

            } else if (
                message.toLowerCase().includes("duplicate") ||
                message.toLowerCase().includes("unique")
            ) {
                showAlert(
                    "Nomor rekening atau E-Wallet tersebut sudah terdaftar.",
                    "warning"
                );

            } else {
                showAlert(
                    "Gagal menyimpan rekening: " + message,
                    "error"
                );
            }

        } finally {
            STATE.isSaving = false;

            setButtonLoading(
                submitButton,
                false
            );
        }
    }


    // -----------------------------------------------------
    // 47. MEMPERBARUI STATUS AKTIF REKENING
    // -----------------------------------------------------

    async function updatePaymentMethodStatus(
        methodId,
        isActive
    ) {
        ensureAdminAccess();

        if (!methodId) {
            throw new Error(
                "ID rekening tidak ditemukan."
            );
        }

        const method = findPaymentMethod(methodId);

        if (!method) {
            throw new Error(
                "Data rekening tidak ditemukan."
            );
        }

        if (typeof isActive !== "boolean") {
            throw new Error(
                "Status rekening tidak valid."
            );
        }

        const {
            data,
            error
        } = await STATE.supabase
            .from(CONFIG.TABLE)
            .update({
                is_active: isActive,
                updated_by: STATE.currentUser.id,
                updated_at: new Date().toISOString()
            })
            .eq("id", methodId)
            .select()
            .single();

        if (error) {
            throw error;
        }

        if (!data || !data.id) {
            throw new Error(
                "Perubahan status rekening belum dapat dikonfirmasi."
            );
        }

        logInfo(
            isActive
                ? "Rekening berhasil diaktifkan:"
                : "Rekening berhasil dinonaktifkan:",
            methodId
        );

        return data;
    }

// -----------------------------------------------------
// 48. KONFIRMASI PERUBAHAN STATUS
// MODAL KONFIRMASI PROFESIONAL TARBIYAH
// -----------------------------------------------------

function confirmStatusChange(method, nextStatus) {
    return new Promise((resolve) => {

        const isActivating = Boolean(nextStatus);

        const provider = String(
            method?.provider_name || "Rekening"
        );

        const account = String(
            method?.account_number || "-"
        );

        // -------------------------------------------------
        // 1. CSS MODAL
        // -------------------------------------------------

        if (!document.getElementById("donation-confirm-modal-style")) {

            const style = document.createElement("style");

            style.id = "donation-confirm-modal-style";

            style.textContent = `
                .donation-confirm-overlay {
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
                    animation: donationConfirmFade .2s ease;
                }

                .donation-confirm-dialog {
                    width: 100%;
                    max-width: 390px;
                    padding: 26px 22px 22px;
                    box-sizing: border-box;
                    border-radius: 22px;
                    background: var(--card-bg, var(--surface, #111827));
                    color: var(--text-primary, #f8fafc);
                    border: 1px solid var(--border-color, rgba(148,163,184,.25));
                    box-shadow: 0 25px 70px rgba(0,0,0,.35);
                    text-align: center;
                    animation: donationConfirmUp .25s ease;
                }

                .donation-confirm-icon {
                    width: 66px;
                    height: 66px;
                    margin: 0 auto 17px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    border-radius: 50%;
                    font-size: 29px;
                    font-weight: 800;
                }

                .donation-confirm-icon.activate {
                    color: #10b981;
                    background: rgba(16,185,129,.13);
                    border: 1px solid rgba(16,185,129,.3);
                }

                .donation-confirm-icon.deactivate {
                    color: #f59e0b;
                    background: rgba(245,158,11,.13);
                    border: 1px solid rgba(245,158,11,.3);
                }

                .donation-confirm-title {
                    margin: 0 0 9px;
                    font-size: 20px;
                    font-weight: 800;
                    line-height: 1.35;
                }

                .donation-confirm-description {
                    margin: 0 0 18px;
                    color: var(--text-secondary, #94a3b8);
                    font-size: 13px;
                    line-height: 1.7;
                }

                .donation-confirm-account {
                    padding: 13px;
                    margin-bottom: 20px;
                    border-radius: 13px;
                    background: var(--surface-hover, rgba(148,163,184,.1));
                    border: 1px solid var(--border-color, rgba(148,163,184,.2));
                    text-align: left;
                }

                .donation-confirm-account-label {
                    display: block;
                    margin-bottom: 5px;
                    color: var(--text-secondary, #94a3b8);
                    font-size: 11px;
                    font-weight: 700;
                    text-transform: uppercase;
                    letter-spacing: .5px;
                }

                .donation-confirm-account-name {
                    display: block;
                    font-size: 15px;
                    font-weight: 800;
                    overflow-wrap: anywhere;
                }

                .donation-confirm-account-number {
                    display: block;
                    margin-top: 4px;
                    color: var(--text-secondary, #94a3b8);
                    font-size: 13px;
                    overflow-wrap: anywhere;
                }

                .donation-confirm-actions {
                    display: flex;
                    gap: 10px;
                }

                .donation-confirm-button {
                    flex: 1;
                    min-height: 45px;
                    padding: 10px 12px;
                    border: 0;
                    border-radius: 12px;
                    font: inherit;
                    font-size: 13px;
                    font-weight: 800;
                    cursor: pointer;
                    transition: .2s ease;
                }

                .donation-confirm-button:hover {
                    filter: brightness(1.08);
                    transform: translateY(-1px);
                }

                .donation-confirm-cancel {
                    color: var(--text-primary, #f8fafc);
                    background: var(--surface-hover, #334155);
                    border: 1px solid var(--border-color, #475569);
                }

                .donation-confirm-submit.activate {
                    color: #fff;
                    background: #059669;
                }

                .donation-confirm-submit.deactivate {
                    color: #fff;
                    background: #d97706;
                }

                .donation-confirm-button:focus-visible {
                    outline: 3px solid #34d399;
                    outline-offset: 3px;
                }

                @keyframes donationConfirmFade {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }

                @keyframes donationConfirmUp {
                    from {
                        opacity: 0;
                        transform: translateY(15px) scale(.97);
                    }
                    to {
                        opacity: 1;
                        transform: translateY(0) scale(1);
                    }
                }

                @media (max-width: 420px) {
                    .donation-confirm-dialog {
                        padding: 23px 17px 18px;
                        border-radius: 18px;
                    }
                }

                @media (prefers-reduced-motion: reduce) {
                    .donation-confirm-overlay,
                    .donation-confirm-dialog {
                        animation: none;
                    }
                }
            `;

            document.head.appendChild(style);
        }

        // -------------------------------------------------
        // 2. BUAT ELEMEN MODAL
        // -------------------------------------------------

        const overlay = document.createElement("div");

        overlay.className = "donation-confirm-overlay";

        overlay.setAttribute("role", "presentation");

        const dialog = document.createElement("div");

        dialog.className = "donation-confirm-dialog";

        dialog.setAttribute("role", "alertdialog");
        dialog.setAttribute("aria-modal", "true");
        dialog.setAttribute("aria-labelledby", "donationConfirmTitle");
        dialog.setAttribute("aria-describedby", "donationConfirmDescription");

        const icon = document.createElement("div");

        icon.className =
            "donation-confirm-icon " +
            (isActivating ? "activate" : "deactivate");

        icon.textContent = isActivating ? "✓" : "!";

        const title = document.createElement("h3");

        title.id = "donationConfirmTitle";

        title.className = "donation-confirm-title";

        title.textContent = isActivating
            ? "Aktifkan Rekening?"
            : "Nonaktifkan Rekening?";

        const description = document.createElement("p");

        description.id = "donationConfirmDescription";

        description.className = "donation-confirm-description";

        description.textContent = isActivating
            ? "Rekening ini akan diaktifkan dan dapat digunakan sebagai tujuan pembayaran donasi."
            : "Rekening ini tidak akan ditampilkan sebagai tujuan pembayaran aktif. Data rekening tetap tersimpan dan tidak dihapus.";

        // -------------------------------------------------
        // 3. INFORMASI REKENING
        // -------------------------------------------------

        const accountBox = document.createElement("div");

        accountBox.className = "donation-confirm-account";

        const accountLabel = document.createElement("span");

        accountLabel.className = "donation-confirm-account-label";

        accountLabel.textContent = "Rekening yang dipilih";

        const accountName = document.createElement("strong");

        accountName.className = "donation-confirm-account-name";

        accountName.textContent = provider;

        const accountNumber = document.createElement("span");

        accountNumber.className = "donation-confirm-account-number";

        accountNumber.textContent = account;

        accountBox.append(
            accountLabel,
            accountName,
            accountNumber
        );

        // -------------------------------------------------
        // 4. TOMBOL AKSI
        // -------------------------------------------------

        const actions = document.createElement("div");

        actions.className = "donation-confirm-actions";

        const cancelButton = document.createElement("button");

        cancelButton.type = "button";

        cancelButton.className =
            "donation-confirm-button donation-confirm-cancel";

        cancelButton.textContent = "Batalkan";

        const confirmButton = document.createElement("button");

        confirmButton.type = "button";

        confirmButton.className =
            "donation-confirm-button donation-confirm-submit " +
            (isActivating ? "activate" : "deactivate");

        confirmButton.textContent = isActivating
            ? "Ya, Aktifkan"
            : "Ya, Nonaktifkan";

        actions.append(
            cancelButton,
            confirmButton
        );

        dialog.append(
            icon,
            title,
            description,
            accountBox,
            actions
        );

        overlay.appendChild(dialog);

        // -------------------------------------------------
        // 5. PROSES TUTUP MODAL
        // -------------------------------------------------

        let completed = false;

        const previousOverflow = document.body.style.overflow;

        function closeModal(result) {

            if (completed) return;

            completed = true;

            document.removeEventListener(
                "keydown",
                handleKeydown
            );

            overlay.remove();

            document.body.style.overflow = previousOverflow;

            resolve(result);
        }

        function handleKeydown(event) {

            if (event.key === "Escape") {
                event.preventDefault();
                closeModal(false);
            }

            if (event.key === "Tab") {
                event.preventDefault();

                if (document.activeElement === confirmButton) {
                    cancelButton.focus();
                } else {
                    confirmButton.focus();
                }
            }
        }

        cancelButton.addEventListener("click", () => {
            closeModal(false);
        });

        confirmButton.addEventListener("click", () => {
            closeModal(true);
        });

        overlay.addEventListener("click", (event) => {

            if (event.target === overlay) {
                closeModal(false);
            }

        });

        document.addEventListener(
            "keydown",
            handleKeydown
        );

        // -------------------------------------------------
        // 6. TAMPILKAN MODAL
        // -------------------------------------------------

        document.body.appendChild(overlay);

        document.body.style.overflow = "hidden";

        confirmButton.focus();

    });
}

// -----------------------------------------------------
// 49. PROSES AKTIVASI / NONAKTIVASI
// -----------------------------------------------------

async function togglePaymentMethodStatus(methodId) {
    try {
        ensureAdminAccess();

        const method = findPaymentMethod(methodId);

        if (!method) {
            throw new Error(
                "Rekening tidak ditemukan."
            );
        }

        const nextStatus = !method.is_active;

        // Konfirmasi sebelum mengubah status.
       const isConfirmed = await confirmStatusChange(
       method,
       nextStatus
       );

       if (!isConfirmed) {
       return;
       } 

        hideAlert();

        // 1. Simpan perubahan status ke database.
        await updatePaymentMethodStatus(
            methodId,
            nextStatus
        );

        // 2. Perubahan database sudah berhasil.
        // Tampilkan pemberitahuan sebelum memuat ulang daftar.
        showAlert(
            nextStatus
                ? "Rekening berhasil diaktifkan."
                : "Rekening berhasil dinonaktifkan. Data tetap tersimpan.",
            "success"
        );

        // 3. Muat ulang daftar secara terpisah.
        // Kegagalan memuat daftar tidak boleh dianggap
        // sebagai kegagalan perubahan status database.
        try {
            await loadPaymentMethods({
                silent: true
            });

            showAlert(
                nextStatus
                    ? "Rekening berhasil diaktifkan dan daftar telah diperbarui."
                    : "Rekening berhasil dinonaktifkan. Data tetap tersimpan dan daftar telah diperbarui.",
                "success"
            );

        } catch (reloadError) {
            logError(
                "Status rekening berhasil diubah, tetapi daftar gagal dimuat ulang.",
                reloadError
            );

            showAlert(
                nextStatus
                    ? "Status rekening berhasil diaktifkan, tetapi daftar belum berhasil diperbarui. Silakan tekan tombol Muat Ulang."
                    : "Status rekening berhasil dinonaktifkan dan data tetap tersimpan, tetapi daftar belum berhasil diperbarui. Silakan tekan tombol Muat Ulang.",
                "warning"
            );
        }

    } catch (error) {
        logError(
            "Gagal mengubah status rekening.",
            error
        );

        showAlert(
            "Perubahan status rekening gagal: " +
            getErrorMessage(error),
            "error"
        );
    }
}

    // -----------------------------------------------------
    // 50. PENGAMAN STATUS REKENING
    // -----------------------------------------------------

    function isPaymentMethodActive(methodId) {
        const method = findPaymentMethod(methodId);

        return method
            ? method.is_active === true
            : false;
    }


    // -----------------------------------------------------
    // 51. PEMERIKSAAN SEBELUM MENONAKTIFKAN
    // -----------------------------------------------------

    function canDeactivatePaymentMethod(methodId) {
        ensureAdminAccess();

        const method = findPaymentMethod(methodId);

        if (!method) {
            return {
                allowed: false,
                reason: "Rekening tidak ditemukan."
            };
        }

        if (method.is_active !== true) {
            return {
                allowed: false,
                reason: "Rekening sudah dalam keadaan nonaktif."
            };
        }

        return {
            allowed: true,
            reason: null
        };
    }


    
    // -----------------------------------------------------
    // 52. EVENT TOMBOL EDIT DAN STATUS REKENING
    // -----------------------------------------------------

    function handleMethodListClick(event) {
        const button = event.target.closest(
            "button[data-action][data-id]"
        );

        if (!button || !DOM.methodList.contains(button)) {
            return;
        }

        const action = button.dataset.action;
        const methodId = button.dataset.id;

        if (!methodId) return;

        if (action === "edit") {
            startEditPaymentMethod(methodId);
            return;
        }

        if (action === "toggle") {
            togglePaymentMethodStatus(methodId);
            return;
        }

        logInfo(
            "Aksi tombol tidak dikenali:",
            action
        );
    }


    // -----------------------------------------------------
    // 53. EVENT FILTER JENIS PEMBAYARAN
    // -----------------------------------------------------

    function handleProviderTypeFilter() {
        if (!DOM.filterType) return;

        const selectedType = cleanInput(
            DOM.filterType.value
        );

        const allowedTypes = [
            "all",
            CONFIG.PROVIDER_TYPES.BANK,
            CONFIG.PROVIDER_TYPES.E_WALLET
        ];

        STATE.selectedProviderType =
            allowedTypes.includes(selectedType)
                ? selectedType
                : "all";

        applyFilters();
    }


    // -----------------------------------------------------
    // 54. EVENT FILTER STATUS REKENING
    // -----------------------------------------------------

    function handleStatusFilter() {
        if (!DOM.filterStatus) return;

        const selectedStatus = cleanInput(
            DOM.filterStatus.value
        );

        const allowedStatuses = [
            "all",
            "active",
            "inactive"
        ];

        STATE.selectedStatus =
            allowedStatuses.includes(selectedStatus)
                ? selectedStatus
                : "all";

        applyFilters();
    }


    // -----------------------------------------------------
    // 55. EVENT SUBMIT FORM
    // -----------------------------------------------------

    function handleFormSubmit(event) {
        submitPaymentMethodForm(event);
    }


    // -----------------------------------------------------
    // 56. EVENT BATAL EDIT
    // -----------------------------------------------------

    function handleCancelEdit() {
        cancelEditPaymentMethod();
    }


    // -----------------------------------------------------
    // 57. EVENT RESET FORM
    // -----------------------------------------------------

    function handleFormReset() {
        // Tunggu browser menyelesaikan reset form.
        window.setTimeout(() => {
            resetEditingState();

            if (DOM.formTitle) {
                DOM.formTitle.textContent =
                    "Tambah Rekening Pembayaran";
            }

            if (DOM.formSubmit) {
                DOM.formSubmit.textContent =
                    "Simpan Rekening";
            }

            if (DOM.formCancel) {
                DOM.formCancel.hidden = true;
            }

            hideAlert();
        }, 0);
    }


    // -----------------------------------------------------
    // 58. EVENT TOMBOL REFRESH
    // -----------------------------------------------------

    async function handleRefresh() {
        if (STATE.isLoading) return;

        try {
            hideAlert();

            await loadPaymentMethods();

            showAlert(
                "Daftar rekening berhasil diperbarui.",
                "success"
            );

        } catch (error) {
            logError(
                "Refresh daftar rekening gagal.",
                error
            );
        }
    }


    // -----------------------------------------------------
    // 59. MEMASANG EVENT LISTENER FORM
    // -----------------------------------------------------

    function bindFormEvents() {
        if (DOM.form) {
            DOM.form.addEventListener(
                "submit",
                handleFormSubmit
            );

            DOM.form.addEventListener(
                "reset",
                handleFormReset
            );
        }

        if (DOM.formCancel) {
            DOM.formCancel.addEventListener(
                "click",
                handleCancelEdit
            );
        }

        if (DOM.formReset) {
            DOM.formReset.addEventListener(
                "click",
                handleFormReset
            );
        }

               // -------------------------------------------------
        // EVENT LISTENER UPLOAD LOGO BANK / E-WALLET
        // -------------------------------------------------

        if (DOM.paymentMethodLogo) {
            DOM.paymentMethodLogo.addEventListener(
                "change",
                handleLogoFileSelection
            );
        }

        // -------------------------------------------------
        // EVENT LISTENER HAPUS LOGO
        // -------------------------------------------------

        if (DOM.removePaymentMethodLogo) {
            DOM.removePaymentMethodLogo.addEventListener(
                "click",
                function (event) {
                    event.preventDefault();
                    markExistingLogoForRemoval();
                }
            );
        }
    }


    // -----------------------------------------------------
    // 60. MEMASANG EVENT LISTENER DAFTAR REKENING
    // -----------------------------------------------------

    function bindListEvents() {
        if (DOM.methodList) {
            DOM.methodList.addEventListener(
                "click",
                handleMethodListClick
            );
        }

        if (DOM.filterType) {
            DOM.filterType.addEventListener(
                "change",
                handleProviderTypeFilter
            );
        }

        if (DOM.filterStatus) {
            DOM.filterStatus.addEventListener(
                "change",
                handleStatusFilter
            );
        }

        if (DOM.refreshButton) {
            DOM.refreshButton.addEventListener(
                "click",
                handleRefresh
            );
        }
    }


    // -----------------------------------------------------
    // 61. MEMASANG SELURUH EVENT LISTENER
    // -----------------------------------------------------

    function bindEvents() {
        bindFormEvents();

        bindListEvents();

        logInfo(
            "Seluruh event listener berhasil dipasang."
        );
    }


    
    // -----------------------------------------------------
    // 62. INISIALISASI MODUL
    // -----------------------------------------------------

    async function init() {
        if (STATE.initialized) {
            logInfo("Modul sudah pernah diinisialisasi.");
            return;
        }

        try {
            logInfo(
                "Memulai inisialisasi Pengaturan Donasi TARBIYAH."
            );

            setStatus(STATUS.INITIALIZING);

            // A. Inisialisasi elemen halaman.

            initDOM();

            // B. Pastikan elemen HTML wajib tersedia.

            if (!validateDOM()) {
                throw new Error(
                    "Struktur HTML halaman pengaturan belum lengkap."
                );
            }

            // C. Periksa session dan hak akses.

            const hasAccess =
                await validateAdminAccess();

            if (!hasAccess) {
                return;
            }

            // D. Pasang listener autentikasi.

            bindAuthStateListener();

            // E. Pasang event handler halaman.

            bindEvents();

            // F. Ambil data rekening dari Supabase.

            await loadPaymentMethods();

            // G. Atur form awal.

            setCreateMode();

            // H. Tandai modul siap digunakan.

            STATE.initialized = true;

            setStatus(STATUS.READY);

            logInfo(
                "Pengaturan Donasi TARBIYAH berhasil diinisialisasi."
            );

        } catch (error) {
            setStatus(STATUS.ERROR);

            logError(
                "Inisialisasi modul gagal.",
                error
            );

            showAlert(
                "Modul pengaturan donasi gagal dijalankan: " +
                getErrorMessage(error),
                "error"
            );

        } finally {
            setLoading(false);
        }
    }


    // -----------------------------------------------------
    // 63. INISIALISASI SAAT DOM SIAP
    // -----------------------------------------------------

    function startModule() {
        if (document.readyState === "loading") {
            document.addEventListener(
                "DOMContentLoaded",
                init,
                { once: true }
            );

            return;
        }

        init();
    }


    // -----------------------------------------------------
    // 64. PUBLIKASI API MODUL
    // -----------------------------------------------------

    window.TARBIYAH_DONASI_SETTINGS = {
        init,

        reload: loadPaymentMethods,

        getState() {
            return {
                status: STATE.status,
                currentRole: STATE.currentRole,
                totalMethods: STATE.paymentMethods.length,
                filteredMethods: STATE.filteredMethods.length,
                initialized: STATE.initialized
            };
        },

        getPaymentMethods() {
            return STATE.paymentMethods.map(
                method => ({ ...method })
            );
        }
    };


    // -----------------------------------------------------
    // 65. JALANKAN MODUL
    // -----------------------------------------------------

    startModule();


    // -----------------------------------------------------
    // AKHIR BLOK 10
    // AKHIR FILE js/donasi-pengaturan.js
    // -----------------------------------------------------

})();


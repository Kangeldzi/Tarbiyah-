/* =========================================================
   TARBIYAH — TUGAS DAKWAH
   File: css/tugas-dakwah.css
   Version: 1.0.0
   ========================================================= */

.dakwah-page {
  --dakwah-primary: var(--primary-color, #059669);
  --dakwah-primary-dark: var(--primary-dark, #047857);
  --dakwah-bg: var(--bg-primary, #f8fafc);
  --dakwah-card: var(--bg-secondary, #ffffff);
  --dakwah-text: var(--text-primary, #1e293b);
  --dakwah-muted: var(--text-secondary, #64748b);
  --dakwah-border: var(--border-color, #e2e8f0);
  --dakwah-radius: 16px;

  color: var(--dakwah-text);
}

/* =========================================================
   MAIN CONTENT
   ========================================================= */

.dakwah-page .dakwah-container {
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  padding: 24px;
}

.dakwah-page .dakwah-section {
  margin-bottom: 24px;
}

.dakwah-page .dakwah-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.dakwah-page .dakwah-section-title {
  margin: 0;
  font-size: 18px;
  font-weight: 750;
  color: var(--dakwah-text);
}

.dakwah-page .dakwah-section-description {
  margin: 5px 0 0;
  color: var(--dakwah-muted);
  font-size: 13px;
  line-height: 1.6;
}

/* =========================================================
   HERO
   ========================================================= */

.dakwah-page .dakwah-hero {
  position: relative;
  overflow: hidden;
  padding: 28px;
  margin-bottom: 24px;
  border: 1px solid rgba(5, 150, 105, 0.18);
  border-radius: 22px;
  background:
    radial-gradient(
      circle at 90% 10%,
      rgba(16, 185, 129, 0.2),
      transparent 35%
    ),
    linear-gradient(
      135deg,
      rgba(5, 150, 105, 0.12),
      rgba(16, 185, 129, 0.04)
    );
}

.dakwah-page .dakwah-hero-content {
  position: relative;
  z-index: 1;
  max-width: 720px;
}

.dakwah-page .dakwah-hero h1 {
  margin: 0 0 10px;
  font-size: clamp(23px, 4vw, 32px);
  line-height: 1.25;
  font-weight: 800;
  color: var(--dakwah-text);
}

.dakwah-page .dakwah-hero p {
  max-width: 650px;
  margin: 0;
  color: var(--dakwah-muted);
  font-size: 14px;
  line-height: 1.75;
}

.dakwah-page .dakwah-hero-icon {
  position: absolute;
  right: 28px;
  top: 50%;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 92px;
  height: 92px;
  border-radius: 24px;
  background: rgba(5, 150, 105, 0.12);
  color: var(--dakwah-primary);
  font-size: 42px;
}

/* =========================================================
   ALERT / NOTIFICATION
   ========================================================= */

.dakwah-page #dakwahAlert {
  display: none;
  padding: 13px 16px;
  margin-bottom: 18px;
  border: 1px solid var(--dakwah-border);
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.6;
}

.dakwah-page #dakwahAlert.show {
  display: block;
  animation: dakwahFadeIn 0.25s ease;
}

.dakwah-page #dakwahAlert.success {
  color: #047857;
  background: rgba(16, 185, 129, 0.1);
  border-color: rgba(16, 185, 129, 0.3);
}

.dakwah-page #dakwahAlert.error {
  color: #b91c1c;
  background: rgba(239, 68, 68, 0.08);
  border-color: rgba(239, 68, 68, 0.25);
}

.dakwah-page #dakwahAlert.warning {
  color: #92400e;
  background: rgba(245, 158, 11, 0.1);
  border-color: rgba(245, 158, 11, 0.3);
}

.dakwah-page #dakwahAlert.info {
  color: #1d4ed8;
  background: rgba(59, 130, 246, 0.08);
  border-color: rgba(59, 130, 246, 0.25);
}

/* =========================================================
   STATISTICS
   ========================================================= */

.dakwah-page .dakwah-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 26px;
}

.dakwah-page .dakwah-stat-card {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--dakwah-border);
  border-radius: var(--dakwah-radius);
  background: var(--dakwah-card);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.035);
  transition:
    transform 0.2s ease,
    box-shadow 0.2s ease;
}

.dakwah-page .dakwah-stat-card:hover {
  transform: translateY(-3px);
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.07);
}

.dakwah-page .dakwah-stat-icon {
  flex: 0 0 46px;
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  font-size: 21px;
}

.dakwah-page .dakwah-stat-icon.total {
  color: #047857;
  background: rgba(16, 185, 129, 0.13);
}

.dakwah-page .dakwah-stat-icon.invited {
  color: #2563eb;
  background: rgba(59, 130, 246, 0.12);
}

.dakwah-page .dakwah-stat-icon.interested {
  color: #b45309;
  background: rgba(245, 158, 11, 0.13);
}

.dakwah-page .dakwah-stat-icon.joined {
  color: #7c3aed;
  background: rgba(139, 92, 246, 0.13);
}

.dakwah-page .dakwah-stat-info {
  min-width: 0;
}

.dakwah-page .dakwah-stat-number {
  display: block;
  margin: 0;
  font-size: 25px;
  line-height: 1.2;
  font-weight: 800;
  color: var(--dakwah-text);
  font-variant-numeric: tabular-nums;
}

.dakwah-page .dakwah-stat-label {
  display: block;
  margin-top: 5px;
  color: var(--dakwah-muted);
  font-size: 12px;
  font-weight: 600;
}

/* =========================================================
   PANELS / CARDS
   ========================================================= */

.dakwah-page .dakwah-card {
  padding: 22px;
  border: 1px solid var(--dakwah-border);
  border-radius: var(--dakwah-radius);
  background: var(--dakwah-card);
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.035);
}

.dakwah-page .dakwah-card + .dakwah-card {
  margin-top: 20px;
}

/* =========================================================
   FORM
   ========================================================= */

.dakwah-page .dakwah-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 17px;
}

.dakwah-page .dakwah-field {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 7px;
}

.dakwah-page .dakwah-field.full {
  grid-column: 1 / -1;
}

.dakwah-page .dakwah-field label {
  color: var(--dakwah-text);
  font-size: 13px;
  font-weight: 700;
}

.dakwah-page .dakwah-field label .required {
  color: #dc2626;
}

.dakwah-page .dakwah-field input,
.dakwah-page .dakwah-field select,
.dakwah-page .dakwah-field textarea {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 11px 13px;
  border: 1px solid var(--dakwah-border);
  border-radius: 11px;
  outline: none;
  background: var(--dakwah-bg);
  color: var(--dakwah-text);
  font-family: inherit;
  font-size: 14px;
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}

.dakwah-page .dakwah-field textarea {
  min-height: 100px;
  resize: vertical;
  line-height: 1.6;
}

.dakwah-page .dakwah-field input:focus,
.dakwah-page .dakwah-field select:focus,
.dakwah-page .dakwah-field textarea:focus {
  border-color: var(--dakwah-primary);
  box-shadow: 0 0 0 3px rgba(5, 150, 105, 0.12);
}

.dakwah-page .dakwah-field input:disabled,
.dakwah-page .dakwah-field select:disabled,
.dakwah-page .dakwah-field textarea:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.dakwah-page .dakwah-field input::placeholder,
.dakwah-page .dakwah-field textarea::placeholder {
  color: var(--dakwah-muted);
  opacity: 0.75;
}

.dakwah-page .dakwah-field-hint {
  color: var(--dakwah-muted);
  font-size: 11px;
  line-height: 1.5;
}

/* =========================================================
   PARTICIPANTS
   ========================================================= */

.dakwah-page .dakwah-participants {
  margin-top: 24px;
  padding-top: 21px;
  border-top: 1px solid var(--dakwah-border);
}

.dakwah-page .dakwah-participant-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.dakwah-page .dakwah-participant-header h3 {
  margin: 0;
  color: var(--dakwah-text);
  font-size: 15px;
  font-weight: 750;
}

.dakwah-page .dakwah-participant-count {
  color: var(--dakwah-muted);
  font-size: 12px;
  font-weight: 600;
}

.dakwah-page #participantInputs {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dakwah-page .dakwah-participant-row {
  display: flex;
  align-items: center;
  gap: 9px;
}

.dakwah-page .dakwah-participant-row input {
  flex: 1;
  min-width: 0;
  min-height: 43px;
  padding: 10px 13px;
  border: 1px solid var(--dakwah-border);
  border-radius: 10px;
  outline: none;
  background: var(--dakwah-bg);
  color: var(--dakwah-text);
  font-family: inherit;
  font-size: 14px;
}

.dakwah-page .dakwah-participant-row input:focus {
  border-color: var(--dakwah-primary);
  box-shadow: 0 0 0 3px rgba(5, 150, 105, 0.1);
}

.dakwah-page .dakwah-remove-participant {
  flex: 0 0 38px;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 1px solid rgba(239, 68, 68, 0.25);
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.08);
  color: #dc2626;
  cursor: pointer;
  font-size: 18px;
  transition: background 0.2s ease;
}

.dakwah-page .dakwah-remove-participant:hover {
  background: rgba(239, 68, 68, 0.16);
}

.dakwah-page #addParticipant {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 39px;
  padding: 8px 13px;
  margin-top: 12px;
  border: 1px dashed var(--dakwah-primary);
  border-radius: 10px;
  background: rgba(5, 150, 105, 0.06);
  color: var(--dakwah-primary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.2s ease;
}

.dakwah-page #addParticipant:hover {
  background: rgba(5, 150, 105, 0.13);
}

/* =========================================================
   BUTTONS
   ========================================================= */

.dakwah-page .dakwah-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 22px;
}

.dakwah-page .dakwah-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 43px;
  padding: 10px 17px;
  border: 1px solid transparent;
  border-radius: 11px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
  transition:
    transform 0.2s ease,
    background 0.2s ease,
    box-shadow 0.2s ease;
}

.dakwah-page .dakwah-btn:hover {
  transform: translateY(-1px);
}

.dakwah-page .dakwah-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
  transform: none;
}

.dakwah-page .dakwah-btn-primary {
  background: var(--dakwah-primary);
  color: #ffffff;
  box-shadow: 0 4px 10px rgba(5, 150, 105, 0.18);
}

.dakwah-page .dakwah-btn-primary:hover {
  background: var(--dakwah-primary-dark);
}

.dakwah-page .dakwah-btn-secondary {
  border-color: var(--dakwah-border);
  background: var(--dakwah-card);
  color: var(--dakwah-text);
}

.dakwah-page .dakwah-btn-secondary:hover {
  background: var(--dakwah-bg);
}

.dakwah-page .dakwah-btn-danger {
  border-color: rgba(239, 68, 68, 0.25);
  background: rgba(239, 68, 68, 0.08);
  color: #dc2626;
}

/* =========================================================
   HISTORY / FILTER
   ========================================================= */

.dakwah-page .dakwah-history-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 17px;
}

.dakwah-page .dakwah-search {
  flex: 1;
  min-width: 0;
}

.dakwah-page .dakwah-search input,
.dakwah-page .dakwah-filter select {
  width: 100%;
  min-height: 42px;
  padding: 9px 12px;
  border: 1px solid var(--dakwah-border);
  border-radius: 10px;
  outline: none;
  background: var(--dakwah-bg);
  color: var(--dakwah-text);
  font-family: inherit;
  font-size: 13px;
}

.dakwah-page .dakwah-search input:focus,
.dakwah-page .dakwah-filter select:focus {
  border-color: var(--dakwah-primary);
  box-shadow: 0 0 0 3px rgba(5, 150, 105, 0.1);
}

.dakwah-page .dakwah-filter {
  flex: 0 0 190px;
}

.dakwah-page #refreshDakwah {
  flex: 0 0 42px;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 1px solid var(--dakwah-border);
  border-radius: 10px;
  background: var(--dakwah-card);
  color: var(--dakwah-text);
  cursor: pointer;
  font-size: 17px;
}

.dakwah-page #refreshDakwah:hover {
  color: var(--dakwah-primary);
  border-color: var(--dakwah-primary);
}

/* =========================================================
   TASK LIST
   ========================================================= */

.dakwah-page #dakwahList {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dakwah-page .dakwah-task-card {
  overflow: hidden;
  border: 1px solid var(--dakwah-border);
  border-radius: 15px;
  background: var(--dakwah-card);
}

.dakwah-page .dakwah-task-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 17px 18px;
  border-bottom: 1px solid var(--dakwah-border);
}

.dakwah-page .dakwah-task-title {
  margin: 0;
  color: var(--dakwah-text);
  font-size: 15px;
  font-weight: 750;
}

.dakwah-page .dakwah-task-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 7px 13px;
  margin-top: 9px;
  color: var(--dakwah-muted);
  font-size: 12px;
  line-height: 1.6;
}

.dakwah-page .dakwah-task-meta span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dakwah-page .dakwah-task-body {
  padding: 16px 18px;
}

.dakwah-page .dakwah-task-notes {
  margin: 0 0 15px;
  color: var(--dakwah-muted);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.dakwah-page .dakwah-task-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 15px;
}

.dakwah-page .dakwah-count-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 20px;
  background: var(--dakwah-bg);
  color: var(--dakwah-muted);
  font-size: 11px;
  font-weight: 700;
}

.dakwah-page .dakwah-count-chip.invited {
  color: #2563eb;
  background: rgba(59, 130, 246, 0.1);
}

.dakwah-page .dakwah-count-chip.interested {
  color: #b45309;
  background: rgba(245, 158, 11, 0.12);
}

.dakwah-page .dakwah-count-chip.joined {
  color: #047857;
  background: rgba(16, 185, 129, 0.12);
}

/* =========================================================
   PARTICIPANT LIST IN TASK
   ========================================================= */

.dakwah-page .dakwah-participant-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}

.dakwah-page .dakwah-participant-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--dakwah-border);
  border-radius: 10px;
  background: var(--dakwah-bg);
}

.dakwah-page .dakwah-participant-name {
  min-width: 0;
  color: var(--dakwah-text);
  font-size: 13px;
  font-weight: 650;
  overflow-wrap: anywhere;
}

.dakwah-page .dakwah-participant-status {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 9px;
  border-radius: 20px;
  font-size: 10px;
  font-weight: 750;
}

.dakwah-page .dakwah-participant-status.invited {
  color: #1d4ed8;
  background: rgba(59, 130, 246, 0.12);
}

.dakwah-page .dakwah-participant-status.interested {
  color: #92400e;
  background: rgba(245, 158, 11, 0.15);
}

.dakwah-page .dakwah-participant-status.joined {
  color: #047857;
  background: rgba(16, 185, 129, 0.14);
}

.dakwah-page .dakwah-status-control {
  min-height: 34px;
  max-width: 155px;
  padding: 6px 8px;
  border: 1px solid var(--dakwah-border);
  border-radius: 8px;
  background: var(--dakwah-card);
  color: var(--dakwah-text);
  font-family: inherit;
  font-size: 11px;
}

/* =========================================================
   EMPTY STATE / LOADING
   ========================================================= */

.dakwah-page #dakwahLoading {
  display: none;
  padding: 24px 14px;
  color: var(--dakwah-muted);
  text-align: center;
  font-size: 13px;
}

.dakwah-page #dakwahLoading.show {
  display: block;
}

.dakwah-page .dakwah-empty {
  padding: 35px 18px;
  border: 1px dashed var(--dakwah-border);
  border-radius: 14px;
  color: var(--dakwah-muted);
  text-align: center;
}

.dakwah-page .dakwah-empty-icon {
  display: block;
  margin-bottom: 10px;
  font-size: 34px;
  opacity: 0.7;
}

.dakwah-page .dakwah-empty h3 {
  margin: 0 0 6px;
  color: var(--dakwah-text);
  font-size: 15px;
}

.dakwah-page .dakwah-empty p {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
}

/* =========================================================
   DARK THEME SUPPORT
   Mengikuti theme manager TARBIYAH.
   ========================================================= */

[data-theme="dark"] .dakwah-page,
.dark-theme .dakwah-page,
body.dark .dakwah-page {
  --dakwah-bg: var(--bg-primary, #0f172a);
  --dakwah-card: var(--bg-secondary, #1e293b);
  --dakwah-text: var(--text-primary, #f1f5f9);
  --dakwah-muted: var(--text-secondary, #94a3b8);
  --dakwah-border: var(--border-color, #334155);
}

[data-theme="dark"] .dakwah-page .dakwah-hero,
.dark-theme .dakwah-page .dakwah-hero,
body.dark .dakwah-page .dakwah-hero {
  background:
    radial-gradient(
      circle at 90% 10%,
      rgba(16, 185, 129, 0.16),
      transparent 35%
    ),
    linear-gradient(
      135deg,
      rgba(5, 150, 105, 0.16),
      rgba(15, 23, 42, 0.15)
    );
}

[data-theme="dark"] .dakwah-page .dakwah-stat-card,
.dark-theme .dakwah-page .dakwah-stat-card,
body.dark .dakwah-page .dakwah-stat-card {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}

/* =========================================================
   ANIMATIONS
   ========================================================= */

@keyframes dakwahFadeIn {
  from {
    opacity: 0;
    transform: translateY(5px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* =========================================================
   RESPONSIVE TABLET
   ========================================================= */

@media (max-width: 900px) {
  .dakwah-page .dakwah-container {
    padding: 20px;
  }

  .dakwah-page .dakwah-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* =========================================================
   RESPONSIVE MOBILE
   ========================================================= */

@media (max-width: 600px) {
  .dakwah-page .dakwah-container {
    padding: 14px;
  }

  .dakwah-page .dakwah-hero {
    padding: 21px 18px;
    border-radius: 17px;
  }

  .dakwah-page .dakwah-hero h1 {
    max-width: 78%;
    font-size: 23px;
  }

  .dakwah-page .dakwah-hero p {
    max-width: 85%;
    font-size: 12px;
  }

  .dakwah-page .dakwah-hero-icon {
    right: 13px;
    width: 55px;
    height: 55px;
    border-radius: 16px;
    font-size: 26px;
  }

  .dakwah-page .dakwah-stats {
    gap: 9px;
  }

  .dakwah-page .dakwah-stat-card {
    gap: 10px;
    padding: 13px 11px;
    border-radius: 13px;
  }

  .dakwah-page .dakwah-stat-icon {
    flex-basis: 36px;
    width: 36px;
    height: 36px;
    border-radius: 11px;
    font-size: 17px;
  }

  .dakwah-page .dakwah-stat-number {
    font-size: 21px;
  }

  .dakwah-page .dakwah-stat-label {
    font-size: 10px;
  }

  .dakwah-page .dakwah-card {
    padding: 16px;
    border-radius: 14px;
  }

  .dakwah-page .dakwah-form-grid {
    grid-template-columns: 1fr;
    gap: 14px;
  }

  .dakwah-page .dakwah-field.full {
    grid-column: auto;
  }

  .dakwah-page .dakwah-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }

  .dakwah-page .dakwah-actions .dakwah-btn-primary {
    grid-column: 1 / -1;
  }

  .dakwah-page .dakwah-history-toolbar {
    flex-wrap: wrap;
  }

  .dakwah-page .dakwah-search {
    flex: 1 1 100%;
  }

  .dakwah-page .dakwah-filter {
    flex: 1;
  }

  .dakwah-page .dakwah-task-header {
    padding: 14px;
  }

  .dakwah-page .dakwah-task-body {
    padding: 14px;
  }

  .dakwah-page .dakwah-participant-item {
    flex-wrap: wrap;
  }

  .dakwah-page .dakwah-status-control {
    flex: 1 1 100%;
    max-width: none;
  }
}

/* =========================================================
   REDUCED MOTION ACCESSIBILITY
   ========================================================= */

@media (prefers-reduced-motion: reduce) {
  .dakwah-page *,
  .dakwah-page *::before,
  .dakwah-page *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

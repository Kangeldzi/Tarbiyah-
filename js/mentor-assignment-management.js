/* =========================================================
   TARBIYAH — MENTOR & ANGGOTA BINAAN
   Version 2.0.0
   Super Admin only
   ========================================================= */

(() => {
  'use strict';

  const VERSION = '2.0.0';
  const sb = window.tarbiyahSupabase;
  const $ = (id) => document.getElementById(id);

  const el = {
    section: $('mentorManagement'),
    nav: $('mentorManagementNav'),
    status: $('mentorManagementStatus'),
    mentor: $('mentorSelect'),
    member: $('menteeSelect'),
    notes: $('mentorAssignmentNotes'),
    assign: $('assignMentorButton'),
    refresh: $('refreshMentorAssignments'),
    summary: $('mentorAssignmentSummary'),
    table: $('mentorAssignmentTableBody'),
    mobile: $('mentorAssignmentMobileList'),

    activeTab: $('mentorActiveTab'),
    historyTab: $('mentorHistoryTab'),
    activeCount: $('mentorActiveCount'),
    historyCount: $('mentorHistoryCount'),
    search: $('mentorAssignmentSearch'),
    filter: $('mentorAssignmentFilter'),
    pageSize: $('mentorPageSize'),
    pageInfo: $('mentorPageInfo'),
    prev: $('mentorPrevPage'),
    next: $('mentorNextPage')
  };

  let mentors = [];
  let members = [];
  let page = 0;
  let total = 0;
  let busy = false;
  let mode = 'active';
  let searchTimer = null;

  const esc = (value) => String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;',
      '"': '&quot;', "'": '&#039;'
    })[c]
  );

  function status(message, type = 'info') {
    el.status.textContent = message;
    el.status.dataset.status = type;
  }

  function message(value) {
    el.summary.textContent = value;
  }

  function setBusy(value) {
    busy = value;
    el.assign.disabled = value;
    el.refresh.disabled = value;
  }

  function dateText(value) {
    if (!value) return '-';

    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Jakarta'
    }).format(new Date(value));
  }

  async function authorize() {
    if (!sb) throw new Error('Supabase client tidak tersedia.');

    const { data: { user }, error: authError } =
      await sb.auth.getUser();

    if (authError) throw authError;
    if (!user) throw new Error('Sesi login tidak ditemukan.');

    const { data, error } = await sb
      .from('user_roles')
      .select('roles!inner(name)')
      .eq('user_id', user.id);

    if (error) throw error;

    const allowed = (data || []).some((item) => {
      const role = item.roles;
      return Array.isArray(role)
        ? role.some((r) => r.name === 'super_admin')
        : role?.name === 'super_admin';
    });

    if (!allowed) {
      throw new Error('Fitur ini hanya untuk Super Admin.');
    }

    return user;
  }

  async function loadMentors() {
    const { data: roleRows, error } = await sb
      .from('user_roles')
      .select('user_id, roles!inner(name)')
      .eq('roles.name', 'mentor');

    if (error) throw error;

    const ids = [...new Set(
      (roleRows || []).map((row) => row.user_id)
    )];

    if (!ids.length) {
      mentors = [];
      return;
    }

    const { data, error: profileError } = await sb
      .from('profiles')
      .select('id, full_name, username')
      .in('id', ids)
      .order('full_name');

    if (profileError) throw profileError;

    mentors = data || [];
  }

  async function loadMembers() {
    const { data: rows, error } = await sb
      .from('members')
      .select('id, user_id, member_number, membership_status')
      .eq('membership_status', 'active')
      .order('member_number');

    if (error) throw error;

    const mentorIds = new Set(mentors.map((m) => m.id));
    const userIds = [...new Set(
      (rows || [])
        .map((m) => m.user_id)
        .filter((id) => id && !mentorIds.has(id))
    )];

    if (!userIds.length) {
      members = [];
      return;
    }

    const { data: profiles, error: profileError } = await sb
      .from('profiles')
      .select('id, full_name, username')
      .in('id', userIds);

    if (profileError) throw profileError;

    const profileMap = new Map(
      (profiles || []).map((p) => [p.id, p])
    );

    members = (rows || [])
      .filter((m) => profileMap.has(m.user_id) &&
        !mentorIds.has(m.user_id))
      .map((m) => ({
        ...m,
        profile: profileMap.get(m.user_id)
      }));
  }

  function renderDropdowns() {
    const previousMentor = el.mentor.value;

    el.mentor.innerHTML = [
      '<option value="">-- Pilih Mentor --</option>',
      ...mentors.map((m) =>
        `<option value="${esc(m.id)}">${esc(
          m.full_name || m.username || 'Mentor'
        )}</option>`
      )
    ].join('');

    if (mentors.some((m) => m.id === previousMentor)) {
      el.mentor.value = previousMentor;
    }

    const previousFilter = el.filter.value;

    el.filter.innerHTML = [
      '<option value="">Semua Mentor</option>',
      ...mentors.map((m) =>
        `<option value="${esc(m.id)}">${esc(
          m.full_name || m.username || 'Mentor'
        )}</option>`
      )
    ].join('');

    if (mentors.some((m) => m.id === previousFilter)) {
      el.filter.value = previousFilter;
    }

    renderMemberOptions();
  }

  async function renderMemberOptions() {
    const mentorId = el.mentor.value;

    if (!mentorId) {
      el.member.innerHTML =
        '<option value="">Pilih Mentor terlebih dahulu</option>';
      return;
    }

    const { data, error } = await sb
      .from('mentor_assignments')
      .select('member_id')
      .eq('mentor_user_id', mentorId)
      .eq('is_active', true);

    if (error) {
      console.error('[TARBIYAH MENTOR] Dropdown:', error);
      return;
    }

    const assigned = new Set(
      (data || []).map((row) => row.member_id)
    );

    const available = members.filter(
      (m) => !assigned.has(m.id)
    );

    el.member.innerHTML = [
      '<option value="">-- Pilih Anggota Aktif --</option>',
      ...available.map((m) =>
        `<option value="${esc(m.id)}">${esc(
          m.profile.full_name || 'Anggota'
        )} — ${esc(m.member_number || '-')}</option>`
      )
    ].join('');
  }

  async function getSearchIds(term) {
    if (!term) return null;

    const { data: profiles, error } = await sb
      .from('profiles')
      .select('id')
      .ilike('full_name', `%${term}%`)
      .limit(1000);

    if (error) throw error;

    const profileIds = (profiles || []).map((p) => p.id);

    if (!profileIds.length) return [];

    const { data: memberRows, error: memberError } = await sb
      .from('members')
      .select('id')
      .in('user_id', profileIds);

    if (memberError) throw memberError;

    return {
      mentors: profileIds,
      members: (memberRows || []).map((m) => m.id)
    };
  }

  async function getCounts() {
    const [activeResult, historyResult] = await Promise.all([
      sb.from('mentor_assignments')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true),

      sb.from('mentor_assignments')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', false)
    ]);

    if (activeResult.error) throw activeResult.error;
    if (historyResult.error) throw historyResult.error;

    el.activeCount.textContent = activeResult.count ?? 0;
    el.historyCount.textContent = historyResult.count ?? 0;
  }

  async function loadPage() {
    if (busy) return;

    setBusy(true);
    status('Memuat data...', 'info');

    try {
      await authorize();

      const term = el.search.value.trim();
      const mentorId = el.filter.value;
      const size = Number(el.pageSize.value) || 10;

      let searchIds = null;

      if (term) {
        searchIds = await getSearchIds(term);

        if (
          !searchIds ||
          (!searchIds.mentors.length && !searchIds.members.length)
        ) {
          total = 0;
          renderRows([]);
          updatePagination(size);
          await getCounts();
          status('Tidak ada hasil pencarian', 'info');
          return;
        }
      }

      let query = sb
        .from('mentor_assignments')
        .select(
          'id, mentor_user_id, member_id, assigned_at, notes, is_active',
          { count: 'exact' }
        )
        .eq('is_active', mode === 'active');

      if (mentorId) {
        query = query.eq('mentor_user_id', mentorId);
      }

      if (searchIds) {
        const clauses = [];

        if (searchIds.mentors.length) {
          clauses.push(
            `mentor_user_id.in.(${searchIds.mentors.join(',')})`
          );
        }

        if (searchIds.members.length) {
          clauses.push(
            `member_id.in.(${searchIds.members.join(',')})`
          );
        }

        query = query.or(clauses.join(','));
      }

      const from = page * size;
      const to = from + size - 1;

      const { data, count, error } = await query
        .order('assigned_at', { ascending: false })
        .range(from, to);

      if (error) throw error;

      total = count || 0;

      await renderRows(data || []);
      updatePagination(size);
      await getCounts();

      message(
        `${mode === 'active' ? 'Penugasan aktif' : 'Riwayat penugasan'}: ${total} data`
      );

      status('Data berhasil dimuat', 'success');
    } catch (error) {
      console.error('[TARBIYAH MENTOR]', error);
      message(error.message || 'Gagal memuat data.');
      status('Gagal memuat data', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function renderRows(rows) {
    if (!rows.length) {
      const empty = mode === 'active'
        ? 'Belum ada penugasan aktif.'
        : 'Belum ada riwayat penugasan.';

      el.table.innerHTML =
        `<tr><td colspan="6" class="member-empty">${empty}</td></tr>`;

      el.mobile.innerHTML =
        `<div class="member-empty">${empty}</div>`;

      return;
    }

    const mentorIds = [...new Set(rows.map((r) => r.mentor_user_id))];
    const memberIds = [...new Set(rows.map((r) => r.member_id))];

    const [mentorResult, memberResult] = await Promise.all([
      sb.from('profiles')
        .select('id, full_name, username')
        .in('id', mentorIds),

      sb.from('members')
        .select('id, user_id, member_number')
        .in('id', memberIds)
    ]);

    if (mentorResult.error) throw mentorResult.error;
    if (memberResult.error) throw memberResult.error;

    const memberUserIds = (memberResult.data || [])
      .map((m) => m.user_id)
      .filter(Boolean);

    let profileRows = [];

    if (memberUserIds.length) {
      const { data, error } = await sb
        .from('profiles')
        .select('id, full_name, username')
        .in('id', memberUserIds);

      if (error) throw error;
      profileRows = data || [];
    }

    const mentorMap = new Map(
      (mentorResult.data || []).map((p) => [p.id, p])
    );

    const profileMap = new Map(
      profileRows.map((p) => [p.id, p])
    );

    const memberMap = new Map(
      (memberResult.data || []).map((m) => [
        m.id,
        {
          ...m,
          profile: profileMap.get(m.user_id)
        }
      ])
    );

    const html = rows.map((r) => {
      const mentor = mentorMap.get(r.mentor_user_id);
      const member = memberMap.get(r.member_id);
      const mentorName = mentor?.full_name || 'Profil tidak tersedia';
      const memberName = member?.profile?.full_name || 'Profil tidak tersedia';
      const number = member?.member_number || '-';

      const action = mode === 'active'
        ? `<button type="button" class="refresh-button"
             data-mentor-action="deactivate"
             data-id="${esc(r.id)}">Nonaktifkan</button>`
        : `<button type="button" class="refresh-button"
             data-mentor-action="reactivate"
             data-id="${esc(r.id)}">Tugaskan Kembali</button>`;

      return `
        <tr>
          <td>${esc(mentorName)}</td>
          <td>${esc(memberName)}<small>${esc(number)}</small></td>
          <td>${esc(dateText(r.assigned_at))}</td>
          <td>${esc(r.notes || '-')}</td>
          <td>${mode === 'active' ? 'Aktif' : 'Nonaktif'}</td>
          <td>${action}</td>
        </tr>`;
    }).join('');

    el.table.innerHTML = html;

    el.mobile.innerHTML = rows.map((r) => {
      const mentor = mentorMap.get(r.mentor_user_id);
      const member = memberMap.get(r.member_id);

      return `
        <article class="mentor-assignment-item">
          <strong>${esc(member?.profile?.full_name || 'Profil tidak tersedia')}</strong>
          <div>Mentor: ${esc(mentor?.full_name || 'Profil tidak tersedia')}</div>
          <div>Nomor anggota: ${esc(member?.member_number || '-')}</div>
          <div>Tanggal: ${esc(dateText(r.assigned_at))}</div>
          <div>Catatan: ${esc(r.notes || '-')}</div>
          <div>Status: ${mode === 'active' ? 'Aktif' : 'Nonaktif'}</div>
          ${mode === 'active'
            ? `<button type="button" class="refresh-button"
                 data-mentor-action="deactivate"
                 data-id="${esc(r.id)}">Nonaktifkan</button>`
            : `<button type="button" class="refresh-button"
                 data-mentor-action="reactivate"
                 data-id="${esc(r.id)}">Tugaskan Kembali</button>`
          }
        </article>`;
    }).join('');
  }

  function updatePagination(size) {
    const pages = Math.ceil(total / size);
    const current = pages ? page + 1 : 0;

    el.pageInfo.textContent =
      `Halaman ${current} dari ${pages}`;

    el.prev.disabled = page <= 0;
    el.next.disabled = page + 1 >= pages;
  }

// -----------------------------------------------------
// BLOK 7B — TETAPKAN ANGGOTA BINAAN
// Integrasi Modal Konfirmasi TARBIYAH
// Validasi dan notifikasi tanpa browser alert()
// -----------------------------------------------------

async function assignMember() {
  if (busy) return;

  const confirmation = window.TARBIYAH_ADMIN_CONFIRM;

  // -----------------------------------------------------
  // 1. PERIKSA KOMPONEN MODAL
  // -----------------------------------------------------

  if (
    !confirmation ||
    typeof confirmation.show !== 'function'
  ) {
    status(
      'Komponen konfirmasi belum tersedia. Periksa admin-confirmation.js.',
      'error'
    );

    message('Penetapan anggota binaan dibatalkan.');

    return;
  }

  // -----------------------------------------------------
  // 2. AMBIL DATA FORM
  // -----------------------------------------------------

  const mentorId = el.mentor.value;
  const memberId = el.member.value;
  const notes = el.notes.value.trim();

  // -----------------------------------------------------
  // 3. VALIDASI PILIHAN MENTOR
  // -----------------------------------------------------

  if (!mentorId) {
    status(
      'Silakan pilih Mentor terlebih dahulu.',
      'warning'
    );

    message('Penetapan belum dapat diproses.');

    el.mentor.focus();

    return;
  }

  // -----------------------------------------------------
  // 4. VALIDASI PILIHAN ANGGOTA BINAAN
  // -----------------------------------------------------

  if (!memberId) {
    status(
      'Silakan pilih Anggota Binaan terlebih dahulu.',
      'warning'
    );

    message('Penetapan belum dapat diproses.');

    el.member.focus();

    return;
  }

  // -----------------------------------------------------
  // 5. AMBIL NAMA MENTOR DAN ANGGOTA
  // -----------------------------------------------------

  const mentorName =
    el.mentor.options[el.mentor.selectedIndex]
      ?.textContent?.trim() || 'Mentor terpilih';

  const memberName =
    el.member.options[el.member.selectedIndex]
      ?.textContent?.trim() || 'Anggota terpilih';

  // -----------------------------------------------------
  // 6. TAMPILKAN MODAL KONFIRMASI TARBIYAH
  // -----------------------------------------------------

  let confirmed = false;

  try {
    confirmed = await confirmation.show({
      eyebrow: 'PENGELOLAAN PEMBINAAN',

      title: 'Tetapkan Anggota Binaan',

      message:
        'Apakah Anda yakin ingin menetapkan anggota ini ' +
        'kepada Mentor yang dipilih?',

      targetLabel: 'Anggota Binaan',

      targetName: memberName,

      notice: 'Mentor tujuan: ' + mentorName,

      icon: '+',

      variant: 'normal',

      confirmText: 'Ya, Tetapkan Anggota',

      cancelText: 'Batal'
    });

  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Modal konfirmasi:',
      error
    );

    status(
      'Modal konfirmasi gagal dijalankan. Tindakan dibatalkan.',
      'error'
    );

    message('Tidak ada perubahan data yang dilakukan.');

    return;
  }

  if (!confirmed) {
    status('Penetapan anggota dibatalkan.', 'info');
    return;
  }

  // -----------------------------------------------------
  // 7. PROSES PENETAPAN KE SUPABASE
  // -----------------------------------------------------

  setBusy(true);

  status('Sedang menetapkan anggota binaan...', 'info');

  message('Mohon tunggu, data sedang diproses.');

  try {
    // Pemeriksaan kewenangan tetap dipertahankan.
    await authorize();

    const { error } = await sb
      .from('mentor_assignments')
      .insert({
        mentor_user_id: mentorId,
        member_id: memberId,
        notes: notes || null
      });

    if (error) throw error;

    // -----------------------------------------------------
    // 8. BERSIHKAN FORM SETELAH BERHASIL
    // -----------------------------------------------------

    el.notes.value = '';

    page = 0;

    // Lepaskan busy sebelum loadPage().
    // loadPage() memiliki pemeriksaan busy di awal fungsi.
    setBusy(false);

    // Perbarui pilihan anggota dan daftar penugasan.
    await renderMemberOptions();

    await loadPage();

    // -----------------------------------------------------
    // 9. NOTIFIKASI BERHASIL
    // -----------------------------------------------------

    status(
      'Anggota binaan berhasil ditetapkan.',
      'success'
    );

    message(
      'Penetapan berhasil: ' +
      memberName +
      ' kepada ' +
      mentorName
    );

  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Gagal menetapkan anggota binaan:',
      error
    );

    status(
      'Gagal menetapkan anggota binaan.',
      'error'
    );

    message(
      error?.message ||
      'Terjadi kesalahan saat menyimpan penugasan.'
    );

  } finally {
    setBusy(false);
  }
}

   
// -----------------------------------------------------
// BLOK 7C — UBAH STATUS PENUGASAN MENTOR
// Integrasi Modal Konfirmasi TARBIYAH
// Nonaktifkan dan Tugaskan Kembali
// -----------------------------------------------------

async function changeAssignment(id, action) {
  if (busy) return;

  const isDeactivate = action === 'deactivate';

  // -----------------------------------------------------
  // 1. PERIKSA KOMPONEN MODAL KONFIRMASI
  // -----------------------------------------------------

  const confirmation = window.TARBIYAH_ADMIN_CONFIRM;

  if (
    !confirmation ||
    typeof confirmation.show !== 'function'
  ) {
    status(
      'Modal konfirmasi TARBIYAH belum tersedia. Tindakan dibatalkan.',
      'error'
    );

    message('Tidak ada perubahan data yang dilakukan.');

    return;
  }

  // -----------------------------------------------------
  // 2. TAMPILKAN MODAL KONFIRMASI
  // -----------------------------------------------------

  let confirmed = false;

  try {
    confirmed = await confirmation.show({
      eyebrow: 'PENGELOLAAN PEMBINAAN',

      title: isDeactivate
        ? 'Nonaktifkan Penugasan'
        : 'Buat Penugasan Baru',

      message: isDeactivate
        ? 'Anda akan menonaktifkan penugasan anggota binaan ini. Riwayat penugasan tetap tersimpan dan tidak dihapus.'
        : 'Anda akan membuat penugasan baru berdasarkan riwayat penugasan yang dipilih. Data riwayat sebelumnya tetap dipertahankan.',

      targetLabel: 'Data Penugasan',

      targetName: 'Riwayat penugasan terpilih',

      notice: isDeactivate
        ? 'Pastikan penugasan yang dipilih sudah benar sebelum dinonaktifkan.'
        : 'Tindakan ini membuat catatan penugasan baru, bukan mengaktifkan kembali catatan lama.',

      icon: isDeactivate ? '!' : '+',

      variant: isDeactivate ? 'danger' : 'warning',

      confirmText: isDeactivate
        ? 'Ya, Nonaktifkan'
        : 'Ya, Buat Penugasan',

      cancelText: 'Batal'
    });

  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Modal konfirmasi:',
      error
    );

    status(
      'Modal konfirmasi gagal dijalankan. Tindakan dibatalkan.',
      'error'
    );

    message('Tidak ada perubahan data yang dilakukan.');

    return;
  }

  if (!confirmed) {
    status('Tindakan dibatalkan.', 'info');
    return;
  }

  // -----------------------------------------------------
  // 3. PROSES PENUGASAN
  // -----------------------------------------------------

  setBusy(true);

  status(
    isDeactivate
      ? 'Sedang menonaktifkan penugasan...'
      : 'Sedang membuat penugasan baru...',
    'info'
  );

  message('Mohon tunggu, data sedang diproses.');

  try {
    // Pemeriksaan kewenangan tetap dipertahankan.
    await authorize();

    if (isDeactivate) {

      // -------------------------------------------------
      // 4A. NONAKTIFKAN PENUGASAN AKTIF
      // Riwayat tidak dihapus.
      // -------------------------------------------------

      const { data, error } = await sb
        .from('mentor_assignments')
        .update({
          is_active: false,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('is_active', true)
        .select('id');

      if (error) throw error;

      if (!data?.length) {
        throw new Error(
          'Penugasan tidak ditemukan atau sudah berubah.'
        );
      }

    } else {

      // -------------------------------------------------
      // 4B. BUAT PENUGASAN BARU DARI RIWAYAT
      // Catatan lama tetap dipertahankan.
      // -------------------------------------------------

      const { data: oldRow, error: readError } = await sb
        .from('mentor_assignments')
        .select('mentor_user_id, member_id, notes')
        .eq('id', id)
        .eq('is_active', false)
        .maybeSingle();

      if (readError) throw readError;

      if (!oldRow) {
        throw new Error(
          'Riwayat penugasan tidak ditemukan.'
        );
      }

      const { error } = await sb
        .from('mentor_assignments')
        .insert({
          mentor_user_id: oldRow.mentor_user_id,
          member_id: oldRow.member_id,
          notes: oldRow.notes
        });

      if (error) throw error;
    }

    // -----------------------------------------------------
    // 5. MUAT ULANG DATA
    // -----------------------------------------------------

    page = 0;

    // Lepaskan busy sebelum memanggil loadPage().
    setBusy(false);

    await loadPage();

    await renderMemberOptions();

    // -----------------------------------------------------
    // 6. NOTIFIKASI BERHASIL
    // -----------------------------------------------------

    if (isDeactivate) {
      status(
        'Penugasan berhasil dinonaktifkan.',
        'success'
      );

      message(
        'Penugasan dinonaktifkan. Riwayat tetap tersimpan.'
      );

    } else {
      status(
        'Penugasan baru berhasil dibuat.',
        'success'
      );

      message(
        'Penugasan baru berhasil dibuat dari riwayat sebelumnya.'
      );
    }

  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Action:',
      error
    );

    status(
      isDeactivate
        ? 'Gagal menonaktifkan penugasan.'
        : 'Gagal membuat penugasan baru.',
      'error'
    );

    message(
      error?.message ||
      'Terjadi kesalahan saat memproses penugasan.'
    );

  } finally {
    setBusy(false);
  }
}

  // -----------------------------------------------------
  // KONFIRMASI TINDAKAN ADMIN
  // -----------------------------------------------------

  const confirmation = window.TARBIYAH_ADMIN_CONFIRM;

  if (!confirmation || typeof confirmation.show !== 'function') {
    alert(
      'Modal konfirmasi TARBIYAH belum tersedia. ' +
      'Tindakan dibatalkan untuk menjaga keamanan data.'
    );
    return;
  }

  let confirmed = false;

  try {
    confirmed = await confirmation.show({
      eyebrow: 'PENGELOLAAN PEMBINAAN',

      title: isDeactivate
        ? 'Nonaktifkan Penugasan'
        : 'Buat Penugasan Baru',

      message: isDeactivate
        ? 'Anda akan menonaktifkan penugasan anggota binaan ini. Riwayat penugasan tetap tersimpan dan tidak dihapus.'
        : 'Anda akan membuat penugasan baru berdasarkan riwayat penugasan yang dipilih. Data riwayat sebelumnya tetap dipertahankan.',

      targetLabel: 'Data Penugasan',

      targetName: 'Riwayat penugasan terpilih',

      notice: isDeactivate
        ? 'Pastikan penugasan yang dipilih sudah benar sebelum dinonaktifkan.'
        : 'Tindakan ini membuat catatan penugasan baru, bukan mengaktifkan kembali catatan lama.',

      icon: isDeactivate ? '!' : '+',

      variant: isDeactivate ? 'danger' : 'warning',

      confirmText: isDeactivate
        ? 'Ya, Nonaktifkan'
        : 'Ya, Buat Penugasan',

      cancelText: 'Batal'
    });
  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Confirmation:',
      error
    );

    alert('Modal konfirmasi gagal dijalankan. Tindakan dibatalkan.');
    return;
  }

  if (!confirmed) return;

  // -----------------------------------------------------
  // PROSES PENUGASAN — LOGIKA ASLI DIPERTAHANKAN
  // -----------------------------------------------------

  setBusy(true);

  try {
    await authorize();

    if (isDeactivate) {
      const { data, error } = await sb
        .from('mentor_assignments')
        .update({
          is_active: false,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .eq('is_active', true)
        .select('id');

      if (error) throw error;

      if (!data?.length) {
        throw new Error(
          'Penugasan tidak ditemukan atau sudah berubah.'
        );
      }

    } else {
      const { data: oldRow, error: readError } = await sb
        .from('mentor_assignments')
        .select('mentor_user_id, member_id, notes')
        .eq('id', id)
        .eq('is_active', false)
        .maybeSingle();

      if (readError) throw readError;

      if (!oldRow) {
        throw new Error(
          'Riwayat penugasan tidak ditemukan.'
        );
      }

      const { error } = await sb
        .from('mentor_assignments')
        .insert({
          mentor_user_id: oldRow.mentor_user_id,
          member_id: oldRow.member_id,
          notes: oldRow.notes
        });

      if (error) throw error;
    }

    page = 0;

    setBusy(false);

    await loadPage();
    await renderMemberOptions();

    alert(
      isDeactivate
        ? 'Penugasan berhasil dinonaktifkan.'
        : 'Penugasan baru berhasil dibuat.'
    );

  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Action:',
      error
    );

    alert(
      error.message || 'Tindakan gagal dilakukan.'
    );

  } finally {
    setBusy(false);
  }
}

  function bindEvents() {
    el.mentor.addEventListener('change', renderMemberOptions);
    el.assign.addEventListener('click', assignMember);
    el.refresh.addEventListener('click', loadPage);

    el.activeTab.addEventListener('click', () => {
      mode = 'active';
      page = 0;
      el.activeTab.classList.add('is-active');
      el.historyTab.classList.remove('is-active');
      el.activeTab.setAttribute('aria-selected', 'true');
      el.historyTab.setAttribute('aria-selected', 'false');
      loadPage();
    });

    el.historyTab.addEventListener('click', () => {
      mode = 'history';
      page = 0;
      el.historyTab.classList.add('is-active');
      el.activeTab.classList.remove('is-active');
      el.historyTab.setAttribute('aria-selected', 'true');
      el.activeTab.setAttribute('aria-selected', 'false');
      loadPage();
    });

    el.search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        page = 0;
        loadPage();
      }, 350);
    });

    el.filter.addEventListener('change', () => {
      page = 0;
      loadPage();
    });

    el.pageSize.addEventListener('change', () => {
      page = 0;
      loadPage();
    });

    el.prev.addEventListener('click', () => {
      if (page > 0) {
        page--;
        loadPage();
      }
    });

    el.next.addEventListener('click', () => {
      page++;
      loadPage();
    });

    const handleAction = (event) => {
      const button = event.target.closest('[data-mentor-action]');
      if (!button) return;

      changeAssignment(
        button.dataset.id,
        button.dataset.mentorAction
      );
    };

    el.table.addEventListener('click', handleAction);
    el.mobile.addEventListener('click', handleAction);
  }

  async function init() {
    const required = [
      'section', 'status', 'mentor', 'member', 'notes',
      'assign', 'refresh', 'summary', 'table', 'mobile',
      'activeTab', 'historyTab', 'activeCount', 'historyCount',
      'search', 'filter', 'pageSize', 'pageInfo', 'prev', 'next'
    ];

    const missing = required.filter((key) => !el[key]);

    if (missing.length) {
      console.error('[TARBIYAH MENTOR] Elemen HTML hilang:', missing);
      return;
    }

    try {
      await authorize();

      el.section.hidden = false;
      if (el.nav) el.nav.hidden = false;

      await loadMentors();
      await loadMembers();

      renderDropdowns();
      bindEvents();
      await loadPage();

      console.info(
        `[TARBIYAH MENTOR] Modul aktif — v${VERSION}`
      );
    } catch (error) {
      console.error('[TARBIYAH MENTOR] Init:', error);
      el.section.hidden = true;
      if (el.nav) el.nav.hidden = true;
      status('Akses tidak tersedia', 'error');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

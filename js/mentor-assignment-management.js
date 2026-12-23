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

  
  // -----------------------------------------------------
  // BLOK 1 — DROPDOWN ANGGOTA BINAAN & PENCARIAN
  // TARBIYAH — MENTOR MANAGEMENT v2.0.0
  // -----------------------------------------------------

  // Penanda permintaan dropdown untuk mencegah
  // hasil permintaan lama menimpa pilihan Mentor terbaru.
  let memberOptionsRequest = 0;

  // -----------------------------------------------------
  // 1A. RENDER DROPDOWN ANGGOTA BINAAN
  // -----------------------------------------------------

  async function renderMemberOptions() {
    const requestId = ++memberOptionsRequest;
    const mentorId = el.mentor.value;

    // Bersihkan pilihan anggota sebelumnya.
    el.member.innerHTML =
      '<option value="">Memuat anggota binaan...</option>';

    el.member.disabled = true;

    // Mentor belum dipilih.
    if (!mentorId) {
      el.member.innerHTML =
        '<option value="">Pilih Mentor terlebih dahulu</option>';

      el.member.disabled = false;
      return;
    }

    try {
      // Ambil daftar anggota yang sudah ditugaskan
      // secara aktif kepada Mentor terpilih.
      const { data, error } = await sb
        .from('mentor_assignments')
        .select('member_id')
        .eq('mentor_user_id', mentorId)
        .eq('is_active', true);

      if (error) throw error;

      // Abaikan hasil permintaan yang sudah kedaluwarsa.
      if (requestId !== memberOptionsRequest) return;

      const assigned = new Set(
        (data || []).map((row) => row.member_id)
      );

      // Hanya tampilkan anggota aktif yang belum
      // ditugaskan kepada Mentor terpilih.
      const available = members.filter(
        (member) => !assigned.has(member.id)
      );

      if (!available.length) {
        el.member.innerHTML =
          '<option value="">Tidak ada anggota tersedia</option>';

        return;
      }

      el.member.innerHTML = [
        '<option value="">-- Pilih Anggota Aktif --</option>',

        ...available.map((member) => {
          const name =
            member.profile?.full_name ||
            member.profile?.username ||
            'Anggota';

          return `
            <option value="${esc(member.id)}">
              ${esc(name)} — ${esc(member.member_number || '-')}
            </option>
          `;
        })
      ].join('');

    } catch (error) {
      console.error(
        '[TARBIYAH MENTOR] Dropdown anggota:',
        error
      );

      if (requestId !== memberOptionsRequest) return;

      el.member.innerHTML =
        '<option value="">Gagal memuat anggota</option>';

      status(
        'Gagal memuat daftar anggota binaan.',
        'error'
      );

    } finally {
      // Jangan mengubah dropdown jika sudah ada
      // permintaan baru dari pilihan Mentor berikutnya.
      if (requestId === memberOptionsRequest) {
        el.member.disabled = false;
      }
    }
  }

  // -----------------------------------------------------
  // 1B. AMBIL ID PROFIL DAN ANGGOTA BERDASARKAN PENCARIAN
  // -----------------------------------------------------

  async function getSearchIds(term) {
    const keyword = String(term || '').trim();

    if (!keyword) return null;

    const { data: profiles, error } = await sb
      .from('profiles')
      .select('id')
      .ilike('full_name', `%${keyword}%`)
      .limit(1000);

    if (error) throw error;

    const profileIds = [
      ...new Set(
        (profiles || [])
          .map((profile) => profile.id)
          .filter((id) =>
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
              String(id || '')
            )
          )
      )
    ];

    // Selalu kembalikan struktur objek yang konsisten.
    if (!profileIds.length) {
      return {
        mentors: [],
        members: []
      };
    }

    const { data: memberRows, error: memberError } =
      await sb
        .from('members')
        .select('id')
        .in('user_id', profileIds);

    if (memberError) throw memberError;

    return {
      mentors: profileIds,

      members: [
        ...new Set(
          (memberRows || [])
            .map((member) => member.id)
            .filter(Boolean)
        )
      ]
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

  
  // -----------------------------------------------------
  // BLOK 2 — LOAD PAGE & PENGELOLAAN BUSY
  // TARBIYAH — MENTOR MANAGEMENT v2.0.0
  // -----------------------------------------------------

  // -----------------------------------------------------
  // 2A. HELPER PEMUATAN DATA TANPA MENGUBAH STATUS BUSY
  // -----------------------------------------------------

  async function loadPageData() {
    await authorize();

    const term = el.search.value.trim();
    const mentorId = el.filter.value;
    const size = Number(el.pageSize.value) || 10;

    let searchIds = null;

    // ---------------------------------------------------
    // PENCARIAN MENTOR DAN ANGGOTA BINAAN
    // ---------------------------------------------------

    if (term) {
      searchIds = await getSearchIds(term);

      if (
        !searchIds ||
        (
          !searchIds.mentors.length &&
          !searchIds.members.length
        )
      ) {
        total = 0;

        renderRows([]);
        updatePagination(size);

        await getCounts();

        message('Tidak ada data yang cocok dengan pencarian.');

        status(
          'Tidak ada hasil pencarian.',
          'info'
        );

        return;
      }
    }

    // ---------------------------------------------------
    // QUERY UTAMA PENUGASAN MENTOR
    // ---------------------------------------------------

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

    // ---------------------------------------------------
    // FILTER PENCARIAN
    // ---------------------------------------------------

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

      if (clauses.length) {
        query = query.or(clauses.join(','));
      }
    }

    // ---------------------------------------------------
    // PAGINATION
    // ---------------------------------------------------

    const from = page * size;
    const to = from + size - 1;

    const { data, count, error } = await query
      .order('assigned_at', { ascending: false })
      .range(from, to);

    if (error) throw error;

    total = count ?? 0;

    // ---------------------------------------------------
    // RENDER HASIL
    // ---------------------------------------------------

    await renderRows(data || []);

    updatePagination(size);

    await getCounts();

    message(
      `${mode === 'active'
        ? 'Penugasan aktif'
        : 'Riwayat penugasan'}: ${total} data`
    );

    status(
      'Data berhasil dimuat.',
      'success'
    );
  }

  // -----------------------------------------------------
  // 2B. LOAD PAGE DENGAN PENGUNCIAN BUSY
  // -----------------------------------------------------

  async function loadPage() {
    if (busy) return;

    setBusy(true);

    status(
      'Memuat data penugasan...',
      'info'
    );

    try {
      await loadPageData();

    } catch (error) {
      console.error(
        '[TARBIYAH MENTOR] Load page:',
        error
      );

      message(
        error?.message ||
        'Gagal memuat data penugasan.'
      );

      status(
        'Gagal memuat data.',
        'error'
      );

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
  // BLOK 3-7B — TETAPKAN ANGGOTA BINAAN
  // TARBIYAH — MENTOR MANAGEMENT v2.0.0
  // Integrasi Modal Konfirmasi TARBIYAH
  // -----------------------------------------------------

  async function assignMember() {
    // Cegah klik ganda.
    if (busy) return;

    const confirmation = window.TARBIYAH_ADMIN_CONFIRM;

    // ---------------------------------------------------
    // 3A. PERIKSA KOMPONEN MODAL
    // ---------------------------------------------------

    if (
      !confirmation ||
      typeof confirmation.show !== 'function'
    ) {
      status(
        'Komponen modal konfirmasi belum tersedia.',
        'error'
      );

      message(
        'Penetapan anggota belum dapat diproses.'
      );

      return;
    }

    // ---------------------------------------------------
    // 3B. VALIDASI FORM
    // ---------------------------------------------------

    const mentorId = el.mentor.value;
    const memberId = el.member.value;
    const notes = el.notes.value.trim();

    if (!mentorId) {
      status(
        'Silakan pilih Mentor terlebih dahulu.',
        'warning'
      );

      message(
        'Penetapan belum dapat diproses.'
      );

      el.mentor.focus();
      return;
    }

    if (!memberId) {
      status(
        'Silakan pilih Anggota Binaan terlebih dahulu.',
        'warning'
      );

      message(
        'Penetapan belum dapat diproses.'
      );

      el.member.focus();
      return;
    }

    // ---------------------------------------------------
    // 3C. AMBIL IDENTITAS PILIHAN
    // ---------------------------------------------------

    const mentorName =
      el.mentor.options[el.mentor.selectedIndex]
        ?.textContent?.trim() || 'Mentor terpilih';

    const memberName =
      el.member.options[el.member.selectedIndex]
        ?.textContent?.trim() || 'Anggota terpilih';

    // ---------------------------------------------------
    // 3D. KUNCI PROSES SEBELUM MODAL DIBUKA
    // ---------------------------------------------------

    setBusy(true);

    let confirmed = false;

    try {
      // -------------------------------------------------
      // MODAL KONFIRMASI TARBIYAH
      // -------------------------------------------------

      confirmed = await confirmation.show({
        eyebrow: 'PENGELOLAAN PEMBINAAN',

        title: 'Tetapkan Anggota Binaan',

        message:
          'Apakah Anda yakin ingin menetapkan anggota ini ' +
          'kepada Mentor yang dipilih?',

        targetLabel: 'Anggota Binaan',

        targetName: memberName,

        notice:
          'Mentor tujuan: ' + mentorName,

        icon: '+',

        variant: 'normal',

        confirmText: 'Ya, Tetapkan Anggota',

        cancelText: 'Batal'
      });

      // -------------------------------------------------
      // PENGGUNA MEMBATALKAN KONFIRMASI
      // -------------------------------------------------

      if (!confirmed) {
        status(
          'Penetapan anggota dibatalkan.',
          'info'
        );

        message(
          'Tidak ada perubahan data yang dilakukan.'
        );

        return;
      }

      // -------------------------------------------------
      // 3E. VERIFIKASI KEWENANGAN
      // -------------------------------------------------

      await authorize();

      // -------------------------------------------------
      // 3F. SIMPAN PENUGASAN KE SUPABASE
      // -------------------------------------------------

      status(
        'Sedang menetapkan anggota binaan...',
        'info'
      );

      message(
        'Mohon tunggu, data sedang disimpan.'
      );

      const { error } = await sb
        .from('mentor_assignments')
        .insert({
          mentor_user_id: mentorId,
          member_id: memberId,
          notes: notes || null
        });

      if (error) throw error;

      // -------------------------------------------------
      // 3G. BERSIHKAN FORM
      // -------------------------------------------------

      el.notes.value = '';

      page = 0;

      // -------------------------------------------------
      // 3H. PERBARUI DROPDOWN DAN DATA
      // busy tetap aktif selama proses berlangsung.
      // -------------------------------------------------

      await renderMemberOptions();

      await loadPageData();

      // -------------------------------------------------
      // 3I. NOTIFIKASI BERHASIL
      // -------------------------------------------------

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
        '[TARBIYAH MENTOR] Assign member:',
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
      // Tombol dibuka kembali setelah seluruh proses selesai.
      setBusy(false);
    }
  }

  // -----------------------------------------------------
  // BLOK 4 —  7C UBAH STATUS PENUGASAN MENTOR
  // TARBIYAH — MENTOR MANAGEMENT v2.0.0
  // Nonaktifkan & Tugaskan Kembali
  // -----------------------------------------------------

  async function changeAssignment(id, action) {
    // ---------------------------------------------------
    // 4A. VALIDASI AWAL
    // ---------------------------------------------------

    if (busy) return;

    if (!id) {
      status(
        'ID penugasan tidak ditemukan.',
        'error'
      );

      return;
    }

    if (
      action !== 'deactivate' &&
      action !== 'reactivate'
    ) {
      status(
        'Tindakan penugasan tidak valid.',
        'error'
      );

      return;
    }

    const isDeactivate = action === 'deactivate';

    const confirmation = window.TARBIYAH_ADMIN_CONFIRM;

    // ---------------------------------------------------
    // 4B. PERIKSA KOMPONEN MODAL
    // ---------------------------------------------------

    if (
      !confirmation ||
      typeof confirmation.show !== 'function'
    ) {
      status(
        'Modal konfirmasi TARBIYAH belum tersedia.',
        'error'
      );

      message(
        'Tidak ada perubahan data yang dilakukan.'
      );

      return;
    }

    // ---------------------------------------------------
    // 4C. KUNCI PROSES SEBELUM MODAL DIBUKA
    // ---------------------------------------------------

    setBusy(true);

    let confirmed = false;

    try {
      // -------------------------------------------------
      // MODAL KONFIRMASI TARBIYAH
      // -------------------------------------------------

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

      // -------------------------------------------------
      // PENGGUNA MEMBATALKAN KONFIRMASI
      // -------------------------------------------------

      if (!confirmed) {
        status(
          'Tindakan penugasan dibatalkan.',
          'info'
        );

        message(
          'Tidak ada perubahan data yang dilakukan.'
        );

        return;
      }

      // -------------------------------------------------
      // 4D. VERIFIKASI KEWENANGAN
      // -------------------------------------------------

      await authorize();

      status(
        isDeactivate
          ? 'Sedang menonaktifkan penugasan...'
          : 'Sedang membuat penugasan baru...',
        'info'
      );

      message(
        'Mohon tunggu, data sedang diproses.'
      );

      // -------------------------------------------------
      // 4E. NONAKTIFKAN PENUGASAN
      // -------------------------------------------------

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

        // -----------------------------------------------
        // 4F. AMBIL DATA RIWAYAT PENUGASAN
        // -----------------------------------------------

        const { data: oldRow, error: readError } = await sb
          .from('mentor_assignments')
          .select(
            'mentor_user_id, member_id, notes'
          )
          .eq('id', id)
          .eq('is_active', false)
          .maybeSingle();

        if (readError) throw readError;

        if (!oldRow) {
          throw new Error(
            'Riwayat penugasan tidak ditemukan atau sudah berubah.'
          );
        }

        // -----------------------------------------------
        // BUAT CATATAN PENUGASAN BARU
        // -----------------------------------------------

        const { error: insertError } = await sb
          .from('mentor_assignments')
          .insert({
            mentor_user_id: oldRow.mentor_user_id,
            member_id: oldRow.member_id,
            notes: oldRow.notes
          });

        if (insertError) throw insertError;
      }

      // -------------------------------------------------
      // 4G. PERBARUI DATA TANPA MELEPAS BUSY
      // -------------------------------------------------

      page = 0;

      await renderMemberOptions();

      await loadPageData();

      // -------------------------------------------------
      // 4H. NOTIFIKASI BERHASIL
      // -------------------------------------------------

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
        '[TARBIYAH MENTOR] Change assignment:',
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
      // Tombol dibuka kembali setelah seluruh proses selesai.
      setBusy(false);
    }
  }
 
  
  // -----------------------------------------------------
  // BLOK 5 — EVENT HANDLER & PAGINATION
  // TARBIYAH — MENTOR MANAGEMENT v2.0.0
  // -----------------------------------------------------

  function bindEvents() {

    // ---------------------------------------------------
    // 5A. PERUBAHAN PILIHAN MENTOR
    // ---------------------------------------------------

    el.mentor.addEventListener('change', () => {
      renderMemberOptions();
    });

    // ---------------------------------------------------
    // 5B. TETAPKAN ANGGOTA BINAAN
    // ---------------------------------------------------

    el.assign.addEventListener('click', () => {
      if (busy) return;

      assignMember();
    });

    // ---------------------------------------------------
    // 5C. REFRESH DATA
    // ---------------------------------------------------

    el.refresh.addEventListener('click', () => {
      if (busy) return;

      loadPage();
    });

    // ---------------------------------------------------
    // 5D. TAB PENUGASAN AKTIF
    // ---------------------------------------------------

    el.activeTab.addEventListener('click', () => {
      if (busy || mode === 'active') return;

      mode = 'active';
      page = 0;

      el.activeTab.classList.add('is-active');
      el.historyTab.classList.remove('is-active');

      el.activeTab.setAttribute(
        'aria-selected',
        'true'
      );

      el.historyTab.setAttribute(
        'aria-selected',
        'false'
      );

      loadPage();
    });

    // ---------------------------------------------------
    // 5E. TAB RIWAYAT PENUGASAN
    // ---------------------------------------------------

    el.historyTab.addEventListener('click', () => {
      if (busy || mode === 'history') return;

      mode = 'history';
      page = 0;

      el.historyTab.classList.add('is-active');
      el.activeTab.classList.remove('is-active');

      el.historyTab.setAttribute(
        'aria-selected',
        'true'
      );

      el.activeTab.setAttribute(
        'aria-selected',
        'false'
      );

      loadPage();
    });

    // ---------------------------------------------------
    // 5F. PENCARIAN DENGAN DEBOUNCE
    // ---------------------------------------------------

    el.search.addEventListener('input', () => {
      clearTimeout(searchTimer);

      searchTimer = setTimeout(() => {
        if (busy) return;

        page = 0;

        loadPage();
      }, 350);
    });

    // ---------------------------------------------------
    // 5G. FILTER MENTOR
    // ---------------------------------------------------

    el.filter.addEventListener('change', () => {
      if (busy) return;

      page = 0;

      loadPage();
    });

    // ---------------------------------------------------
    // 5H. JUMLAH DATA PER HALAMAN
    // ---------------------------------------------------

    el.pageSize.addEventListener('change', () => {
      if (busy) return;

      page = 0;

      loadPage();
    });

    // ---------------------------------------------------
    // 5I. HALAMAN SEBELUMNYA
    // ---------------------------------------------------

    el.prev.addEventListener('click', () => {
      if (busy || page <= 0) return;

      page--;

      loadPage();
    });

    // ---------------------------------------------------
    // 5J. HALAMAN BERIKUTNYA
    // ---------------------------------------------------

    el.next.addEventListener('click', () => {
      if (busy) return;

      const size = Number(el.pageSize.value) || 10;
      const pages = Math.ceil(total / size);

      if (page + 1 >= pages) return;

      page++;

      loadPage();
    });

    // ---------------------------------------------------
    // 5K. DELEGASI TOMBOL AKSI TABEL & MOBILE
    // ---------------------------------------------------

    const handleAction = (event) => {
      if (busy) return;

      const button = event.target.closest(
        '[data-mentor-action]'
      );

      if (!button) return;

      // Pastikan tombol berasal dari tabel atau
      // daftar mobile yang dikelola modul ini.
      if (
        !el.table.contains(button) &&
        !el.mobile.contains(button)
      ) {
        return;
      }

      const id = button.dataset.id;
      const action = button.dataset.mentorAction;

      if (!id || !action) return;

      changeAssignment(id, action);
    };

    el.table.addEventListener(
      'click',
      handleAction
    );

    el.mobile.addEventListener(
      'click',
      handleAction
    );
  }

  
async function init() {
  const required = [
    ['section', el.section],
    ['status', el.status],
    ['mentor', el.mentor],
    ['member', el.member],
    ['assign', el.assign],
    ['refresh', el.refresh],
    ['activeTab', el.activeTab],
    ['historyTab', el.historyTab],
    ['search', el.search],
    ['filter', el.filter],
    ['pageSize', el.pageSize],
    ['prev', el.prev],
    ['next', el.next],
    ['table', el.table],
    ['mobile', el.mobile]
  ];

  const missing = required
    .filter(([name, element]) => !element)
    .map(([name]) => name);

  if (missing.length) {
    console.error(
      '[TARBIYAH MENTOR] Elemen HTML tidak ditemukan:',
      missing
    );
    return;
  }

  try {
    // 1. Verifikasi hak akses Super Admin
    await authorize();

    // 2. Tampilkan bagian pengelolaan
    el.section.hidden = false;

    if (el.nav) {
      el.nav.hidden = false;
    }

    // 3. Muat daftar Mentor dan Anggota
    await loadMentors();
    await loadMembers();

    // 4. Isi dropdown
    renderDropdowns();

    // 5. Pasang event handler
    bindEvents();

    // 6. Muat halaman pertama
    page = 0;
    await loadPage();

    console.info(
      `[TARBIYAH MENTOR] Modul berhasil diinisialisasi. Versi ${VERSION}`
    );

  } catch (error) {
    console.error(
      '[TARBIYAH MENTOR] Inisialisasi gagal:',
      error
    );

    el.section.hidden = true;

    if (el.nav) {
      el.nav.hidden = true;
    }

    status(
      error?.message || 'Akses tidak tersedia atau modul gagal dimuat.',
      'error'
    );
  }
}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

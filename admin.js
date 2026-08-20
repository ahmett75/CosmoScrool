// ==========================================
// COSMOSCROLL ADMIN PANELİ - TEK SAYFA (SPA)
// ==========================================

const SUPER_ADMIN_EMAIL = 'bil.eren.dkmc@gmail.com';

const state = { users: [], books: [], search: {} };

/* ---------- YARDIMCILAR ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function toast(msg, ok = true) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.style.borderColor = ok ? '#00f2fe' : '#ff4b5c';
  t.style.display = 'block';
  clearTimeout(t._t);
  t._t = setTimeout(() => (t.style.display = 'none'), 2600);
}

function pickArray(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  for (const k of ['users', 'books', 'data', 'result', 'rows']) {
    if (Array.isArray(raw[k])) return raw[k];
  }
  const found = Object.values(raw).find((v) => Array.isArray(v));
  return found || [];
}

// OTURUM (TOKEN & COOKIE) DESTEKLİ API İSTEK FONKSİYONU
async function api(url, options = {}) {
  let token = localStorage.getItem('token') || localStorage.getItem('access_token');
  if (!token) {
    try {
      const user = JSON.parse(localStorage.getItem('cached_user') || '{}');
      token = user.token || user.accessToken;
    } catch (_) { }
  }

  const headers = { ...options.headers };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const opts = { ...options, headers, credentials: 'include' };

  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch (_) { }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      toast('Giriş yapmanız gerekiyor veya yetkiniz yok.', false);
    }
    throw new Error((data && (data.error || data.message)) || 'İstek başarısız');
  }
  return data;
}

const bookTitle = (b) => b.title || b.baslik || b.name || b.book_name || '—';
const bookAuthor = (b) => b.author_name || b.author || b.yazar || b.username || '—';
const bookCat = (b) => String(b.category || b.type || b.tur || b.kategori || 'roman').toLowerCase();
function bookStatus(b) {
  const raw = b.status || b.durum || b.publish_status || b.publishStatus || 'published';
  if (raw === 'published') return 'yayinda';
  if (raw === 'draft') return 'taslak';
  return raw;
}
const bookPdf = (b) => b.pdf_url || b.pdfUrl || b.pdf || b.file_url || b.pdf_link || '';
const bookCover = (b) => b.cover_image || b.coverUrl || b.cover || b.cover_url || '';

function categoryOf(view) {
  return view === 'novels' ? 'roman' : view === 'audio' ? 'ses' : 'webtoon';
}
function matchesCategory(b, cat) {
  const c = bookCat(b);
  if (cat === 'ses') return c.includes('ses') || c.includes('audio');
  if (cat === 'webtoon') return c.includes('webtoon') || c.includes('manga') || c.includes('çizgi');
  return !(c.includes('ses') || c.includes('audio') || c.includes('webtoon') || c.includes('manga'));
}

/* ---------- ADMİN ESERLERİ (PROFİL) ---------- */
function adminUserIds() {
  return state.users
    .filter((u) => String(u.role || '').toLowerCase() === 'admin' || u.email === SUPER_ADMIN_EMAIL)
    .map((u) => String(u.id));
}
function adminUserNames() {
  return state.users
    .filter((u) => String(u.role || '').toLowerCase() === 'admin' || u.email === SUPER_ADMIN_EMAIL)
    .map((u) => String(u.username || u.kullanici_adi || '').toLowerCase())
    .filter(Boolean);
}
function isAdminBook(b) {
  // 1) Sunucu tarafında işaretlenen rol her şeyden önceliklidir.
  const role = String(b.uploader_role || b.uploaderRole || b.role || '').toLowerCase();
  if (role) return role === 'admin';

  // 2) Rol yoksa sahibin kullanıcı kaydına bak.
  const ownerId = b.user_id ?? b.owner_id ?? b.author_id ?? b.uploaded_by ?? b.created_by;
  if (ownerId !== undefined && ownerId !== null && String(ownerId) !== '') {
    return adminUserIds().includes(String(ownerId));
  }

  // 3) Son çare: yazar adı bir admin kullanıcı adıyla eşleşiyor mu?
  const author = String(bookAuthor(b) || '').toLowerCase();
  return author !== '—' && adminUserNames().includes(author);
}

/* ---------- ROUTER ---------- */
const VIEWS = ['home', 'novels', 'audio', 'webtoon', 'users', 'market', 'contests', 'profile', 'yazar-paneli'];

function showView(view) {
  if (!VIEWS.includes(view)) view = 'home';
  $$('.view').forEach((v) => v.classList.remove('active'));
  const el = $('#view-' + view);
  if (el) el.classList.add('active');
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.galaxy-pill').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  if (location.hash !== '#/' + view) history.replaceState(null, '', '#/' + view);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  render();
}

function currentView() {
  return (location.hash || '').replace('#/', '') || 'home';
}

/* ---------- VERİ YÜKLEME ---------- */
async function loadAll() {
  try {
    state.users = pickArray(await api('/api/users'));
  } catch (e) { console.warn('Kullanıcılar alınamadı', e); }

  // Önce uploader_role bilgisini de döndüren admin listesini dene.
  let adminList = null;
  try {
    adminList = pickArray(await api('/api/admin/books'));
  } catch (e) { console.warn('Admin kitap listesi alınamadı, /api/books kullanılacak', e); }

  if (adminList && adminList.length) {
    state.books = adminList;
  } else {
    try {
      const base = pickArray(await api('/api/books'));
      const roleById = new Map((adminList || []).map((b) => [String(b.id), b.uploader_role]));
      state.books = base.map((b) =>
        roleById.has(String(b.id)) ? { ...b, uploader_role: roleById.get(String(b.id)) } : b
      );
    } catch (e) { console.warn('Kitaplar alınamadı', e); }
  }
  render();
}

/* ---------- RENDER ---------- */
function render() {
  const audioCount = state.books.filter((b) => matchesCategory(b, 'ses')).length;
  const coins = state.users.reduce((s, u) => s + Number(u.coins || u.jeton || 0), 0);

  if ($('#stat-total-users')) $('#stat-total-users').textContent = state.users.length;
  if ($('#stat-total-books')) $('#stat-total-books').textContent = state.books.length;
  if ($('#stat-total-audio')) $('#stat-total-audio').textContent = audioCount;
  if ($('#stat-total-coins')) $('#stat-total-coins').textContent = coins.toLocaleString('tr-TR');

  const recent = $('#home-recent-body');
  if (recent) {
    const last = [...state.books].slice(-5).reverse();
    recent.innerHTML = last.length
      ? last.map((b) => `<tr><td>#${b.id ?? '—'}</td><td>${bookTitle(b)}</td><td>${bookAuthor(b)}</td><td>${bookCat(b)}</td></tr>`).join('')
      : `<tr><td colspan="4" class="empty">Henüz eser yok.</td></tr>`;
  }

  const pb = document.querySelector('[data-books="profile"]');
  if (pb) {
    const pq = (state.search.profile || '').toLowerCase();
    const mine = state.books
      .filter(isAdminBook)
      .filter((b) => !pq || (bookTitle(b) + bookAuthor(b)).toLowerCase().includes(pq));
    if ($('#profile-count')) $('#profile-count').textContent = mine.length;
    pb.innerHTML = mine.length
      ? mine.map((b) => `
        <tr data-book-id="${b.id}">
          <td>#${b.id ?? '—'}</td>
          <td>${bookTitle(b)} ${bookPdf(b) ? `<a href="${bookPdf(b)}" target="_blank" title="PDF'i aç" style="margin-left:6px;color:#00f2fe"><i class="fa-solid fa-file-pdf"></i></a>` : ''}</td>
          <td>${bookAuthor(b)}</td>
          <td>${bookCat(b)}</td>
          <td>${bookStatus(b)}</td>
          <td>
            <button class="btn-sm btn-edit" data-edit-book="${b.id}"><i class="fa-solid fa-pen"></i></button>
            <button class="btn-sm btn-delete" data-delete-book="${b.id}"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`).join('')
      : `<tr><td colspan="6" class="empty">Admin rolüyle yüklenmiş eser bulunmuyor.</td></tr>`;
  }

  ['novels', 'audio', 'webtoon'].forEach((view) => {
    const tbody = document.querySelector(`[data-books="${view}"]`);
    if (!tbody) return;
    const q = (state.search[view] || '').toLowerCase();
    const rows = state.books
      .filter((b) => matchesCategory(b, categoryOf(view)))
      .filter((b) => !q || (bookTitle(b) + bookAuthor(b)).toLowerCase().includes(q));
    tbody.innerHTML = rows.length
      ? rows.map((b) => `
        <tr data-book-id="${b.id}">
          <td>#${b.id ?? '—'}</td>
          <td>${bookTitle(b)} ${bookPdf(b) ? `<a href="${bookPdf(b)}" target="_blank" title="PDF'i aç" style="margin-left:6px;color:#00f2fe"><i class="fa-solid fa-file-pdf"></i></a>` : '<span style="margin-left:6px;color:#475569" title="PDF yok"><i class="fa-solid fa-file-circle-xmark"></i></span>'}</td>
          <td>${bookAuthor(b)}</td>
          <td>${bookCat(b)}</td>
          <td>${bookStatus(b)}</td>
          <td>
            <button class="btn-sm btn-edit" data-edit-book="${b.id}"><i class="fa-solid fa-pen"></i></button>
            <button class="btn-sm btn-delete" data-delete-book="${b.id}"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`).join('')
      : `<tr><td colspan="6" class="empty">Bu galakside kayıt yok.</td></tr>`;
  });

  const ub = $('#user-table-body');
  if (ub) {
    const uq = (state.search.users || '').toLowerCase();
    const users = state.users.filter((u) => !uq || `${u.username || ''}${u.email || ''}`.toLowerCase().includes(uq));
    ub.innerHTML = users.length
      ? users.map((u) => {
        const role = String(u.role || 'user').toUpperCase();
        const isSuper = u.email === SUPER_ADMIN_EMAIL;
        return `<tr data-user-id="${u.id}">
            <td>#${u.id ?? '—'}</td>
            <td>${u.username || u.kullanici_adi || '—'}</td>
            <td>${u.email || '—'}</td>
            <td><span style="padding:4px 10px;border-radius:12px;font-size:.72rem;font-weight:700;${role === 'ADMIN' ? 'background:rgba(0,242,254,.15);color:#00f2fe;border:1px solid #00f2fe' : 'background:rgba(255,255,255,.05);color:#94a3b8'}">${role}</span></td>
            <td>${Number(u.coins || 0).toLocaleString('tr-TR')}</td>
            <td>
              <button class="btn-sm btn-edit" data-edit-user="${u.id}"><i class="fa-solid fa-pen"></i></button>
              ${isSuper ? '' : `<button class="btn-sm btn-delete" data-delete-user="${u.id}"><i class="fa-solid fa-trash"></i></button>`}
            </td>
          </tr>`;
      }).join('')
      : `<tr><td colspan="6" class="empty">Kullanıcı bulunamadı.</td></tr>`;
  }
}

/* ---------- MODAL & PDF YÖNETİMİ ---------- */
function openModal(id) { $('#' + id).classList.add('open'); }
function closeModal(id) { $('#' + id).classList.remove('open'); }

function openBookModal(book, defaultCat) {
  $('#book-modal-title').textContent = book ? 'Eseri Düzenle' : 'Yeni Eser Ekle';
  $('#book-id').value = book ? book.id : '';
  $('#book-title').value = book ? (bookTitle(book) === '—' ? '' : bookTitle(book)) : '';
  $('#book-author').value = book ? (book.author || book.yazar || '') : '';
  $('#book-category').value = book ? (matchesCategory(book, 'ses') ? 'ses' : matchesCategory(book, 'webtoon') ? 'webtoon' : 'roman') : (defaultCat || 'roman');
  $('#book-status').value = book ? bookStatus(book) : 'yayinda';
  $('#book-description').value = book ? (book.description || book.aciklama || '') : '';
  setCover(book ? bookCover(book) : '');
  setPdf(book ? bookPdf(book) : '');
  openModal('book-modal');
}

function setCover(url, customLabel = null) {
  const urlField = $('#book-cover-url');
  if (!urlField) return; // eski HTML ile geriye dönük uyumluluk
  urlField.value = url || '';
  $('#book-cover-name').textContent = customLabel || (url ? url.split('/').pop() : 'Görsel seçilmedi');
  $('#book-cover-clear').style.display = url ? 'inline-block' : 'none';
  $('#book-cover-file').value = '';
  const preview = $('#book-cover-preview');
  if (preview) {
    if (url) {
      preview.src = url;
      preview.style.display = 'block';
    } else {
      preview.removeAttribute('src');
      preview.style.display = 'none';
    }
  }
}

async function uploadCover(file) {
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return toast('Sadece JPG, PNG veya WEBP yükleyebilirsin', false);
  }
  $('#book-cover-name').textContent = `Yükleniyor: ${file.name}...`;

  const fd = new FormData();
  fd.append('cover', file);

  try {
    const data = await api('/api/books/upload-cover', { method: 'POST', body: fd });
    setCover(data.url, file.name);
    toast('Görsel yüklemesi başarıyla tamamlandı!');
  } catch (err) {
    setCover('');
    toast('Görsel Yükleme Hatası: ' + err.message, false);
  }
}

function setPdf(url, customLabel = null) {
  $('#book-pdf-url').value = url || '';
  if (customLabel) {
    $('#book-pdf-name').textContent = customLabel;
  } else {
    $('#book-pdf-name').textContent = url ? url.split('/').pop() : 'PDF seçilmedi';
  }
  $('#book-pdf-clear').style.display = url ? 'inline-block' : 'none';
  $('#book-pdf-file').value = '';
}

async function uploadPdf(file) {
  if (!file) return;
  if (file.type !== 'application/pdf') return toast('Sadece PDF dosyası yükleyebilirsin', false);

  $('#book-pdf-name').textContent = `Yükleniyor: ${file.name}...`;

  const fd = new FormData();
  fd.append('pdf', file);

  try {
    const data = await api('/api/books/upload-pdf', { method: 'POST', body: fd });
    setPdf(data.url, file.name);
    toast('PDF yüklemesi başarıyla tamamlandı!');
  } catch (err) {
    setPdf('');
    toast('PDF Yükleme Hatası: ' + err.message, false);
  }
}

function openUserModal(user) {
  $('#user-modal-title').textContent = user ? 'Kullanıcı Düzenle' : 'Yeni Yönetici Ekle';
  $('#user-id').value = user ? user.id : '';
  $('#user-username').value = user ? (user.username || '') : '';
  $('#user-email').value = user ? (user.email || '') : '';
  $('#user-role').value = user ? String(user.role || 'user').toLowerCase() : 'admin';
  $('#user-coins').value = user ? Number(user.coins || 0) : 0;
  openModal('user-modal');
}

/* ---------- OLAY DİNLEYİCİLERİ ---------- */
document.addEventListener('DOMContentLoaded', () => {
  showView(currentView());
  loadAll();
  setInterval(loadAll, 30000);

  window.addEventListener('hashchange', () => showView(currentView()));

  document.addEventListener('click', (e) => {
    const viewBtn = e.target.closest('[data-view]');
    if (viewBtn) {
      e.preventDefault();
      $$('.dropdown').forEach((d) => d.classList.remove('open'));
      showView(viewBtn.dataset.view);
      return;
    }

    const writerNewBookBtn = e.target.closest('#writerPanelNewBookBtn');
    if (writerNewBookBtn) {
      toast('Bu özellik henüz bağlanmadı.', false);
      return;
    }

    const writerNavItem = e.target.closest('.writer-nav-item');
    if (writerNavItem) {
      $$('.writer-nav-item').forEach((n) => n.classList.toggle('active', n === writerNavItem));
      const content = $('#writerPanelContent');
      if (content) {
        content.innerHTML = `<p class="empty">"${writerNavItem.textContent.trim()}" bölümü henüz bağlanmadı.</p>`;
      }
      return;
    }

    const menuBtn = e.target.closest('#menu-btn');
    const profBtn = e.target.closest('#profile-btn');
    if (menuBtn || profBtn) {
      e.preventDefault();
      const dd = $(menuBtn ? '#nav-dropdown' : '#profile-dropdown');
      const other = $(menuBtn ? '#profile-dropdown' : '#nav-dropdown');
      const r = (menuBtn || profBtn).getBoundingClientRect();
      dd.style.left = `${Math.max(12, menuBtn ? r.left : r.right - 200)}px`;
      dd.style.top = `${r.bottom + 8}px`;
      dd.classList.toggle('open');
      other.classList.remove('open');
      return;
    }
    if (!e.target.closest('.dropdown')) $$('.dropdown').forEach((d) => d.classList.remove('open'));

    if (e.target.closest('#refresh-btn')) { loadAll(); toast('Veriler yenilendi'); return; }
    if (e.target.closest('#logout-btn')) { localStorage.clear(); window.location.href = '/index.html'; return; }
    if (e.target.closest('#book-pdf-btn')) { $('#book-pdf-file').click(); return; }
    if (e.target.closest('#book-pdf-clear')) { setPdf(''); return; }
    if (e.target.closest('#book-cover-btn')) { $('#book-cover-file').click(); return; }
    if (e.target.closest('#book-cover-clear')) { setCover(''); return; }
    if (e.target.closest('[data-close]')) { closeModal('book-modal'); closeModal('user-modal'); return; }

    const newBook = e.target.closest('[data-new-book]');
    if (newBook) { openBookModal(null, newBook.dataset.newBook); return; }

    const editBook = e.target.closest('[data-edit-book]');
    if (editBook) {
      const b = state.books.find((x) => String(x.id) === editBook.dataset.editBook);
      if (b) openBookModal(b);
      return;
    }

    const delBook = e.target.closest('[data-delete-book]');
    if (delBook) {
      if (!confirm('Bu eser silinsin mi?')) return;
      api('/api/admin/books/' + delBook.dataset.deleteBook, { method: 'DELETE' })
        .then(() => { toast('Eser silindi'); loadAll(); })
        .catch((err) => toast(err.message, false));
      return;
    }

    if (e.target.closest('#new-admin-btn')) { openUserModal(null); return; }

    const editUser = e.target.closest('[data-edit-user]');
    if (editUser) {
      const u = state.users.find((x) => String(x.id) === editUser.dataset.editUser);
      if (u) openUserModal(u);
      return;
    }

    const delUser = e.target.closest('[data-delete-user]');
    if (delUser) {
      if (!confirm('Bu kullanıcı silinsin mi?')) return;
      api('/api/admin/users/' + delUser.dataset.deleteUser, { method: 'DELETE' })
        .then(() => { toast('Kullanıcı silindi'); loadAll(); })
        .catch((err) => toast(err.message, false));
      return;
    }
  });

  // PDF Dosya Seçim Dinleyicisi
  const pdfInput = $('#book-pdf-file');
  if (pdfInput) {
    pdfInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadPdf(e.target.files[0]);
      }
    });
  }

  // Kapak Görseli Dosya Seçim Dinleyicisi
  const coverInput = $('#book-cover-file');
  if (coverInput) {
    coverInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadCover(e.target.files[0]);
      }
    });
  }

  document.addEventListener('input', (e) => {
    const s = e.target.closest('[data-search]');
    if (!s) return;
    state.search[s.dataset.search] = s.value;
    render();
  });

  // Kitap Formu Gönderimi
  const bookForm = $('#book-form');
  if (bookForm) {
    bookForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('#book-id').value;
      const payload = {
        title: $('#book-title').value.trim(),
        author: $('#book-author').value.trim(),
        category: $('#book-category').value,
        status: $('#book-status').value,
        cover_image: $('#book-cover-url').value.trim(),
        description: $('#book-description').value.trim(),
        pdf_url: $('#book-pdf-url').value.trim(),
      };
      try {
        await api(id ? '/api/admin/books/' + id : '/api/admin/books', {
          method: id ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        closeModal('book-modal');
        toast(id ? 'Eser güncellendi' : 'Eser eklendi');
        loadAll();
      } catch (err) { toast(err.message, false); }
    });
  }

  // Kullanıcı Formu Gönderimi
  const userForm = $('#user-form');
  if (userForm) {
    userForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('#user-id').value;
      const payload = {
        username: $('#user-username').value.trim(),
        email: $('#user-email').value.trim(),
        role: $('#user-role').value,
        coins: Number($('#user-coins').value || 0),
      };
      try {
        await api(id ? '/api/admin/users/' + id : '/api/admin/users', {
          method: id ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        closeModal('user-modal');
        toast(id ? 'Kullanıcı güncellendi' : 'Kullanıcı eklendi');
        loadAll();
      } catch (err) { toast(err.message, false); }
    });
  }
});
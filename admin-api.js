// ==========================================
// ADMIN CRUD API (kitaplar + kullanıcılar)
// ==========================================

const fs = require('fs');
const path = require('path');
const multer = require('multer');

module.exports = function registerAdminApi(app, pool) {
  // ---------- PDF YÜKLEME DİZİNİ ----------
  const PDF_DIR = path.join(__dirname, 'public', 'uploads', 'pdfs');
  if (!fs.existsSync(PDF_DIR)) {
    fs.mkdirSync(PDF_DIR, { recursive: true });
  }

  // ---------- KAPAK GÖRSELİ YÜKLEME DİZİNİ ----------
  const COVER_DIR = path.join(__dirname, 'public', 'uploads', 'covers');
  if (!fs.existsSync(COVER_DIR)) fs.mkdirSync(COVER_DIR, { recursive: true });

  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, PDF_DIR),
    filename: (req, file, cb) => {
      const safe = file.originalname
        .replace(/[^\w.\- ]+/g, '')
        .replace(/\s+/g, '-')
        .slice(-80);
      cb(null, Date.now() + '-' + (safe || 'kitap.pdf'));
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB Limit
    fileFilter: (req, file, cb) => {
      if (file.mimetype === 'application/pdf' || file.originalname.endsWith('.pdf')) {
        return cb(null, true);
      }
      cb(new Error('Sadece PDF yükleyebilirsiniz.'));
    },
  });

  // Kapak görseli multer kurulumu
  const coverStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, COVER_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      cb(null, `cover_${Date.now()}_${Math.round(Math.random() * 1e9)}${ext}`);
    },
  });

  const uploadCover = multer({
    storage: coverStorage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
    fileFilter: (req, file, cb) => {
      const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
      cb(ok ? null : new Error('Sadece JPG, PNG veya WEBP yükleyebilirsiniz.'), ok);
    },
  });

  // ---------- PDF YÜKLEME ROUTE'U ----------
  app.post('/api/books/upload-pdf', (req, res) => {
    upload.single('pdf')(req, res, (err) => {
      if (err) {
        console.error('PDF Multer Hatası:', err.message);
        return res.status(400).json({ error: err.message });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Lütfen bir PDF dosyası seçin.' });
      }
      const fileUrl = '/uploads/pdfs/' + req.file.filename;
      console.log('PDF Yüklendi:', fileUrl);
      return res.json({ success: true, url: fileUrl, filename: req.file.originalname });
    });
  });

  // ---------- KAPAK GÖRSELİ YÜKLEME ROUTE'U ----------
  app.post('/api/books/upload-cover', (req, res) => {
    uploadCover.single('cover')(req, res, (err) => {
      if (err) {
        console.error('Kapak Multer Hatası:', err.message);
        return res.status(400).json({ error: err.message });
      }
      if (!req.file) return res.status(400).json({ error: 'Lütfen bir görsel seçin.' });
      const fileUrl = '/uploads/covers/' + req.file.filename;
      console.log('Kapak Görseli Yüklendi:', fileUrl);
      return res.json({ success: true, url: fileUrl, filename: req.file.originalname });
    });
  });

  // Veritabanı Otomatik Kolon Kontrolü
  // ÖNEMLİ: schemaReady beklenmezse ilk isteklerde uploader_role kolonu
  // henüz oluşmamış olabilir ve kayıt işaretlenmeden eklenir.
  const schemaReady = pool
    .query(`
      ALTER TABLE books ADD COLUMN IF NOT EXISTS pdf_url TEXT;
      ALTER TABLE books ADD COLUMN IF NOT EXISTS pdf_filename VARCHAR(255);
      ALTER TABLE books ADD COLUMN IF NOT EXISTS author_name VARCHAR(255);
      ALTER TABLE books ADD COLUMN IF NOT EXISTS category VARCHAR(50) DEFAULT 'roman';
      ALTER TABLE books ADD COLUMN IF NOT EXISTS type VARCHAR(50) DEFAULT 'novel';
      ALTER TABLE books ADD COLUMN IF NOT EXISTS cover_image TEXT;
      ALTER TABLE books ADD COLUMN IF NOT EXISTS publish_status VARCHAR(50) DEFAULT 'published';
      ALTER TABLE books ADD COLUMN IF NOT EXISTS uploader_role VARCHAR(20) DEFAULT 'user';
      UPDATE books SET type = 'webtoon' WHERE category = 'webtoon' OR category ILIKE '%webtoon%' OR category ILIKE '%manga%';
      UPDATE books SET type = 'audiobook' WHERE category = 'ses' OR category ILIKE '%ses%' OR category ILIKE '%audio%';
      UPDATE books SET type = 'novel' WHERE type IS NULL OR type = '' OR type = 'roman';
    `)
    .then(() => console.log('[admin-api] books tablosu şeması ve kategorileri doğrulandı.'))
    .catch((e) => console.warn('[admin-api] şema kontrolü uyarısı:', e.message));

  async function columnsOf(table) {
    await schemaReady;
    const r = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema='public' AND table_name=$1`,
      [table]
    );
    return r.rows.map((x) => x.column_name);
  }

  function mapPayload(payload, cols, aliases) {
    const out = {};
    for (const [key, value] of Object.entries(payload)) {
      const candidates = [key, ...(aliases[key] || [])];
      const col = candidates.find((c) => cols.includes(c));
      if (col && col !== 'id' && value !== undefined) out[col] = value;
    }
    return out;
  }

  function resolveTypeAndCategory(rawType, rawCat) {
    const t = String(rawType || '').toLowerCase();
    const c = String(rawCat || '').toLowerCase();
    if (t === 'webtoon' || c === 'webtoon' || c.includes('webtoon') || c.includes('manga')) {
      return { type: 'webtoon', category: 'webtoon' };
    }
    if (t === 'audiobook' || t === 'ses' || c === 'ses' || c.includes('ses') || c.includes('audio')) {
      return { type: 'audiobook', category: 'ses' };
    }
    return { type: 'novel', category: rawCat || 'roman' };
  }

  // Kitap satırını admin panelinin beklediği alan isimlerine normalize eder.
  function mapBookOut(row) {
    if (!row) return row;
    const statusMap = { published: 'yayinda', draft: 'taslak' };
    const resolved = resolveTypeAndCategory(row.type, row.category);
    return {
      ...row,
      type: resolved.type,
      category: resolved.category,
      author: row.author_name || null,
      uploader_role: row.uploader_role || null,
      cover_url: row.cover_image || null,
      coverUrl: row.cover_image || null,
      status: statusMap[row.publish_status] || row.publish_status || 'yayinda',
    };
  }

  const STATUS_TO_DB = { yayinda: 'published', taslak: 'draft' };

  const BOOK_ALIASES = {
    title: ['baslik', 'name', 'book_name'],
    author: ['yazar', 'author_name'],
    category: ['type', 'tur', 'kategori', 'genre'],
    status: ['durum', 'state'],
    cover_url: ['cover', 'image_url', 'kapak'],
    description: ['aciklama', 'summary', 'ozet'],
    pdf_url: ['pdf', 'file_url', 'pdf_link', 'pdf_path'],
  };

  const USER_ALIASES = {
    username: ['kullanici_adi', 'name', 'full_name'],
    email: ['eposta'],
    role: ['rol'],
    coins: ['jeton', 'balance'],
  };

  // ---------- KİTAP LİSTESİ (uploader_role dahil) ----------
  // Profil sayfası bu endpoint'i kullanır: server.js içindeki /api/books
  // listesi uploader_role alanını döndürmediği için ayrı tutuldu.
  app.get('/api/admin/books', async (req, res) => {
    try {
      await schemaReady;
      const onlyAdmin = String(req.query.uploader_role || req.query.only || '').toLowerCase() === 'admin';
      const sql = onlyAdmin
        ? `SELECT * FROM books WHERE uploader_role = 'admin' ORDER BY id DESC`
        : `SELECT * FROM books ORDER BY id DESC`;
      const result = await pool.query(sql);
      res.json({ success: true, books: result.rows.map(mapBookOut) });
    } catch (err) {
      console.error('Kitap listeleme hatası:', err.message);
      res.status(500).json({ error: 'Kitaplar alınamadı: ' + err.message });
    }
  });

  // ---------- KİTAP CRUD ----------
  app.post(['/api/books', '/api/admin/books'], async (req, res) => {
    try {
      const cols = await columnsOf('books');
      const data = mapPayload(req.body, cols, BOOK_ALIASES);
      const keys = Object.keys(data);
      if (!keys.length) return res.status(400).json({ error: 'Geçerli alan bulunamadı.' });

      if (data.status !== undefined) {
        data.publish_status = STATUS_TO_DB[data.status] || data.status || 'published';
        delete data.status;
      }

      if (data.category !== undefined || data.type !== undefined) {
        const resolved = resolveTypeAndCategory(data.type, data.category);
        data.category = resolved.category;
        if (cols.includes('type')) data.type = resolved.type;
      }

      // Admin panelinden yüklenen eserleri işaretle (profil sayfası bunu kullanır)
      if (cols.includes('uploader_role')) {
        const fromAdminPanel = String(req.originalUrl || req.url || '').includes('/api/admin/books');
        data.uploader_role = fromAdminPanel ? 'admin' : (data.uploader_role || 'user');
      }

      const finalKeys = Object.keys(data);
      const params = finalKeys.map((_, i) => `$${i + 1}`).join(', ');
      const result = await pool.query(
        `INSERT INTO books (${finalKeys.join(', ')}) VALUES (${params}) RETURNING *`,
        Object.values(data)
      );
      res.status(201).json({ success: true, book: mapBookOut(result.rows[0]) });
    } catch (err) {
      console.error('Kitap ekleme hatası:', err.message);
      res.status(500).json({ error: 'Kitap eklenemedi: ' + err.message });
    }
  });

  app.put(['/api/books/:id', '/api/admin/books/:id'], async (req, res) => {
    try {
      const cols = await columnsOf('books');
      const data = mapPayload(req.body, cols, BOOK_ALIASES);
      const keys = Object.keys(data);
      if (!keys.length) return res.status(400).json({ error: 'Geçerli alan bulunamadı.' });

      if (data.status !== undefined) {
        data.publish_status = STATUS_TO_DB[data.status] || data.status || 'published';
        delete data.status;
      }

      if (data.category !== undefined || data.type !== undefined) {
        const resolved = resolveTypeAndCategory(data.type, data.category);
        data.category = resolved.category;
        if (cols.includes('type')) data.type = resolved.type;
      }

      const finalKeys = Object.keys(data);
      const sets = finalKeys.map((k, i) => `${k} = $${i + 1}`).join(', ');
      const result = await pool.query(
        `UPDATE books SET ${sets} WHERE id = $${finalKeys.length + 1} RETURNING *`,
        [...Object.values(data), req.params.id]
      );
      if (!result.rows.length) return res.status(404).json({ error: 'Kitap bulunamadı.' });
      res.json({ success: true, book: mapBookOut(result.rows[0]) });
    } catch (err) {
      console.error('Kitap güncelleme hatası:', err.message);
      res.status(500).json({ error: 'Kitap güncellenemedi: ' + err.message });
    }
  });

  app.delete(['/api/books/:id', '/api/admin/books/:id'], async (req, res) => {
    try {
      await pool.query('DELETE FROM chapters WHERE book_id = $1', [req.params.id]).catch(() => { });
      await pool.query('DELETE FROM books WHERE id = $1', [req.params.id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Kitap silinemedi: ' + err.message });
    }
  });

  // ---------- KULLANICI CRUD ----------
  app.post(['/api/users', '/api/admin/users'], async (req, res) => {
    try {
      const cols = await columnsOf('users');
      const data = mapPayload(req.body, cols, USER_ALIASES);
      if (cols.includes('password') && !data.password) data.password = 'changeme123';
      const keys = Object.keys(data);
      if (!keys.length) return res.status(400).json({ error: 'Geçerli alan bulunamadı.' });
      const params = keys.map((_, i) => `$${i + 1}`).join(', ');
      const result = await pool.query(
        `INSERT INTO users (${keys.join(', ')}) VALUES (${params}) RETURNING id, username, email, role, coins`,
        Object.values(data)
      );
      res.status(201).json({ success: true, user: result.rows[0] });
    } catch (err) {
      console.error('Kullanıcı ekleme hatası:', err.message);
      res.status(500).json({ error: 'Kullanıcı eklenemedi: ' + err.message });
    }
  });

  app.put(['/api/users/:id', '/api/admin/users/:id'], async (req, res) => {
    try {
      const cols = await columnsOf('users');
      const data = mapPayload(req.body, cols, USER_ALIASES);
      const keys = Object.keys(data);
      if (!keys.length) return res.status(400).json({ error: 'Geçerli alan bulunamadı.' });
      const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
      const result = await pool.query(
        `UPDATE users SET ${sets} WHERE id = $${keys.length + 1} RETURNING id, username, email, role, coins`,
        [...Object.values(data), req.params.id]
      );
      if (!result.rows.length) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
      res.json({ success: true, user: result.rows[0] });
    } catch (err) {
      console.error('Kullanıcı güncelleme hatası:', err.message);
      res.status(500).json({ error: 'Kullanıcı güncellenemedi: ' + err.message });
    }
  });

  app.delete(['/api/users/:id', '/api/admin/users/:id'], async (req, res) => {
    try {
      const check = await pool.query('SELECT email FROM users WHERE id = $1', [req.params.id]);
      if (check.rows[0] && check.rows[0].email === 'bil.eren.dkmc@gmail.com') {
        return res.status(403).json({ error: 'Süper admin silinemez.' });
      }
      await pool.query('DELETE FROM users WHERE id = $1', [req.params.id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Kullanıcı silinemedi: ' + err.message });
    }
  });
};

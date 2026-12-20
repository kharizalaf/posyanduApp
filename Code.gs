/**
 * SISTEM POSYANDU TERINTEGRASI v2 — Google Apps Script Backend
 * Dikembangkan oleh Kharizal A (Tegal) | Kompatibel dengan Database Sistem Posyandu v2
 *
 * CARA PAKAI:
 * 1. Buka Google Sheet "Database Sistem Posyandu v2"
 * 2. Klik menu Extensions -> Apps Script
 * 3. Hapus kode default, tempel seluruh isi file Code.gs ini, lalu Simpan (Ctrl+S)
 * 4. (Opsional) Jika ingin deploy Web App mandiri tanpa GitHub Pages, tambahkan file HTML
 *    bernama "Index" lalu tempel isi Sistem_Posyandu_v2_SingleFile.html
 * 5. Jalankan fungsi setupDatabase() sekali dari editor (izinkan otorisasi)
 * 6. Klik Deploy -> New deployment -> Web app
 *    - Execute as: Me
 *    - Who has access: Anyone (atau sesuai kebijakan keamanan instansi Anda)
 * 7. Salin URL Web App (.../exec) lalu masukkan ke Pengaturan aplikasi (PIN default: 224466)
 */

const APP_VERSION = '2.0.0';
const TIMEZONE = 'Asia/Jakarta';
const DEFAULT_PIN = '224466';

// Kosongkan jika Apps Script dibuat dari dalam Google Sheet (container-bound).
// Isi dengan ID Google Sheet jika dibuat sebagai standalone Apps Script.
const SPREADSHEET_ID = '';

const SHEET_NAMES = {
  POSYANDU: 'posyandu',
  PESERTA: 'peserta',
  KUNJUNGAN: 'kunjungan',
};

const HEADERS = {
  posyandu: ['id', 'nama', 'rw', 'alamat', 'status_aktif', 'created_at'],
  peserta: [
    'id', 'nomor_peserta', 'nama', 'jenis_kelamin', 'tanggal_lahir',
    'nik', 'no_hp', 'alamat', 'nama_ibu', 'kategori', 'created_at'
  ],
  kunjungan: [
    'id', 'tanggal_kunjungan', 'posyandu_id', 'peserta_id', 'nomor_antrean',
    'status', 'waktu_daftar',
    'berat_badan_kg', 'tinggi_badan_cm', 'lingkar_kepala_cm',
    'lingkar_lengan_cm', 'lingkar_perut_cm', 'catatan_non_nakes', 'waktu_non_nakes',
    'sistolik_mmhg', 'diastolik_mmhg', 'gula_darah',
    'keluhan', 'tindakan', 'rujukan', 'catatan_nakes', 'waktu_nakes',
    'updated_at'
  ],
};

const VALID_STATUSES = ['MENUNGGU_NON_NAKES', 'MENUNGGU_NAKES', 'SELESAI', 'BATAL'];

/* ===========================
 * ENTRY POINTS (WEB APP & HTMLSERVICE)
 * =========================== */

function doGet(e) {
  e = e || { parameter: {} };
  const params = e.parameter || {};

  // Jika dipanggil tanpa parameter action, layani antarmuka HTML (jika file Index tersedia)
  if (!params.action) {
    try {
      return HtmlService.createTemplateFromFile('Index')
        .evaluate()
        .setTitle('Sistem Posyandu v2')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    } catch (err) {
      return buildJsonResponse_({
        ok: true,
        service: 'Sistem Posyandu v2 API',
        version: APP_VERSION,
        message: 'API aktif. Gunakan parameter ?action=ping untuk cek status atau hubungkan dari frontend.',
        serverTime: nowDateTime_(),
      }, params.callback);
    }
  }

  let payload = Object.assign({}, params);
  if (params.payload) {
    try {
      payload = Object.assign({}, payload, JSON.parse(params.payload));
    } catch (err) {
      return buildJsonResponse_({ ok: false, error: 'Format payload JSON tidak valid.' }, params.callback);
    }
  }

  const result = apiDispatch(payload);
  return buildJsonResponse_(result, params.callback);
}

function doPost(e) {
  let payload = {};
  try {
    const raw = (e && e.postData && e.postData.contents) ? String(e.postData.contents) : '';
    if (raw) {
      payload = JSON.parse(raw);
    } else if (e && e.parameter) {
      payload = Object.assign({}, e.parameter);
    }
  } catch (err) {
    return buildJsonResponse_({
      ok: false,
      error: 'Body request bukan JSON yang valid: ' + err.message,
    });
  }

  const result = apiDispatch(payload);
  return buildJsonResponse_(result);
}

/**
 * Dispatcher utama — bisa dipanggil dari doGet, doPost, maupun google.script.run.apiDispatch()
 */
function apiDispatch(payload) {
  payload = payload || {};
  const action = String(payload.action || '').trim();

  const mutatingActions = [
    'initDatabase', 'savePosyandu', 'savePeserta', 'registerVisit',
    'registerNewAndVisit', 'saveNonNakes', 'saveNakes', 'updateStatus', 'updatePin'
  ];

  let lock = null;
  try {
    if (mutatingActions.indexOf(action) !== -1) {
      lock = LockService.getScriptLock();
      lock.waitLock(15000);
    }

    switch (action) {
      case 'ping':
        return handlePing_();
      case 'verifyPin':
        return { ok: true, valid: checkPin_(payload.pin) };
      case 'updatePin':
        return handleUpdatePin_(payload);
      case 'initDatabase':
        requirePin_(payload.pin);
        return setupDatabase();
      case 'bootstrap':
        return handleBootstrap_(payload);
      case 'listPosyandu':
        return { ok: true, items: getPosyanduList_(), today: todayDate_() };
      case 'savePosyandu':
        requirePin_(payload.pin);
        return handleSavePosyandu_(payload.item || payload);
      case 'listPeserta':
        return handleListPeserta_(payload);
      case 'savePeserta':
        return handleSavePeserta_(payload.item || payload);
      case 'registerVisit':
        return handleRegisterVisit_(payload);
      case 'registerNewAndVisit':
        return handleRegisterNewAndVisit_(payload);
      case 'saveNonNakes':
        return handleSaveNonNakes_(payload);
      case 'saveNakes':
        return handleSaveNakes_(payload);
      case 'updateStatus':
        return handleUpdateStatus_(payload);
      case 'queue':
        return handleQueue_(payload);
      case 'history':
        return handleHistory_(payload);
      case 'report':
        return handleReport_(payload);
      default:
        return { ok: false, error: 'Action tidak dikenali: ' + (action || '(kosong)') };
    }
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

/* ===========================
 * SETUP & INITIALIZATION
 * =========================== */

function setupDatabase() {
  const ss = getSpreadsheet_();
  const created = [];

  Object.keys(HEADERS).forEach(function (sheetName) {
    let sh = ss.getSheetByName(sheetName);
    const expected = HEADERS[sheetName];
    if (!sh) {
      sh = ss.insertSheet(sheetName);
      sh.getRange(1, 1, 1, expected.length).setValues([expected]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, expected.length).setFontWeight('bold');
      created.push(sheetName);
    } else if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, expected.length).setValues([expected]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, expected.length).setFontWeight('bold');
      created.push(sheetName + ' (header)');
    }
  });

  // Seed data contoh Posyandu hanya jika tab posyandu masih kosong
  const shPos = ss.getSheetByName(SHEET_NAMES.POSYANDU);
  if (shPos.getLastRow() <= 1) {
    const today = todayDate_();
    shPos.getRange(2, 1, 2, 6).setValues([
      ['PSY-01', 'Posyandu Melati 1', '01', 'Contoh alamat (silakan edit)', 'AKTIF', today],
      ['PSY-02', 'Posyandu Mawar 2', '02', 'Contoh alamat (silakan edit)', 'AKTIF', today],
    ]);
  }

  return {
    ok: true,
    message: 'Database Sistem Posyandu v2 siap digunakan.',
    spreadsheetTitle: ss.getName(),
    created: created,
    today: todayDate_(),
    serverTime: nowDateTime_(),
  };
}

/* ===========================
 * HANDLERS
 * =========================== */

function handlePing_() {
  const ss = getSpreadsheet_();
  const counts = {};
  const sheets = {};
  ['posyandu', 'peserta', 'kunjungan'].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    sheets[name] = !!sh;
    counts[name] = sh ? Math.max(0, sh.getLastRow() - 1) : 0;
  });
  return {
    ok: true,
    service: 'Sistem Posyandu v2 API',
    version: APP_VERSION,
    spreadsheetTitle: ss.getName(),
    today: todayDate_(),
    serverTime: nowDateTime_(),
    sheets: sheets,
    counts: counts,
  };
}

function handleUpdatePin_(payload) {
  requirePin_(payload.pin);
  const newPin = String(payload.newPin || '').trim();
  if (!/^\d{4,12}$/.test(newPin)) {
    throw new Error('PIN baru harus berupa 4 sampai 12 digit angka.');
  }
  PropertiesService.getScriptProperties().setProperty('ADMIN_PIN', newPin);
  return { ok: true, message: 'PIN admin berhasil diperbarui.' };
}

function handleBootstrap_(payload) {
  ensureSheetsExist_();
  const tanggal = normalizeDateStr_(payload.tanggal_kunjungan) || todayDate_();
  const posyanduId = String(payload.posyandu_id || '').trim();
  const posyanduList = getPosyanduList_();
  const pesertaList = readRowsAsObjects_(SHEET_NAMES.PESERTA);
  const queueRes = buildQueue_(tanggal, posyanduId, posyanduList, pesertaList);
  return {
    ok: true,
    version: APP_VERSION,
    today: todayDate_(),
    serverTime: nowDateTime_(),
    posyandu: posyanduList,
    peserta: pesertaList,
    queue: queueRes.items,
    summary: queueRes.summary,
  };
}

function handleSavePosyandu_(item) {
  ensureSheetsExist_();
  const nama = String(item.nama || '').trim();
  if (!nama) throw new Error('Nama Posyandu wajib diisi.');

  const rw = String(item.rw || '').trim();
  const alamat = String(item.alamat || '').trim();
  const statusAktif = String(item.status_aktif || 'AKTIF').toUpperCase() === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF';

  const sh = getSheet_(SHEET_NAMES.POSYANDU);
  const rows = readRowsWithIndex_(SHEET_NAMES.POSYANDU);
  const targetId = String(item.id || '').trim();
  const existing = targetId ? rows.find(function (r) { return r.data.id === targetId; }) : null;

  if (existing) {
    const rowObj = Object.assign({}, existing.data, {
      nama: nama,
      rw: rw,
      alamat: alamat,
      status_aktif: statusAktif,
    });
    writeRowObject_(sh, existing.rowNumber, HEADERS.posyandu, rowObj, []);
    return { ok: true, item: rowObj, items: getPosyanduList_() };
  }

  let nextNum = 1;
  rows.forEach(function (r) {
    const m = /^PSY-(\d+)$/i.exec(r.data.id || '');
    if (m) nextNum = Math.max(nextNum, parseInt(m[1], 10) + 1);
  });
  const newId = 'PSY-' + padZero_(nextNum, 2);
  const newObj = {
    id: newId,
    nama: nama,
    rw: rw,
    alamat: alamat,
    status_aktif: statusAktif,
    created_at: todayDate_(),
  };
  appendRowObject_(sh, HEADERS.posyandu, newObj, ['rw']);
  return { ok: true, item: newObj, items: getPosyanduList_() };
}

function handleListPeserta_(payload) {
  ensureSheetsExist_();
  const query = String(payload.query || '').trim().toLowerCase();
  const all = readRowsAsObjects_(SHEET_NAMES.PESERTA);
  let items = all;
  if (query) {
    items = all.filter(function (p) {
      return (p.nama || '').toLowerCase().indexOf(query) !== -1 ||
             (p.nomor_peserta || '').toLowerCase().indexOf(query) !== -1 ||
             (p.nik || '').toLowerCase().indexOf(query) !== -1 ||
             (p.no_hp || '').toLowerCase().indexOf(query) !== -1 ||
             (p.nama_ibu || '').toLowerCase().indexOf(query) !== -1;
    });
  }
  const limit = Number(payload.limit || 0);
  if (limit > 0 && items.length > limit) items = items.slice(0, limit);
  return { ok: true, items: items, total: all.length };
}

function handleSavePeserta_(item) {
  ensureSheetsExist_();
  const saved = upsertPeserta_(item);
  return { ok: true, item: saved };
}

function upsertPeserta_(item) {
  const nama = String(item.nama || '').trim();
  if (!nama) throw new Error('Nama peserta wajib diisi.');

  const jkRaw = String(item.jenis_kelamin || '').trim().toUpperCase();
  if (jkRaw !== 'L' && jkRaw !== 'P') throw new Error('Jenis kelamin harus L atau P.');

  const tanggalLahir = normalizeDateStr_(item.tanggal_lahir);
  const nik = String(item.nik || '').replace(/\D+/g, '').trim();
  if (nik && nik.length !== 16) throw new Error('NIK jika diisi harus terdiri dari 16 digit angka.');

  const noHp = String(item.no_hp || '').trim();
  const alamat = String(item.alamat || '').trim();
  const namaIbu = String(item.nama_ibu || '').trim();
  const kategori = String(item.kategori || '').trim() || suggestKategori_(tanggalLahir);

  const sh = getSheet_(SHEET_NAMES.PESERTA);
  const rows = readRowsWithIndex_(SHEET_NAMES.PESERTA);
  const targetId = String(item.id || '').trim();
  const existing = targetId ? rows.find(function (r) { return r.data.id === targetId; }) : null;

  if (existing) {
    const updated = Object.assign({}, existing.data, {
      nama: nama,
      jenis_kelamin: jkRaw,
      tanggal_lahir: tanggalLahir,
      nik: nik,
      no_hp: noHp,
      alamat: alamat,
      nama_ibu: namaIbu,
      kategori: kategori,
    });
    writeRowObject_(sh, existing.rowNumber, HEADERS.peserta, updated, ['nik', 'no_hp', 'tanggal_lahir']);
    return updated;
  }

  let maxNo = 0;
  rows.forEach(function (r) {
    const m = /^PST-(\d+)$/i.exec(r.data.nomor_peserta || '');
    if (m) maxNo = Math.max(maxNo, parseInt(m[1], 10));
  });
  const newObj = {
    id: generateId_('P'),
    nomor_peserta: 'PST-' + padZero_(maxNo + 1, 4),
    nama: nama,
    jenis_kelamin: jkRaw,
    tanggal_lahir: tanggalLahir,
    nik: nik,
    no_hp: noHp,
    alamat: alamat,
    nama_ibu: namaIbu,
    kategori: kategori,
    created_at: todayDate_(),
  };
  appendRowObject_(sh, HEADERS.peserta, newObj, ['nik', 'no_hp', 'tanggal_lahir']);
  return newObj;
}

function handleRegisterNewAndVisit_(payload) {
  ensureSheetsExist_();
  const posyanduId = String(payload.posyandu_id || '').trim();
  if (!posyanduId) throw new Error('Pilih Posyandu terlebih dahulu.');
  const tanggal = normalizeDateStr_(payload.tanggal_kunjungan) || todayDate_();

  const peserta = upsertPeserta_(payload.peserta || {});
  const visitRes = createVisit_(posyanduId, peserta.id, tanggal, true);
  return {
    ok: true,
    peserta: peserta,
    item: enrichSingleVisit_(visitRes, getPosyanduList_(), readRowsAsObjects_(SHEET_NAMES.PESERTA)),
  };
}

function handleRegisterVisit_(payload) {
  ensureSheetsExist_();
  const posyanduId = String(payload.posyandu_id || '').trim();
  const pesertaId = String(payload.peserta_id || '').trim();
  if (!posyanduId) throw new Error('Pilih Posyandu terlebih dahulu.');
  if (!pesertaId) throw new Error('Peserta wajib dipilih.');

  const tanggal = normalizeDateStr_(payload.tanggal_kunjungan) || todayDate_();
  const allowDuplicate = !!payload.allowDuplicate;
  const visit = createVisit_(posyanduId, pesertaId, tanggal, allowDuplicate);
  return {
    ok: true,
    item: enrichSingleVisit_(visit, getPosyanduList_(), readRowsAsObjects_(SHEET_NAMES.PESERTA)),
  };
}

function createVisit_(posyanduId, pesertaId, tanggal, allowDuplicate) {
  const pesertaAll = readRowsAsObjects_(SHEET_NAMES.PESERTA);
  const existsPeserta = pesertaAll.some(function (p) { return p.id === pesertaId; });
  if (!existsPeserta) throw new Error('Data peserta tidak ditemukan: ' + pesertaId);

  const posyanduAll = getPosyanduList_();
  const existsPos = posyanduAll.some(function (p) { return p.id === posyanduId; });
  if (!existsPos) throw new Error('Data Posyandu tidak ditemukan: ' + posyanduId);

  const rows = readRowsAsObjects_(SHEET_NAMES.KUNJUNGAN);
  let maxAntrean = 0;
  let dup = null;
  rows.forEach(function (k) {
    if (k.tanggal_kunjungan === tanggal && k.posyandu_id === posyanduId) {
      const no = parseInt(k.nomor_antrean, 10) || 0;
      if (no > maxAntrean) maxAntrean = no;
      if (k.peserta_id === pesertaId && k.status !== 'BATAL' && k.status !== 'SELESAI') {
        dup = k;
      }
    }
  });

  if (dup && !allowDuplicate) {
    throw new Error('Peserta masih berada dalam antrean aktif hari ini (No. ' + dup.nomor_antrean + ' - ' + dup.status + ').');
  }

  const timeNow = nowTime_();
  const stamp = nowDateTime_();
  const newVisit = {
    id: generateId_('K'),
    tanggal_kunjungan: tanggal,
    posyandu_id: posyanduId,
    peserta_id: pesertaId,
    nomor_antrean: maxAntrean + 1,
    status: 'MENUNGGU_NON_NAKES',
    waktu_daftar: timeNow,
    berat_badan_kg: '',
    tinggi_badan_cm: '',
    lingkar_kepala_cm: '',
    lingkar_lengan_cm: '',
    lingkar_perut_cm: '',
    catatan_non_nakes: '',
    waktu_non_nakes: '',
    sistolik_mmhg: '',
    diastolik_mmhg: '',
    gula_darah: '',
    keluhan: '',
    tindakan: '',
    rujukan: '',
    catatan_nakes: '',
    waktu_nakes: '',
    updated_at: stamp,
  };

  appendRowObject_(getSheet_(SHEET_NAMES.KUNJUNGAN), HEADERS.kunjungan, newVisit, ['tanggal_kunjungan', 'waktu_daftar', 'updated_at']);
  return newVisit;
}

function handleSaveNonNakes_(payload) {
  ensureSheetsExist_();
  const id = String(payload.id || '').trim();
  if (!id) throw new Error('ID kunjungan wajib diisi.');

  const sh = getSheet_(SHEET_NAMES.KUNJUNGAN);
  const rows = readRowsWithIndex_(SHEET_NAMES.KUNJUNGAN);
  const found = rows.find(function (r) { return r.data.id === id; });
  if (!found) throw new Error('Data kunjungan tidak ditemukan: ' + id);

  const cur = found.data;
  const nextStatus = (cur.status === 'SELESAI') ? 'SELESAI' : 'MENUNGGU_NAKES';
  const updated = Object.assign({}, cur, {
    berat_badan_kg: toNumOrEmpty_(payload.berat_badan_kg),
    tinggi_badan_cm: toNumOrEmpty_(payload.tinggi_badan_cm),
    lingkar_kepala_cm: toNumOrEmpty_(payload.lingkar_kepala_cm),
    lingkar_lengan_cm: toNumOrEmpty_(payload.lingkar_lengan_cm),
    lingkar_perut_cm: toNumOrEmpty_(payload.lingkar_perut_cm),
    catatan_non_nakes: String(payload.catatan_non_nakes || '').trim(),
    waktu_non_nakes: nowTime_(),
    status: nextStatus,
    updated_at: nowDateTime_(),
  });

  writeRowObject_(sh, found.rowNumber, HEADERS.kunjungan, updated, ['tanggal_kunjungan', 'waktu_daftar', 'waktu_non_nakes', 'waktu_nakes', 'updated_at']);
  return {
    ok: true,
    item: enrichSingleVisit_(updated, getPosyanduList_(), readRowsAsObjects_(SHEET_NAMES.PESERTA)),
  };
}

function handleSaveNakes_(payload) {
  ensureSheetsExist_();
  const id = String(payload.id || '').trim();
  if (!id) throw new Error('ID kunjungan wajib diisi.');

  const sh = getSheet_(SHEET_NAMES.KUNJUNGAN);
  const rows = readRowsWithIndex_(SHEET_NAMES.KUNJUNGAN);
  const found = rows.find(function (r) { return r.data.id === id; });
  if (!found) throw new Error('Data kunjungan tidak ditemukan: ' + id);

  const updated = Object.assign({}, found.data, {
    sistolik_mmhg: toNumOrEmpty_(payload.sistolik_mmhg),
    diastolik_mmhg: toNumOrEmpty_(payload.diastolik_mmhg),
    gula_darah: toNumOrEmpty_(payload.gula_darah),
    keluhan: String(payload.keluhan || '').trim(),
    tindakan: String(payload.tindakan || '').trim(),
    rujukan: String(payload.rujukan || '').trim(),
    catatan_nakes: String(payload.catatan_nakes || '').trim(),
    waktu_nakes: nowTime_(),
    status: 'SELESAI',
    updated_at: nowDateTime_(),
  });

  writeRowObject_(sh, found.rowNumber, HEADERS.kunjungan, updated, ['tanggal_kunjungan', 'waktu_daftar', 'waktu_non_nakes', 'waktu_nakes', 'updated_at']);
  return {
    ok: true,
    item: enrichSingleVisit_(updated, getPosyanduList_(), readRowsAsObjects_(SHEET_NAMES.PESERTA)),
  };
}

function handleUpdateStatus_(payload) {
  ensureSheetsExist_();
  const id = String(payload.id || '').trim();
  const status = String(payload.status || '').trim().toUpperCase();
  if (VALID_STATUSES.indexOf(status) === -1) throw new Error('Status tidak valid: ' + status);

  const sh = getSheet_(SHEET_NAMES.KUNJUNGAN);
  const rows = readRowsWithIndex_(SHEET_NAMES.KUNJUNGAN);
  const found = rows.find(function (r) { return r.data.id === id; });
  if (!found) throw new Error('Data kunjungan tidak ditemukan.');

  const updated = Object.assign({}, found.data, {
    status: status,
    updated_at: nowDateTime_(),
  });
  writeRowObject_(sh, found.rowNumber, HEADERS.kunjungan, updated, ['tanggal_kunjungan', 'waktu_daftar', 'waktu_non_nakes', 'waktu_nakes', 'updated_at']);
  return {
    ok: true,
    item: enrichSingleVisit_(updated, getPosyanduList_(), readRowsAsObjects_(SHEET_NAMES.PESERTA)),
  };
}

function handleQueue_(payload) {
  ensureSheetsExist_();
  const tanggal = normalizeDateStr_(payload.tanggal_kunjungan) || todayDate_();
  const posyanduId = String(payload.posyandu_id || '').trim();
  const res = buildQueue_(tanggal, posyanduId, getPosyanduList_(), readRowsAsObjects_(SHEET_NAMES.PESERTA));
  return Object.assign({ ok: true, tanggal: tanggal, serverTime: nowDateTime_() }, res);
}

function handleHistory_(payload) {
  ensureSheetsExist_();
  const pesertaId = String(payload.peserta_id || '').trim();
  if (!pesertaId) throw new Error('peserta_id wajib diisi.');
  const posList = getPosyanduList_();
  const pesList = readRowsAsObjects_(SHEET_NAMES.PESERTA);
  const all = readRowsAsObjects_(SHEET_NAMES.KUNJUNGAN)
    .filter(function (k) { return k.peserta_id === pesertaId; })
    .map(function (k) { return enrichSingleVisit_(k, posList, pesList); })
    .sort(function (a, b) {
      return (String(b.tanggal_kunjungan || '') + ' ' + String(b.waktu_daftar || ''))
        .localeCompare(String(a.tanggal_kunjungan || '') + ' ' + String(a.waktu_daftar || ''));
    });
  return { ok: true, items: all };
}

function handleReport_(payload) {
  ensureSheetsExist_();
  const today = todayDate_();
  const startDate = normalizeDateStr_(payload.startDate) || today;
  const endDate = normalizeDateStr_(payload.endDate) || startDate;
  const posyanduId = String(payload.posyandu_id || '').trim();

  const posList = getPosyanduList_();
  const pesList = readRowsAsObjects_(SHEET_NAMES.PESERTA);
  const filtered = readRowsAsObjects_(SHEET_NAMES.KUNJUNGAN)
    .filter(function (k) {
      const d = k.tanggal_kunjungan || '';
      if (d < startDate || d > endDate) return false;
      if (posyanduId && k.posyandu_id !== posyanduId) return false;
      return true;
    })
    .map(function (k) { return enrichSingleVisit_(k, posList, pesList); })
    .sort(function (a, b) {
      if (a.tanggal_kunjungan !== b.tanggal_kunjungan) {
        return String(b.tanggal_kunjungan).localeCompare(String(a.tanggal_kunjungan));
      }
      return (parseInt(a.nomor_antrean, 10) || 0) - (parseInt(b.nomor_antrean, 10) || 0);
    });

  const summary = { total: 0, menunggu_non_nakes: 0, menunggu_nakes: 0, selesai: 0, batal: 0, rujukan: 0 };
  const byKategori = {};
  const byPosyandu = {};

  filtered.forEach(function (item) {
    summary.total += 1;
    if (item.status === 'MENUNGGU_NON_NAKES') summary.menunggu_non_nakes += 1;
    else if (item.status === 'MENUNGGU_NAKES') summary.menunggu_nakes += 1;
    else if (item.status === 'SELESAI') summary.selesai += 1;
    else if (item.status === 'BATAL') summary.batal += 1;

    const ruj = String(item.rujukan || '').trim().toLowerCase();
    if (ruj && ruj !== 'tidak' && ruj !== '-') summary.rujukan += 1;

    const kat = item.kategori || 'Lainnya';
    byKategori[kat] = (byKategori[kat] || 0) + 1;

    const pName = item.posyandu_nama || item.posyandu_id || 'Lainnya';
    byPosyandu[pName] = (byPosyandu[pName] || 0) + 1;
  });

  return {
    ok: true,
    startDate: startDate,
    endDate: endDate,
    summary: summary,
    byKategori: byKategori,
    byPosyandu: byPosyandu,
    items: filtered,
  };
}

/* ===========================
 * HELPERS
 * =========================== */

function getSpreadsheet_() {
  if (SPREADSHEET_ID) {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error('Spreadsheet tidak ditemukan. Jalankan skrip dari Google Sheet (Extensions -> Apps Script) atau isi SPREADSHEET_ID.');
  }
  return active;
}

function getSheet_(name) {
  const sh = getSpreadsheet_().getSheetByName(name);
  if (!sh) throw new Error('Tab "' + name + '" tidak ditemukan. Jalankan setupDatabase() terlebih dahulu.');
  return sh;
}

function ensureSheetsExist_() {
  const ss = getSpreadsheet_();
  if (!ss.getSheetByName(SHEET_NAMES.POSYANDU) ||
      !ss.getSheetByName(SHEET_NAMES.PESERTA) ||
      !ss.getSheetByName(SHEET_NAMES.KUNJUNGAN)) {
    setupDatabase();
  }
}

function getPosyanduList_() {
  return readRowsAsObjects_(SHEET_NAMES.POSYANDU);
}

function buildQueue_(tanggal, posyanduId, posList, pesList) {
  const summary = { total: 0, menunggu_non_nakes: 0, menunggu_nakes: 0, selesai: 0, batal: 0, rujukan: 0 };
  const items = readRowsAsObjects_(SHEET_NAMES.KUNJUNGAN)
    .filter(function (k) {
      if (k.tanggal_kunjungan !== tanggal) return false;
      if (posyanduId && k.posyandu_id !== posyanduId) return false;
      return true;
    })
    .map(function (k) { return enrichSingleVisit_(k, posList, pesList); })
    .sort(function (a, b) {
      return (parseInt(a.nomor_antrean, 10) || 0) - (parseInt(b.nomor_antrean, 10) || 0);
    });

  items.forEach(function (item) {
    summary.total += 1;
    if (item.status === 'MENUNGGU_NON_NAKES') summary.menunggu_non_nakes += 1;
    else if (item.status === 'MENUNGGU_NAKES') summary.menunggu_nakes += 1;
    else if (item.status === 'SELESAI') summary.selesai += 1;
    else if (item.status === 'BATAL') summary.batal += 1;
    const ruj = String(item.rujukan || '').trim().toLowerCase();
    if (ruj && ruj !== 'tidak' && ruj !== '-') summary.rujukan += 1;
  });

  return { items: items, summary: summary };
}

function enrichSingleVisit_(k, posList, pesList) {
  const pos = posList.find(function (p) { return p.id === k.posyandu_id; }) || {};
  const pes = pesList.find(function (p) { return p.id === k.peserta_id; }) || {};
  return Object.assign({}, k, {
    nomor_antrean: parseInt(k.nomor_antrean, 10) || 0,
    posyandu_nama: pos.nama || k.posyandu_id || '',
    posyandu_rw: pos.rw || '',
    nomor_peserta: pes.nomor_peserta || '',
    nama: pes.nama || '(Peserta tidak ditemukan)',
    jenis_kelamin: pes.jenis_kelamin || '',
    tanggal_lahir: pes.tanggal_lahir || '',
    nik: pes.nik || '',
    no_hp: pes.no_hp || '',
    alamat: pes.alamat || '',
    nama_ibu: pes.nama_ibu || '',
    kategori: pes.kategori || '',
  });
}

function readRowsWithIndex_(sheetName) {
  const sh = getSheet_(sheetName);
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return [];

  const values = sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  const headerRow = values[0].map(function (h) { return String(h || '').trim(); });
  const results = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const isEmpty = row.every(function (cell) { return String(cell || '').trim() === ''; });
    if (isEmpty) continue;
    const obj = {};
    headerRow.forEach(function (h, idx) {
      if (h) obj[h] = row[idx] !== undefined ? String(row[idx]).trim() : '';
    });
    results.push({ rowNumber: i + 1, data: obj });
  }
  return results;
}

function readRowsAsObjects_(sheetName) {
  return readRowsWithIndex_(sheetName).map(function (r) { return r.data; });
}

function appendRowObject_(sh, headers, obj, textColumns) {
  const rowNumber = sh.getLastRow() + 1;
  writeRowObject_(sh, rowNumber, headers, obj, textColumns);
}

function writeRowObject_(sh, rowNumber, headers, obj, textColumns) {
  const row = headers.map(function (h) {
    const val = obj[h] !== undefined && obj[h] !== null ? obj[h] : '';
    if (textColumns && textColumns.indexOf(h) !== -1) {
      return String(val);
    }
    return val;
  });
  if (textColumns && textColumns.length > 0) {
    textColumns.forEach(function (colName) {
      const idx = headers.indexOf(colName);
      if (idx !== -1) {
        sh.getRange(rowNumber, idx + 1).setNumberFormat('@');
      }
    });
  }
  sh.getRange(rowNumber, 1, 1, headers.length).setValues([row]);
}

function getAdminPin_() {
  const stored = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
  return stored ? String(stored).trim() : DEFAULT_PIN;
}

function checkPin_(pin) {
  return String(pin || '').trim() === getAdminPin_();
}

function requirePin_(pin) {
  if (!checkPin_(pin)) {
    throw new Error('PIN admin tidak valid.');
  }
}

function generateId_(prefix) {
  const digits = String(Math.floor(10000 + Math.random() * 90000));
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += letters.charAt(Math.floor(Math.random() * letters.length));
  }
  return prefix + '-' + digits + suffix;
}

function padZero_(n, len) {
  let s = String(n);
  while (s.length < len) s = '0' + s;
  return s;
}

function todayDate_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd');
}

function nowTime_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'HH:mm:ss');
}

function nowDateTime_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

function normalizeDateStr_(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return m[3] + '-' + padZero_(m[2], 2) + '-' + padZero_(m[1], 2);
  return s;
}

function toNumOrEmpty_(val) {
  if (val === undefined || val === null || String(val).trim() === '') return '';
  const n = Number(String(val).trim().replace(',', '.'));
  return isNaN(n) ? '' : n;
}

function suggestKategori_(dobStr) {
  if (!dobStr || !/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) return 'Dewasa';
  const parts = dobStr.split('-').map(Number);
  const dob = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age -= 1;
  if (age < 5) return 'Balita';
  if (age < 12) return 'Anak';
  if (age < 18) return 'Remaja';
  if (age >= 60) return 'Lansia';
  return 'Dewasa';
}

function buildJsonResponse_(obj, callback) {
  const json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(String(callback))) {
    return ContentService.createTextOutput(String(callback) + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

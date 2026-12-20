/* =====================================================================
 * Sistem Posyandu Terintegrasi v2 — Client Application (Vanilla JS)
 * Dikembangkan oleh Kharizal A (Tegal)
 * Mendukung 3 mode otomatis:
 *   1. gas-native  : saat di-host langsung di Google Apps Script Web App
 *   2. fetch-api   : saat di-host di GitHub Pages / hosting + URL API v2
 *   3. local-demo  : mode simulasi/offline lokal (data fiktif di localStorage)
 * ===================================================================== */
(function () {
  'use strict';

  const CFG = window.POSYANDU_CONFIG || {
    APP_NAME: 'Sistem Posyandu v2',
    APP_VERSION: '2.0.0',
    DEFAULT_API_URL: '',
    STORAGE_KEY_API_URL: 'https://script.google.com/macros/s/AKfycbzA_x6loHHJi1xMqysB20fqRshx_SZgopkTAYXqXgC70evSLZ3hpZm_8WCkU3fjAtkEZg/exec',
    DEFAULT_ADMIN_PIN: '224466',
    DEFAULT_REFRESH_SEC: 15,
  };

  const KEYS = {
    API_URL: CFG.STORAGE_KEY_API_URL || 'posyandu_v2_api_url',
    THEME: 'posyandu_v2_theme',
    POSYANDU: 'posyandu_v2_selected_posyandu',
    LOCAL_PIN: 'posyandu_v2_local_pin',
    CACHE: 'posyandu_v2_cache',
    DEMO_DB: 'posyandu_v2_demo_db',
    PENDING: 'posyandu_v2_pending_queue',
    MON_PRIVACY: 'posyandu_v2_mon_privacy',
    MON_SOUND: 'posyandu_v2_mon_sound',
    MON_INTERVAL: 'posyandu_v2_mon_interval',
    ADMIN_SESSION: 'posyandu_v2_admin_unlocked',
  };

  const state = {
    mode: 'local-demo', // 'gas-native' | 'fetch-api' | 'local-demo'
    apiUrl: '',
    activeTab: 'daftar',
    daftarMode: 'lama',
    nnFilter: 'MENUNGGU_NON_NAKES',
    nkFilter: 'MENUNGGU_NAKES',
    selectedPosyanduId: '',
    tanggal: getLocalToday(),
    posyandu: [],
    peserta: [],
    queue: [],
    summary: { total: 0, menunggu_non_nakes: 0, menunggu_nakes: 0, selesai: 0, batal: 0, rujukan: 0 },
    selectedNnVisitId: '',
    selectedNkVisitId: '',
    reportItems: [],
    reportMeta: null,
    lastSync: '',
    monitorPrivacy: false,
    monitorSound: true,
    monitorIntervalSec: 15,
    monitorTimer: null,
    clockTimer: null,
    adminUnlocked: false,
    adminPin: '',
    isSyncing: false,
    isSaving: false,
  };

  /* ===========================
   * INITIALIZATION
   * =========================== */

  function init() {
    applyTheme(localStorage.getItem(KEYS.THEME) || 'dark');
    state.monitorPrivacy = localStorage.getItem(KEYS.MON_PRIVACY) === '1';
    state.monitorSound = localStorage.getItem(KEYS.MON_SOUND) !== '0';
    state.monitorIntervalSec = Number(localStorage.getItem(KEYS.MON_INTERVAL) ?? CFG.DEFAULT_REFRESH_SEC);
    if (isNaN(state.monitorIntervalSec)) state.monitorIntervalSec = 15;

    // Cek parameter ?api= yang valid dari tautan auto-koneksi
    captureApiUrlFromQuery();
    detectMode();

    // Load cache cepat agar UI langsung tampil
    state.selectedPosyanduId = localStorage.getItem(KEYS.POSYANDU) || '';
    const dateInput = el('globalDate');
    dateInput.value = state.tanggal;
    el('repStart').value = state.tanggal;
    el('repEnd').value = state.tanggal;
    el('monInterval').value = String(state.monitorIntervalSec);

    if (sessionStorage.getItem(KEYS.ADMIN_SESSION) === '1') {
      state.adminUnlocked = true;
      state.adminPin = sessionStorage.getItem(KEYS.ADMIN_SESSION + '_p') || getLocalPin();
    }

    if (state.mode === 'local-demo') {
      ensureDemoDb();
    } else {
      loadCache();
    }

    bindEvents();
    updateConnectionUi();
    updateMonitorButtons();
    renderAll();
    updatePendingBanner();

    // Sinkronisasi awal
    syncBootstrap(false);
    startClock();
    restartMonitorTimer();
    registerServiceWorker();
  }

  function captureApiUrlFromQuery() {
    try {
      const params = new URLSearchParams(window.location.search);
      const qApi = (params.get('api') || '').trim();
      if (qApi && isValidGasUrl(qApi)) {
        localStorage.setItem(KEYS.API_URL, qApi);
        params.delete('api');
        const cleanUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '') + window.location.hash;
        window.history.replaceState({}, '', cleanUrl);
        toast('URL API dari tautan berhasil disimpan otomatis.', 'ok');
      }
    } catch (e) { /* ignore */ }
  }

  function isValidGasUrl(url) {
    return /^https:\/\/script\.(google|googleusercontent)\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec/.test(String(url || '').trim());
  }

  function detectMode() {
    if (window.google && window.google.script && window.google.script.run) {
      state.mode = 'gas-native';
      state.apiUrl = '';
      return;
    }
    const stored = (localStorage.getItem(KEYS.API_URL) || '').trim();
    const fallback = (CFG.DEFAULT_API_URL || '').trim();
    state.apiUrl = stored || fallback;
    state.mode = state.apiUrl ? 'fetch-api' : 'local-demo';
  }

  function registerServiceWorker() {
    if (state.mode === 'gas-native') return;
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  /* ===========================
   * API ADAPTER (GAS / FETCH / LOCAL DEMO)
   * =========================== */

  async function apiCall(action, payload = {}, options = {}) {
    const body = Object.assign({ action }, payload);

    if (state.mode === 'gas-native') {
      return new Promise((resolve, reject) => {
        window.google.script.run
          .withSuccessHandler((res) => {
            if (!res || res.ok === false) reject(new Error((res && res.error) || 'Permintaan gagal di server.'));
            else resolve(res);
          })
          .withFailureHandler((err) => reject(new Error((err && err.message) || String(err))))
          .apiDispatch(body);
      });
    }

    if (state.mode === 'fetch-api') {
      const readOnly = ['ping', 'bootstrap', 'listPosyandu', 'listPeserta', 'queue', 'history', 'report'].includes(action);
      try {
        let res;
        if (readOnly && options.preferGet) {
          const qs = new URLSearchParams({ action, payload: JSON.stringify(payload) }).toString();
          res = await fetch(state.apiUrl + (state.apiUrl.includes('?') ? '&' : '?') + qs, {
            method: 'GET',
            redirect: 'follow',
          });
        } else {
          // Gunakan text/plain agar Google Apps Script tidak terkena CORS preflight OPTIONS
          res = await fetch(state.apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(body),
            redirect: 'follow',
          });
        }
        const text = await res.text();
        let data;
        try {
          data = JSON.parse(text);
        } catch (parseErr) {
          throw new Error('Respon server bukan JSON. Pastikan URL Web App berakhiran /exec dan akses deployment diatur ke Anyone.');
        }
        if (!data || data.ok === false) {
          throw new Error((data && data.error) || 'Server mengembalikan kesalahan.');
        }
        return data;
      } catch (err) {
        // Fallback GET untuk operasi baca bila POST gagal akibat jaringan/browser tertentu
        if (readOnly && !options.preferGet) {
          try {
            return await apiCall(action, payload, { preferGet: true });
          } catch (ignore) {}
        }
        throw err;
      }
    }

    // LOCAL DEMO MODE
    return localDemoDispatch(body);
  }

  /* ===========================
   * LOCAL DEMO DATABASE (Fiktif & Anonim)
   * =========================== */

  function ensureDemoDb() {
    let raw = localStorage.getItem(KEYS.DEMO_DB);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.posyandu)) return parsed;
      } catch (e) {}
    }
    const today = getLocalToday();
    const demo = {
      posyandu: [
        { id: 'PSY-01', nama: 'Posyandu Melati 1', rw: '01', alamat: 'Jl. Contoh Kenanga No. 1 (Demo)', status_aktif: 'AKTIF', created_at: today },
        { id: 'PSY-02', nama: 'Posyandu Mawar 2', rw: '02', alamat: 'Jl. Contoh Flamboyan No. 2 (Demo)', status_aktif: 'AKTIF', created_at: today },
      ],
      peserta: [
        { id: 'P-10001DEMO', nomor_peserta: 'PST-0001', nama: 'Aisyah Putri (Contoh)', jenis_kelamin: 'P', tanggal_lahir: '2024-06-15', nik: '', no_hp: '080000000001', alamat: 'RT 01 RW 01', nama_ibu: 'Ibu Nadia', kategori: 'Balita', created_at: today },
        { id: 'P-10002DEMO', nomor_peserta: 'PST-0002', nama: 'Budi Santoso (Contoh)', jenis_kelamin: 'L', tanggal_lahir: '1960-03-10', nik: '', no_hp: '080000000002', alamat: 'RT 02 RW 01', nama_ibu: '-', kategori: 'Lansia', created_at: today },
        { id: 'P-10003DEMO', nomor_peserta: 'PST-0003', nama: 'Rina Kurnia (Contoh)', jenis_kelamin: 'P', tanggal_lahir: '1994-11-22', nik: '', no_hp: '080000000003', alamat: 'RT 03 RW 01', nama_ibu: '-', kategori: 'Ibu Hamil', created_at: today },
        { id: 'P-10004DEMO', nomor_peserta: 'PST-0004', nama: 'Hendra Wijaya (Contoh)', jenis_kelamin: 'L', tanggal_lahir: '1988-08-05', nik: '', no_hp: '080000000004', alamat: 'RT 01 RW 02', nama_ibu: '-', kategori: 'Dewasa', created_at: today },
      ],
      kunjungan: [
        {
          id: 'K-20001DEMO', tanggal_kunjungan: today, posyandu_id: 'PSY-01', peserta_id: 'P-10001DEMO',
          nomor_antrean: 1, status: 'MENUNGGU_NON_NAKES', waktu_daftar: '08:10:00',
          berat_badan_kg: '', tinggi_badan_cm: '', lingkar_kepala_cm: '', lingkar_lengan_cm: '', lingkar_perut_cm: '',
          catatan_non_nakes: '', waktu_non_nakes: '', sistolik_mmhg: '', diastolik_mmhg: '', gula_darah: '',
          keluhan: '', tindakan: '', rujukan: '', catatan_nakes: '', waktu_nakes: '', updated_at: today + ' 08:10:00'
        },
        {
          id: 'K-20002DEMO', tanggal_kunjungan: today, posyandu_id: 'PSY-01', peserta_id: 'P-10002DEMO',
          nomor_antrean: 2, status: 'MENUNGGU_NAKES', waktu_daftar: '08:15:00',
          berat_badan_kg: 62.5, tinggi_badan_cm: 165, lingkar_kepala_cm: '', lingkar_lengan_cm: 26, lingkar_perut_cm: 88,
          catatan_non_nakes: 'Datang mandiri, jalan baik', waktu_non_nakes: '08:21:00',
          sistolik_mmhg: '', diastolik_mmhg: '', gula_darah: '', keluhan: '', tindakan: '', rujukan: '', catatan_nakes: '', waktu_nakes: '',
          updated_at: today + ' 08:21:00'
        },
        {
          id: 'K-20003DEMO', tanggal_kunjungan: today, posyandu_id: 'PSY-01', peserta_id: 'P-10003DEMO',
          nomor_antrean: 3, status: 'SELESAI', waktu_daftar: '08:05:00',
          berat_badan_kg: 58.2, tinggi_badan_cm: 158, lingkar_kepala_cm: '', lingkar_lengan_cm: 25.4, lingkar_perut_cm: '',
          catatan_non_nakes: 'Kunjungan rutin', waktu_non_nakes: '08:12:00',
          sistolik_mmhg: 118, diastolik_mmhg: 76, gula_darah: 98, keluhan: 'Tidak ada keluhan berarti',
          tindakan: 'Edukasi gizi & jadwal kontrol bulan depan', rujukan: '', catatan_nakes: 'Kondisi stabil', waktu_nakes: '08:25:00',
          updated_at: today + ' 08:25:00'
        },
      ],
    };
    localStorage.setItem(KEYS.DEMO_DB, JSON.stringify(demo));
    return demo;
  }

  function saveDemoDb(db) {
    localStorage.setItem(KEYS.DEMO_DB, JSON.stringify(db));
  }

  function getLocalPin() {
    return (localStorage.getItem(KEYS.LOCAL_PIN) || CFG.DEFAULT_ADMIN_PIN || '224466').trim();
  }

  function localDemoDispatch(p) {
    const db = ensureDemoDb();
    const today = getLocalToday();
    const tNow = getLocalTime();
    const stamp = today + ' ' + tNow;

    const enrich = (k) => {
      const pos = db.posyandu.find((x) => x.id === k.posyandu_id) || {};
      const pes = db.peserta.find((x) => x.id === k.peserta_id) || {};
      return Object.assign({}, k, {
        nomor_antrean: Number(k.nomor_antrean) || 0,
        posyandu_nama: pos.nama || k.posyandu_id,
        posyandu_rw: pos.rw || '',
        nomor_peserta: pes.nomor_peserta || '',
        nama: pes.nama || '(Tanpa Nama)',
        jenis_kelamin: pes.jenis_kelamin || '',
        tanggal_lahir: pes.tanggal_lahir || '',
        nik: pes.nik || '',
        no_hp: pes.no_hp || '',
        alamat: pes.alamat || '',
        nama_ibu: pes.nama_ibu || '',
        kategori: pes.kategori || '',
      });
    };

    const buildSum = (items) => {
      const s = { total: 0, menunggu_non_nakes: 0, menunggu_nakes: 0, selesai: 0, batal: 0, rujukan: 0 };
      items.forEach((it) => {
        s.total++;
        if (it.status === 'MENUNGGU_NON_NAKES') s.menunggu_non_nakes++;
        else if (it.status === 'MENUNGGU_NAKES') s.menunggu_nakes++;
        else if (it.status === 'SELESAI') s.selesai++;
        else if (it.status === 'BATAL') s.batal++;
        const r = String(it.rujukan || '').trim().toLowerCase();
        if (r && r !== 'tidak' && r !== '-') s.rujukan++;
      });
      return s;
    };

    const makeId = (pref) => {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
      let suf = '';
      for (let i = 0; i < 4; i++) suf += chars[Math.floor(Math.random() * chars.length)];
      return pref + '-' + Math.floor(10000 + Math.random() * 90000) + suf;
    };

    const upsertPes = (item) => {
      const nama = String(item.nama || '').trim();
      if (!nama) throw new Error('Nama peserta wajib diisi.');
      const nik = String(item.nik || '').replace(/\D+/g, '');
      if (nik && nik.length !== 16) throw new Error('NIK jika diisi harus 16 digit.');
      if (item.id) {
        const idx = db.peserta.findIndex((x) => x.id === item.id);
        if (idx >= 0) {
          db.peserta[idx] = Object.assign({}, db.peserta[idx], item, { nama, nik });
          return db.peserta[idx];
        }
      }
      let maxNo = 0;
      db.peserta.forEach((x) => {
        const m = /^PST-(\d+)$/i.exec(x.nomor_peserta || '');
        if (m) maxNo = Math.max(maxNo, parseInt(m[1], 10));
      });
      const rec = {
        id: makeId('P'),
        nomor_peserta: 'PST-' + String(maxNo + 1).padStart(4, '0'),
        nama,
        jenis_kelamin: item.jenis_kelamin === 'L' ? 'L' : 'P',
        tanggal_lahir: item.tanggal_lahir || '',
        nik,
        no_hp: String(item.no_hp || '').trim(),
        alamat: String(item.alamat || '').trim(),
        nama_ibu: String(item.nama_ibu || '').trim(),
        kategori: item.kategori || suggestKategori(item.tanggal_lahir),
        created_at: today,
      };
      db.peserta.push(rec);
      return rec;
    };

    const addVisit = (posId, pesId, tgl, allowDup) => {
      const activeDup = db.kunjungan.find((k) =>
        k.tanggal_kunjungan === tgl && k.posyandu_id === posId && k.peserta_id === pesId &&
        k.status !== 'SELESAI' && k.status !== 'BATAL'
      );
      if (activeDup && !allowDup) {
        throw new Error(`Peserta masih dalam antrean aktif hari ini (No. ${activeDup.nomor_antrean}).`);
      }
      let maxA = 0;
      db.kunjungan.forEach((k) => {
        if (k.tanggal_kunjungan === tgl && k.posyandu_id === posId) {
          maxA = Math.max(maxA, Number(k.nomor_antrean) || 0);
        }
      });
      const v = {
        id: makeId('K'), tanggal_kunjungan: tgl, posyandu_id: posId, peserta_id: pesId,
        nomor_antrean: maxA + 1, status: 'MENUNGGU_NON_NAKES', waktu_daftar: tNow,
        berat_badan_kg: '', tinggi_badan_cm: '', lingkar_kepala_cm: '', lingkar_lengan_cm: '', lingkar_perut_cm: '',
        catatan_non_nakes: '', waktu_non_nakes: '', sistolik_mmhg: '', diastolik_mmhg: '', gula_darah: '',
        keluhan: '', tindakan: '', rujukan: '', catatan_nakes: '', waktu_nakes: '', updated_at: stamp,
      };
      db.kunjungan.push(v);
      return v;
    };

    switch (p.action) {
      case 'ping':
        return {
          ok: true, service: 'Mode Demo Lokal', version: CFG.APP_VERSION,
          spreadsheetTitle: 'Penyimpanan Browser (Demo)', today, serverTime: stamp,
          counts: { posyandu: db.posyandu.length, peserta: db.peserta.length, kunjungan: db.kunjungan.length },
        };
      case 'verifyPin':
        return { ok: true, valid: String(p.pin || '').trim() === getLocalPin() };
      case 'updatePin':
        if (String(p.pin || '').trim() !== getLocalPin()) throw new Error('PIN tidak valid.');
        if (!/^\d{4,12}$/.test(String(p.newPin || ''))) throw new Error('PIN baru harus 4–12 digit angka.');
        localStorage.setItem(KEYS.LOCAL_PIN, String(p.newPin));
        return { ok: true };
      case 'initDatabase':
        return { ok: true, message: 'Mode Demo Lokal aktif (database simulasi siap).' };
      case 'bootstrap': {
        const tgl = p.tanggal_kunjungan || today;
        const posId = p.posyandu_id || '';
        const q = db.kunjungan
          .filter((k) => k.tanggal_kunjungan === tgl && (!posId || k.posyandu_id === posId))
          .map(enrich)
          .sort((a, b) => a.nomor_antrean - b.nomor_antrean);
        return { ok: true, today, serverTime: stamp, posyandu: db.posyandu, peserta: db.peserta, queue: q, summary: buildSum(q) };
      }
      case 'listPosyandu':
        return { ok: true, items: db.posyandu };
      case 'savePosyandu': {
        if (String(p.pin || '').trim() !== getLocalPin()) throw new Error('PIN tidak valid.');
        const it = p.item || {};
        if (!String(it.nama || '').trim()) throw new Error('Nama Posyandu wajib diisi.');
        if (it.id) {
          const idx = db.posyandu.findIndex((x) => x.id === it.id);
          if (idx >= 0) db.posyandu[idx] = Object.assign({}, db.posyandu[idx], it);
        } else {
          let maxN = 0;
          db.posyandu.forEach((x) => {
            const m = /^PSY-(\d+)$/i.exec(x.id || '');
            if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
          });
          db.posyandu.push({
            id: 'PSY-' + String(maxN + 1).padStart(2, '0'),
            nama: String(it.nama).trim(),
            rw: String(it.rw || '').trim(),
            alamat: String(it.alamat || '').trim(),
            status_aktif: it.status_aktif === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
            created_at: today,
          });
        }
        saveDemoDb(db);
        return { ok: true, items: db.posyandu };
      }
      case 'savePeserta': {
        const saved = upsertPes(p.item || {});
        saveDemoDb(db);
        return { ok: true, item: saved };
      }
      case 'registerVisit': {
        const v = addVisit(p.posyandu_id, p.peserta_id, p.tanggal_kunjungan || today, !!p.allowDuplicate);
        saveDemoDb(db);
        return { ok: true, item: enrich(v) };
      }
      case 'registerNewAndVisit': {
        const pes = upsertPes(p.peserta || {});
        const v = addVisit(p.posyandu_id, pes.id, p.tanggal_kunjungan || today, true);
        saveDemoDb(db);
        return { ok: true, peserta: pes, item: enrich(v) };
      }
      case 'saveNonNakes': {
        const idx = db.kunjungan.findIndex((k) => k.id === p.id);
        if (idx < 0) throw new Error('Kunjungan tidak ditemukan.');
        const cur = db.kunjungan[idx];
        db.kunjungan[idx] = Object.assign({}, cur, {
          berat_badan_kg: numOrEmpty(p.berat_badan_kg),
          tinggi_badan_cm: numOrEmpty(p.tinggi_badan_cm),
          lingkar_kepala_cm: numOrEmpty(p.lingkar_kepala_cm),
          lingkar_lengan_cm: numOrEmpty(p.lingkar_lengan_cm),
          lingkar_perut_cm: numOrEmpty(p.lingkar_perut_cm),
          catatan_non_nakes: String(p.catatan_non_nakes || '').trim(),
          waktu_non_nakes: tNow,
          status: cur.status === 'SELESAI' ? 'SELESAI' : 'MENUNGGU_NAKES',
          updated_at: stamp,
        });
        saveDemoDb(db);
        return { ok: true, item: enrich(db.kunjungan[idx]) };
      }
      case 'saveNakes': {
        const idx = db.kunjungan.findIndex((k) => k.id === p.id);
        if (idx < 0) throw new Error('Kunjungan tidak ditemukan.');
        db.kunjungan[idx] = Object.assign({}, db.kunjungan[idx], {
          sistolik_mmhg: numOrEmpty(p.sistolik_mmhg),
          diastolik_mmhg: numOrEmpty(p.diastolik_mmhg),
          gula_darah: numOrEmpty(p.gula_darah),
          keluhan: String(p.keluhan || '').trim(),
          tindakan: String(p.tindakan || '').trim(),
          rujukan: String(p.rujukan || '').trim(),
          catatan_nakes: String(p.catatan_nakes || '').trim(),
          waktu_nakes: tNow,
          status: 'SELESAI',
          updated_at: stamp,
        });
        saveDemoDb(db);
        return { ok: true, item: enrich(db.kunjungan[idx]) };
      }
      case 'updateStatus': {
        const idx = db.kunjungan.findIndex((k) => k.id === p.id);
        if (idx < 0) throw new Error('Kunjungan tidak ditemukan.');
        db.kunjungan[idx].status = p.status;
        db.kunjungan[idx].updated_at = stamp;
        saveDemoDb(db);
        return { ok: true, item: enrich(db.kunjungan[idx]) };
      }
      case 'queue': {
        const tgl = p.tanggal_kunjungan || today;
        const posId = p.posyandu_id || '';
        const q = db.kunjungan
          .filter((k) => k.tanggal_kunjungan === tgl && (!posId || k.posyandu_id === posId))
          .map(enrich)
          .sort((a, b) => a.nomor_antrean - b.nomor_antrean);
        return { ok: true, tanggal: tgl, serverTime: stamp, items: q, summary: buildSum(q) };
      }
      case 'history': {
        const items = db.kunjungan
          .filter((k) => k.peserta_id === p.peserta_id)
          .map(enrich)
          .sort((a, b) => (b.tanggal_kunjungan + b.waktu_daftar).localeCompare(a.tanggal_kunjungan + a.waktu_daftar));
        return { ok: true, items };
      }
      case 'report': {
        const sDate = p.startDate || today;
        const eDate = p.endDate || sDate;
        const posId = p.posyandu_id || '';
        const items = db.kunjungan
          .filter((k) => k.tanggal_kunjungan >= sDate && k.tanggal_kunjungan <= eDate && (!posId || k.posyandu_id === posId))
          .map(enrich)
          .sort((a, b) => a.tanggal_kunjungan !== b.tanggal_kunjungan
            ? b.tanggal_kunjungan.localeCompare(a.tanggal_kunjungan)
            : a.nomor_antrean - b.nomor_antrean);
        const byKategori = {};
        const byPosyandu = {};
        items.forEach((it) => {
          byKategori[it.kategori || 'Lainnya'] = (byKategori[it.kategori || 'Lainnya'] || 0) + 1;
          byPosyandu[it.posyandu_nama || it.posyandu_id] = (byPosyandu[it.posyandu_nama || it.posyandu_id] || 0) + 1;
        });
        return { ok: true, startDate: sDate, endDate: eDate, summary: buildSum(items), byKategori, byPosyandu, items };
      }
      default:
        throw new Error('Action demo tidak dikenal: ' + p.action);
    }
  }

  /* ===========================
   * OFFLINE PENDING QUEUE (LIVE MODE)
   * =========================== */

  function getPendingQueue() {
    try { return JSON.parse(localStorage.getItem(KEYS.PENDING) || '[]'); } catch { return []; }
  }
  function pushPending(action, payload, label) {
    const q = getPendingQueue();
    q.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), action, payload, label, at: new Date().toISOString() });
    localStorage.setItem(KEYS.PENDING, JSON.stringify(q));
    updatePendingBanner();
  }
  function updatePendingBanner() {
    const q = getPendingQueue();
    const banner = el('pendingBanner');
    if (state.mode !== 'local-demo' && q.length > 0) {
      el('pendingText').textContent = `${q.length} perubahan belum tersinkron ke Google Sheets (sinyal terputus saat simpan).`;
      banner.style.display = 'flex';
    } else {
      banner.style.display = 'none';
    }
  }
  async function flushPendingQueue() {
    const q = getPendingQueue();
    if (!q.length) return;
    const btn = el('btnFlushPending');
    btn.disabled = true;
    btn.textContent = 'Mengirim...';
    const remaining = [];
    let okCount = 0;
    for (const item of q) {
      try {
        await apiCall(item.action, item.payload);
        okCount++;
      } catch (err) {
        remaining.push(item);
      }
    }
    localStorage.setItem(KEYS.PENDING, JSON.stringify(remaining));
    btn.disabled = false;
    btn.textContent = 'Kirim Sekarang';
    updatePendingBanner();
    if (okCount > 0) toast(`${okCount} data pending berhasil dikirim ke server.`, 'ok');
    if (remaining.length > 0) toast(`${remaining.length} data masih gagal dikirim. Periksa koneksi.`, 'warn');
    syncBootstrap(true);
  }

  /* ===========================
   * CACHE & SYNC
   * =========================== */

  function saveCache() {
    try {
      localStorage.setItem(KEYS.CACHE, JSON.stringify({
        posyandu: state.posyandu,
        peserta: state.peserta,
        queue: state.queue,
        summary: state.summary,
        lastSync: state.lastSync,
        tanggal: state.tanggal,
        posyanduId: state.selectedPosyanduId,
      }));
    } catch (e) {}
  }

  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem(KEYS.CACHE) || 'null');
      if (!c) return;
      state.posyandu = c.posyandu || [];
      state.peserta = c.peserta || [];
      if (c.tanggal === state.tanggal && (!state.selectedPosyanduId || c.posyanduId === state.selectedPosyanduId)) {
        state.queue = c.queue || [];
        state.summary = c.summary || state.summary;
      }
      state.lastSync = c.lastSync || '';
    } catch (e) {}
  }

  async function syncBootstrap(showToast = false) {
    if (state.isSyncing) return;
    state.isSyncing = true;
    el('btnSync').classList.add('spinning');
    try {
      const res = await apiCall('bootstrap', {
        tanggal_kunjungan: state.tanggal,
        posyandu_id: state.selectedPosyanduId,
      });
      state.posyandu = res.posyandu || [];
      state.peserta = res.peserta || [];
      state.queue = res.queue || [];
      state.summary = res.summary || computeSummary(state.queue);
      state.lastSync = getLocalTime();

      // Pastikan Posyandu terpilih valid
      const activePos = state.posyandu.filter((p) => String(p.status_aktif || 'AKTIF').toUpperCase() !== 'NONAKTIF');
      if (activePos.length > 0 && !activePos.some((p) => p.id === state.selectedPosyanduId)) {
        state.selectedPosyanduId = activePos[0].id;
        localStorage.setItem(KEYS.POSYANDU, state.selectedPosyanduId);
        // Re-fetch queue scoped to default posyandu if previously blank
        const qRes = await apiCall('queue', {
          tanggal_kunjungan: state.tanggal,
          posyandu_id: state.selectedPosyanduId,
        });
        state.queue = qRes.items || [];
        state.summary = qRes.summary || computeSummary(state.queue);
      }

      saveCache();
      updateConnectionUi('ok');
      renderAll();
      if (state.activeTab === 'rekap') loadReport(false);
      if (showToast) toast('Data berhasil disinkronkan.', 'ok');
    } catch (err) {
      updateConnectionUi('offline');
      if (showToast) toast('Gagal sinkronisasi: ' + err.message, 'error');
    } finally {
      state.isSyncing = false;
      el('btnSync').classList.remove('spinning');
    }
  }

  async function syncQueueOnly() {
    if (state.isSyncing) return;
    try {
      const res = await apiCall('queue', {
        tanggal_kunjungan: state.tanggal,
        posyandu_id: state.selectedPosyanduId,
      });
      state.queue = res.items || [];
      state.summary = res.summary || computeSummary(state.queue);
      state.lastSync = getLocalTime();
      saveCache();
      updateConnectionUi('ok');
      renderAll();
    } catch (err) {
      updateConnectionUi('offline');
    }
  }

  function updateConnectionUi(status = '') {
    const dot = el('connDot');
    const text = el('connText');
    const banner = el('demoBanner');
    const badge = el('apiModeBadge');
    dot.className = 'status-dot';

    if (state.mode === 'gas-native') {
      dot.classList.add(status === 'offline' ? 'offline' : 'live');
      text.textContent = status === 'offline' ? 'Koneksi Terputus' : 'Live (Apps Script)';
      banner.style.display = 'none';
      badge.className = 'badge badge-done';
      badge.textContent = 'Apps Script Native';
    } else if (state.mode === 'fetch-api') {
      dot.classList.add(status === 'offline' ? 'offline' : 'live');
      text.textContent = status === 'offline' ? 'Offline / Gagal Sync' : 'Live Google Sheets';
      banner.style.display = 'none';
      badge.className = 'badge badge-done';
      badge.textContent = 'Live API';
    } else {
      dot.classList.add('demo');
      text.textContent = 'Mode Demo Lokal';
      banner.style.display = 'flex';
      badge.className = 'badge badge-nakes';
      badge.textContent = 'Demo Lokal';
    }
  }

  /* ===========================
   * RENDERERS
   * =========================== */

  function renderAll() {
    renderPosyanduSelects();
    renderKpis();
    renderBadges();
    renderPesertaSearch();
    renderDaftarQueue();
    renderNonNakesQueue();
    renderNakesQueue();
    renderMonitor();
    renderAdminView();
  }

  function renderPosyanduSelects() {
    const active = state.posyandu.filter((p) => String(p.status_aktif || 'AKTIF').toUpperCase() !== 'NONAKTIF');
    const list = active.length ? active : state.posyandu;
    const gSel = el('globalPosyandu');
    const curVal = state.selectedPosyanduId;
    gSel.innerHTML = list.length
      ? list.map((p) => `<option value="${esc(p.id)}">${esc(p.nama)}${p.rw ? ' (RW ' + esc(p.rw) + ')' : ''}</option>`).join('')
      : '<option value="">Belum ada Posyandu</option>';
    if (curVal && list.some((p) => p.id === curVal)) gSel.value = curVal;

    const rSel = el('repPosyandu');
    const prevR = rSel.value;
    rSel.innerHTML = '<option value="">Semua Posyandu</option>' +
      state.posyandu.map((p) => `<option value="${esc(p.id)}">${esc(p.nama)}${p.rw ? ' (RW ' + esc(p.rw) + ')' : ''}</option>`).join('');
    if (prevR) rSel.value = prevR;
  }

  function renderKpis() {
    const s = state.summary;
    el('kpiDaftarTotal').textContent = s.total;
    el('kpiDaftarNon').textContent = s.menunggu_non_nakes;
    el('kpiDaftarNakes').textContent = s.menunggu_nakes;
    el('kpiDaftarDone').textContent = s.selesai;
    el('daftarLastSync').textContent = state.lastSync ? 'Sync ' + state.lastSync : 'Belum sync';
  }

  function renderBadges() {
    const bNon = el('badgeNonNakes');
    const bNk = el('badgeNakes');
    bNon.textContent = state.summary.menunggu_non_nakes;
    bNon.style.display = state.summary.menunggu_non_nakes > 0 ? 'inline-grid' : 'none';
    bNk.textContent = state.summary.menunggu_nakes;
    bNk.style.display = state.summary.menunggu_nakes > 0 ? 'inline-grid' : 'none';
  }

  function renderPesertaSearch() {
    const q = (el('searchPesertaInput').value || '').trim().toLowerCase();
    el('pesertaCountChip').textContent = `${state.peserta.length} peserta`;
    let items = state.peserta;
    if (q) {
      items = items.filter((p) =>
        (p.nama || '').toLowerCase().includes(q) ||
        (p.nomor_peserta || '').toLowerCase().includes(q) ||
        (p.nik || '').toLowerCase().includes(q) ||
        (p.no_hp || '').toLowerCase().includes(q) ||
        (p.nama_ibu || '').toLowerCase().includes(q)
      );
    }
    const container = el('pesertaSearchList');
    if (!items.length) {
      container.innerHTML = `<div class="empty-state">Tidak ditemukan peserta${q ? ' untuk "' + esc(q) + '"' : ''}. Gunakan tab <strong>Peserta Baru</strong> untuk mendaftarkan.</div>`;
      return;
    }
    const shown = items.slice(0, 30);
    container.innerHTML = shown.map((p) => {
      const age = formatAge(p.tanggal_lahir);
      const activeToday = state.queue.find((k) => k.peserta_id === p.id && k.status !== 'BATAL' && k.status !== 'SELESAI');
      return `
        <div class="peserta-row">
          <div style="min-width:0;flex:1">
            <div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.nama)}</div>
            <div class="q-meta">
              <span>${esc(p.nomor_peserta || '-')}</span>
              <span>•</span>
              <span>${esc(p.kategori || '-')}</span>
              <span>•</span>
              <span>${esc(p.jenis_kelamin || '-')} / ${esc(age)}</span>
              ${p.nama_ibu && p.nama_ibu !== '-' ? `<span>• Ibu: ${esc(p.nama_ibu)}</span>` : ''}
            </div>
          </div>
          <div class="btn-row" style="flex-shrink:0">
            <button type="button" class="btn btn-sm btn-ghost" data-history-id="${esc(p.id)}" data-history-name="${esc(p.nama)}" title="Riwayat">Riwayat</button>
            ${activeToday
              ? `<span class="badge badge-nakes">No. ${pad2(activeToday.nomor_antrean)}</span>`
              : `<button type="button" class="btn btn-sm btn-primary" data-enqueue-id="${esc(p.id)}">+ Antrean</button>`}
          </div>
        </div>
      `;
    }).join('') + (items.length > 30 ? `<div class="hint" style="margin-top:8px;text-align:center">Menampilkan 30 dari ${items.length} hasil. Persempit pencarian.</div>` : '');
  }

  function renderDaftarQueue() {
    const box = el('daftarQueueList');
    if (!state.queue.length) {
      box.innerHTML = '<div class="empty-state">Belum ada antrean pada tanggal dan Posyandu ini.</div>';
      return;
    }
    box.innerHTML = state.queue.map((k) => `
      <div class="queue-item" data-jump-visit="${esc(k.id)}" data-status="${esc(k.status)}">
        <div class="q-num ${statusClass(k.status)}">${pad2(k.nomor_antrean)}</div>
        <div class="q-body">
          <div class="q-name">${esc(k.nama)}</div>
          <div class="q-meta">
            <span>${esc(k.kategori || '-')}</span>
            <span>•</span>
            <span>Daftar ${esc(k.waktu_daftar || '-')}</span>
          </div>
        </div>
        ${statusBadge(k.status)}
      </div>
    `).join('');
  }

  function renderNonNakesQueue() {
    const q = (el('nnSearch').value || '').trim().toLowerCase();
    const list = state.queue.filter((k) => {
      if (k.status !== state.nnFilter) return false;
      if (!q) return true;
      return (k.nama || '').toLowerCase().includes(q) || String(k.nomor_antrean).includes(q);
    });
    el('nnListTitle').textContent = state.nnFilter === 'MENUNGGU_NON_NAKES' ? 'Antrean Menunggu Pengukuran' : 'Sudah Diukur (Menunggu Nakes)';
    el('nnCountChip').textContent = list.length;

    const box = el('nnQueueList');
    if (!list.length) {
      box.innerHTML = '<div class="empty-state">Tidak ada peserta dalam daftar ini.</div>';
      return;
    }
    box.innerHTML = list.map((k) => `
      <div class="queue-item ${state.selectedNnVisitId === k.id ? 'selected' : ''}" data-select-nn="${esc(k.id)}">
        <div class="q-num ${statusClass(k.status)}">${pad2(k.nomor_antrean)}</div>
        <div class="q-body">
          <div class="q-name">${esc(k.nama)}</div>
          <div class="q-meta">
            <span>${esc(k.kategori || '-')}</span>
            <span>•</span>
            <span>${esc(formatAge(k.tanggal_lahir))}</span>
            ${k.berat_badan_kg ? `<span>• BB ${esc(k.berat_badan_kg)} kg</span>` : ''}
          </div>
        </div>
        <span class="badge badge-neutral">Pilih</span>
      </div>
    `).join('');
  }

  function renderNakesQueue() {
    const q = (el('nkSearch').value || '').trim().toLowerCase();
    const list = state.queue.filter((k) => {
      if (k.status !== state.nkFilter) return false;
      if (!q) return true;
      return (k.nama || '').toLowerCase().includes(q) || String(k.nomor_antrean).includes(q);
    });
    el('nkListTitle').textContent = state.nkFilter === 'MENUNGGU_NAKES' ? 'Antrean Menunggu Pemeriksaan' : 'Layanan Selesai Hari Ini';
    el('nkCountChip').textContent = list.length;

    const box = el('nkQueueList');
    if (!list.length) {
      box.innerHTML = '<div class="empty-state">Tidak ada peserta dalam daftar ini.</div>';
      return;
    }
    box.innerHTML = list.map((k) => `
      <div class="queue-item ${state.selectedNkVisitId === k.id ? 'selected' : ''}" data-select-nk="${esc(k.id)}">
        <div class="q-num ${statusClass(k.status)}">${pad2(k.nomor_antrean)}</div>
        <div class="q-body">
          <div class="q-name">${esc(k.nama)}</div>
          <div class="q-meta">
            <span>${esc(k.kategori || '-')}</span>
            ${k.berat_badan_kg ? `<span>• BB ${esc(k.berat_badan_kg)} kg</span>` : ''}
            ${k.tinggi_badan_cm ? `<span>• TB ${esc(k.tinggi_badan_cm)} cm</span>` : ''}
            ${k.rujukan ? `<span style="color:var(--danger);font-weight:700">• Rujuk: ${esc(k.rujukan)}</span>` : ''}
          </div>
        </div>
        <span class="badge badge-neutral">${k.status === 'SELESAI' ? 'Edit' : 'Periksa'}</span>
      </div>
    `).join('');
  }

  function renderMonitor() {
    const pos = state.posyandu.find((p) => p.id === state.selectedPosyanduId);
    el('monTitle').textContent = pos ? `${pos.nama}${pos.rw ? ' • RW ' + pos.rw : ''}` : 'Semua Posyandu';
    el('monSub').textContent = `${formatDateLong(state.tanggal)} • Update terakhir: ${state.lastSync || '-'}`;

    const non = state.queue.filter((k) => k.status === 'MENUNGGU_NON_NAKES');
    const nakes = state.queue.filter((k) => k.status === 'MENUNGGU_NAKES');
    const done = state.queue.filter((k) => k.status === 'SELESAI');

    el('monTotal').textContent = state.summary.total;
    el('monNon').textContent = non.length;
    el('monNakes').textContent = nakes.length;
    el('monDone').textContent = done.length;
    el('monColNonCount').textContent = non.length;
    el('monColNakesCount').textContent = nakes.length;
    el('monColDoneCount').textContent = done.length;

    const renderCol = (arr, cls, stageLabel) => {
      if (!arr.length) return '<div class="empty-state">Kosong</div>';
      return arr.map((k) => {
        const displayName = state.monitorPrivacy ? maskName(k.nama) : k.nama;
        return `
          <div class="monitor-card ${cls}" data-speak-no="${k.nomor_antrean}" data-speak-name="${esc(k.nama)}" data-speak-stage="${esc(stageLabel)}" style="cursor:pointer" title="Klik untuk panggil suara">
            <div class="big-no">${pad2(k.nomor_antrean)}</div>
            <div style="min-width:0;flex:1">
              <div style="font-size:17px;font-weight:750;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(displayName)}</div>
              <div class="q-meta">${esc(k.kategori || '-')} • ${esc(k.waktu_daftar || '')}</div>
            </div>
          </div>
        `;
      }).join('');
    };

    el('monColNon').innerHTML = renderCol(non, 'non', 'meja pengukuran');
    el('monColNakes').innerHTML = renderCol(nakes, 'nakes', 'meja kesehatan');
    el('monColDone').innerHTML = renderCol(done.slice().reverse(), 'done', 'selesai dilayani');
  }

  function renderAdminView() {
    el('pinLockBox').style.display = state.adminUnlocked ? 'none' : 'block';
    el('adminContent').style.display = state.adminUnlocked ? 'block' : 'none';
    if (!state.adminUnlocked) return;

    el('apiUrlInput').value = state.apiUrl || '';
    const listBox = el('posyanduManageList');
    if (!state.posyandu.length) {
      listBox.innerHTML = '<div class="empty-state">Belum ada lokasi Posyandu.</div>';
      return;
    }
    listBox.innerHTML = state.posyandu.map((p) => `
      <div class="peserta-row">
        <div style="min-width:0">
          <div style="font-weight:700">${esc(p.nama)} <span class="badge ${p.status_aktif === 'NONAKTIF' ? 'badge-batal' : 'badge-done'}" style="margin-left:4px">${esc(p.status_aktif || 'AKTIF')}</span></div>
          <div class="q-meta">${esc(p.id)} • RW ${esc(p.rw || '-')} • ${esc(p.alamat || '-')}</div>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" data-edit-pos="${esc(p.id)}">Edit</button>
      </div>
    `).join('');
  }

  /* ===========================
   * REPORT
   * =========================== */

  async function loadReport(showToast = true) {
    const startDate = el('repStart').value || state.tanggal;
    const endDate = el('repEnd').value || startDate;
    const posyandu_id = el('repPosyandu').value || '';
    try {
      const res = await apiCall('report', { startDate, endDate, posyandu_id });
      state.reportItems = res.items || [];
      state.reportMeta = { startDate, endDate, posyandu_id, summary: res.summary, byKategori: res.byKategori, byPosyandu: res.byPosyandu };
      renderReport();
      if (showToast) toast('Laporan berhasil dimuat.', 'ok');
    } catch (err) {
      toast('Gagal memuat laporan: ' + err.message, 'error');
    }
  }

  function renderReport() {
    const m = state.reportMeta;
    if (!m) {
      el('repTableBody').innerHTML = '<tr><td colspan="11" style="text-align:center;color:var(--text-muted);padding:20px">Klik "Tampilkan Laporan" untuk memuat data.</td></tr>';
      return;
    }
    const s = m.summary || { total: 0, selesai: 0, menunggu_non_nakes: 0, menunggu_nakes: 0, rujukan: 0 };
    el('repTotal').textContent = s.total;
    el('repDone').textContent = s.selesai;
    el('repNon').textContent = s.menunggu_non_nakes;
    el('repNakes').textContent = s.menunggu_nakes;
    el('repRujukan').textContent = s.rujukan;

    const posObj = state.posyandu.find((p) => p.id === m.posyandu_id);
    el('printMeta').textContent = `Periode: ${m.startDate} s/d ${m.endDate} | Lokasi: ${posObj ? posObj.nama : 'Semua Posyandu'} | Total: ${s.total} kunjungan | Dicetak: ${getLocalToday()} ${getLocalTime()}`;

    renderBars('repByKategori', m.byKategori || {}, s.total);
    renderBars('repByPosyandu', m.byPosyandu || {}, s.total);
    renderReportTable();
  }

  function renderBars(containerId, map, total) {
    const box = el(containerId);
    const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
    if (!entries.length) {
      box.innerHTML = '<div class="empty-state" style="padding:14px">Belum ada data.</div>';
      return;
    }
    box.innerHTML = entries.map(([label, count]) => {
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return `
        <div class="bar-row">
          <div class="bar-label"><span>${esc(label)}</span><strong>${count} (${pct}%)</strong></div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }).join('');
  }

  function renderReportTable() {
    const q = (el('repTableSearch').value || '').trim().toLowerCase();
    const rows = state.reportItems.filter((k) => {
      if (!q) return true;
      return (k.nama || '').toLowerCase().includes(q) ||
        (k.status || '').toLowerCase().includes(q) ||
        (k.kategori || '').toLowerCase().includes(q) ||
        (k.rujukan || '').toLowerCase().includes(q);
    });
    const tb = el('repTableBody');
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="11" style="text-align:center;color:var(--text-muted);padding:20px">Tidak ada data kunjungan pada filter ini.</td></tr>';
      return;
    }
    tb.innerHTML = rows.map((k) => `
      <tr>
        <td>${esc(k.tanggal_kunjungan)}</td>
        <td><strong>${pad2(k.nomor_antrean)}</strong></td>
        <td>${esc(k.posyandu_nama || k.posyandu_id)}</td>
        <td><strong>${esc(k.nama)}</strong><div style="font-size:11px;color:var(--text-dim)">${esc(k.nomor_peserta || '')}</div></td>
        <td>${esc(k.kategori || '-')}</td>
        <td>${statusBadge(k.status)}</td>
        <td>${k.berat_badan_kg || '-'}/${k.tinggi_badan_cm || '-'}</td>
        <td>${k.lingkar_kepala_cm || '-'}/${k.lingkar_lengan_cm || '-'}/${k.lingkar_perut_cm || '-'}</td>
        <td>${k.sistolik_mmhg ? esc(k.sistolik_mmhg + '/' + (k.diastolik_mmhg || '-')) : '-'} / ${k.gula_darah || '-'}</td>
        <td>${k.rujukan ? `<span class="badge badge-batal">${esc(k.rujukan)}</span>` : '-'}</td>
        <td class="wrap-cell">${esc([k.keluhan, k.tindakan].filter(Boolean).join(' • ') || '-')}</td>
      </tr>
    `).join('');
  }

  function exportCsv() {
    if (!state.reportItems.length) {
      toast('Belum ada data laporan untuk diekspor.', 'warn');
      return;
    }
    const headers = [
      'id', 'tanggal_kunjungan', 'posyandu_id', 'posyandu_nama', 'nomor_antrean', 'status',
      'nomor_peserta', 'nama', 'jenis_kelamin', 'tanggal_lahir', 'kategori', 'nik', 'no_hp', 'nama_ibu', 'alamat',
      'waktu_daftar', 'berat_badan_kg', 'tinggi_badan_cm', 'lingkar_kepala_cm', 'lingkar_lengan_cm', 'lingkar_perut_cm',
      'catatan_non_nakes', 'waktu_non_nakes', 'sistolik_mmhg', 'diastolik_mmhg', 'gula_darah',
      'keluhan', 'tindakan', 'rujukan', 'catatan_nakes', 'waktu_nakes', 'updated_at'
    ];
    const lines = [headers.join(',')];
    state.reportItems.forEach((row) => {
      lines.push(headers.map((h) => csvCell(row[h] !== undefined && row[h] !== null ? row[h] : '')).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Rekap_Posyandu_v2_${el('repStart').value}_sd_${el('repEnd').value}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    toast('File CSV berhasil diunduh (UTF-8 siap buka di Excel).', 'ok');
  }

  /* ===========================
   * FORMS & MUTATIONS
   * =========================== */

  function selectNnVisit(id) {
    const k = state.queue.find((x) => x.id === id);
    if (!k) return;
    state.selectedNnVisitId = id;
    renderNonNakesQueue();
    el('nnEmpty').style.display = 'none';
    el('formNonNakes').style.display = 'block';
    el('nnSelectedInfo').innerHTML = `<strong>No. ${pad2(k.nomor_antrean)} — ${esc(k.nama)}</strong> (${esc(k.kategori || '-')}, ${esc(k.jenis_kelamin || '-')}, ${esc(formatAge(k.tanggal_lahir))})`;
    el('nnBB').value = k.berat_badan_kg !== '' ? k.berat_badan_kg : '';
    el('nnTB').value = k.tinggi_badan_cm !== '' ? k.tinggi_badan_cm : '';
    el('nnLK').value = k.lingkar_kepala_cm !== '' ? k.lingkar_kepala_cm : '';
    el('nnLiLA').value = k.lingkar_lengan_cm !== '' ? k.lingkar_lengan_cm : '';
    el('nnLP').value = k.lingkar_perut_cm !== '' ? k.lingkar_perut_cm : '';
    el('nnCatatan').value = k.catatan_non_nakes || '';
    updateLiveBmi();
    if (window.innerWidth < 820) el('formNonNakes').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function updateLiveBmi() {
    const bb = parseFloat(el('nnBB').value);
    const tb = parseFloat(el('nnTB').value);
    const box = el('nnBmiBox');
    if (bb > 0 && tb > 0) {
      const m = tb / 100;
      const bmi = bb / (m * m);
      box.innerHTML = `<span class="k">IMT</span><span class="v">${bmi.toFixed(1)} kg/m²</span>`;
    } else {
      box.innerHTML = '<span class="k">IMT</span><span class="v">—</span>';
    }
  }

  function selectNkVisit(id) {
    const k = state.queue.find((x) => x.id === id);
    if (!k) return;
    state.selectedNkVisitId = id;
    renderNakesQueue();
    el('nkEmpty').style.display = 'none';
    el('formNakes').style.display = 'block';
    el('btnNkHistory').style.display = 'inline-flex';
    el('btnNkHistory').dataset.pid = k.peserta_id;
    el('btnNkHistory').dataset.pname = k.nama;

    el('nkSelectedInfo').innerHTML = `<strong>No. ${pad2(k.nomor_antrean)} — ${esc(k.nama)}</strong> (${esc(k.kategori || '-')}, ${esc(k.jenis_kelamin || '-')}, ${esc(formatAge(k.tanggal_lahir))})`;
    const bmiVal = (Number(k.berat_badan_kg) > 0 && Number(k.tinggi_badan_cm) > 0)
      ? (Number(k.berat_badan_kg) / Math.pow(Number(k.tinggi_badan_cm) / 100, 2)).toFixed(1)
      : '—';
    el('nkNonNakesSummary').innerHTML = `
      <div class="metric-box"><div class="k">BB (kg)</div><div class="v">${esc(k.berat_badan_kg || '—')}</div></div>
      <div class="metric-box"><div class="k">TB (cm)</div><div class="v">${esc(k.tinggi_badan_cm || '—')}</div></div>
      <div class="metric-box"><div class="k">IMT</div><div class="v">${esc(bmiVal)}</div></div>
      <div class="metric-box"><div class="k">LK (cm)</div><div class="v">${esc(k.lingkar_kepala_cm || '—')}</div></div>
      <div class="metric-box"><div class="k">LiLA (cm)</div><div class="v">${esc(k.lingkar_lengan_cm || '—')}</div></div>
      <div class="metric-box"><div class="k">LP (cm)</div><div class="v">${esc(k.lingkar_perut_cm || '—')}</div></div>
    `;
    const noteBox = el('nkNonNakesNote');
    if (k.catatan_non_nakes) {
      noteBox.textContent = 'Catatan Non-Nakes: ' + k.catatan_non_nakes;
      noteBox.style.display = 'block';
    } else {
      noteBox.style.display = 'none';
    }

    el('nkSis').value = k.sistolik_mmhg !== '' ? k.sistolik_mmhg : '';
    el('nkDia').value = k.diastolik_mmhg !== '' ? k.diastolik_mmhg : '';
    el('nkGula').value = k.gula_darah !== '' ? k.gula_darah : '';
    el('nkKeluhan').value = k.keluhan || '';
    el('nkTindakan').value = k.tindakan || '';
    el('nkCatatan').value = k.catatan_nakes || '';

    const ruj = String(k.rujukan || '').trim();
    if (!ruj) { el('nkRujukanPreset').value = ''; el('nkRujukanDetail').value = ''; }
    else if (ruj.startsWith('Puskesmas')) { el('nkRujukanPreset').value = 'Puskesmas'; el('nkRujukanDetail').value = ruj.replace(/^Puskesmas\s*[-:]?\s*/i, ''); }
    else if (ruj.startsWith('Rumah Sakit')) { el('nkRujukanPreset').value = 'Rumah Sakit'; el('nkRujukanDetail').value = ruj.replace(/^Rumah Sakit\s*[-:]?\s*/i, ''); }
    else { el('nkRujukanPreset').value = 'Lainnya'; el('nkRujukanDetail').value = ruj; }

    updateVitalAlert();
    if (window.innerWidth < 820) el('formNakes').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function updateVitalAlert() {
    const sis = Number(el('nkSis').value || 0);
    const dia = Number(el('nkDia').value || 0);
    const gds = Number(el('nkGula').value || 0);
    const msgs = [];
    if (sis && dia && sis <= dia) msgs.push('Periksa angka tensi: Sistolik harus lebih besar dari Diastolik.');
    if (sis >= 140 || dia >= 90) msgs.push('Tekanan darah tinggi (≥140/90 mmHg) — evaluasi tindak lanjut/rujukan.');
    if (sis > 0 && sis < 90) msgs.push('Tekanan darah rendah (<90 mmHg) — perhatikan gejala penyerta.');
    if (gds >= 200) msgs.push('Gula darah tinggi (≥200 mg/dL) — pertimbangkan edukasi/rujukan medis.');
    if (gds > 0 && gds < 70) msgs.push('Gula darah rendah (<70 mg/dL) — waspadai hipoglikemia.');
    const box = el('nkVitalAlert');
    if (msgs.length) {
      box.className = 'alert-inline ' + ((sis >= 160 || gds >= 250 || (gds > 0 && gds < 70)) ? 'danger' : 'warn');
      box.textContent = msgs.join(' ');
      box.style.display = 'block';
    } else {
      box.style.display = 'none';
    }
  }

  function collectNewPesertaPayload() {
    const nik = (el('pNik').value || '').replace(/\D+/g, '');
    if (nik && nik.length !== 16) {
      throw new Error('NIK jika diisi harus tepat 16 digit angka.');
    }
    return {
      nama: (el('pNama').value || '').trim(),
      jenis_kelamin: el('pJK').value,
      tanggal_lahir: el('pDob').value,
      kategori: el('pKategori').value,
      nik,
      no_hp: (el('pHp').value || '').trim(),
      nama_ibu: (el('pIbu').value || '').trim(),
      alamat: (el('pAlamat').value || '').trim(),
    };
  }

  function showTicketModal(visit) {
    el('ticketPosyandu').textContent = `${visit.posyandu_nama || state.selectedPosyanduId} • ${visit.tanggal_kunjungan}`;
    el('ticketNo').textContent = pad2(visit.nomor_antrean);
    el('ticketName').textContent = visit.nama || '';
    el('ticketMeta').textContent = `${visit.nomor_peserta || ''} • ${visit.kategori || ''} • Menuju Meja Non-Nakes`;
    el('modalTicket').classList.add('open');
  }

  async function openHistoryModal(pesertaId, nama) {
    el('histModalTitle').textContent = `Riwayat Kunjungan — ${nama}`;
    el('histModalBody').innerHTML = '<div class="empty-state">Memuat riwayat...</div>';
    el('modalHistory').classList.add('open');
    try {
      const res = await apiCall('history', { peserta_id: pesertaId });
      const items = res.items || [];
      if (!items.length) {
        el('histModalBody').innerHTML = '<div class="empty-state">Belum ada riwayat kunjungan untuk peserta ini.</div>';
        return;
      }
      el('histModalBody').innerHTML = `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tanggal</th><th>Posyandu</th><th>BB/TB</th><th>TD / GDS</th><th>Keluhan / Tindakan</th><th>Rujukan</th></tr></thead>
            <tbody>
              ${items.map((k) => `
                <tr>
                  <td>${esc(k.tanggal_kunjungan)}<div class="hint">#${pad2(k.nomor_antrean)}</div></td>
                  <td>${esc(k.posyandu_nama || k.posyandu_id)}</td>
                  <td>${k.berat_badan_kg || '-'}/${k.tinggi_badan_cm || '-'}</td>
                  <td>${k.sistolik_mmhg ? esc(k.sistolik_mmhg + '/' + (k.diastolik_mmhg || '-')) : '-'} / ${k.gula_darah || '-'}</td>
                  <td class="wrap-cell">${esc([k.keluhan, k.tindakan, k.catatan_nakes].filter(Boolean).join(' • ') || '-')}</td>
                  <td>${k.rujukan ? `<span class="badge badge-batal">${esc(k.rujukan)}</span>` : '-'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    } catch (err) {
      el('histModalBody').innerHTML = `<div class="alert-inline danger">${esc(err.message)}</div>`;
    }
  }

  /* ===========================
   * EVENTS
   * =========================== */

  function bindEvents() {
    // Tab navigation
    document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
    });

    // Global controls
    el('globalPosyandu').addEventListener('change', (e) => {
      state.selectedPosyanduId = e.target.value;
      localStorage.setItem(KEYS.POSYANDU, state.selectedPosyanduId);
      state.selectedNnVisitId = '';
      state.selectedNkVisitId = '';
      el('formNonNakes').style.display = 'none';
      el('nnEmpty').style.display = 'block';
      el('formNakes').style.display = 'none';
      el('nkEmpty').style.display = 'block';
      syncQueueOnly();
    });
    el('globalDate').addEventListener('change', (e) => {
      state.tanggal = e.target.value || getLocalToday();
      state.selectedNnVisitId = '';
      state.selectedNkVisitId = '';
      syncQueueOnly();
    });
    el('btnSync').addEventListener('click', () => syncBootstrap(true));
    el('btnTheme').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      applyTheme(next);
    });
    el('btnFlushPending').addEventListener('click', flushPendingQueue);

    // Daftar mode toggle
    document.querySelectorAll('[data-daftar-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.daftarMode = btn.dataset.daftarMode;
        document.querySelectorAll('[data-daftar-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        el('panelPesertaLama').style.display = state.daftarMode === 'lama' ? 'block' : 'none';
        el('panelPesertaBaru').style.display = state.daftarMode === 'baru' ? 'block' : 'none';
      });
    });

    el('searchPesertaInput').addEventListener('input', renderPesertaSearch);

    // Auto age & category
    el('pDob').addEventListener('change', () => {
      const dob = el('pDob').value;
      el('pAgePreview').textContent = dob ? `Usia: ${formatAge(dob)}` : 'Usia akan dihitung otomatis';
      if (dob) el('pKategori').value = suggestKategori(dob);
    });

    // Submit peserta baru + antrean
    el('formPesertaBaru').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.isSaving) return;
      if (!state.selectedPosyanduId) return toast('Pilih Posyandu aktif terlebih dahulu.', 'warn');
      let peserta;
      try { peserta = collectNewPesertaPayload(); } catch (err) { return toast(err.message, 'warn'); }
      state.isSaving = true;
      const btn = el('btnSubmitBaruVisit');
      btn.disabled = true; btn.textContent = 'Menyimpan...';
      const payload = { peserta, posyandu_id: state.selectedPosyanduId, tanggal_kunjungan: state.tanggal };
      try {
        const res = await apiCall('registerNewAndVisit', payload);
        if (res.peserta) state.peserta.push(res.peserta);
        if (res.item) state.queue.push(res.item);
        state.summary = computeSummary(state.queue);
        saveCache();
        renderAll();
        el('formPesertaBaru').reset();
        el('pAgePreview').textContent = 'Usia akan dihitung otomatis';
        showTicketModal(res.item);
      } catch (err) {
        if (state.mode === 'fetch-api' && /fetch|network|failed/i.test(err.message)) {
          pushPending('registerNewAndVisit', payload, 'Daftar baru: ' + peserta.nama);
          toast('Sinyal terputus. Data disimpan ke antrean pending lokal.', 'warn');
        } else {
          toast('Gagal menyimpan: ' + err.message, 'error');
        }
      } finally {
        state.isSaving = false;
        btn.disabled = false; btn.textContent = 'Simpan & Ambil Nomor Antrean';
      }
    });

    // Submit biodata saja
    el('btnSubmitBaruOnly').addEventListener('click', async () => {
      if (state.isSaving) return;
      let peserta;
      try { peserta = collectNewPesertaPayload(); } catch (err) { return toast(err.message, 'warn'); }
      if (!peserta.nama) return toast('Nama peserta wajib diisi.', 'warn');
      state.isSaving = true;
      try {
        const res = await apiCall('savePeserta', { item: peserta });
        if (res.item) state.peserta.push(res.item);
        saveCache();
        renderAll();
        el('formPesertaBaru').reset();
        toast(`Biodata ${res.item.nama} (${res.item.nomor_peserta}) tersimpan.`, 'ok');
      } catch (err) {
        toast('Gagal menyimpan: ' + err.message, 'error');
      } finally {
        state.isSaving = false;
      }
    });

    // Delegation for peserta search list
    el('pesertaSearchList').addEventListener('click', async (e) => {
      const histBtn = e.target.closest('[data-history-id]');
      if (histBtn) {
        openHistoryModal(histBtn.dataset.historyId, histBtn.dataset.historyName);
        return;
      }
      const enqBtn = e.target.closest('[data-enqueue-id]');
      if (!enqBtn || state.isSaving) return;
      if (!state.selectedPosyanduId) return toast('Pilih Posyandu terlebih dahulu.', 'warn');
      const pid = enqBtn.dataset.enqueueId;
      state.isSaving = true;
      enqBtn.disabled = true; enqBtn.textContent = '...';
      const payload = { posyandu_id: state.selectedPosyanduId, peserta_id: pid, tanggal_kunjungan: state.tanggal };
      try {
        const res = await apiCall('registerVisit', payload);
        state.queue.push(res.item);
        state.summary = computeSummary(state.queue);
        saveCache();
        renderAll();
        showTicketModal(res.item);
      } catch (err) {
        if (state.mode === 'fetch-api' && /fetch|network|failed/i.test(err.message)) {
          pushPending('registerVisit', payload, 'Masuk antrean');
          toast('Offline: disimpan ke antrean pending lokal.', 'warn');
        } else {
          toast(err.message, 'error');
        }
      } finally {
        state.isSaving = false;
        renderPesertaSearch();
      }
    });

    // Jump from Daftar queue preview to Non-Nakes/Nakes
    el('daftarQueueList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-jump-visit]');
      if (!row) return;
      const vid = row.dataset.jumpVisit;
      const st = row.dataset.status;
      if (st === 'MENUNGGU_NON_NAKES') {
        switchTab('nonnakes');
        selectNnVisit(vid);
      } else if (st === 'MENUNGGU_NAKES') {
        switchTab('nakes');
        selectNkVisit(vid);
      }
    });

    // Non-Nakes
    document.querySelectorAll('[data-nn-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.nnFilter = btn.dataset.nnFilter;
        document.querySelectorAll('[data-nn-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        renderNonNakesQueue();
      });
    });
    el('nnSearch').addEventListener('input', renderNonNakesQueue);
    el('nnQueueList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-select-nn]');
      if (row) selectNnVisit(row.dataset.selectNn);
    });
    el('nnBB').addEventListener('input', updateLiveBmi);
    el('nnTB').addEventListener('input', updateLiveBmi);
    el('btnNnReset').addEventListener('click', () => {
      state.selectedNnVisitId = '';
      el('formNonNakes').style.display = 'none';
      el('nnEmpty').style.display = 'block';
      renderNonNakesQueue();
    });
    el('formNonNakes').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.selectedNnVisitId || state.isSaving) return;
      const payload = {
        id: state.selectedNnVisitId,
        berat_badan_kg: el('nnBB').value,
        tinggi_badan_cm: el('nnTB').value,
        lingkar_kepala_cm: el('nnLK').value,
        lingkar_lengan_cm: el('nnLiLA').value,
        lingkar_perut_cm: el('nnLP').value,
        catatan_non_nakes: el('nnCatatan').value,
      };
      state.isSaving = true;
      const btn = el('btnSaveNonNakes');
      btn.disabled = true; btn.textContent = 'Menyimpan...';
      try {
        const res = await apiCall('saveNonNakes', payload);
        replaceQueueItem(res.item);
        toast(`No. ${pad2(res.item.nomor_antrean)} diteruskan ke Meja Nakes.`, 'ok');
        state.selectedNnVisitId = '';
        el('formNonNakes').style.display = 'none';
        el('nnEmpty').style.display = 'block';
      } catch (err) {
        if (state.mode === 'fetch-api' && /fetch|network|failed/i.test(err.message)) {
          pushPending('saveNonNakes', payload, 'Non-Nakes ' + payload.id);
          toast('Offline: hasil Non-Nakes disimpan ke antrean pending.', 'warn');
        } else {
          toast('Gagal menyimpan: ' + err.message, 'error');
        }
      } finally {
        state.isSaving = false;
        btn.disabled = false; btn.textContent = 'Simpan & Teruskan ke Nakes';
      }
    });
    el('btnNnCancelVisit').addEventListener('click', async () => {
      if (!state.selectedNnVisitId) return;
      if (!confirm('Batalkan antrean kunjungan ini?')) return;
      try {
        const res = await apiCall('updateStatus', { id: state.selectedNnVisitId, status: 'BATAL' });
        replaceQueueItem(res.item);
        state.selectedNnVisitId = '';
        el('formNonNakes').style.display = 'none';
        el('nnEmpty').style.display = 'block';
        toast('Antrean dibatalkan.', 'warn');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Nakes
    document.querySelectorAll('[data-nk-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.nkFilter = btn.dataset.nkFilter;
        document.querySelectorAll('[data-nk-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        renderNakesQueue();
      });
    });
    el('nkSearch').addEventListener('input', renderNakesQueue);
    el('nkQueueList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-select-nk]');
      if (row) selectNkVisit(row.dataset.selectNk);
    });
    el('nkSis').addEventListener('input', updateVitalAlert);
    el('nkDia').addEventListener('input', updateVitalAlert);
    el('nkGula').addEventListener('input', updateVitalAlert);
    el('btnNkHistory').addEventListener('click', (e) => {
      const b = e.currentTarget;
      if (b.dataset.pid) openHistoryModal(b.dataset.pid, b.dataset.pname || '');
    });
    el('formNakes').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.selectedNkVisitId || state.isSaving) return;
      const preset = el('nkRujukanPreset').value;
      const det = (el('nkRujukanDetail').value || '').trim();
      let rujukan = '';
      if (preset === 'Lainnya') rujukan = det || 'Lainnya';
      else if (preset) rujukan = det ? `${preset} - ${det}` : preset;

      const payload = {
        id: state.selectedNkVisitId,
        sistolik_mmhg: el('nkSis').value,
        diastolik_mmhg: el('nkDia').value,
        gula_darah: el('nkGula').value,
        keluhan: el('nkKeluhan').value,
        tindakan: el('nkTindakan').value,
        rujukan,
        catatan_nakes: el('nkCatatan').value,
      };
      state.isSaving = true;
      const btn = el('btnSaveNakes');
      btn.disabled = true; btn.textContent = 'Menyimpan...';
      try {
        const res = await apiCall('saveNakes', payload);
        replaceQueueItem(res.item);
        toast(`Layanan No. ${pad2(res.item.nomor_antrean)} selesai disimpan.`, 'ok');
        state.selectedNkVisitId = '';
        el('formNakes').style.display = 'none';
        el('nkEmpty').style.display = 'block';
        el('btnNkHistory').style.display = 'none';
      } catch (err) {
        if (state.mode === 'fetch-api' && /fetch|network|failed/i.test(err.message)) {
          pushPending('saveNakes', payload, 'Nakes ' + payload.id);
          toast('Offline: hasil Nakes disimpan ke antrean pending.', 'warn');
        } else {
          toast('Gagal menyimpan: ' + err.message, 'error');
        }
      } finally {
        state.isSaving = false;
        btn.disabled = false; btn.textContent = 'Simpan & Selesaikan Layanan';
      }
    });
    el('btnNkBackToNon').addEventListener('click', async () => {
      if (!state.selectedNkVisitId) return;
      try {
        const res = await apiCall('updateStatus', { id: state.selectedNkVisitId, status: 'MENUNGGU_NON_NAKES' });
        replaceQueueItem(res.item);
        state.selectedNkVisitId = '';
        el('formNakes').style.display = 'none';
        el('nkEmpty').style.display = 'block';
        el('btnNkHistory').style.display = 'none';
        toast('Peserta dikembalikan ke antrean Non-Nakes.', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Monitor
    el('monInterval').addEventListener('change', (e) => {
      state.monitorIntervalSec = Number(e.target.value);
      localStorage.setItem(KEYS.MON_INTERVAL, String(state.monitorIntervalSec));
      restartMonitorTimer();
    });
    el('btnMonPrivacy').addEventListener('click', () => {
      state.monitorPrivacy = !state.monitorPrivacy;
      localStorage.setItem(KEYS.MON_PRIVACY, state.monitorPrivacy ? '1' : '0');
      updateMonitorButtons();
      renderMonitor();
    });
    el('btnMonSound').addEventListener('click', () => {
      state.monitorSound = !state.monitorSound;
      localStorage.setItem(KEYS.MON_SOUND, state.monitorSound ? '1' : '0');
      updateMonitorButtons();
    });
    el('btnMonFull').addEventListener('click', () => {
      const stage = el('monitorStage');
      if (!document.fullscreenElement) {
        if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
        stage.classList.add('is-fullscreen');
      } else {
        if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
        stage.classList.remove('is-fullscreen');
      }
    });
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) el('monitorStage').classList.remove('is-fullscreen');
    });
    el('tab-monitor').addEventListener('click', (e) => {
      const card = e.target.closest('[data-speak-no]');
      if (!card || !state.monitorSound) return;
      speakQueue(card.dataset.speakNo, card.dataset.speakName, card.dataset.speakStage);
    });

    // Report
    document.querySelectorAll('[data-rep-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const today = getLocalToday();
        if (btn.dataset.repRange === 'today') {
          el('repStart').value = today; el('repEnd').value = today;
        } else if (btn.dataset.repRange === '7d') {
          const d = new Date(); d.setDate(d.getDate() - 6);
          el('repStart').value = toDateInput(d); el('repEnd').value = today;
        } else if (btn.dataset.repRange === 'month') {
          el('repStart').value = today.slice(0, 8) + '01'; el('repEnd').value = today;
        }
        loadReport(true);
      });
    });
    el('btnLoadReport').addEventListener('click', () => loadReport(true));
    el('repTableSearch').addEventListener('input', renderReportTable);
    el('btnExportCsv').addEventListener('click', exportCsv);
    el('btnPrintReport').addEventListener('click', () => window.print());

    // Admin PIN lock
    el('formPinUnlock').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = (el('pinInput').value || '').trim();
      const errBox = el('pinError');
      errBox.style.display = 'none';
      try {
        const res = await apiCall('verifyPin', { pin });
        if (res.valid) {
          state.adminUnlocked = true;
          state.adminPin = pin;
          sessionStorage.setItem(KEYS.ADMIN_SESSION, '1');
          sessionStorage.setItem(KEYS.ADMIN_SESSION + '_p', pin);
          el('pinInput').value = '';
          renderAdminView();
          toast('Akses admin terbuka.', 'ok');
        } else {
          errBox.textContent = 'PIN salah. Default awal: 224466.';
          errBox.style.display = 'block';
        }
      } catch (err) {
        // Izinkan unlock lokal bila server sedang offline namun cocok dengan PIN lokal
        if (pin === getLocalPin()) {
          state.adminUnlocked = true;
          state.adminPin = pin;
          renderAdminView();
          toast('Dibuka secara lokal (server tidak terjangkau).', 'warn');
        } else {
          errBox.textContent = err.message;
          errBox.style.display = 'block';
        }
      }
    });
    el('btnLockAdmin').addEventListener('click', () => {
      state.adminUnlocked = false;
      state.adminPin = '';
      sessionStorage.removeItem(KEYS.ADMIN_SESSION);
      sessionStorage.removeItem(KEYS.ADMIN_SESSION + '_p');
      renderAdminView();
    });

    // API config buttons
    el('btnTestApi').addEventListener('click', async () => {
      const url = (el('apiUrlInput').value || '').trim();
      const box = el('apiTestResult');
      if (!url) {
        box.className = 'alert-inline warn';
        box.textContent = 'URL kosong. Gunakan Mode Demo Lokal atau tempel URL Web App /exec.';
        box.style.display = 'block';
        return;
      }
      box.className = 'alert-inline';
      box.textContent = 'Menguji koneksi...';
      box.style.display = 'block';
      try {
        const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'action=ping', { method: 'GET', redirect: 'follow' });
        const data = JSON.parse(await res.text());
        if (data && data.ok) {
          box.className = 'alert-inline ok';
          box.innerHTML = `<strong>Terhubung!</strong> ${esc(data.spreadsheetTitle || '')} • v${esc(data.version || '')} • Posyandu: ${data.counts ? data.counts.posyandu : 0}, Peserta: ${data.counts ? data.counts.peserta : 0}, Kunjungan: ${data.counts ? data.counts.kunjungan : 0}`;
        } else {
          throw new Error((data && data.error) || 'Respon tidak valid.');
        }
      } catch (err) {
        box.className = 'alert-inline danger';
        box.textContent = 'Gagal terhubung: ' + err.message;
      }
    });

    el('btnSaveApi').addEventListener('click', () => {
      const url = (el('apiUrlInput').value || '').trim();
      if (url && !isValidGasUrl(url)) {
        return toast('Format URL harus URL Web App Google Apps Script berakhiran /exec.', 'warn');
      }
      if (url) {
        localStorage.setItem(KEYS.API_URL, url);
      } else {
        localStorage.removeItem(KEYS.API_URL);
      }
      detectMode();
      if (state.mode === 'local-demo') ensureDemoDb();
      updateConnectionUi();
      updatePendingBanner();
      syncBootstrap(true);
    });

    el('btnClearApi').addEventListener('click', () => {
      localStorage.removeItem(KEYS.API_URL);
      el('apiUrlInput').value = '';
      detectMode();
      ensureDemoDb();
      updateConnectionUi();
      updatePendingBanner();
      syncBootstrap(true);
    });

    el('btnInitDb').addEventListener('click', async () => {
      try {
        const res = await apiCall('initDatabase', { pin: state.adminPin });
        toast(res.message || 'Header database siap.', 'ok');
        syncBootstrap(false);
      } catch (err) { toast('Gagal init database: ' + err.message, 'error'); }
    });

    el('btnCopyShareLink').addEventListener('click', () => {
      if (!state.apiUrl) return toast('Simpan URL Web App v2 terlebih dahulu.', 'warn');
      const base = location.origin + location.pathname;
      const link = `${base}?api=${encodeURIComponent(state.apiUrl)}`;
      if (navigator.clipboard) {
        navigator.clipboard.writeText(link).then(() => toast('Tautan auto-koneksi disalin!', 'ok')).catch(() => prompt('Salin tautan berikut:', link));
      } else {
        prompt('Salin tautan berikut:', link);
      }
    });

    el('btnResetDemo').addEventListener('click', () => {
      if (!confirm('Reset seluruh data simulasi Mode Demo Lokal?')) return;
      localStorage.removeItem(KEYS.DEMO_DB);
      if (state.mode === 'local-demo') {
        ensureDemoDb();
        syncBootstrap(true);
      } else {
        toast('Cache demo direset.', 'ok');
      }
    });

    // Posyandu CRUD
    el('formPosyandu').addEventListener('submit', async (e) => {
      e.preventDefault();
      const item = {
        id: el('posEditId').value || '',
        nama: el('posNama').value.trim(),
        rw: el('posRw').value.trim(),
        alamat: el('posAlamat').value.trim(),
        status_aktif: el('posStatus').value,
      };
      try {
        const res = await apiCall('savePosyandu', { pin: state.adminPin, item });
        state.posyandu = res.items || state.posyandu;
        el('formPosyandu').reset();
        el('posEditId').value = '';
        el('btnCancelPosEdit').style.display = 'none';
        renderAll();
        toast('Data Posyandu berhasil disimpan.', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    });
    el('btnCancelPosEdit').addEventListener('click', () => {
      el('formPosyandu').reset();
      el('posEditId').value = '';
      el('btnCancelPosEdit').style.display = 'none';
    });
    el('posyanduManageList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edit-pos]');
      if (!btn) return;
      const p = state.posyandu.find((x) => x.id === btn.dataset.editPos);
      if (!p) return;
      el('posEditId').value = p.id;
      el('posNama').value = p.nama;
      el('posRw').value = p.rw || '';
      el('posAlamat').value = p.alamat || '';
      el('posStatus').value = p.status_aktif || 'AKTIF';
      el('btnCancelPosEdit').style.display = 'inline-flex';
    });

    // Change PIN
    el('formChangePin').addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = el('newPin1').value.trim();
      const p2 = el('newPin2').value.trim();
      if (!/^\d{4,12}$/.test(p1)) return toast('PIN baru harus 4–12 digit angka.', 'warn');
      if (p1 !== p2) return toast('Konfirmasi PIN tidak sama.', 'warn');
      try {
        await apiCall('updatePin', { pin: state.adminPin, newPin: p1 });
        localStorage.setItem(KEYS.LOCAL_PIN, p1);
        state.adminPin = p1;
        sessionStorage.setItem(KEYS.ADMIN_SESSION + '_p', p1);
        el('formChangePin').reset();
        toast('PIN admin berhasil diperbarui.', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    });

    // Accordion guide
    document.querySelectorAll('.accordion-head').forEach((head) => {
      head.addEventListener('click', () => {
        head.parentElement.classList.toggle('open');
      });
    });

    // Modals
    el('btnTicketClose').addEventListener('click', () => el('modalTicket').classList.remove('open'));
    el('btnTicketGoNn').addEventListener('click', () => {
      el('modalTicket').classList.remove('open');
      switchTab('nonnakes');
    });
    el('btnHistClose').addEventListener('click', () => el('modalHistory').classList.remove('open'));
    [el('modalTicket'), el('modalHistory')].forEach((m) => {
      m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('open'); });
    });

    // Re-sync when device comes back online
    window.addEventListener('online', () => {
      updatePendingBanner();
      syncBootstrap(false);
    });
  }

  /* ===========================
   * TIMERS & SPEECH
   * =========================== */

  function startClock() {
    if (state.clockTimer) clearInterval(state.clockTimer);
    const tick = () => { el('monClock').textContent = getLocalTime(); };
    tick();
    state.clockTimer = setInterval(tick, 1000);
  }

  function restartMonitorTimer() {
    if (state.monitorTimer) clearInterval(state.monitorTimer);
    if (state.monitorIntervalSec > 0) {
      state.monitorTimer = setInterval(() => {
        if (state.activeTab === 'monitor' || state.activeTab === 'nonnakes' || state.activeTab === 'nakes') {
          syncQueueOnly();
        }
      }, state.monitorIntervalSec * 1000);
    }
  }

  function updateMonitorButtons() {
    el('btnMonPrivacy').textContent = state.monitorPrivacy ? 'Nama Disamarkan' : 'Samarkan Nama';
    el('btnMonSound').textContent = state.monitorSound ? 'Suara: ON' : 'Suara: OFF';
  }

  function speakQueue(no, name, stage) {
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const spokenName = state.monitorPrivacy ? '' : `, atas nama ${name}`;
      const msg = new SpeechSynthesisUtterance(`Nomor antrean ${no}${spokenName}, silakan menuju ${stage}.`);
      msg.lang = 'id-ID';
      msg.rate = 0.95;
      window.speechSynthesis.speak(msg);
    } catch (e) {}
  }

  /* ===========================
   * HELPERS
   * =========================== */

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('.nav-btn[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + tab));
    if (tab === 'rekap' && !state.reportMeta) loadReport(false);
    if (tab === 'monitor') renderMonitor();
    if (tab === 'pengaturan') renderAdminView();
  }

  function replaceQueueItem(item) {
    if (!item) return;
    const idx = state.queue.findIndex((x) => x.id === item.id);
    if (idx >= 0) state.queue[idx] = item;
    else state.queue.push(item);
    state.summary = computeSummary(state.queue);
    saveCache();
    renderAll();
  }

  function computeSummary(arr) {
    const s = { total: 0, menunggu_non_nakes: 0, menunggu_nakes: 0, selesai: 0, batal: 0, rujukan: 0 };
    (arr || []).forEach((it) => {
      s.total++;
      if (it.status === 'MENUNGGU_NON_NAKES') s.menunggu_non_nakes++;
      else if (it.status === 'MENUNGGU_NAKES') s.menunggu_nakes++;
      else if (it.status === 'SELESAI') s.selesai++;
      else if (it.status === 'BATAL') s.batal++;
      const r = String(it.rujukan || '').trim().toLowerCase();
      if (r && r !== 'tidak' && r !== '-') s.rujukan++;
    });
    return s;
  }

  function applyTheme(theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    localStorage.setItem(KEYS.THEME, t);
  }

  function el(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function csvCell(val) {
    let s = String(val === undefined || val === null ? '' : val);
    // Proteksi formula injection saat dibuka di Excel
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function pad2(n) { return String(n || 0).padStart(2, '0'); }

  function statusClass(s) {
    if (s === 'MENUNGGU_NON_NAKES') return 'non';
    if (s === 'MENUNGGU_NAKES') return 'nakes';
    if (s === 'SELESAI') return 'done';
    return '';
  }

  function statusBadge(s) {
    if (s === 'MENUNGGU_NON_NAKES') return '<span class="badge badge-non">Non-Nakes</span>';
    if (s === 'MENUNGGU_NAKES') return '<span class="badge badge-nakes">Nakes</span>';
    if (s === 'SELESAI') return '<span class="badge badge-done">Selesai</span>';
    if (s === 'BATAL') return '<span class="badge badge-batal">Batal</span>';
    return `<span class="badge badge-neutral">${esc(s)}</span>`;
  }

  function maskName(name) {
    return String(name || '').split(/\s+/).map((w) => {
      if (w.length <= 2) return w[0] + '*';
      return w.slice(0, 2) + '*'.repeat(Math.min(4, w.length - 2));
    }).join(' ');
  }

  function getLocalToday() {
    return toDateInput(new Date());
  }

  function toDateInput(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getLocalTime() {
    const d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  }

  function formatDateLong(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '-';
    const [y, m, d] = ymd.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return `${d} ${months[(m - 1) % 12]} ${y}`;
  }

  function formatAge(dobStr) {
    if (!dobStr || !/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) return '-';
    const [y, m, d] = dobStr.split('-').map(Number);
    const now = new Date();
    let years = now.getFullYear() - y;
    let months = now.getMonth() - (m - 1);
    if (now.getDate() < d) months--;
    if (months < 0) { years--; months += 12; }
    if (years < 0) return '-';
    if (years < 5) return `${years} th ${months} bln`;
    return `${years} th`;
  }

  function suggestKategori(dobStr) {
    if (!dobStr || !/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) return 'Dewasa';
    const [y, m, d] = dobStr.split('-').map(Number);
    const now = new Date();
    let age = now.getFullYear() - y;
    if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
    if (age < 5) return 'Balita';
    if (age < 12) return 'Anak';
    if (age < 18) return 'Remaja';
    if (age >= 60) return 'Lansia';
    return 'Dewasa';
  }

  function numOrEmpty(val) {
    if (val === undefined || val === null || String(val).trim() === '') return '';
    const n = Number(String(val).trim().replace(',', '.'));
    return isNaN(n) ? '' : n;
  }

  function toast(msg, type = 'ok') {
    const wrap = el('toastWrap');
    const div = document.createElement('div');
    div.className = 'toast' + (type === 'error' ? ' error' : type === 'warn' ? ' warn' : '');
    div.textContent = msg;
    wrap.appendChild(div);
    setTimeout(() => { div.style.opacity = '0'; div.style.transition = 'opacity 0.25s'; setTimeout(() => div.remove(), 260); }, 3400);
  }

  document.addEventListener('DOMContentLoaded', init);
})();

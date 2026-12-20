/**
 * Konfigurasi Default Sistem Posyandu v2
 *
 * Jika Anda sudah men-deploy Code.gs sebagai Web App dari Google Sheet
 * "Database Sistem Posyandu v2", Anda bisa menempel URL (.../exec) di bawah ini
 * agar semua perangkat otomatis terhubung tanpa perlu mengisi manual di menu Pengaturan.
 *
 * Jika dibiarkan kosong (""), aplikasi tetap berjalan dalam Mode Demo/Offline Lokal,
 * dan URL API juga dapat diisi langsung melalui menu Pengaturan (PIN default: 224466)
 * atau lewat parameter tautan: ?api=https://script.google.com/macros/s/.../exec
 */
window.POSYANDU_CONFIG = {
  APP_NAME: 'Sistem Posyandu v2',
  APP_SUBTITLE: 'Pendaftaran • Non-Nakes • Nakes • Monitor',
  APP_VERSION: '2.0.0',
  DEFAULT_API_URL: 'https://script.google.com/macros/s/AKfycbzA_x6loHHJi1xMqysB20fqRshx_SZgopkTAYXqXgC70evSLZ3hpZm_8WCkU3fjAtkEZg/exec',
  STORAGE_KEY_API_URL: 'posyandu_v2_api_url',
  DEFAULT_ADMIN_PIN: '224466',
  DEFAULT_REFRESH_SEC: 15,
  CREATOR_CREDIT: 'Dikembangkan oleh Kharizal A — Tegal',
};

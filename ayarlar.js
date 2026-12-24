import { dump } from './store.js';
import { lastBackup } from './backup.js';
import { formatTime } from './format.js';
import { setSound, soundOn, ting } from './ses.js';
import { $, el, press } from './ui.js';

/* Görünüm: açık, koyu ya da telefonun ayarı */
const THEME_COLORS = { light: '#f5f5f6', dark: '#0a0a0b' };
const themeMetas = [...document.querySelectorAll('meta[name="theme-color"]')]; // sırayla açık, koyu
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('barkod-tema', theme);
  ['light', 'dark'].forEach((own, i) => { themeMetas[i].content = THEME_COLORS[theme] ?? THEME_COLORS[own]; });
  press('theme', $('theme').querySelector(`[data-theme="${theme}"]`));
}
$('theme').querySelectorAll('button').forEach((b) => { b.onclick = () => setTheme(b.dataset.theme); });
setTheme(document.documentElement.dataset.theme);

/* Aç kapa ayarları */
$('sound').checked = soundOn();
$('sound').onchange = (e) => { setSound(e.target.checked); ting(); };
const SPLASH_KEY = 'barkod-acilis'; // index.html de okur
$('splash-on').checked = localStorage.getItem(SPLASH_KEY) !== '0';
$('splash-on').onchange = (e) => localStorage.setItem(SPLASH_KEY, e.target.checked ? '1' : '0');

/* Yedek ve kayıtlar */
export async function drawSettings() {
  const at = lastBackup();
  const days = at && Math.floor((Date.now() - at) / 864e5);
  $('backup-last').textContent = !at ? 'Bu telefonda henüz yedek alınmadı.'
    : `Son yedek: ${formatTime(at)}${days ? ` (${days} gün önce)` : ''}`;
  $('backup-last').classList.toggle('error', !at || days >= 7);
  const d = await dump();
  $('records').replaceChildren(...[['Ürün', d.products.length], ['Satış', d.sales.length],
    ['Veresiye müşterisi', d.customers.length], ['Depo satırı', d.countRows.length]].map(([label, n]) => {
    const li = el('li', 'move');
    li.append(el('span', '', label), el('strong', 'item-price', n.toLocaleString('tr-TR')));
    return li;
  }));
}

/* Sürüm. Açılıştaki sürüm okunur; sonra inen yeni sürüm ancak yenileyince geçerli olur. */
const sw = navigator.serviceWorker;
// İlk kurulumda dosyalar daha inmemiştir, bitmesini bekle.
Promise.resolve(sw?.controller ?? sw?.ready).then(() => caches.keys()).then((keys) => {
  const n = Math.max(...keys.map((k) => Number(/^barkod-v(\d+)$/.exec(k)?.[1] ?? 0)), 0);
  if (n) $('version').textContent = `Sürüm ${n}`;
}).catch(() => {});
$('check-update').onclick = async () => {
  const say = (text) => { $('update-status').textContent = text; };
  say('Bakılıyor…');
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
    say(!$('update').hidden || reg.installing || reg.waiting
      ? 'Yeni sürüm var. Yukarıda Yenile çıkınca ona bas.' : 'En yeni sürümü kullanıyorsun.');
  } catch { say('Bakılamadı. İnternet bağlantını kontrol et.'); }
};

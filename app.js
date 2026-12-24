import { allProducts, getPhoto, getProduct, syncDepo } from './store.js';
import { fold, formatPrice, isLow, normalizeBarcode, stockText } from './format.js';
import { thumb } from './photo.js';
import { Scanner } from './scanner.js';
import { openEditor, openReceive } from './editor.js';
import { addToCart, drawCart, drawCartBar } from './cart.js';
import { drawCredit } from './credit.js';
import { drawDepo, stopListening } from './depo.js';
import { drawReport } from './report.js';
import './backup.js';
import { $, button, el, icon, press } from './ui.js';

/* Ses: iPhone, sesi ancak bir dokunuştan sonra açar. */
let audio;
function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio ??= new Ctx();
  audio.resume().catch(() => {});
}
function beep(freq) {
  navigator.vibrate?.(60);
  if (audio?.state !== 'running') return;
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.25, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.15);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.16);
}

/* Okutma */
const scanner = new Scanner($('video'), (code) => lookup(code), showCameraError);
let wantCamera = false;
let lookupId = 0;

const CAMERA_ERRORS = {
  NotAllowedError: 'Kamera izni verilmedi. Telefon ayarlarından bu uygulamaya kamera izni ver.',
  NotFoundError: 'Bu cihazda kamera bulunamadı.',
  NotReadableError: 'Kamera başka bir uygulamada açık olabilir. Onu kapatıp tekrar dene.',
  NotSupportedError: 'Kamera yalnızca güvenli (https) adreste çalışır.',
};
function showCameraError(err) {
  wantCamera = false;
  scanner.stop();
  $('camera-error').textContent = CAMERA_ERRORS[err.name] ?? 'Kamera açılamadı. Tekrar dene.';
  $('camera-error').hidden = false;
  drawCamera();
}
function drawCamera() {
  $('start').hidden = wantCamera;
  $('guide').hidden = !wantCamera;
}
async function startCamera() {
  wantCamera = true;
  $('camera-error').hidden = true;
  drawCamera();
  try { await scanner.start(); } catch (err) {
    if (err.name !== 'AbortError') showCameraError(err);
  }
}
$('start').onclick = () => { unlockAudio(); startCamera(); };

// Ekranda değilken kamerayı kapat (pil), dönünce yeniden aç.
function syncCamera() {
  const visible = !document.hidden && !$('view-scan').hidden;
  if (!visible) scanner.stop();
  else if (wantCamera && !scanner.running) { audio?.resume().catch(() => {}); startCamera(); }
}
document.addEventListener('visibilitychange', syncCamera);

async function lookup(raw) {
  const id = ++lookupId;
  const barcode = normalizeBarcode(raw);
  const [product, photo] = await Promise.all([getProduct(barcode), getPhoto(barcode)]);
  if (id !== lookupId) return;
  beep(product ? 1200 : 400);
  showResult(barcode, product, photo);
  if (product && document.body.dataset.mode === 'sale') addToCart(product);
}

function showResult(barcode, product, photo) {
  const card = el('div', product ? 'card' : 'card unknown');
  card.dataset.barcode = barcode;
  if (!product) {
    card.append(el('p', 'name', 'Bu ürün kayıtlı değil'), el('p', 'code', barcode),
      button('Ürünü ekle', () => openEditor(barcode), 'primary'));
    $('result').replaceChildren(card);
    return;
  }
  const top = el('div', 'card-top'), info = el('div', 'item-name');
  info.append(el('p', 'name', product.name));
  if (product.stock != null) info.append(el('p', isLow(product) ? 'stock error' : 'stock', stockText(product)));
  info.append(el('p', 'code', barcode));
  top.append(info);
  if (photo) {
    const img = el('img', 'photo');
    img.src = photo;
    img.alt = '';
    top.append(img);
  }
  const action = (name, label, onclick) => {
    const b = button('', onclick);
    b.append(icon(name), label);
    return b;
  };
  const actions = el('div', 'actions');
  actions.append(action('cart', 'Sepete ekle', () => addToCart(product)),
    action('in', 'Mal geldi', () => openReceive(product)),
    action('edit', 'Düzenle', () => openEditor(barcode, product)));
  card.append(top, el('p', 'price', formatPrice(product.priceKurus)), actions);
  if (product.costKurus != null) {
    // Müşteri görmesin diye alış fiyatı ancak dokununca açılır.
    const more = el('details');
    more.append(el('summary', '', 'Alış fiyatını göster'),
      el('p', '', `Alış ${formatPrice(product.costKurus)}, kâr ${formatPrice(product.priceKurus - product.costKurus)}`));
    card.append(more);
  }
  $('result').replaceChildren(card);
}
async function refreshResult() {
  const barcode = $('result').firstChild?.dataset.barcode;
  if (!barcode) return;
  const id = ++lookupId;
  const [product, photo] = await Promise.all([getProduct(barcode), getPhoto(barcode)]);
  if (id === lookupId) showResult(barcode, product, photo);
}

/* Fiyat bak: yalnızca gösterir. Satış yap: okutulan ürün doğrudan sepete girer. */
function setMode(mode) {
  document.body.dataset.mode = mode;
  localStorage.setItem('barkod-seri', mode === 'sale' ? '1' : '0');
  press('mode', $('mode').querySelector(`[data-mode="${mode}"]`));
  drawCartBar();
}
$('mode').querySelectorAll('button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
setMode(localStorage.getItem('barkod-seri') === '1' ? 'sale' : 'price');
$('cart-bar').onclick = () => openView('cart');

$('manual').onsubmit = (e) => {
  e.preventDefault();
  unlockAudio();
  const code = $('manual-code').value.trim();
  if (!code) return;
  $('manual-code').value = '';
  lookup(code);
};

/* Ürün listesi */
let onlyLow = false;

async function drawList() {
  const products = await allProducts();
  const q = fold($('search').value.trim());
  const low = products.filter(isLow);
  const shown = (onlyLow ? low : products)
    .filter((p) => fold(p.name).includes(q) || p.barcode.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  $('count').textContent = `(${products.length})`;
  $('low-count').textContent = low.length ? `(${low.length})` : '';
  $('list').replaceChildren(...shown.map((p) => {
    const li = el('li'), b = button('', () => openEditor(p.barcode, p));
    const left = el('span', 'item-name', p.name);
    left.append(el('span', isLow(p) ? 'code error' : 'code', p.stock == null ? p.barcode : stockText(p)));
    b.append(thumb(p.barcode, p.name), left, el('span', 'item-price', formatPrice(p.priceKurus)));
    li.append(b);
    return li;
  }));
  if (!shown.length) {
    $('list').append(el('li', 'hint', !products.length ? 'Henüz ürün yok. Alttaki Doruk amblemine dokunup barkod okut.'
      : onlyLow && !q ? 'Azalan ürün yok.' : 'Eşleşen ürün yok.'));
  }
}
$('search').oninput = drawList;
$('filter').querySelectorAll('button').forEach((b) => {
  b.onclick = () => { onlyLow = Boolean(b.dataset.low); press('filter', b); drawList(); };
});
$('backup-open').onclick = () => { $('backup-status').textContent = ''; $('backup').showModal(); };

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

const splash = $('splash');
splash.onclick = () => splash.remove();
splash.addEventListener('animationend', (e) => { if (e.target === splash) splash.remove(); });

/* Sekmeler */
const VIEWS = {
  scan: () => { drawCartBar(); return refreshResult(); },
  cart: drawCart, list: drawList, depo: drawDepo, credit: drawCredit, report: drawReport,
};
let view = 'scan';
function openView(name) {
  view = name;
  document.querySelector('nav [aria-current]').removeAttribute('aria-current');
  document.querySelector(`nav [data-view="${name}"]`).setAttribute('aria-current', 'page');
  for (const v of Object.keys(VIEWS)) $(`view-${v}`).hidden = v !== name;
  if (name !== 'depo') stopListening();
  scrollTo(0, 0);
  VIEWS[name]();
  syncCamera();
}
document.querySelectorAll('nav [data-view]').forEach((b) => { b.onclick = () => openView(b.dataset.view); });
// Ortadaki amblem okutmadır: nerede olursan ol tek dokunuşla kamerayı da açar.
$('home').onclick = () => {
  unlockAudio();
  openView('scan');
  if (!wantCamera) startCamera();
};
document.addEventListener('data-changed', () => VIEWS[view]());

// Depo ile Ürünler'in ayrı durduğu sürümden kalan satırları stokla birleştirir.
syncDepo().then(() => VIEWS[view]()).catch(console.error);

/* Güncelleme */
if (navigator.serviceWorker) {
  const hadVersion = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => { $('update').hidden = !hadVersion; });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
$('update-now').onclick = () => location.reload();

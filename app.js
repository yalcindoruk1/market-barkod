import { allProducts, getPhoto, getProduct } from './store.js';
import { fold, formatPrice, isLow, normalizeBarcode } from './format.js';
import { Scanner } from './scanner.js';
import { openEditor, openReceive } from './editor.js';
import { addToCart, drawCart } from './cart.js';
import { drawCredit } from './credit.js';
import { drawReport } from './report.js';
import './backup.js';
import { $, button, el } from './ui.js';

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
const scanner = new Scanner($('video'), (code) => lookup(code, true), showCameraError);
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

async function lookup(raw, scanned = false) {
  const id = ++lookupId;
  const barcode = normalizeBarcode(raw);
  const [product, photo] = await Promise.all([getProduct(barcode), getPhoto(barcode)]);
  if (id !== lookupId) return;
  beep(product ? 1200 : 400);
  showResult(barcode, product, photo);
  if (product && scanned && $('serial').checked) addToCart(product);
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
  info.append(el('p', 'name', product.name), el('p', 'price', formatPrice(product.priceKurus)));
  if (product.stock != null) {
    info.append(el('p', isLow(product) ? 'stock error' : 'stock', `Elde ${product.stock} adet${isLow(product) ? ', azaldı' : ''}`));
  }
  info.append(el('p', 'code', barcode));
  top.append(info);
  if (photo) {
    const img = el('img', 'photo');
    img.src = photo;
    img.alt = '';
    top.append(img);
  }
  card.append(top, button('Sepete ekle', () => addToCart(product), 'primary wide'));
  const row = el('div', 'row');
  row.append(button('Mal geldi', () => openReceive(product)), button('Düzenle', () => openEditor(barcode, product)));
  card.append(row);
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

$('serial').checked = localStorage.getItem('barkod-seri') === '1';
$('serial').onchange = () => localStorage.setItem('barkod-seri', $('serial').checked ? '1' : '0');

$('manual').onsubmit = (e) => {
  e.preventDefault();
  unlockAudio();
  const code = $('manual-code').value.trim();
  if (!code) return;
  $('manual-code').value = '';
  lookup(code);
};

/* Ürün listesi */
async function drawList() {
  const products = await allProducts();
  const q = fold($('search').value.trim());
  const shown = products
    .filter((p) => fold(p.name).includes(q) || p.barcode.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  $('count').textContent = `(${products.length})`;
  $('list').replaceChildren(...shown.map((p) => {
    const li = el('li'), b = button('', () => openEditor(p.barcode, p));
    const left = el('span', 'item-name', p.name);
    left.append(el('span', isLow(p) ? 'code error' : 'code', p.stock == null ? p.barcode : `Elde ${p.stock} adet`));
    b.append(left, el('span', 'item-price', formatPrice(p.priceKurus)));
    li.append(b);
    return li;
  }));
  if (!shown.length) {
    $('list').append(el('li', 'hint', products.length ? 'Eşleşen ürün yok.' : 'Henüz ürün yok. Okut ekranından barkod okutup ekle.'));
  }
}
$('search').oninput = drawList;

/* Sekmeler */
const VIEWS = { scan: refreshResult, cart: drawCart, list: drawList, credit: drawCredit, report: drawReport };
let view = 'scan';
document.querySelectorAll('nav button').forEach((b) => {
  b.onclick = () => {
    view = b.dataset.view;
    document.querySelector('nav [aria-current]').removeAttribute('aria-current');
    b.setAttribute('aria-current', 'page');
    for (const name of Object.keys(VIEWS)) $(`view-${name}`).hidden = name !== view;
    scrollTo(0, 0);
    VIEWS[view]();
    syncCamera();
  };
});
document.addEventListener('data-changed', () => VIEWS[view]());

/* Güncelleme */
if (navigator.serviceWorker) {
  const hadVersion = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => { $('update').hidden = !hadVersion; });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
$('update-now').onclick = () => location.reload();

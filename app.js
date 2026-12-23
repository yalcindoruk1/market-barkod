import { allProducts, getProduct, importProducts, removeProduct, saveProduct } from './store.js';
import { formatPrice, normalizeBarcode, parsePrice, priceInput } from './format.js';
import { Scanner } from './scanner.js';

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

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
  const product = await getProduct(barcode);
  if (id !== lookupId) return;
  beep(product ? 1200 : 400);
  showResult(barcode, product);
}

function showResult(barcode, product) {
  const card = el('div', product ? 'card' : 'card unknown');
  card.dataset.barcode = barcode;
  const button = el('button', product ? '' : 'primary', product ? 'Düzenle' : 'Ürünü ekle');
  button.onclick = () => openEditor(barcode, product);
  if (product) card.append(el('p', 'name', product.name), el('p', 'price', formatPrice(product.priceKurus)));
  else card.append(el('p', 'name', 'Bu ürün kayıtlı değil'));
  card.append(el('p', 'code', barcode), button);
  $('result').replaceChildren(card);
}

$('manual').onsubmit = (e) => {
  e.preventDefault();
  unlockAudio();
  const code = $('manual-code').value.trim();
  if (!code) return;
  $('manual-code').value = '';
  lookup(code);
};

/* Ürün ekleme ve düzenleme */
let editing = null;
let deleteArmed = false;

function openEditor(barcode, product) {
  editing = barcode;
  deleteArmed = false;
  scanner.paused = true;
  $('edit-title').textContent = product ? 'Ürünü düzenle' : 'Yeni ürün';
  $('edit-code').textContent = barcode;
  $('edit-name').value = product?.name ?? '';
  $('edit-price').value = product ? priceInput(product.priceKurus) : '';
  $('edit-error').hidden = true;
  $('edit-delete').hidden = !product;
  $('edit-delete').textContent = 'Ürünü sil';
  $('editor').showModal();
}
$('editor').onclose = () => { scanner.paused = false; };
$('edit-cancel').onclick = () => $('editor').close();

function editError(text) {
  $('edit-error').textContent = text;
  $('edit-error').hidden = false;
}
async function finishEdit(action) {
  try { await action(); } catch {
    editError('Kaydedilemedi. Telefonda boş yer olduğundan emin olup tekrar dene.');
    return;
  }
  const barcode = editing;
  $('editor').close();
  if (!$('view-list').hidden) await drawList();
  if ($('result').firstChild?.dataset.barcode === barcode) showResult(barcode, await getProduct(barcode));
}
$('edit-form').onsubmit = (e) => {
  e.preventDefault();
  const name = $('edit-name').value.trim();
  const priceKurus = parsePrice($('edit-price').value);
  if (!name) return editError('Ürün adını yaz.');
  if (!priceKurus) return editError('Fiyatı 24,50 gibi yaz.');
  navigator.storage?.persist?.().catch(() => {});
  finishEdit(() => saveProduct({ barcode: editing, name, priceKurus }));
};
$('edit-delete').onclick = () => {
  if (!deleteArmed) {
    deleteArmed = true;
    $('edit-delete').textContent = 'Silmek için tekrar dokun';
    return;
  }
  finishEdit(() => removeProduct(editing));
};

/* Ürün listesi */
const fold = (s) => s.toLocaleLowerCase('tr');
async function drawList() {
  const products = await allProducts();
  const q = fold($('search').value.trim());
  const shown = products
    .filter((p) => fold(p.name).includes(q) || p.barcode.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  $('count').textContent = `(${products.length})`;
  $('list').replaceChildren(...shown.map((p) => {
    const li = el('li'), button = el('button');
    const left = el('span', 'item-name', p.name);
    left.append(el('span', 'code', p.barcode));
    button.append(left, el('span', 'item-price', formatPrice(p.priceKurus)));
    button.onclick = () => openEditor(p.barcode, p);
    li.append(button);
    return li;
  }));
  if (!shown.length) {
    $('list').append(el('li', 'hint', products.length ? 'Eşleşen ürün yok.' : 'Henüz ürün yok. Okut ekranından barkod okutup ekle.'));
  }
}
$('search').oninput = drawList;

/* Yedek */
$('export').onclick = async () => {
  const products = await allProducts();
  const name = `market-barkod-${new Date().toLocaleDateString('sv')}.json`;
  const file = new File([JSON.stringify({ version: 1, products }, null, 2)], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); return; } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const a = el('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  const status = $('backup-status');
  try {
    const { products } = JSON.parse(await file.text());
    const clean = products.map(({ barcode, name, priceKurus, updatedAt }) => {
      if (typeof barcode !== 'string' || !barcode || typeof name !== 'string' || !name ||
          !Number.isInteger(priceKurus) || priceKurus <= 0) throw new Error('bad product');
      return { barcode, name, priceKurus, updatedAt: Number(updatedAt) || Date.now() };
    });
    await importProducts(clean);
    status.textContent = `${clean.length} ürün yüklendi.`;
    await drawList();
  } catch {
    status.textContent = 'Bu dosya yüklenemedi. Hiçbir ürün değişmedi.';
  }
};

/* Sekmeler */
document.querySelectorAll('nav button').forEach((button) => {
  button.onclick = () => {
    document.querySelector('nav [aria-current]').removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
    $('view-scan').hidden = button.dataset.view !== 'scan';
    $('view-list').hidden = button.dataset.view !== 'list';
    if (button.dataset.view === 'list') drawList();
    syncCamera();
  };
});

navigator.serviceWorker?.register('sw.js').catch(() => {});

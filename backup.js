import { dump, restore } from './store.js';
import { $, changed, el } from './ui.js';

// Telefonda paylaşma menüsünü açar, bilgisayarda indirir. Vazgeçilirse false döner.
export async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); return true; } catch (err) {
      if (err.name === 'AbortError') return false;
    }
  }
  const a = el('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
const LAST_KEY = 'barkod-son-yedek';
export const lastBackup = () => Number(localStorage.getItem(LAST_KEY)) || null;
$('export').onclick = async () => {
  const name = `market-barkod-${new Date().toLocaleDateString('sv')}.json`;
  const shared = await shareFile(new File([JSON.stringify({ version: 3, ...await dump() })], name, { type: 'application/json' }));
  if (!shared) return;
  localStorage.setItem(LAST_KEY, Date.now());
  changed();
};

const text = (v) => typeof v === 'string' && v.length > 0;
const int = Number.isInteger;
const price = (v) => int(v) && v > 0;
const maybe = (check) => (v) => v == null || check(v);
const VALID = {
  products: (p) => text(p.barcode) && text(p.name) && price(p.priceKurus) &&
    maybe(price)(p.costKurus) && maybe(int)(p.stock) && maybe(int)(p.minStock) && maybe(price)(p.caseSize),
  photos: (p) => text(p.barcode) && text(p.dataUrl) && p.dataUrl.startsWith('data:image/'),
  customers: (c) => text(c.id) && text(c.name) && typeof c.phone === 'string',
  payments: (p) => text(p.id) && text(p.customerId) && price(p.amountKurus) && int(p.at),
  sales: (s) => text(s.id) && int(s.at) && int(s.totalKurus) && ['cash', 'card', 'credit'].includes(s.payment) &&
    Array.isArray(s.items) && s.items.every((i) => maybe(text)(i.barcode) && text(i.name) && price(i.qty) &&
      price(i.priceKurus) && maybe(price)(i.costKurus)),
  counts: (c) => text(c.id) && text(c.name) && int(c.at) && maybe((t) => int(t.at) && Array.isArray(t.changes) &&
    t.changes.every((x) => text(x.barcode) && text(x.name) && maybe(int)(x.from) && int(x.to)))(c.transfer),
  countRows: (r) => text(r.id) && text(r.countId) && int(r.at) && text(r.name) && maybe(text)(r.barcode) &&
    maybe((f) => [1, 2, 3].includes(f))(r.floor) && Number.isFinite(r.cases) && r.cases >= 0 && int(r.units) && r.units >= 0 &&
    maybe(price)(r.caseSize) && maybe(price)(r.priceKurus) &&
    maybe((a) => text(a.barcode) && int(a.units))(r.applied),
};

$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.products)) throw new Error('Ürün listesi yok');
    for (const [name, valid] of Object.entries(VALID)) {
      if (!(data[name] ?? []).every(valid)) throw new Error(`Bozuk kayıt: ${name}`);
    }
    await restore(data);
    $('backup-status').textContent = `${data.products.length} ürün yüklendi.`;
    changed();
  } catch (err) {
    console.warn(err);
    $('backup-status').textContent = 'Bu dosya yüklenemedi. Hiçbir kayıt değişmedi.';
  }
};

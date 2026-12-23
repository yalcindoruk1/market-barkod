import { dump, restore } from './store.js';
import { $, changed, el } from './ui.js';

$('export').onclick = async () => {
  const data = await dump();
  const name = `market-barkod-${new Date().toLocaleDateString('sv')}.json`;
  const file = new File([JSON.stringify({ version: 2, ...data })], name, { type: 'application/json' });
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

const text = (v) => typeof v === 'string' && v.length > 0;
const int = Number.isInteger;
const price = (v) => int(v) && v > 0;
const maybe = (check) => (v) => v == null || check(v);
const VALID = {
  products: (p) => text(p.barcode) && text(p.name) && price(p.priceKurus) &&
    maybe(price)(p.costKurus) && maybe(int)(p.stock) && maybe(int)(p.minStock),
  photos: (p) => text(p.barcode) && text(p.dataUrl) && p.dataUrl.startsWith('data:image/'),
  customers: (c) => text(c.id) && text(c.name) && typeof c.phone === 'string',
  payments: (p) => text(p.id) && text(p.customerId) && price(p.amountKurus) && int(p.at),
  sales: (s) => text(s.id) && int(s.at) && int(s.totalKurus) && ['cash', 'card', 'credit'].includes(s.payment) &&
    Array.isArray(s.items) && s.items.every((i) => maybe(text)(i.barcode) && text(i.name) && price(i.qty) &&
      price(i.priceKurus) && maybe(price)(i.costKurus)),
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

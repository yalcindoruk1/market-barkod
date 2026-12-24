// Veri deposu. Uygulamanın geri kalanı veriye yalnızca buradaki fonksiyonlarla erişir;
// ileride çok kullanıcıya geçerken sadece bu dosya sunucuya bağlanacak.
//
// products : { barcode, name, priceKurus, costKurus|null, stock|null, minStock|null, updatedAt }
// photos   : { barcode, dataUrl }   (barkodsuz sayım satırında anahtar: photoKey(ad))
// sales    : { id, at, items: [{ barcode|null, name, qty, priceKurus, costKurus|null }], totalKurus,
//              payment: 'cash'|'card'|'credit', customerId|null, cancelledAt|null }
// customers: { id, name, phone }
// payments : { id, customerId, amountKurus, at }   (veresiye tahsilatı)
// counts   : { id, name, at, transfer? }   (depo sayımı)
//            transfer: { at, changes: [{ barcode, name, from|null, to }] }, geri alınabilen son stok aktarması
// countRows: { id, countId, at, floor: 1|2|3, name, barcode|null, cases, units, caseSize|null, priceKurus|null }
// Müşteri borcu saklanmaz; iptal edilmemiş veresiye satışlar - tahsilatlar olarak hesaplanır.

import { fold } from './format.js';
import { totalUnits } from './sayim.js';

const STORES = ['products', 'photos', 'sales', 'customers', 'payments', 'counts', 'countRows'];
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('market-barkod', 3);
    // Eski sürümlerdeki kayıtlara dokunma, yalnızca eksik tabloları ekle.
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (db.objectStoreNames.contains(name)) continue;
        const keyPath = name === 'products' || name === 'photos' ? 'barcode' : 'id';
        const store = db.createObjectStore(name, { keyPath });
        if (name === 'sales') store.createIndex('at', 'at');
        if (name === 'countRows') store.createIndex('countId', 'countId');
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = undefined; };
      resolve(req.result);
    };
    req.onerror = () => { dbPromise = undefined; reject(req.error); };
  });
  return dbPromise;
}

const ask = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function tx(names, mode, action) {
  const db = await open();
  const t = db.transaction(names, mode);
  const done = new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onabort = () => reject(t.error ?? new Error('İşlem iptal edildi'));
  });
  done.catch(() => {});
  let result;
  try {
    result = await action(...names.map((n) => t.objectStore(n)));
  } catch (err) {
    try { t.abort(); } catch { /* zaten bitmiş */ }
    throw err;
  }
  await done;
  return result;
}
const all = (name) => tx([name], 'readonly', (s) => ask(s.getAll()));

/* Ürünler */
export const allProducts = () => all('products');
export const getProduct = (barcode) => tx(['products'], 'readonly', (s) => ask(s.get(barcode)));
export const getPhoto = (barcode) =>
  tx(['photos'], 'readonly', async (s) => (await ask(s.get(barcode)))?.dataUrl ?? null);

export const saveProduct = (product, photo) => tx(['products', 'photos'], 'readwrite', (products, photos) => {
  products.put({ ...product, updatedAt: Date.now() });
  if (photo) photos.put({ barcode: product.barcode, dataUrl: photo });
  else photos.delete(product.barcode);
});
export const removeProduct = (barcode) => tx(['products', 'photos'], 'readwrite', (products, photos) => {
  products.delete(barcode);
  photos.delete(barcode);
});
export const receiveStock = (barcode, qty, costKurus) => tx(['products'], 'readwrite', async (s) => {
  const p = await ask(s.get(barcode));
  if (!p) throw new Error('Ürün yok');
  s.put({ ...p, stock: (p.stock ?? 0) + qty, costKurus: costKurus ?? p.costKurus ?? null, updatedAt: Date.now() });
});

/* Satış: kayıt ve stok aynı işlemde değişir, biri olmadan diğeri olmaz. */
async function moveStock(products, items, direction) {
  for (const { barcode, qty } of items) {
    const p = barcode && await ask(products.get(barcode));
    if (p && p.stock != null) products.put({ ...p, stock: p.stock + direction * qty });
  }
}
export const recordSale = ({ items, payment, customerId = null }) =>
  tx(['sales', 'products'], 'readwrite', async (sales, products) => {
    const totalKurus = items.reduce((sum, i) => sum + i.qty * i.priceKurus, 0);
    await moveStock(products, items, -1);
    sales.add({ id: crypto.randomUUID(), at: Date.now(), items, totalKurus, payment, customerId, cancelledAt: null });
  });
export const cancelSale = (id) => tx(['sales', 'products'], 'readwrite', async (sales, products) => {
  const sale = await ask(sales.get(id));
  if (!sale || sale.cancelledAt) return;
  await moveStock(products, sale.items, 1);
  sales.put({ ...sale, cancelledAt: Date.now() });
});
export const salesSince = (time) =>
  tx(['sales'], 'readonly', (s) => ask(s.index('at').getAll(IDBKeyRange.lowerBound(time))));

/* Veresiye */
export const addCustomer = async (name, phone) => {
  const customer = { id: crypto.randomUUID(), name, phone };
  await tx(['customers'], 'readwrite', (s) => { s.add(customer); });
  return customer;
};
export const removeCustomer = (id) => tx(['customers'], 'readwrite', (s) => { s.delete(id); });
export const addPayment = (customerId, amountKurus) => tx(['payments'], 'readwrite', (s) => {
  s.add({ id: crypto.randomUUID(), customerId, amountKurus, at: Date.now() });
});
export const removePayment = (id) => tx(['payments'], 'readwrite', (s) => { s.delete(id); });
export const allPayments = () => all('payments');
export const customerAccounts = () =>
  tx(['customers', 'sales', 'payments'], 'readonly', async (customers, sales, payments) => {
    const [cs, ss, ps] = await Promise.all([customers, sales, payments].map((s) => ask(s.getAll())));
    const accounts = new Map(cs.map((c) => [c.id, { ...c, debtKurus: 0, moves: [] }]));
    for (const s of ss) {
      const a = s.payment === 'credit' && !s.cancelledAt && accounts.get(s.customerId);
      if (a) { a.debtKurus += s.totalKurus; a.moves.push({ at: s.at, amountKurus: s.totalKurus, sale: s }); }
    }
    for (const p of ps) {
      const a = accounts.get(p.customerId);
      if (a) { a.debtKurus -= p.amountKurus; a.moves.push({ at: p.at, amountKurus: -p.amountKurus, payment: p }); }
    }
    for (const a of accounts.values()) a.moves.sort((x, y) => y.at - x.at);
    return [...accounts.values()];
  });

/* Depo sayımı */
export const listCounts = () => tx(['counts', 'countRows', 'products'], 'readonly', async (counts, rows, products) => {
  const [cs, rs, ps] = await Promise.all([ask(counts.getAll()), ask(rows.getAll()), ask(products.getAll())]);
  // İlk sürüm alış fiyatı (costKurus) tutuyordu; o satırlar satış fiyatını kayıtlı üründen alır.
  const prices = new Map(ps.map((p) => [p.barcode, p.priceKurus]));
  // Katlar eklenmeden önceki satırlar 1. katta sayılır.
  const list = rs.map(({ costKurus, ...r }) => ({
    ...r, floor: r.floor ?? 1, priceKurus: r.priceKurus === undefined ? prices.get(r.barcode) ?? null : r.priceKurus,
  }));
  return cs.map((c) => ({ ...c, rows: list.filter((r) => r.countId === c.id) }));
});
export const addCount = async (name) => {
  const id = crypto.randomUUID();
  await tx(['counts'], 'readwrite', (s) => { s.add({ id, name, at: Date.now() }); });
  return id;
};
export const removeCount = (id) => tx(['counts', 'countRows'], 'readwrite', async (counts, rows) => {
  counts.delete(id);
  for (const key of await ask(rows.index('countId').getAllKeys(id))) rows.delete(key);
});

// Söylenen adı kayıtlı ürüne bağlar; tek ve belirgin bir eşleşme yoksa boş bırakır.
function matchProduct(name, products) {
  const words = fold(name).split(/\s+/);
  const hits = products.filter((p) => {
    const have = fold(p.name).split(/\s+/);
    return words.every((w) => have.includes(w)) && (words.length > 1 || have.length === 1);
  });
  return hits.length === 1 ? hits[0] : null;
}
// Söylenmeyen fiyat kayıtlı ürünün güncel satış fiyatından, yoksa aynı adlı son sayım satırından gelir.
// Koli içi adedi de o satırdan hatırlanır.
export const addCountRows = (countId, items) =>
  tx(['countRows', 'products'], 'readwrite', async (rows, products) => {
    const [known, list] = await Promise.all([ask(rows.getAll()), ask(products.getAll())]);
    known.sort((a, b) => b.at - a.at);
    const now = Date.now(), ids = [];
    items.forEach((item, i) => {
      ids.push(crypto.randomUUID());
      const same = known.filter((r) => fold(r.name) === fold(item.name));
      const product = matchProduct(item.name, list);
      rows.add({
        id: ids[i], countId, at: now + i, floor: item.floor ?? 1, name: item.name, barcode: product?.barcode ?? null,
        cases: item.cases, units: item.units,
        caseSize: item.caseSize ?? same.find((r) => r.caseSize)?.caseSize ?? null,
        priceKurus: item.priceKurus ?? product?.priceKurus ?? same.find((r) => r.priceKurus)?.priceKurus ?? null,
      });
    });
    return ids;
  });
// Kayıtlı ürüne bağlı olmayan malın fotoğrafı adına bağlanır; seneye aynı ad söylenince yine gelir.
export const photoKey = (name) => `ad:${fold(name)}`;
export const savePhoto = (key, dataUrl) => tx(['photos'], 'readwrite', (s) => { s.put({ barcode: key, dataUrl }); });
export const saveCountRow = (row) => tx(['countRows', 'photos'], 'readwrite', async (rows, photos) => {
  const old = await ask(rows.get(row.id));
  rows.put(row);
  // Ad düzeltilince fotoğraf da yeni ada geçsin.
  if (!old || fold(old.name) === fold(row.name)) return;
  const [from, to] = await Promise.all([ask(photos.get(photoKey(old.name))), ask(photos.get(photoKey(row.name)))]);
  if (from && !to) photos.put({ ...from, barcode: photoKey(row.name) });
});
export const removeCountRows = (ids) => tx(['countRows'], 'readwrite', (s) => { for (const id of ids) s.delete(id); });

// Sayımın stoklara etkisi; hiçbir şeyi değiştirmez. Bütün katlar toplanır: 1. kat dükkânın rafları, 2 ve 3 depo.
// Bir ürünün tek satırı bile eksikse toplamı yanlış olur, o ürün aktarılmaz.
export async function planStock(countId) {
  const [counts, products] = await Promise.all([listCounts(), allProducts()]);
  const byCode = new Map(products.map((p) => [p.barcode, p]));
  const sums = new Map(), incomplete = new Set(), unmatched = [];
  const rows = counts.find((c) => c.id === countId)?.rows ?? [];
  for (const r of rows) {
    const product = byCode.get(r.barcode) ?? matchProduct(r.name, products);
    if (!product) { unmatched.push(r.name); continue; }
    const units = totalUnits(r);
    if (units == null) incomplete.add(product);
    const floors = sums.get(product) ?? [0, 0, 0];
    floors[r.floor - 1] += units ?? 0;
    sums.set(product, floors);
  }
  const changes = [...sums].filter(([p]) => !incomplete.has(p))
    .map(([p, floors]) => ({
      barcode: p.barcode, name: p.name, from: p.stock ?? null, to: floors.reduce((a, b) => a + b), floors,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const emptyFloors = [1, 2, 3].filter((f) => !rows.some((r) => r.floor === f));
  return { changes, incomplete: [...incomplete].map((p) => p.name), unmatched, emptyFloors };
}
// Yalnız en son aktarma geri alınabilir; eskisinin üstüne yazıldığı için öncekiler unutulur.
export const applyStock = (countId, changes) => tx(['products', 'counts'], 'readwrite', async (products, counts) => {
  const done = [];
  for (const { barcode, name, to } of changes) {
    const p = await ask(products.get(barcode));
    if (!p) continue;
    done.push({ barcode, name, from: p.stock ?? null, to });
    products.put({ ...p, stock: to, updatedAt: Date.now() });
  }
  for (const { transfer, ...c } of await ask(counts.getAll())) {
    if (c.id === countId) counts.put({ ...c, transfer: { at: Date.now(), changes: done } });
    else if (transfer) counts.put(c);
  }
});
// Aktarmadan sonra satılan ya da gelen mal korunur: eski sayı değil, aktarmanın farkı geri alınır.
const undone = (stock, { from, to }) => (from == null || stock == null ? from : stock - to + from);
export async function planUndo(countId) {
  const [counts, products] = await Promise.all([listCounts(), allProducts()]);
  const byCode = new Map(products.map((p) => [p.barcode, p]));
  return (counts.find((c) => c.id === countId)?.transfer?.changes ?? []).filter((c) => byCode.has(c.barcode)).map((c) => {
    const { name, stock } = byCode.get(c.barcode);
    return { barcode: c.barcode, name, from: stock ?? null, to: undone(stock, c) };
  });
}
export const undoStock = (countId, barcodes) => tx(['products', 'counts'], 'readwrite', async (products, counts) => {
  const { transfer, ...count } = await ask(counts.get(countId));
  const chosen = new Set(barcodes);
  for (const c of transfer?.changes ?? []) {
    const p = chosen.has(c.barcode) && await ask(products.get(c.barcode));
    if (p) products.put({ ...p, stock: undone(p.stock, c), updatedAt: Date.now() });
  }
  const left = (transfer?.changes ?? []).filter((c) => !chosen.has(c.barcode));
  counts.put(left.length ? { ...count, transfer: { ...transfer, changes: left } } : count);
});

/* Yedek */
export const dump = () => tx(STORES, 'readonly', async (...stores) => {
  const lists = await Promise.all(stores.map((s) => ask(s.getAll())));
  return Object.fromEntries(STORES.map((name, i) => [name, lists[i]]));
});
export const restore = (data) => tx(STORES, 'readwrite', async (...stores) => {
  // Stoklar yedekten geleceği için eldeki aktarma artık geri alınamaz.
  const counts = stores[STORES.indexOf('counts')];
  if (data.products) for (const { transfer, ...c } of await ask(counts.getAll())) if (transfer) counts.put(c);
  for (const [i, name] of STORES.entries()) {
    for (const row of data[name] ?? []) {
      // Eski yedekte olmayan alanlar (stok, alış fiyatı) silinmesin.
      const old = name === 'products' ? await ask(stores[i].get(row.barcode)) : null;
      stores[i].put({ ...old, ...row });
    }
  }
});

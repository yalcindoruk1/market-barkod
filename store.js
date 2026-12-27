// Veri deposu. Uygulamanın geri kalanı veriye yalnızca buradaki fonksiyonlarla erişir;
// ileride çok kullanıcıya geçerken sadece bu dosya sunucuya bağlanacak.
//
// products : { barcode, name, priceKurus, costKurus|null, stock|null, minStock|null, caseSize|null, updatedAt,
//              oldPrices?: [{ priceKurus, until }] }   (satış fiyatı değiştikçe eskisi başa eklenir)
// photos   : { barcode, dataUrl }   (barkodsuz sayım satırında anahtar: photoKey(ad))
// sales    : { id, at, items: [{ barcode|null, name, qty, priceKurus, costKurus|null }], totalKurus,
//              payment: 'cash'|'card'|'credit', customerId|null, cancelledAt|null }
// customers: { id, name, phone }
// payments : { id, customerId, amountKurus, at }   (veresiye tahsilatı)
// counts   : { id, name, at, transfer?, manual?, autoName? }   (depo sayımı; autoName: elle ad verilmeden önceki ad)
//            transfer: { at, changes: [{ barcode, name, from|null, to, replaced: [{ id, applied }] }] }, geri alınabilen son stok aktarması
// countRows: { id, countId, at, floor: 1|2|3, name, barcode|null, cases, units, caseSize|null, priceKurus|null,
//              applied: { barcode, units }|null, noMatch?, received?, old?, oldBy?, manual? }
// Depo ve Ürünler tek stoktur: her satırın adedi bağlı ürünün stoğuna eklenir. applied, satırın stoğa ne
// kattığını tutar; satır değişince ya da silinince yalnız farkı işlenir (bkz. sync).
// old: sonradan yeniden sayıldığı için geçersiz; sayım kaydında durur ama stoğa ve kat toplamına girmez.
// oldBy: onu geçersiz kılan sayım; o sayım silinirse satır yeniden geçerli olur.
// manual: Ürünler'de elle yazılan stokla katların farkı, "Elle yazılan stok" kaydında (counts.manual) durur; adedi eksi olabilir.
// Müşteri borcu saklanmaz; iptal edilmemiş veresiye satışlar - tahsilatlar olarak hesaplanır.

import { fold } from './format.js';
import { totalUnits } from './sayim.js';
import { learnLinks, matchProduct, nameKey, wordList } from './esles.js';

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

const LINKED = ['products', 'countRows', 'counts'];
// stockFloor: elle yazılan stokla katların farkı bu kata yazılır, böylece ikisi aynı sayıyı gösterir.
export const saveProduct = (product, photo, stockFloor = null) => tx([...LINKED, 'photos'], 'readwrite', async (products, rows, counts, photos) => {
  const was = await ask(products.get(product.barcode)), now = Date.now();
  let oldPrices = was?.oldPrices ?? product.oldPrices ?? [];
  if (was && was.priceKurus !== product.priceKurus) oldPrices = [{ priceKurus: was.priceKurus, until: now }, ...oldPrices].slice(0, 10);
  products.put({ ...product, ...(oldPrices.length && { oldPrices }), updatedAt: now });
  if (photo) photos.put({ barcode: product.barcode, dataUrl: photo });
  else photos.delete(product.barcode);
  await sync(products, rows, counts); // yeni ürün, depoda önceden sayılmış satırlara karşılık gelebilir
  if (stockFloor) await placeStock(product, stockFloor, products, rows, counts);
});
const linkedRows = (rows, barcode) => rows.filter((r) => r.barcode === barcode && !r.old);
const sumFloors = (rows) => {
  const floors = [0, 0, 0];
  for (const r of rows) {
    const n = totalUnits(r);
    if (n == null) return null; // koli içi adedi eksik satır var, toplam bilinmiyor
    floors[(r.floor ?? 1) - 1] += n;
  }
  return floors;
};
export const floorStock = (barcode) =>
  tx(['countRows'], 'readonly', async (rows) => sumFloors(linkedRows(await ask(rows.getAll()), barcode)));
async function placeStock({ barcode, name, stock, priceKurus }, floor, products, rows, counts) {
  const floors = sumFloors(linkedRows(await ask(rows.getAll()), barcode));
  if (!floors || stock == null || stock < 0) return;
  let diff = stock - floors.reduce((a, b) => a + b);
  const parts = [];
  if (diff > 0) parts.push([floor, diff]);
  // Seçilen katta yeterince yoksa kalanı öbür katlardan düşer.
  for (const f of [floor, ...[1, 2, 3].filter((x) => x !== floor)]) {
    const take = Math.min(-diff, floors[f - 1]);
    if (diff < 0 && take > 0) { parts.push([f, -take]); diff += take; }
  }
  if (parts.length) {
    let count = (await ask(counts.getAll())).find((c) => c.manual);
    if (!count) counts.add(count = { id: crypto.randomUUID(), name: 'Elle yazılan stok', at: Date.now(), manual: true });
    // applied dolu yazılır: stok zaten elle yazılan sayıdır, satır onu bir daha değiştirmesin.
    for (const [f, units] of parts) {
      rows.add({ id: crypto.randomUUID(), countId: count.id, at: Date.now(), floor: f, name, barcode, cases: 0, units,
        caseSize: null, priceKurus, applied: { barcode, units }, manual: true });
    }
  }
  products.put({ ...await ask(products.get(barcode)), stock });
}
export const removeProduct = (barcode) => tx([...LINKED, 'photos'], 'readwrite', async (products, rows, counts, photos) => {
  products.delete(barcode);
  photos.delete(barcode);
  await sync(products, rows, counts);
});
// Gelen mal seçilen kata satır olarak yazılır; stok o satırdan artar. En son sayım yoksa "Depo" açılır.
export const receiveStock = (barcode, { cases, units, caseSize, floor, costKurus }) =>
  tx(LINKED, 'readwrite', async (products, rows, counts) => {
    const p = await ask(products.get(barcode));
    if (!p) throw new Error('Ürün yok');
    products.put({ ...p, caseSize: caseSize ?? p.caseSize ?? null, costKurus: costKurus ?? p.costKurus ?? null, updatedAt: Date.now() });
    let [count] = (await ask(counts.getAll())).filter((c) => !c.manual).sort((a, b) => b.at - a.at);
    if (!count) counts.add(count = { id: crypto.randomUUID(), name: 'Depo', at: Date.now() });
    const id = crypto.randomUUID();
    rows.add({ id, countId: count.id, at: Date.now(), floor, name: p.name, barcode, cases, units, caseSize,
      priceKurus: p.priceKurus, applied: null, received: true });
    await sync(products, rows, counts);
    return id;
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
// Aynı gün açılan sayımlar karışmasın: "24 Aralık 2026, 2. sayım". Silinenin numarası yeniden dağıtılmaz ki
// öbürlerinin adı değişmesin.
const nextName = (day, list) => {
  const used = list.map((c) => c.autoName ?? c.name).filter((n) => n.startsWith(`${day}, `)).map((n) => parseInt(n.slice(day.length + 2), 10) || 0);
  return `${day}, ${Math.max(0, ...used) + 1}. sayım`;
};
// Günün son sayımı boş kaldıysa yenisi açılmaz, o kullanılır; yoksa her vazgeçişte boş sayım birikir.
export const startCount = (day) => tx(['countRows', 'counts'], 'readwrite', async (rows, s) => {
  const list = await ask(s.getAll()), at = Date.now();
  const last = list.filter((c) => !c.manual).reduce((a, b) => (a && a.at > b.at ? a : b), null);
  if (last?.name.startsWith(`${day}, `) && !(await ask(rows.getAll())).some((r) => r.countId === last.id)) {
    s.put({ ...last, at });
    return last.id;
  }
  const id = crypto.randomUUID();
  s.add({ id, name: nextName(day, list), at });
  return id;
});
// Boş ad, sayımı ilk adına döndürür.
export const renameCount = (id, name) => tx(['counts'], 'readwrite', async (s) => {
  const { autoName, ...c } = await ask(s.get(id)), first = autoName ?? c.name;
  s.put(!name || name === first ? { ...c, name: first } : { ...c, name, autoName: first });
});
// Sayımın eklediği mal stoktan da düşer. Bu sayım yüzünden geçersiz sayılmış eski satırlar yeniden geçerli olur,
// yoksa o mal hem kattan hem stoktan kaybolurdu. Dönen kayıt restoreCount ile her şeyi geri getirir.
export const removeCount = (id) => tx(LINKED, 'readwrite', async (products, rows, counts) => {
  const [count, list] = await Promise.all([ask(counts.get(id)), ask(rows.getAll())]);
  const own = list.filter((r) => r.countId === id), stocks = new Map();
  for (const { applied } of own) {
    if (applied) stocks.set(applied.barcode, (stocks.get(applied.barcode) ?? 0) + applied.units);
  }
  // Bir kısmı satılmış olabilir: stok eksiye düşmez, düşülmeyen kısım geri alırken hesaba katılır.
  const kept = [];
  for (const [barcode, units] of stocks) {
    const p = await ask(products.get(barcode));
    if (p?.stock == null) continue;
    const stock = Math.max(Math.min(p.stock, 0), p.stock - units);
    if (stock > p.stock - units) kept.push([barcode, stock - (p.stock - units)]);
    products.put({ ...p, stock });
  }
  const replaced = new Set((count?.transfer?.changes ?? []).flatMap((c) => c.replaced ?? []).map((r) => r.id));
  const revived = list.filter((r) => r.old && r.countId !== id && (r.oldBy === id || replaced.has(r.id)));
  for (const r of revived) rows.put({ ...r, old: false });
  for (const r of own) rows.delete(r.id);
  counts.delete(id);
  await sync(products, rows, counts);
  return { count, rows: own, revived: revived.map((r) => r.id), kept, changed: stocks.size };
});
export const restoreCount = ({ count, rows: own, revived, kept }) => tx(LINKED, 'readwrite', async (products, rows, counts) => {
  counts.put(count);
  for (const r of own) rows.put({ ...r, applied: null });
  for (const id of revived) {
    const r = await ask(rows.get(id));
    if (r) rows.put({ ...r, old: true });
  }
  await sync(products, rows, counts);
  for (const [barcode, units] of kept) {
    const p = await ask(products.get(barcode));
    if (p) products.put({ ...p, stock: p.stock - units });
  }
});

// Satırları ürünlere bağlar ve stoğu satırlara göre düzeltir. Kaç kez çalışırsa çalışsın sonuç değişmez.
async function sync(products, rows, counts) {
  const [ps, rs, cs] = await Promise.all([ask(products.getAll()), ask(rows.getAll()), ask(counts.getAll())]);
  // Numarasız eski adlar ("24 Aralık 2026 sayımı") açılış sırasıyla numaralanır.
  for (const c of cs.sort((a, b) => a.at - b.at)) {
    const day = !c.autoName && /^(\d+ \S+ \d{4}) sayımı$/.exec(c.name)?.[1];
    if (day) { c.name = nextName(day, cs); counts.put(c); }
  }
  const byCode = new Map(ps.map((p) => [p.barcode, p]));
  const list = wordList(ps);
  // Elle seçilen karşılık, aynı adla söylenen bütün satırlarda geçerli olsun.
  const learned = learnLinks(rs, byCode);
  // Bu sürümden önce stoklara aktarılmış satırlar stokta zaten var, ikinci kez eklenmesin.
  const moved = new Set(cs.flatMap((c) => (c.transfer?.changes ?? []).map((x) => `${c.id} ${x.barcode}`)));
  const changedStock = new Set();
  const move = ({ barcode, units }, sign) => {
    const p = byCode.get(barcode);
    p.stock = (p.stock ?? 0) + sign * units;
    changedStock.add(p);
  };
  for (const r of rs) {
    const next = { ...r };
    if (!byCode.has(r.barcode) && !r.noMatch) {
      next.barcode = learned.get(nameKey(r.name)) ?? matchProduct(r.name, list)?.barcode ?? r.barcode ?? null;
    }
    const p = byCode.get(next.barcode);
    if (p) {
      next.caseSize ??= p.caseSize ?? null;
      next.priceKurus ??= p.priceKurus;
      if (next.caseSize && !p.caseSize) { p.caseSize = next.caseSize; changedStock.add(p); }
    }
    const units = p && !r.old ? totalUnits(next) : null;
    const want = units == null ? null : { barcode: p.barcode, units };
    let have = r.applied ?? null;
    if (r.applied === undefined && want && moved.has(`${r.countId} ${p.barcode}`)) have = want;
    if (have && !byCode.has(have.barcode)) have = null;
    if (have?.barcode !== want?.barcode || have?.units !== want?.units) {
      if (have) move(have, -1);
      if (want) move(want, 1);
    }
    next.applied = want;
    if (JSON.stringify(next) !== JSON.stringify(r)) rows.put(next);
  }
  for (const p of changedStock) products.put(p);
}
export const syncDepo = () => tx(LINKED, 'readwrite', sync);
// Söylenmeyen fiyat kayıtlı ürünün güncel satış fiyatından, yoksa aynı adlı son sayım satırından gelir.
// Koli içi adedi de o satırdan hatırlanır.
export const addCountRows = (countId, items) => tx(LINKED, 'readwrite', async (products, rows, counts) => {
  const known = (await ask(rows.getAll())).sort((a, b) => b.at - a.at);
  const now = Date.now(), ids = [];
  items.forEach((item, i) => {
    const same = known.filter((r) => fold(r.name) === fold(item.name));
    ids.push(crypto.randomUUID());
    rows.add({
      id: ids[i], countId, at: now + i, floor: item.floor ?? 1, name: item.name, barcode: item.barcode ?? null,
      cases: item.cases, units: item.units,
      caseSize: item.caseSize ?? same.find((r) => r.caseSize)?.caseSize ?? null,
      priceKurus: item.priceKurus ?? null,
      applied: null,
    });
  });
  await sync(products, rows, counts); // ürüne bağlananların fiyatını doldurur
  for (const id of ids) {
    const row = await ask(rows.get(id));
    const last = row.priceKurus == null && known.find((r) => r.priceKurus && fold(r.name) === fold(row.name));
    if (last) rows.put({ ...row, priceKurus: last.priceKurus });
  }
  return ids;
});
// Kayıtlı ürüne bağlı olmayan malın fotoğrafı adına bağlanır; seneye aynı ad söylenince yine gelir.
export const photoKey = (name) => `ad:${fold(name)}`;
export const savePhoto = (key, dataUrl) => tx(['photos'], 'readwrite', (s) => { s.put({ barcode: key, dataUrl }); });
export const saveCountRow = (row) => tx([...LINKED, 'photos'], 'readwrite', async (products, rows, counts, photos) => {
  const old = await ask(rows.get(row.id));
  rows.put({ ...row, applied: old?.applied ?? null });
  await sync(products, rows, counts);
  // Ad düzeltilince fotoğraf da yeni ada geçsin.
  if (!old || fold(old.name) === fold(row.name)) return;
  const [from, to] = await Promise.all([ask(photos.get(photoKey(old.name))), ask(photos.get(photoKey(row.name)))]);
  if (from && !to) photos.put({ ...from, barcode: photoKey(row.name) });
});
export const removeCountRows = (ids) => tx(['countRows', 'products'], 'readwrite', async (rows, products) => {
  for (const id of ids) {
    const row = await ask(rows.get(id));
    const p = row?.applied && await ask(products.get(row.applied.barcode));
    if (p && p.stock != null) products.put({ ...p, stock: p.stock - row.applied.units });
    rows.delete(id);
  }
});

// Sayımın stoklara etkisi; hiçbir şeyi değiştirmez. Bütün katlar toplanır: 1. kat dükkânın rafları, 2 ve 3 depo.
// Bir ürünün tek satırı bile eksikse toplamı yanlış olur, o ürün aktarılmaz.
export async function planStock(countId) {
  const [counts, products] = await Promise.all([listCounts(), allProducts()]);
  const byCode = new Map(products.map((p) => [p.barcode, p]));
  const sums = new Map(), incomplete = new Set(), unmatched = [];
  const rows = (counts.find((c) => c.id === countId)?.rows ?? []).filter((r) => !r.old);
  const elsewhere = new Set(counts.flatMap((c) => (c.id === countId ? [] : c.rows)).map((r) => r.applied?.barcode));
  for (const r of rows) {
    const product = byCode.get(r.barcode);
    if (!product) { unmatched.push(r.name); continue; }
    const units = totalUnits(r);
    if (units == null) incomplete.add(product);
    const floors = sums.get(product) ?? [0, 0, 0];
    floors[r.floor - 1] += units ?? 0;
    sums.set(product, floors);
  }
  const complete = [...sums].filter(([p]) => !incomplete.has(p));
  const changes = complete
    .map(([p, floors]) => ({
      barcode: p.barcode, name: p.name, from: p.stock ?? null, to: floors.reduce((a, b) => a + b), floors,
    }))
    .filter((c) => c.from !== c.to || elsewhere.has(c.barcode))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const emptyFloors = [1, 2, 3].filter((f) => !rows.some((r) => r.floor === f));
  return { changes, incomplete: [...incomplete].map((p) => p.name), unmatched, emptyFloors };
}
// Yalnız en son aktarma geri alınabilir; eskisinin üstüne yazıldığı için öncekiler unutulur.
// Öteki sayımlardaki satırları geçersiz olur, yoksa kat toplamında aynı mal iki kere görünür.
export const applyStock = (countId, changes) => tx(LINKED, 'readwrite', async (products, rows, counts) => {
  const done = [], others = (await ask(rows.getAll())).filter((r) => r.countId !== countId && r.applied);
  for (const { barcode, name, to } of changes) {
    const p = await ask(products.get(barcode));
    if (!p) continue;
    const replaced = others.filter((r) => r.applied.barcode === barcode);
    for (const r of replaced) rows.put({ ...r, applied: null, old: true, oldBy: countId });
    done.push({ barcode, name, from: p.stock ?? null, to, replaced: replaced.map(({ id, applied }) => ({ id, applied })) });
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
export const undoStock = (countId, barcodes) => tx(LINKED, 'readwrite', async (products, rows, counts) => {
  const { transfer, ...count } = await ask(counts.get(countId));
  const chosen = new Set(barcodes);
  for (const c of transfer?.changes ?? []) {
    const p = chosen.has(c.barcode) && await ask(products.get(c.barcode));
    if (p) products.put({ ...p, stock: undone(p.stock, c), updatedAt: Date.now() });
    for (const { id, applied } of p ? c.replaced ?? [] : []) {
      const r = await ask(rows.get(id));
      if (r?.old) rows.put({ ...r, applied, old: false });
    }
  }
  const left = (transfer?.changes ?? []).filter((c) => !chosen.has(c.barcode));
  counts.put(left.length ? { ...count, transfer: { ...transfer, changes: left } } : count);
});

// Yeniden sayılan malın eski satırları: stoktan düşer, kayıtta kalır.
const setOld = (ids, old, oldBy) => tx(LINKED, 'readwrite', async (products, rows, counts) => {
  for (const id of ids) {
    const r = await ask(rows.get(id));
    if (r) rows.put({ ...r, old, oldBy });
  }
  await sync(products, rows, counts);
});
export const supersedeRows = (ids, countId) => setOld(ids, true, countId);
export const reviveRows = (ids) => setOld(ids, false);

/* Yedek */
export const dump = () => tx(STORES, 'readonly', async (...stores) => {
  const lists = await Promise.all(stores.map((s) => ask(s.getAll())));
  return Object.fromEntries(STORES.map((name, i) => [name, lists[i]]));
});
export const restore = (data) => tx(STORES, 'readwrite', async (...stores) => {
  // Stoklar yedekten geleceği için eldeki aktarma artık geri alınamaz.
  const counts = stores[STORES.indexOf('counts')];
  // Yedekteki stok, yedekten sonra eklenen satırları içermez; onlar yeniden eklensin.
  const restocked = new Set((data.products ?? []).filter((p) => 'stock' in p).map((p) => p.barcode));
  const rowStore = stores[STORES.indexOf('countRows')];
  for (const r of await ask(rowStore.getAll())) if (r.applied && restocked.has(r.applied.barcode)) rowStore.put({ ...r, applied: null });
  if (data.products) for (const { transfer, ...c } of await ask(counts.getAll())) if (transfer) counts.put(c);
  for (const [i, name] of STORES.entries()) {
    for (const row of data[name] ?? []) {
      // Eski yedekte olmayan alanlar (stok, alış fiyatı) silinmesin.
      const old = name === 'products' ? await ask(stores[i].get(row.barcode)) : null;
      stores[i].put({ ...old, ...row });
    }
  }
  await sync(...LINKED.map((name) => stores[STORES.indexOf(name)]));
});

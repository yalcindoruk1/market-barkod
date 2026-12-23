// Veri deposu. Uygulamanın geri kalanı veriye yalnızca buradaki fonksiyonlarla erişir;
// ileride çok kullanıcıya geçerken sadece bu dosya sunucuya bağlanacak.
//
// products : { barcode, name, priceKurus, costKurus|null, stock|null, minStock|null, updatedAt }
// photos   : { barcode, dataUrl }
// sales    : { id, at, items: [{ barcode|null, name, qty, priceKurus, costKurus|null }], totalKurus,
//              payment: 'cash'|'card'|'credit', customerId|null, cancelledAt|null }
// customers: { id, name, phone }
// payments : { id, customerId, amountKurus, at }   (veresiye tahsilatı)
// Müşteri borcu saklanmaz; iptal edilmemiş veresiye satışlar - tahsilatlar olarak hesaplanır.

const STORES = ['products', 'photos', 'sales', 'customers', 'payments'];
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('market-barkod', 2);
    // 1. sürümdeki ürünlere dokunma, yalnızca eksik tabloları ekle.
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (db.objectStoreNames.contains(name)) continue;
        const keyPath = name === 'products' || name === 'photos' ? 'barcode' : 'id';
        const store = db.createObjectStore(name, { keyPath });
        if (name === 'sales') store.createIndex('at', 'at');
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

/* Yedek */
export const dump = () => tx(STORES, 'readonly', async (...stores) => {
  const lists = await Promise.all(stores.map((s) => ask(s.getAll())));
  return Object.fromEntries(STORES.map((name, i) => [name, lists[i]]));
});
export const restore = (data) => tx(STORES, 'readwrite', async (...stores) => {
  for (const [i, name] of STORES.entries()) {
    for (const row of data[name] ?? []) {
      // Eski yedekte olmayan alanlar (stok, alış fiyatı) silinmesin.
      const old = name === 'products' ? await ask(stores[i].get(row.barcode)) : null;
      stores[i].put({ ...old, ...row });
    }
  }
});

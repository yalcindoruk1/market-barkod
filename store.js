// Ürün deposu. Uygulamanın geri kalanı veriye yalnızca buradaki fonksiyonlarla erişir;
// ileride çok kullanıcıya geçerken sadece bu dosya sunucuya bağlanacak.
// Ürün: { barcode, name, priceKurus, updatedAt }

let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('market-barkod', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('products', { keyPath: 'barcode' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = undefined; reject(req.error); };
  });
  return dbPromise;
}

async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('products', mode);
    const req = action(tx.objectStore('products'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const getProduct = (barcode) => run('readonly', (s) => s.get(barcode));
export const allProducts = () => run('readonly', (s) => s.getAll());
export const removeProduct = (barcode) => run('readwrite', (s) => s.delete(barcode));
export const saveProduct = ({ barcode, name, priceKurus }) =>
  run('readwrite', (s) => s.put({ barcode, name, priceKurus, updatedAt: Date.now() }));
export const importProducts = (products) =>
  run('readwrite', (s) => { products.forEach((p) => s.put(p)); });

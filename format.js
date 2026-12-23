// Fiyat kuruş olarak tam sayı tutulur; ondalık yuvarlama hatası olmaz.
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
export const formatPrice = (kurus) => money.format(kurus / 100);
export const priceInput = (kurus) => (kurus / 100).toFixed(2).replace('.', ',');

// "24", "24,5", "24.50", "1.250", "1.250,00" kabul edilir. Geçersizse null.
export function parsePrice(text) {
  let t = text.replace(/[\s₺]|TL/gi, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) t = t.replaceAll('.', '');
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const kurus = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return kurus > 0 ? kurus : null;
}

// UPC-A (12 hane) ile EAN-13 aynı ürünü gösterir; tek biçimde sakla.
export function normalizeBarcode(text) {
  const t = text.trim();
  return /^\d{12}$/.test(t) ? `0${t}` : t;
}

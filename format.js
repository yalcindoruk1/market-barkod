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

// Boş alan "bilinmiyor" demektir (null); geçersiz yazı undefined döner.
export const optionalPrice = (text) => (text.trim() ? parsePrice(text) ?? undefined : null);
export function optionalCount(text) {
  const t = text.trim();
  if (!t) return null;
  return /^-?\d{1,6}$/.test(t) ? Number(t) : undefined;
}

export const isLow = (p) => p.stock != null && p.stock <= (p.minStock ?? 0);
// 63 adet, kolide 12 ise "5 koli + 3 adet (63 adet)"
export function stockUnits({ stock, caseSize }) {
  if (!(caseSize > 1) || stock < caseSize) return `${stock} adet`;
  const rest = stock % caseSize;
  return `${Math.floor(stock / caseSize)} koli${rest ? ` + ${rest} adet` : ''} (${stock} adet)`;
}
// Eksi stok, kayıttan fazla satıldığını gösterir; sayı yerine ne yapılacağını söyle.
export const stockText = (p) =>
  p.stock < 0 ? 'Stok kaydı eksik, say' : p.stock === 0 ? 'Bitti' : isLow(p) ? `${stockUnits(p)} kaldı` : `Elde ${stockUnits(p)}`;
const clock = (at) => new Date(at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
// "14:05 – 15:20"; başka günde bittiyse bitişin tarihi de yazılır.
export function formatSpan(from, to) {
  const start = clock(from);
  if (new Date(from).toDateString() !== new Date(to).toDateString()) return `${start} – ${formatTime(to)}`;
  return clock(to) === start ? start : `${start} – ${clock(to)}`;
}
export const formatTime = (at) =>
  new Date(at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fold = (s) => s.toLocaleLowerCase('tr');

// Market Fiyatı (TÜBİTAK) sayfasında bu ürünün araması. Yalnız bağlantı verilir: kullanım koşulları
// fiyatların kopyalanmasını yasaklıyor. Site barkodla değil adla buluyor, ölçüyü "1.5 Lt" diye yazıyor.
export function marketUrl(name) {
  const q = name.trim().replace(/(\d+)(?:[.,](\d+))?\s*(?:litre|lt|l)(?![\p{L}\d])/giu, (_, a, b) => `${a}${b ? `.${b}` : ''} Lt`);
  return `https://marketfiyati.org.tr/ara?q=${encodeURIComponent(q)}`;
}

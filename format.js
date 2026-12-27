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
export const formatDay = (at) => new Date(at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
export const formatTime = (at) =>
  new Date(at).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fold = (s) => s.toLocaleLowerCase('tr');

// Market Fiyatı (TÜBİTAK) sayfasında bu ürünün araması. Yalnız bağlantı verilir: kullanım koşulları
// fiyatların kopyalanmasını yasaklıyor. Site barkodla değil adla buluyor ve bütün kelimeleri arıyor:
// "Ruffles Sade Patates Cipsi" hiç bulunmaz, çünkü orada adı "Ruffles Originals". Değişken kelimeler atılır.
const LOOSE = new Set(['sade', 'klasik', 'orijinal', 'original', 'originals', 'patates', 'cips', 'cipsi', 'aromalı', 'tadında', 'gazlı', 'içecek', 'birlik']);
// brandOnly: yalnız marka ve ölçü, "Ruffles 125 g"
export function marketQuery(name, brandOnly = false) {
  let size = '';
  const words = name.replace(/(?<![\p{L}\d.,])(\d+)(?:[.,](\d+))?\s*(kg|gr?|ml|cl|litre|lt|l)(?![\p{L}\d])/iu, (_, a, b, unit) => {
    size = `${a}${b ? `.${b}` : ''} ${/^l/i.test(unit) ? 'Lt' : unit}`;
    return ' ';
  }).split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w));
  let kept = words.filter((w) => !LOOSE.has(fold(w)));
  if (!kept.length) kept = words;
  // "Eti", "Red" gibi kısa ilk kelime tek başına çok şey bulur, ikincisi de eklenir.
  if (brandOnly) kept = kept.slice(0, kept[0]?.length > 3 ? 1 : 2);
  return [...kept, size].filter(Boolean).join(' ');
}
export const marketUrl = (query) => `https://marketfiyati.org.tr/ara?q=${encodeURIComponent(query)}`;

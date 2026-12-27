// Söylenen ya da yazılan sayımı satırlara çevirir.
// "iki koli şeker 5 adet un" ve "şeker iki koli, un beş adet" ikisi de olur.
// İsteğe bağlı ekler: "kolide 24", "40 lira" (tanesinin satış fiyatı).
import { nameKey } from './esles.js';
import { fold } from './format.js';

const ONES = { sıfır: 0, bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9 };
const TENS = { on: 10, yirmi: 20, otuz: 30, kırk: 40, elli: 50, altmış: 60, yetmiş: 70, seksen: 80, doksan: 90 };
const CASE = /^(koli|kasa)$/;
const UNIT = /^(adet|tane)$/;
const FILLER = /^(var|işte|mesela|şimdi|sonra|ayrıca|ı+|e{2,}|e?h+m*)$/;

// words[i]'den başlayan sayıyı okur: { value, next } ya da null.
function readNumber(words, i) {
  let value = null, next = i;
  const w = words[i];
  if (w && /^\d+([.,]\d+)?$/.test(w)) {
    value = Number(w.replace(',', '.'));
    next++;
  } else if (w === 'yarım') {
    return { value: 0.5, next: i + 1 };
  } else {
    // Basamaklar yalnızca büyükten küçüğe birleşir: "yirmi beş" 25, ama "beş yirmi" iki ayrı sayı.
    let total = 0, part = 0, last = Infinity;
    for (; next < words.length; next++) {
      const x = words[next];
      if (x === 'bin') { total += (part || 1) * 1000; part = 0; last = Infinity; }
      else if (x === 'yüz' && last > 9 && part === 0) { part = 100; last = 100; }
      else if (x === 'yüz' && part > 0 && part < 10) { part *= 100; last = 100; }
      else if (x in TENS && last > 90) { part += TENS[x]; last = 10; }
      else if (x in ONES && last > 9) { part += ONES[x]; last = 1; }
      else break;
    }
    if (next === i) return null;
    value = total + part;
  }
  if (words[next] === 'buçuk') { value += 0.5; next++; }
  return { value, next };
}

function tokenize(text) {
  const raw = text
    .replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2')
    .replace(/(\d)(?=(koli|kasa|adet|tane|lira|tl)(?![a-zçğıöşü]))/gi, '$1 ')
    .replace(/[\n;!?]|,(?!\d)|\.(?!\d)/g, ' | ')
    .trim().split(/\s+/).filter(Boolean);
  const words = raw.map(fold);
  const tokens = [];
  for (let i = 0; i < words.length;) {
    const w = words[i];
    if (w === '|') { tokens.push({ type: 'end' }); i++; continue; }
    if (FILLER.test(w)) { i++; continue; }

    const size = w === 'kolide' || w === 'kolisinde' ? 1 : w === 'koli' && words[i + 1] === 'içi' ? 2 : 0;
    if (size) {
      const n = readNumber(words, i + size);
      if (n && Number.isInteger(n.value) && n.value > 0) {
        tokens.push({ type: 'size', value: n.value });
        i = n.next + (UNIT.test(words[n.next] ?? '') ? 1 : 0);
        continue;
      }
    }
    const labelled = /^(tanesi|adedi|satışı|fiyatı)$/.test(w);
    {
      const n = readNumber(words, i + (labelled ? 1 : 0));
      if (n && n.value > 0 && (labelled || /^(lira|tl)$/.test(words[n.next] ?? ''))) {
        let kurus = Math.round(n.value * 100), next = n.next;
        if (/^(lira|tl)$/.test(words[next] ?? '')) {
          next++;
          const k = readNumber(words, next);
          if (k && words[k.next] === 'kuruş') { kurus += Math.round(k.value); next = k.next + 1; }
        }
        tokens.push({ type: 'price', value: kurus });
        i = next;
        continue;
      }
    }
    const n = readNumber(words, i);
    if (n && CASE.test(words[n.next] ?? '')) {
      tokens.push({ type: 'qty', cases: n.value, text: raw.slice(i, n.next + 1).join(' ') });
      i = n.next + 1;
    } else if (n && UNIT.test(words[n.next] ?? '') && Number.isInteger(n.value)) {
      tokens.push({ type: 'qty', units: n.value, text: raw.slice(i, n.next + 1).join(' ') });
      i = n.next + 1;
    } else {
      tokens.push({ type: 'word', text: raw[i] });
      i++;
    }
  }
  return tokens;
}

const blank = () => ({ words: [], qty: [], cases: 0, units: 0, caseSize: null, priceKurus: null, nameFirst: false });

// { rows, rest }: rest, miktarı ya da adı eksik kaldığı için satır olamayan metin.
export function parseCount(text) {
  const rows = [], rest = [];
  let cur = blank();
  const name = () => cur.words.join(' ').replace(/^(ve|bir de)\s+|\s+(ve|bir de)$/gi, '').trim();
  const flush = () => {
    if (name() && cur.qty.length) {
      const n = name();
      rows.push({ name: n[0].toLocaleUpperCase('tr') + n.slice(1), cases: cur.cases, units: cur.units,
        caseSize: cur.caseSize, priceKurus: cur.priceKurus });
    } else if (cur.words.length || cur.qty.length) rest.push([...cur.qty, ...cur.words].join(' '));
    cur = blank();
  };
  const tokens = tokenize(text);
  tokens.forEach((t, i) => {
    if (t.type === 'end') {
      if (cur.words.length) flush(); // yalnız miktar varsa ad bir sonraki parçada gelebilir
    } else if (t.type === 'word') {
      if (cur.nameFirst && cur.qty.length) flush();
      if (!cur.words.length && !cur.qty.length) cur.nameFirst = true;
      cur.words.push(t.text);
    } else if (t.type === 'qty') {
      const kind = t.cases === undefined ? 'units' : 'cases';
      const next = tokens[i + 1];
      const trailing = (!next || next.type === 'end') && !cur[kind];
      if (cur.words.length && cur.qty.length && !cur.nameFirst && !trailing) flush();
      cur[kind] += t[kind];
      cur.qty.push(t.text);
    } else if (t.type === 'size') cur.caseSize = t.value;
    else cur.priceKurus = t.value;
  });
  flush();
  return { rows, rest: rest.join(' ') };
}

/* Hesap */
// Koli içi adet bilinmiyorsa toplam adet de bilinemez (null).
export const totalUnits = (r) =>
  !r.cases ? r.units : r.caseSize ? Math.round(r.cases * r.caseSize) + r.units : null;
export const rowValue = (r) => {
  const n = totalUnits(r);
  return n == null || r.priceKurus == null ? null : n * r.priceKurus;
};
export const quantityText = (r) =>
  [r.cases && `${String(r.cases).replace('.', ',')} koli`, (r.units || !r.cases) && `${r.units} adet`].filter(Boolean).join(' + ');

// Ürün birden çok sayımda sayıldıysa, son sayımından önceki satırları (yeniden sayım olabilir).
// Gelen mal ve elle yazılan stok sayım değildir: son sayımdan sonra geldiyse kalır, önce geldiyse zaten sayılmıştır.
function olderRows(rows) { // yeniden eskiye sıralı
  const counted = rows.filter((r) => !r.received && !r.manual);
  const last = counted[0]?.countId, since = Math.min(...counted.filter((r) => r.countId === last).map((r) => r.at));
  if (!counted.some((r) => r.countId !== last)) return [];
  return rows.filter((r) => r.at < since);
}
// Aynı ürünün satırlarını toplar; hangi sayımdan geldikleri önemsizdir. names: barkod -> Ürünler'deki ad.
export function groupByProduct(rows, names) {
  const groups = new Map();
  for (const r of [...rows].sort((a, b) => b.at - a.at)) {
    const barcode = names.has(r.barcode) ? r.barcode : null, key = barcode ?? `ad:${nameKey(r.name)}`;
    if (!groups.has(key)) groups.set(key, { key, barcode, name: names.get(barcode) ?? r.name, rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].map((g) => {
    const list = g.rows.map(totalUnits), values = g.rows.map(rowValue), add = (a, b) => a + b;
    const total = list.includes(null) ? null : list.reduce(add, 0);
    let cases = g.rows.reduce((sum, r) => sum + r.cases, 0), units = g.rows.reduce((sum, r) => sum + r.units, 0);
    if (units < 0 && total != null) { // "4 koli - 8 adet" yerine "3 koli + 4 adet"
      const sizes = new Set(g.rows.filter((r) => r.cases).map((r) => r.caseSize)), size = sizes.size === 1 ? [...sizes][0] : 0;
      cases = size && total > 0 ? Math.floor(total / size) : 0;
      units = total - cases * size;
    }
    return { ...g, cases, units, total,
      value: values.reduce((sum, v) => sum + (v ?? 0), 0), lacks: values.includes(null),
      older: olderRows(g.rows) };
  });
}

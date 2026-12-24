// Söylenen ya da yazılan adı Ürünler'deki kayıtla eşleştirir.
import { fold } from './format.js';

const NUMBERS = { yarim: 0.5, bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, on: 10 };
const SIZES = [
  [/^(l|lt|litre|litrelik)$/, 'l', 1], [/^(cl|santilitre)$/, 'l', 100], [/^(ml|mililitre)$/, 'l', 1000],
  [/^(kg|kilo|kiloluk|kilogram)$/, 'kg', 1], [/^(g|gr|gram|gramlik)$/, 'kg', 1000],
];
const SAME = { cola: 'kola' };
const isSize = (w) => /^[\d.]+(l|kg)$/.test(w);
const PACKAGING = new Set(['pet', 'şişe', 'paket', 'poşet']); // kayıtta yazmıyorsa önemsiz

// "Pepsi Cola 1,5 L", "pepsi cola 1.5 litre" ve "Pepsi Kola bir buçuk litre" aynı kelimeleri verir.
export function nameWords(name) {
  const raw = fold(name).replaceAll('ı', 'i')
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(/(\d)(?=[a-zçğöşü])/g, '$1 ')
    .split(/[^\p{L}\p{N}.%]+/u).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  const words = [];
  for (let i = 0; i < raw.length; i++) {
    let n = /^\d+(\.\d+)?$/.test(raw[i]) ? Number(raw[i]) : NUMBERS[raw[i]], next = i + 1;
    if (n !== undefined && raw[next] === 'buçuk') { n += 0.5; next++; }
    const size = n !== undefined && SIZES.find(([re]) => re.test(raw[next] ?? ''));
    if (size) {
      words.push(`${Number((n / size[2]).toFixed(3))}${size[1]}`);
      i = next;
    } else words.push(SAME[raw[i]] ?? raw[i]);
  }
  return words;
}
export const nameKey = (name) => nameWords(name).join(' ');
export const wordList = (products) => products.map((product) => ({ product, words: nameWords(product.name) }));

// Kelimelerin sırası önemsizdir, kayıttaki adın bir kısmı da yeter.
// Yalnız tek bir ürüne uyuyorsa onu verir; "su" gibi birden çok ürüne uyabilecek tek kelimede tahmin yürütmez.
export function matchProduct(name, list) {
  const words = nameWords(name);
  if (!words.length) return null;
  const find = (wanted) => list.filter(({ words: have }) =>
    wanted.every((w) => have.includes(w)) && (wanted.length > 1 || have.length === 1));
  let hits = find(words);
  const plain = words.filter((w) => !PACKAGING.has(w));
  if (!hits.length && plain.length && plain.length < words.length) hits = find(plain);
  return hits.length === 1 ? hits[0].product : null;
}
// Yazılana benzeyen ürünler, kelime yarım da olabilir. Hepsine uyan yoksa en çok kelimesi uyanlar;
// yalnız boyutu tutan (Fanta 1,5 L yerine Pepsi 1,5 L) sayılmaz.
export function suggest(text, list, limit) {
  const words = nameWords(text);
  const onlySize = words.every(isSize);
  const hits = list.map(({ product, words: have }) => {
    const found = words.filter((w) => have.some((h) => (isSize(w) ? h === w : h.startsWith(w))));
    return [onlySize || found.some((w) => !isSize(w)) ? found.length : 0, product];
  }).filter(([n]) => n);
  const best = Math.max(0, ...hits.map(([n]) => n));
  return hits.filter(([n]) => n === best).map(([, p]) => p)
    .sort((a, b) => a.name.localeCompare(b.name, 'tr')).slice(0, limit);
}
// Daha önce elle seçilen karşılıklar: ad -> barkod. En son seçilen geçerlidir.
export function learnLinks(rows, codes) {
  const links = new Map();
  for (const r of [...rows].sort((a, b) => a.at - b.at)) if (codes.has(r.barcode)) links.set(nameKey(r.name), r.barcode);
  return links;
}

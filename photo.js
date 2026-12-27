import { fold } from './format.js';
import { getPhoto } from './store.js';
import { el } from './ui.js';

// Fotoğraflar satır ekrana yaklaşınca okunur; yüzlerce üründe liste yavaşlamasın.
const thumbs = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    thumbs.unobserve(target);
    const { barcode, spare } = target.dataset;
    getPhoto(barcode).then((photo) => photo ?? (spare ? getPhoto(spare) : null)).then((photo) => {
      if (!photo) return;
      const img = el('img');
      img.src = photo;
      img.alt = '';
      target.replaceChildren(img);
    }).catch(() => {});
  }
}, { rootMargin: '300px' });

// Küçük ürün görseli; fotoğraf yoksa ürünün baş harfi kalır.
// spare: ilk anahtarda fotoğraf yoksa bakılacak ikinci anahtar.
export function thumb(barcode, name, spare) {
  const node = el('span', 'thumb', name[0].toLocaleUpperCase('tr'));
  node.setAttribute('aria-hidden', 'true');
  if (barcode) {
    node.dataset.barcode = barcode;
    if (spare) node.dataset.spare = spare;
    thumbs.observe(node);
  }
  return node;
}

// Fotoğrafı küçültüp yazı (data URL) olarak döndürür; ürün başına yaklaşık 20-30 KB.
export async function shrinkPhoto(blob, max = 400) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.75);
  } finally { URL.revokeObjectURL(url); }
}

// Ücretsiz, herkesin katkı yaptığı ürün veritabanları. İnternete yalnızca barkod numarası gider.
const SOURCES = [
  ['Open Food Facts', 'openfoodfacts'],
  ['Open Beauty Facts', 'openbeautyfacts'], // kozmetik, temizlik
  ['Open Products Facts', 'openproductsfacts'], // diğer
];
// Harf ve rakam dışını atar, Türkçe harfleri sadeleştirir: "Red Bull" = "Redbull", "Pınar" = "Pinar".
const plain = (s) => fold(s).replace(/ı/g, 'i').normalize('NFD').replace(/[^\p{L}\d]/gu, '');
const hasSize = (s) => /\d\s*(?:kg|gr?|ml|cl|litre|lt|l)(?!\p{L})/u.test(fold(s));
// "Sade Patates Cipsi" + marka "Ruffles" + "125 g" -> "Ruffles Sade Patates Cipsi 125 g"
export function fullName(name, brands, quantity) {
  name = (name ?? '').trim();
  if (/^\d+$/.test(name)) name = ''; // bazı kayıtlarda ad yerine barkod yazıyor
  const list = (brands ?? '').split(',').map((b) => b.trim()).filter((b) => /\p{L}/u.test(b) && !hasSize(b));
  let brand = list.some((b) => plain(name).includes(plain(b))) ? '' : list[0] ?? '';
  if (brand.length > 3 && brand === brand.toLocaleUpperCase('tr')) {
    brand = brand.toLocaleLowerCase('tr').replace(/(^|[\s-])\p{L}/gu, (c) => c.toLocaleUpperCase('tr'));
  }
  const size = (name || brand) && hasSize(quantity ?? '') && !hasSize(name) ? quantity.trim() : '';
  return [brand, name, size].filter(Boolean).join(' ').slice(0, 120);
}
async function ask([source, host], barcode) {
  try {
    const fields = 'product_name,product_name_tr,brands,quantity,image_front_url';
    const res = await fetch(`https://world.${host}.org/api/v2/product/${barcode}?fields=${fields}`,
      { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const { product } = await res.json();
    if (!product) return null;
    const own = product.product_name_tr || product.product_name;
    return { source, name: fullName(own, product.brands, product.quantity), partial: !own, photoUrl: product.image_front_url || null };
  } catch { return null; }
}
// Hepsine aynı anda sorar, adı bilen ilk kaynağı alır. Hiçbiri adı bilmiyorsa yalnız marka ya da fotoğraf da işe yarar.
export async function findOnline(barcode) {
  if (!/^(\d{8}|\d{13})$/.test(barcode) || barcode.startsWith('2') || !navigator.onLine) return null;
  let partial = null;
  for (const answer of SOURCES.map((s) => ask(s, barcode))) {
    const found = await answer;
    if (found?.name && !found.partial) return found;
    if (found?.name || found?.photoUrl) partial ??= found;
  }
  return partial;
}

// Fotoğraf sunucusu bazen yavaş; ad beklemesin diye ayrı ve daha sabırlı iner.
export async function fetchPhoto(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
    return res.ok ? await shrinkPhoto(await res.blob()) : null;
  } catch { return null; }
}

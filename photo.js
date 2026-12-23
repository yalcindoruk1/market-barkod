import { getPhoto } from './store.js';
import { el } from './ui.js';

// Fotoğraflar satır ekrana yaklaşınca okunur; yüzlerce üründe liste yavaşlamasın.
const thumbs = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    thumbs.unobserve(target);
    getPhoto(target.dataset.barcode).then((photo) => {
      if (!photo) return;
      const img = el('img');
      img.src = photo;
      img.alt = '';
      target.replaceChildren(img);
    }).catch(() => {});
  }
}, { rootMargin: '300px' });

// Küçük ürün görseli; fotoğraf yoksa ürünün baş harfi kalır.
export function thumb(barcode, name) {
  const node = el('span', 'thumb', name[0].toLocaleUpperCase('tr'));
  node.setAttribute('aria-hidden', 'true');
  if (barcode) {
    node.dataset.barcode = barcode;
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

// Açık ürün veritabanı Open Food Facts. İnternete yalnızca barkod numarası gider.
export async function findOnline(barcode) {
  if (!/^(\d{8}|\d{13})$/.test(barcode) || barcode.startsWith('2') || !navigator.onLine) return null;
  try {
    const fields = 'product_name,product_name_tr,brands,quantity,image_front_url';
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${barcode}?fields=${fields}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const { product } = await res.json();
    let name = (product?.product_name_tr || product?.product_name || '').trim();
    if (!name) return null;
    if (product.quantity && !name.includes(product.quantity)) name += ` ${product.quantity}`;
    return { name: name.slice(0, 120), photoUrl: product.image_front_url || null };
  } catch { return null; }
}

// Fotoğraf sunucusu bazen yavaş; ad beklemesin diye ayrı ve daha sabırlı iner.
export async function fetchPhoto(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
    return res.ok ? await shrinkPhoto(await res.blob()) : null;
  } catch { return null; }
}

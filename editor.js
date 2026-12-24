import { getPhoto, receiveStock, removeProduct, saveProduct } from './store.js';
import { formatPrice, optionalCount, optionalPrice, parsePrice, priceInput } from './format.js';
import { fetchPhoto, findOnline, shrinkPhoto } from './photo.js';
import { $, changed, confirmTap, saving, showError, toast } from './ui.js';

let editing = null; // { barcode, photo, token }

function setPhoto(photo) {
  editing.photo = photo;
  $('edit-photo').hidden = !photo;
  if (photo) $('edit-photo').src = photo; else $('edit-photo').removeAttribute('src');
  $('photo-pick').textContent = photo ? 'Fotoğrafı değiştir' : 'Fotoğraf ekle';
  $('photo-clear').hidden = !photo;
}

export async function openEditor(barcode, product) {
  const photo = product ? await getPhoto(barcode) : null;
  const session = editing = { barcode, photo };
  $('edit-title').textContent = product ? 'Ürünü düzenle' : 'Yeni ürün';
  $('edit-code').textContent = barcode;
  $('edit-name').value = product?.name ?? '';
  $('edit-price').value = product ? priceInput(product.priceKurus) : '';
  $('edit-cost').value = product?.costKurus != null ? priceInput(product.costKurus) : '';
  $('edit-stock').value = product?.stock ?? '';
  $('edit-min').value = product?.minStock ?? '';
  $('edit-delete').hidden = !product;
  $('edit-online').textContent = '';
  setPhoto(photo);
  showError('edit-error');
  $('editor').showModal();

  if (product) return;
  $('edit-online').textContent = 'Ürün adı internette aranıyor…';
  const found = await findOnline(barcode);
  if (editing !== session) return;
  if (!found) { $('edit-online').textContent = 'İnternette bulunamadı, adını sen yaz.'; return; }
  if (!$('edit-name').value) $('edit-name').value = found.name;
  const report = (photo, note = '') => {
    const parts = [found.name && 'ad', photo && 'fotoğraf'].filter(Boolean).join(' ve ');
    $('edit-online').textContent = (parts
      ? `${parts[0].toLocaleUpperCase('tr')}${parts.slice(1)} ${found.source}’ten geldi. Kontrol et, yanlışsa düzelt.${found.name ? '' : ' Adını sen yaz.'}`
      : 'İnternette bulunamadı, adını sen yaz.') + note;
  };
  if (!found.photoUrl) return report(false);
  if (found.name) report(false, ' Fotoğraf iniyor…');
  else $('edit-online').textContent = 'Fotoğraf iniyor…';
  const online = await fetchPhoto(found.photoUrl);
  if (editing !== session) return;
  if (online && !editing.photo) setPhoto(online);
  report(Boolean(online));
}
$('editor').addEventListener('close', () => { editing = null; });

$('photo-pick').onclick = () => $('photo-file').click();
$('photo-clear').onclick = () => setPhoto(null);
$('photo-file').onchange = async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  const session = editing;
  if (!file || !session) return;
  try {
    const photo = await shrinkPhoto(file);
    if (editing === session) setPhoto(photo);
  } catch { showError('edit-error', 'Bu fotoğraf açılamadı. Başka bir tane dene.'); }
};

$('edit-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('edit-name').value.trim();
  const priceKurus = parsePrice($('edit-price').value);
  const costKurus = optionalPrice($('edit-cost').value);
  const stock = optionalCount($('edit-stock').value);
  const minStock = optionalCount($('edit-min').value);
  if (!name) return showError('edit-error', 'Ürün adını yaz.');
  if (!priceKurus) return showError('edit-error', 'Satış fiyatını 24,50 gibi yaz.');
  if (costKurus === undefined) return showError('edit-error', 'Alış fiyatını 24,50 gibi yaz ya da boş bırak.');
  if (stock === undefined || minStock === undefined || minStock < 0) {
    return showError('edit-error', 'Adetleri 12 gibi tam sayı yaz ya da boş bırak.');
  }
  navigator.storage?.persist?.().catch(() => {});
  const { barcode, photo } = editing;
  if (await saving('edit-error', () => saveProduct({ barcode, name, priceKurus, costKurus, stock, minStock }, photo))) {
    $('editor').close();
    changed();
  }
};
confirmTap($('edit-delete'), async () => {
  const { barcode } = editing;
  if (await saving('edit-error', () => removeProduct(barcode))) { $('editor').close(); changed(); }
}, 'Silmek için tekrar dokun');

/* Mal geldi */
let receiving = null;
export function openReceive(product) {
  receiving = product;
  $('receive-name').textContent = product.name;
  $('receive-qty').value = '';
  $('receive-cost').value = product.costKurus != null ? priceInput(product.costKurus) : '';
  showError('receive-error');
  $('receive').showModal();
}
$('receive-form').onsubmit = async (e) => {
  e.preventDefault();
  const qty = optionalCount($('receive-qty').value);
  const cost = optionalPrice($('receive-cost').value);
  if (!qty || qty < 0) return showError('receive-error', 'Gelen adedi 24 gibi yaz.');
  if (cost === undefined) return showError('receive-error', 'Alış fiyatını 24,50 gibi yaz ya da boş bırak.');
  if (await saving('receive-error', () => receiveStock(receiving.barcode, qty, cost))) {
    $('receive').close();
    toast(`${qty} adet eklendi${cost ? `, alış ${formatPrice(cost)}` : ''}`);
    changed();
  }
};

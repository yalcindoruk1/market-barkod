import { floorStock, getPhoto, receiveStock, removeCountRows, removeProduct, saveProduct } from './store.js';
import { formatDay, formatPrice, marketQuery, marketUrl, optionalCount, optionalPrice, parsePrice, priceInput } from './format.js';
import { fetchPhoto, findOnline, shrinkPhoto } from './photo.js';
import { quantityText, totalUnits } from './sayim.js';
import { $, changed, confirmTap, markNew, press, saving, showError, toast } from './ui.js';

let editing = null; // { barcode, photo, token }

function setPhoto(photo) {
  editing.photo = photo;
  $('edit-photo').hidden = !photo;
  if (photo) $('edit-photo').src = photo; else $('edit-photo').removeAttribute('src');
  $('photo-pick').textContent = photo ? 'Fotoğrafı değiştir' : 'Fotoğraf ekle';
  $('photo-clear').hidden = !photo;
}

export async function openEditor(barcode, product) {
  const [photo, floors] = product ? await Promise.all([getPhoto(barcode), floorStock(barcode)]) : [null, [0, 0, 0]];
  const session = editing = { barcode, photo, isNew: !product, floors, stock: product?.stock ?? null };
  $('edit-title').textContent = product ? 'Ürünü düzenle' : 'Yeni ürün';
  $('edit-code').textContent = barcode;
  $('edit-name').value = product?.name ?? '';
  $('edit-price').value = product ? priceInput(product.priceKurus) : '';
  $('edit-cost').value = product?.costKurus != null ? priceInput(product.costKurus) : '';
  $('edit-stock').value = product?.stock ?? '';
  $('edit-size').value = product?.caseSize ?? '';
  $('edit-min').value = product?.minStock ?? '';
  $('edit-delete').hidden = $('edit-refetch').hidden = !product;
  $('edit-online').textContent = '';
  const old = product?.oldPrices ?? [];
  $('edit-old-price').hidden = !product;
  $('edit-old-price').textContent = old.length
    ? `Önceki fiyat: ${old.slice(0, 3).map((o) => `${formatPrice(o.priceKurus)} (${formatDay(o.until)} gününe kadar)`).join(', ')}`
    : 'Kayıtlı eski fiyatı yok.';
  placeFloor ||= 1; // "Bilmiyorum" yalnız o ürün içindi
  drawPlace();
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

/* Elle yazılan stok katlardaki toplamdan farklıysa farkın yeri sorulur. */
let placeFloor = 1;
function drawPlace() {
  const stock = optionalCount($('edit-stock').value), { floors } = editing;
  const sum = floors?.reduce((a, b) => a + b), diff = stock - sum;
  const asks = Boolean(floors) && stock != null && stock >= 0 && stock !== editing.stock && diff !== 0;
  $('edit-place').hidden = !asks;
  if (!asks) return;
  $('edit-place-text').textContent = sum <= 0 ? `Bu ${stock} adet hangi katta?`
    : diff > 0 ? `Katlarda ${sum} adet yazıyor. Fazla olan ${diff} adet hangi katta?`
      : `Katlarda ${sum} adet yazıyor. Eksik olan ${-diff} adet hangi kattan düşsün?`;
  press('edit-floor', $('edit-floor').querySelector(`[data-floor="${placeFloor}"]`));
}
$('edit-stock').oninput = drawPlace;
$('edit-floor').querySelectorAll('button').forEach((b) => {
  b.onclick = () => { placeFloor = Number(b.dataset.floor); drawPlace(); };
});
// Kayıtlı ürünün adını değiştirir ama kaydetmez; beğenmeyen Vazgeç'e basar.
$('edit-refetch').onclick = async () => {
  const session = editing, note = $('edit-online');
  note.textContent = 'Ürün adı internette aranıyor…';
  const found = await findOnline(session.barcode);
  if (editing !== session) return;
  if (!found?.name) { note.textContent = 'İnternette bulunamadı.'; return; }
  const same = $('edit-name').value.trim() === found.name;
  $('edit-name').value = found.name;
  note.textContent = same ? 'Ad zaten internettekiyle aynı.' : `Yeni ad ${found.source}’ten geldi. Doğruysa Kaydet’e bas.`;
};
// Ad internetten de gelebilir, o yüzden adres dokunulduğu anda kurulur.
$('edit-market').onclick = (e) => {
  const name = $('edit-name').value.trim();
  if (name) $('edit-market').href = marketUrl(marketQuery(name));
  else { e.preventDefault(); showError('edit-error', 'Önce ürünün adını yaz.'); $('edit-name').focus(); }
};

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
  const caseSize = optionalCount($('edit-size').value);
  const minStock = optionalCount($('edit-min').value);
  if (!name) return showError('edit-error', 'Ürün adını yaz.');
  if (!priceKurus) return showError('edit-error', 'Satış fiyatını 24,50 gibi yaz.');
  if (costKurus === undefined) return showError('edit-error', 'Alış fiyatını 24,50 gibi yaz ya da boş bırak.');
  if (stock === undefined || minStock === undefined || minStock < 0) {
    return showError('edit-error', 'Adetleri 12 gibi tam sayı yaz ya da boş bırak.');
  }
  if (caseSize === undefined || (caseSize !== null && caseSize < 1)) return showError('edit-error', 'Koli içi adedi 12 gibi yaz ya da boş bırak.');
  navigator.storage?.persist?.().catch(() => {});
  const { barcode, photo, isNew } = editing;
  drawPlace();
  const floor = $('edit-place').hidden ? null : placeFloor || null;
  if (await saving('edit-error', () => saveProduct({ barcode, name, priceKurus, costKurus, stock, minStock, caseSize }, photo, floor))) {
    $('editor').close();
    if (isNew) markNew([`p:${barcode}`]);
    changed();
  }
};
confirmTap($('edit-delete'), async () => {
  const { barcode } = editing;
  if (await saving('edit-error', () => removeProduct(barcode))) { $('editor').close(); changed(); }
}, 'Silmek için tekrar dokun');

/* Mal geldi */
const IN_FLOOR_KEY = 'barkod-gelen-kat';
let receiving = null;
let receiveFloor = Number(localStorage.getItem(IN_FLOOR_KEY) ?? 2);
const pickFloor = () => press('receive-floor', $('receive-floor').querySelector(`[data-floor="${receiveFloor}"]`));
$('receive-floor').querySelectorAll('button').forEach((b) => {
  b.onclick = () => { receiveFloor = Number(b.dataset.floor); pickFloor(); };
});
const readReceive = () => ({
  cases: optionalCount($('receive-cases').value), caseSize: optionalCount($('receive-size').value),
  units: optionalCount($('receive-qty').value),
});
function drawReceiveTotal() {
  const total = totalUnits({ ...readReceive() });
  $('receive-total').textContent = total > 0 ? `Toplam ${total} adet` : '';
}
for (const id of ['receive-cases', 'receive-size', 'receive-qty']) $(id).oninput = drawReceiveTotal;
export function openReceive(product) {
  receiving = product;
  $('receive-name').textContent = product.name;
  $('receive-cases').value = $('receive-qty').value = '';
  $('receive-size').value = product.caseSize ?? '';
  $('receive-cost').value = product.costKurus != null ? priceInput(product.costKurus) : '';
  pickFloor();
  drawReceiveTotal();
  showError('receive-error');
  $('receive').showModal();
}
let sending = false;
$('receive-form').onsubmit = async (e) => {
  e.preventDefault();
  if (sending) return; // çift dokunuş iki kez yazmasın
  const { cases, units, caseSize } = readReceive();
  const costKurus = optionalPrice($('receive-cost').value);
  if ([cases, units, caseSize].some((n) => n === undefined || n < 0)) return showError('receive-error', 'Sayıları 12 gibi yaz.');
  if (!cases && !units) return showError('receive-error', 'Kaç koli ya da kaç adet geldiğini yaz.');
  if (cases && !caseSize) return showError('receive-error', 'Bir kolide kaç adet olduğunu yaz.');
  if (costKurus === undefined) return showError('receive-error', 'Alış fiyatını 24,50 gibi yaz ya da boş bırak.');
  const floor = receiveFloor, row = { cases: cases ?? 0, units: units ?? 0, caseSize: caseSize || null, floor, costKurus };
  let id;
  sending = true;
  const ok = await saving('receive-error', async () => { id = await receiveStock(receiving.barcode, row); });
  sending = false;
  if (!ok) return;
  localStorage.setItem(IN_FLOOR_KEY, floor);
  markNew([`p:${receiving.barcode}`, `r:${id}`]);
  $('receive').close();
  toast(`${floor}. kata ${quantityText(row)} eklendi`,
    async () => { if (await saving(null, () => removeCountRows([id]))) changed(); });
  changed();
};

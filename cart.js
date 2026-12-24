import { addCustomer, allProducts, customerAccounts, recordSale } from './store.js';
import { formatPrice, parsePrice } from './format.js';
import { thumb } from './photo.js';
import { $, button, changed, confirmTap, el, glow, markNew, saving, showError, toast } from './ui.js';

// Sepet telefonda saklanır; uygulama kapansa da kaybolmaz.
// Satır: { barcode, qty } ya da barkodsuz ürün için { id, name, priceKurus, qty }
const KEY = 'barkod-sepet';
let cart = [];
try { cart = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { /* boş sepet */ }

const total = (lines) => lines.reduce((sum, l) => sum + l.qty * l.priceKurus, 0);
const setPaying = (on) => document.querySelectorAll('#pay button').forEach((b) => { b.disabled = on; });

function saveCart() {
  localStorage.setItem(KEY, JSON.stringify(cart));
  const n = cart.reduce((sum, l) => sum + l.qty, 0);
  $('cart-count').textContent = n || '';
  $('cart-count').hidden = !n;
}
function store() {
  saveCart();
  drawCartBar();
}
store();

// Satış modunda Okut ekranının altındaki özet
export async function drawCartBar() {
  const rows = document.body.dataset.mode === 'sale' ? await lines() : [];
  $('cart-bar').hidden = !rows.length;
  $('cart-bar-text').textContent = `${rows.reduce((sum, r) => sum + r.qty, 0)} ürün, ${formatPrice(total(rows))}`;
}

export function addToCart(product, quiet = false) {
  const line = cart.find((l) => l.barcode === product.barcode);
  if (line) line.qty++; else cart.push({ barcode: product.barcode, qty: 1 });
  store();
  markNew([`c:${product.barcode}`], quiet);
  toast(`Sepette ${line?.qty ?? 1} adet ${product.name}`);
}

// Güncel fiyatlarla sepet; silinmiş ürünler düşer.
async function lines() {
  const products = new Map((await allProducts()).map((p) => [p.barcode, p]));
  const kept = cart.filter((l) => !l.barcode || products.has(l.barcode));
  if (kept.length !== cart.length) { cart = kept; saveCart(); }
  return cart.map((l) => {
    const p = l.barcode ? products.get(l.barcode) : l;
    return { line: l, barcode: l.barcode ?? null, name: p.name, qty: l.qty,
      priceKurus: p.priceKurus, costKurus: p.costKurus ?? null, stock: p.stock ?? null };
  });
}

export async function drawCart(keepPhotos = false) {
  const rows = await lines();
  // Adet değişince fotoğraflar yeniden yüklenip titremesin.
  const old = new Map(keepPhotos
    ? [...$('cart-list').querySelectorAll('.thumb[data-barcode]')].map((t) => [t.dataset.barcode, t]) : []);
  $('cart-list').replaceChildren(...rows.map((r) => {
    const li = el('li', 'cart-line');
    const info = el('div', 'item-name', r.name);
    if (r.qty > 1) info.append(el('span', 'code', `Tanesi ${formatPrice(r.priceKurus)}`));
    if (r.stock != null && r.qty > r.stock) info.append(el('span', 'error small', `Kayıtta ${r.stock} adet var`));
    const change = (by) => () => {
      r.line.qty += by;
      if (r.line.qty < 1) cart.splice(cart.indexOf(r.line), 1);
      store();
      drawCart(true);
    };
    const minus = button('−', change(-1)), plus = button('+', change(1));
    minus.setAttribute('aria-label', `${r.name}, bir azalt`);
    plus.setAttribute('aria-label', `${r.name}, bir artır`);
    const qty = el('div', 'qty');
    qty.append(minus, el('span', '', String(r.qty)), plus);
    const side = el('div', 'cart-side');
    side.append(el('strong', 'item-price', formatPrice(r.qty * r.priceKurus)), qty);
    glow(li, `c:${r.barcode ?? r.line.id}`, 'cart');
    li.append(old.get(r.barcode) ?? thumb(r.barcode, r.name), info, side);
    return li;
  }));
  if (!rows.length) $('cart-list').append(el('li', 'hint', 'Sepet boş. Ürünü okutup “Sepete ekle”ye bas ya da “Satış yap”ı seç.'));
  $('cart-total').textContent = formatPrice(total(rows));
  $('cart-foot').hidden = $('cart-clear').hidden = !rows.length;
}
confirmTap($('cart-clear'), () => { cart = []; store(); drawCart(); });

/* Barkodsuz ürün: ekmek, manav gibi */
$('custom-open').onclick = () => {
  $('custom-form').reset();
  showError('custom-error');
  $('custom').showModal();
};
$('custom-form').onsubmit = (e) => {
  e.preventDefault();
  const priceKurus = parsePrice($('custom-price').value);
  if (!priceKurus) return showError('custom-error', 'Tutarı 24,50 gibi yaz.');
  const id = crypto.randomUUID();
  cart.push({ id, name: $('custom-name').value.trim() || 'Barkodsuz ürün', priceKurus, qty: 1 });
  markNew([`c:${id}`]);
  store();
  $('custom').close();
  drawCart();
};

/* Ödeme */
let paying = [];
$('pay-open').onclick = async () => {
  paying = await lines();
  if (!paying.length) return;
  $('pay-total').textContent = formatPrice(total(paying));
  $('pay-given').value = '';
  $('pay-change').textContent = '';
  $('pay-new').value = '';
  $('pay-credit').open = false;
  showError('pay-error');
  const accounts = (await customerAccounts()).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  $('pay-customer').replaceChildren(new Option('Yeni müşteri', ''),
    ...accounts.map((a) => new Option(`${a.name} (borcu ${formatPrice(a.debtKurus)})`, a.id)));
  $('pay-new-row').hidden = false;
  $('pay').showModal();
};
$('pay-given').oninput = () => {
  const given = parsePrice($('pay-given').value);
  const diff = given == null ? null : given - total(paying);
  $('pay-change').textContent = diff == null ? '' : diff >= 0 ? `Para üstü ${formatPrice(diff)}` : `${formatPrice(-diff)} eksik`;
};
$('pay-customer').onchange = () => { $('pay-new-row').hidden = Boolean($('pay-customer').value); };

async function finish(payment, customerId = null) {
  setPaying(true); // çift dokunuş iki satış yazmasın
  const items = paying.map(({ barcode, name, qty, priceKurus, costKurus }) => ({ barcode, name, qty, priceKurus, costKurus }));
  const ok = await saving('pay-error', () => recordSale({ items, payment, customerId }));
  setPaying(false);
  if (!ok) return;
  cart = [];
  store();
  $('pay').close();
  toast(`Satış kaydedildi: ${formatPrice(total(items))}`);
  changed();
}
$('pay-cash').onclick = () => finish('cash');
$('pay-card').onclick = () => finish('card');
$('pay-credit-save').onclick = async () => {
  let id = $('pay-customer').value;
  if (!id) {
    const name = $('pay-new').value.trim();
    if (!name) return showError('pay-error', 'Müşterinin adını yaz.');
    setPaying(true);
    const ok = await saving('pay-error', async () => { id = (await addCustomer(name, '')).id; });
    setPaying(false);
    if (!ok) return;
    // Satış kaydı başarısız olursa ikinci denemede aynı müşteri kullanılsın.
    $('pay-customer').append(new Option(name, id, true, true));
    $('pay-new-row').hidden = true;
  }
  await finish('credit', id);
};

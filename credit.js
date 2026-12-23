import { addCustomer, addPayment, customerAccounts, removeCustomer, removePayment } from './store.js';
import { fold, formatPrice, formatTime, parsePrice } from './format.js';
import { $, button, changed, confirmTap, el, saving, showError } from './ui.js';

let openId = null;

export async function drawCredit() {
  const accounts = await customerAccounts();
  const owed = accounts.reduce((sum, a) => sum + Math.max(0, a.debtKurus), 0);
  $('credit-total').textContent = formatPrice(owed);
  const q = fold($('credit-search').value.trim());
  const shown = accounts.filter((a) => fold(a.name).includes(q))
    .sort((a, b) => b.debtKurus - a.debtKurus || a.name.localeCompare(b.name, 'tr'));
  $('credit-list').replaceChildren(...shown.map((a) => {
    const li = el('li'), b = button('', () => openAccount(a.id));
    const left = el('span', 'item-name', a.name);
    if (a.phone) left.append(el('span', 'code', a.phone));
    b.append(left, el('span', 'item-price', formatPrice(a.debtKurus)));
    li.append(b);
    return li;
  }));
  if (!shown.length) {
    $('credit-list').append(el('li', 'hint', accounts.length ? 'Eşleşen müşteri yok.' : 'Henüz müşteri yok. “Yeni müşteri”ye basıp ekle ya da satışta “Veresiye”yi seç.'));
  }
  const current = accounts.find((a) => a.id === openId);
  if (current && $('account').open) fillAccount(current);
}
$('credit-search').oninput = drawCredit;

$('customer-open').onclick = () => {
  $('customer-form').reset();
  showError('customer-error');
  $('customer').showModal();
};
$('customer-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('customer-name').value.trim();
  if (!name) return showError('customer-error', 'Müşterinin adını yaz.');
  if (await saving('customer-error', () => addCustomer(name, $('customer-phone').value.trim()))) {
    $('customer').close();
    changed();
  }
};

async function openAccount(id) {
  openId = id;
  const account = (await customerAccounts()).find((a) => a.id === id);
  $('account-amount').value = '';
  showError('account-error');
  fillAccount(account);
  $('account').showModal();
}
function fillAccount(a) {
  $('account-name').textContent = a.name;
  $('account-debt').textContent = a.debtKurus < 0 ? `${formatPrice(-a.debtKurus)} alacaklı` : `Borcu ${formatPrice(a.debtKurus)}`;
  $('account-moves').replaceChildren(...a.moves.map((m) => {
    const li = el('li', 'move');
    const left = el('span', 'item-name', m.sale ? m.sale.items.map((i) => `${i.qty} × ${i.name}`).join(', ') : 'Ödeme aldın');
    left.append(el('span', 'code', formatTime(m.at)));
    li.append(left, el('span', 'item-price', formatPrice(m.amountKurus)));
    if (m.payment) {
      const undo = button('Sil', null, 'danger');
      confirmTap(undo, async () => { if (await saving('account-error', () => removePayment(m.payment.id))) changed(); }, 'Emin misin?');
      li.append(undo);
    }
    return li;
  }));
  if (!a.moves.length) $('account-moves').append(el('li', 'hint', 'Henüz hareket yok.'));
  $('account-delete').hidden = a.debtKurus !== 0;
}
$('account-form').onsubmit = async (e) => {
  e.preventDefault();
  const amount = parsePrice($('account-amount').value);
  if (!amount) return showError('account-error', 'Tutarı 24,50 gibi yaz.');
  showError('account-error');
  if (await saving('account-error', () => addPayment(openId, amount))) { $('account-amount').value = ''; changed(); }
};
confirmTap($('account-delete'), async () => {
  if (await saving('account-error', () => removeCustomer(openId))) { $('account').close(); changed(); }
});

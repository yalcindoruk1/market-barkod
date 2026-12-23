import { allPayments, allProducts, cancelSale, customerAccounts, salesSince } from './store.js';
import { formatPrice, formatTime, isLow, stockText } from './format.js';
import { $, button, changed, confirmTap, el, press, saving } from './ui.js';

const PAYMENT = { cash: 'Nakit', card: 'Kart', credit: 'Veresiye' };
let days = 1;

const row = (label, value) => {
  const li = el('li', 'move');
  li.append(el('span', 'item-name', label), el('span', 'item-price', value));
  return li;
};
const fill = (id, nodes, empty) => $(id).replaceChildren(...(nodes.length ? nodes : [el('li', 'hint', empty)]));

// Gün başına bir sütun; dokununca o günün tutarı üstte yazar.
function drawChart(from, sales) {
  $('report-chart').hidden = days === 1;
  if (days === 1) return;
  const list = Array.from({ length: days }, (_, i) => {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    return { date: d, key: d.toDateString(), sum: 0 };
  });
  const byKey = new Map(list.map((d) => [d.key, d]));
  for (const s of sales) {
    const day = byKey.get(new Date(s.at).toDateString());
    if (day) day.sum += s.totalKurus;
  }
  const max = Math.max(1, ...list.map((d) => d.sum));
  const name = (d) => d.date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'short' });
  const bars = list.map((d) => {
    const bar = el('span');
    bar.style.height = `${d.sum / max * 100}%`;
    const b = button('', () => select(d, b));
    b.setAttribute('aria-label', `${name(d)}: ${formatPrice(d.sum)}`);
    b.append(bar);
    return b;
  });
  const select = (d, b) => {
    $('chart-value').replaceChildren(`${name(d)}: `, el('strong', '', formatPrice(d.sum)));
    bars.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  };
  $('chart-bars').replaceChildren(...bars);
  const short = (d) => d.date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  $('chart-axis').replaceChildren(el('span', '', short(list[0])), el('span', '', 'Bugün'));
  select(list.at(-1), bars.at(-1));
}

export async function drawReport() {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));
  const [sales, products, payments, accounts] = await Promise.all(
    [salesSince(from.getTime()), allProducts(), allPayments(), customerAccounts()]);
  const valid = sales.filter((s) => !s.cancelledAt);

  const byPayment = { cash: 0, card: 0, credit: 0 };
  const byProduct = new Map();
  let revenue = 0, profit = 0, unknownCost = 0;
  for (const s of valid) {
    revenue += s.totalKurus;
    byPayment[s.payment] += s.totalKurus;
    for (const i of s.items) {
      if (i.costKurus == null) unknownCost += i.qty * i.priceKurus;
      else profit += i.qty * (i.priceKurus - i.costKurus);
      const key = i.barcode ?? i.name;
      const p = byProduct.get(key) ?? { name: i.name, qty: 0 };
      p.qty += i.qty;
      byProduct.set(key, p);
    }
  }
  $('report-revenue').textContent = formatPrice(revenue);
  $('report-count').textContent = `${valid.length} satış`;
  $('report-profit').textContent = formatPrice(profit);
  $('report-profit-note').textContent = unknownCost
    ? `${formatPrice(unknownCost)} tutarında satış hesapta yok, çünkü alış fiyatı girilmemiş.` : '';

  drawChart(from, valid);

  const collected = payments.filter((p) => p.at >= from.getTime()).reduce((sum, p) => sum + p.amountKurus, 0);
  $('report-payments').replaceChildren(
    ...Object.entries(PAYMENT).map(([k, label]) => row(label, formatPrice(byPayment[k]))),
    row('Veresiyeden tahsilat', formatPrice(collected)));

  fill('report-top', [...byProduct.values()].sort((a, b) => b.qty - a.qty).slice(0, 5)
    .map((p) => row(p.name, `${p.qty} adet`)), 'Bu sürede satış yok.');
  fill('report-low', products.filter(isLow).sort((a, b) => a.stock - b.stock)
    .map((p) => row(p.name, stockText(p))), 'Azalan ürün yok.');

  const names = new Map(accounts.map((a) => [a.id, a.name]));
  fill('report-sales', sales.sort((a, b) => b.at - a.at).slice(0, 50).map((s) => {
    const li = el('li', s.cancelledAt ? 'move cancelled' : 'move');
    const left = el('span', 'item-name', s.items.map((i) => `${i.qty} × ${i.name}`).join(', '));
    const who = s.customerId ? `, ${names.get(s.customerId) ?? 'silinmiş müşteri'}` : '';
    left.append(el('span', 'code', `${formatTime(s.at)}, ${PAYMENT[s.payment]}${who}${s.cancelledAt ? ', iptal edildi' : ''}`));
    li.append(left, el('span', 'item-price', formatPrice(s.totalKurus)));
    if (!s.cancelledAt) {
      const undo = button('İptal', null, 'danger');
      confirmTap(undo, async () => { if (await saving(null, () => cancelSale(s.id))) changed(); }, 'Emin misin?');
      li.append(undo);
    }
    return li;
  }), 'Bu sürede satış yok.');
}
document.querySelectorAll('#report-range button').forEach((b) => {
  b.onclick = () => {
    days = Number(b.dataset.days);
    press('report-range', b);
    drawReport();
  };
});

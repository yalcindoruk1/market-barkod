// Depo girişi: bütün sayımlar birleşik, hangi katta hangi üründen ne kadar var.
import { photoKey, reviveRows, supersedeRows } from './store.js';
import { fold, formatPrice, formatTime } from './format.js';
import { groupByProduct, quantityText } from './sayim.js';
import { thumb } from './photo.js';
import { $, button, changed, el, press, saving, toast } from './ui.js';

let openKey = null;
const pills = (g) => {
  const box = el('span', 'amounts');
  if (g.cases) box.append(el('span', 'amount', quantityText({ cases: g.cases, units: 0 })));
  if (g.units || !g.cases) box.append(el('span', 'amount', `${g.units} adet`));
  return box;
};
const photoOf = (g) => thumb(g.barcode ?? photoKey(g.name), g.name, g.barcode ? photoKey(g.name) : undefined);

// openCount(id, kat): satırın geldiği sayımı açar.
export function drawFloors(counts, products, floor, openCount) {
  press('home-floors', $('home-floors').querySelector(`[data-floor="${floor}"]`));
  const names = new Map(products.map((p) => [p.barcode, p.name])), prices = new Map(products.map((p) => [p.barcode, p.priceKurus]));
  const countName = new Map(counts.map((c) => [c.id, c.name]));
  // Tutar ürünün bugünkü fiyatından; sayım kaydı ise o günkü fiyatı saklar.
  const rows = counts.flatMap((c) => c.rows).filter((r) => !r.old && (!floor || r.floor === floor))
    .map((r) => ({ ...r, priceKurus: prices.get(r.barcode) ?? r.priceKurus }));

  // Hepsi elden çıkmış mal listede durmaz.
  const groups = groupByProduct(rows, names).filter((g) => g.total == null || g.total > 0).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  $('home-scope').textContent = floor ? `${floor}. kat (satış)` : 'Üç kat (satış)';
  $('home-value').textContent = formatPrice(groups.reduce((sum, g) => sum + g.value, 0));
  $('home-kinds').textContent = groups.length;
  const lacking = groups.filter((g) => g.lacks).length;
  $('home-note').textContent = lacking ? `${lacking} ürünün tutarı eksik, çünkü fiyatı ya da koli içi adedi yazılmamış.` : '';
  $('home-add').hidden = !floor;
  $('home-add').textContent = `${floor}. kata ürün ekle`;

  const q = fold($('home-search').value.trim());
  const shown = groups.filter((g) => fold(g.name).includes(q));
  const items = shown.map((g) => {
    const li = el('li', 'count-item'), body = el('div', 'count-body');
    const head = button('', () => {
      openKey = openKey === g.key ? null : g.key;
      for (const item of items) item.toggleOpen(item === li && openKey === g.key);
    }, 'count-head');
    const left = el('span', 'item-name', g.name);
    left.append(pills(g));
    if (floor && g.older.length) left.append(el('span', 'code', 'Ayrı sayımların toplamı'));
    head.append(photoOf(g), left, el('span', 'item-price', g.lacks ? '' : formatPrice(g.value)), el('span', 'chevron'));
    li.toggleOpen = (open) => {
      head.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
      if (open && !body.firstChild) body.append(...details(g, floor, countName, openCount));
    };
    li.append(head, body);
    li.toggleOpen(openKey === g.key);
    return li;
  });
  $('home-rows').replaceChildren(...items);
  if (!shown.length) {
    $('home-rows').append(el('li', 'hint', groups.length ? 'Eşleşen ürün yok.'
      : floor ? `${floor}. katta henüz ürün yok.` : 'Depoda henüz ürün yok.'));
  }
}

function details(g, floor, countName, openCount) {
  const photo = photoOf(g);
  photo.classList.add('large');
  const facts = el('dl');
  const fact = (label, text, className) => {
    const div = el('div', className);
    div.append(el('dt', '', label), el('dd', text == null ? 'error' : '', text ?? 'Eksik'));
    facts.append(div);
  };
  if (!floor) {
    for (const f of [1, 2, 3]) {
      const own = groupByProduct(g.rows.filter((r) => r.floor === f), new Map())
        .reduce((sum, x) => ({ cases: sum.cases + x.cases, units: sum.units + x.units }), { cases: 0, units: 0 });
      if (own.cases || own.units) fact(`${f}. kat`, quantityText(own));
    }
  }
  fact('Toplam adet', g.total == null ? null : `${g.total} adet`);
  fact('Tutar', g.lacks ? null : formatPrice(g.value), 'sum');
  const top = el('div', 'count-detail');
  top.append(photo, facts);

  const list = el('ul', 'sources');
  list.append(...g.rows.map((r) => {
    const li = el('li'), b = button('', () => openCount(r.countId, r.floor));
    const left = el('span', 'item-name', r.received ? 'Mal geldi' : countName.get(r.countId));
    left.append(el('span', 'code', `${floor ? '' : `${r.floor}. kat, `}${formatTime(r.at)}`));
    b.append(left, el('strong', 'item-price', quantityText(r)));
    li.append(b);
    return li;
  }));
  const parts = [top, list];
  if (floor && g.older.length) {
    // Aynı mal iki ayrı günde baştan sayıldıysa toplam iki katı görünür; hangisi olduğunu ancak sayan bilir.
    parts.push(el('p', 'hint', 'Bu ürün birden çok sayımda var, hepsi toplandı. Aynı malı baştan saydıysan eskisini düş:'),
      button('Sadece son sayım geçerli olsun', async () => {
        const ids = g.older.map((r) => r.id), last = g.rows.find((r) => !r.received && !r.manual).countId;
        if (!await saving(null, () => supersedeRows(ids, last))) return;
        toast(`${g.name}: son sayım geçerli`, async () => { if (await saving(null, () => reviveRows(ids))) changed(); });
        changed();
      }, 'wide'));
  }
  return parts;
}

import { addCount, addCountRows, getProduct, listCounts, removeCount, removeCountRow, saveCountRow } from './store.js';
import { formatPrice, formatTime, optionalCount, optionalPrice, priceInput } from './format.js';
import { parseCount, quantityText, rowValue, totalUnits } from './sayim.js';
import { shareFile } from './backup.js';
import { $, button, changed, confirmTap, el, press, saving, showError, toast } from './ui.js';

const OPEN_KEY = 'barkod-sayim', DRAFT_KEY = 'barkod-sayim-metin';
let openId = localStorage.getItem(OPEN_KEY);
let onlyMissing = false;
$('say-text').value = localStorage.getItem(DRAFT_KEY) ?? '';

function setOpen(id) {
  openId = id;
  if (id) localStorage.setItem(OPEN_KEY, id); else localStorage.removeItem(OPEN_KEY);
}
const newestFirst = (a, b) => b.at - a.at;
const sumValue = (rows) => rows.reduce((sum, r) => sum + (rowValue(r) ?? 0), 0);

/* Sayım listesi ve açık sayım */
export async function drawDepo() {
  const counts = await listCounts();
  const count = counts.find((c) => c.id === openId);
  $('count-home').hidden = Boolean(count);
  $('count-open').hidden = !count;
  if (!count) {
    stopListening();
    $('count-list').replaceChildren(...counts.sort(newestFirst).map((c) => {
      const li = el('li'), b = button('', () => { setOpen(c.id); drawDepo(); scrollTo(0, 0); });
      const left = el('span', 'item-name', c.name);
      left.append(el('span', 'code', `${c.rows.length} satır`));
      b.append(left, el('span', 'item-price', formatPrice(sumValue(c.rows))));
      li.append(b);
      return li;
    }));
    if (!counts.length) $('count-list').append(el('li', 'hint', 'Henüz sayım yok.'));
    return;
  }

  const rows = count.rows.sort(newestFirst);
  const missing = rows.filter((r) => rowValue(r) == null);
  $('count-name').textContent = count.name;
  $('count-value').textContent = formatPrice(sumValue(rows));
  $('count-kinds').textContent = rows.length;
  $('count-missing').textContent = missing.length ? `(${missing.length})` : '';
  $('count-note').textContent = missing.length
    ? `${missing.length} satır toplamda yok, çünkü alış fiyatı ya da koli içi adedi eksik.` : '';
  const shown = onlyMissing ? missing : rows;
  $('count-rows').replaceChildren(...shown.map((r) => {
    const li = el('li'), b = button('', () => openRow(r));
    const value = rowValue(r), units = totalUnits(r);
    const left = el('span', 'item-name', r.name);
    left.append(el('span', 'code', quantityText(r) + (r.cases && units != null ? `, toplam ${units} adet` : '')));
    if (value == null) {
      const lacks = [units == null && 'koli içi adet', r.costKurus == null && 'alış fiyatı'].filter(Boolean).join(' ve ');
      left.append(el('span', 'code error', `Eksik: ${lacks}`));
    }
    b.append(left, el('span', 'item-price', value == null ? '' : formatPrice(value)));
    li.append(b);
    return li;
  }));
  if (!shown.length) $('count-rows').append(el('li', 'hint', rows.length ? 'Eksik satır yok.' : 'Saydıkça burada listelenecek.'));
  drawPreview();
}
$('count-start').onclick = async () => {
  const name = `${new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })} sayımı`;
  navigator.storage?.persist?.().catch(() => {});
  if (await saving(null, async () => setOpen(await addCount(name)))) drawDepo();
};
$('count-back').onclick = () => { setOpen(null); drawDepo(); };
$('count-filter').querySelectorAll('button').forEach((b) => {
  b.onclick = () => { onlyMissing = Boolean(b.dataset.missing); press('count-filter', b); drawDepo(); };
});
confirmTap($('count-delete'), async () => {
  if (await saving(null, () => removeCount(openId))) { setOpen(null); drawDepo(); }
}, 'Bütün sayım silinecek. Tekrar dokun');

/* Söyleyerek ya da yazarak ekleme */
const setText = (text) => {
  $('say-text').value = text;
  localStorage.setItem(DRAFT_KEY, text);
  drawPreview();
};
function drawPreview() {
  const { rows, rest } = parseCount($('say-text').value);
  $('say-preview').replaceChildren(...rows.map((r) => {
    const li = el('li', 'move');
    const extra = [r.caseSize && `kolide ${r.caseSize}`, r.costKurus && `tanesi ${formatPrice(r.costKurus)}`].filter(Boolean).join(', ');
    const left = el('span', 'item-name', r.name);
    if (extra) left.append(el('span', 'code', extra));
    li.append(left, el('strong', 'item-price', quantityText(r)));
    return li;
  }));
  $('say-rest').textContent = rest ? `Anlaşılmayan: “${rest}”. Önce miktarı, sonra adını söyle: 2 koli şeker.` : '';
  $('say-add').hidden = !rows.length;
  $('say-add').textContent = `Listeye ekle (${rows.length})`;
}
$('say-text').oninput = () => {
  localStorage.setItem(DRAFT_KEY, $('say-text').value);
  drawPreview();
};
// Eklenenler kutudan silinir, anlaşılmayan kısım düzeltilsin diye kalır.
async function commit(text) {
  const { rows, rest } = parseCount(text);
  if (!rows.length || !openId) return false;
  if (!await saving(null, () => addCountRows(openId, rows))) return false;
  setText(rest);
  toast(rows.length === 1 ? `${rows[0].name}: ${quantityText(rows[0])}` : `${rows.length} satır eklendi`);
  changed();
  return true;
}
let adding = false;
$('say-add').onclick = async () => {
  if (adding) return; // çift dokunuş iki kez yazmasın
  adding = true;
  $('say-text').blur(); // klavye dikte ediyorsa bitsin, metni geri yazmasın
  try { await commit($('say-text').value); } finally { adding = false; }
};

/* Dinle düğmesi: tarayıcının ses tanıması.
   iPhone ve iPad'de kapalı: ana ekrandaki uygulamayı tamamen dondurdu. Orada klavyenin mikrofonu kullanılır.
   iPad kendini Mac olarak tanıtır, dokunmatik ekranından anlaşılır. */
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const Recognition = IOS ? null : window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = null;
$('say-listen').hidden = !Recognition;

export function stopListening(message) {
  const session = listening;
  listening = null;
  if (session) { clearTimeout(session.watchdog); try { session.rec.abort(); } catch { /* zaten durmuş */ } }
  $('say-listen').textContent = 'Dinle';
  $('say-listen').setAttribute('aria-pressed', 'false');
  $('say-status').textContent = message ?? '';
}
const NO_LISTEN = 'Bu düğme burada çalışmadı. Yukarıdaki kutuya dokun, klavyedeki mikrofona basıp say.';

function startListening() {
  const session = { rec: new Recognition(), heard: '', quickEnds: 0, startedAt: 0, watchdog: 0 };
  const { rec } = session;
  listening = session;
  rec.lang = 'tr-TR';
  rec.interimResults = true;
  rec.continuous = false; // her duraklamada biter, satırlar yazılır, yeniden başlar
  const begin = () => {
    session.heard = '';
    session.startedAt = performance.now();
    clearTimeout(session.watchdog);
    session.watchdog = setTimeout(() => { if (listening === session) stopListening(NO_LISTEN); }, 6000);
    try { rec.start(); } catch { stopListening(NO_LISTEN); }
  };
  rec.onaudiostart = () => {
    clearTimeout(session.watchdog);
    if (listening === session) $('say-status').textContent = 'Dinliyorum. Say, sonra kısa bir ara ver.';
  };
  rec.onresult = (e) => {
    session.heard = [...e.results].map((r) => r[0].transcript).join(' ').trim();
    if (listening === session) $('say-status').textContent = session.heard;
  };
  rec.onerror = (e) => {
    if (listening !== session || e.error === 'no-speech' || e.error === 'aborted') return;
    stopListening(e.error === 'network' ? 'Dinlemek için internet gerekiyor. Kutuya yazarak devam edebilirsin.' : NO_LISTEN);
  };
  rec.onend = async () => {
    if (listening !== session) return;
    clearTimeout(session.watchdog);
    session.quickEnds = !session.heard && performance.now() - session.startedAt < 500 ? session.quickEnds + 1 : 0;
    if (session.quickEnds >= 3) return stopListening(NO_LISTEN);
    if (session.heard) {
      const text = [$('say-text').value.trim(), session.heard].filter(Boolean).join('\n');
      setText(text);
      await commit(text);
    }
    if (listening === session) begin();
  };
  $('say-listen').textContent = 'Dinlemeyi durdur';
  $('say-listen').setAttribute('aria-pressed', 'true');
  $('say-status').textContent = 'Mikrofon açılıyor…';
  begin();
}
$('say-listen').onclick = () => {
  if (!listening) return startListening();
  // Son söylenen kaybolmasın
  const { heard } = listening;
  stopListening();
  if (heard) {
    const text = [$('say-text').value.trim(), heard].filter(Boolean).join('\n');
    setText(text);
    commit(text);
  }
};
document.addEventListener('visibilitychange', () => { if (document.hidden && listening) stopListening(); });

/* Satır düzenleme */
let editing = null;
async function openRow(row) {
  editing = row;
  $('row-title').textContent = row ? 'Satırı düzelt' : 'Elle ekle';
  $('row-name').value = row?.name ?? '';
  $('row-cases').value = row?.cases ? String(row.cases).replace('.', ',') : '';
  $('row-units').value = row?.units || '';
  $('row-size').value = row?.caseSize ?? '';
  $('row-cost').value = row?.costKurus != null ? priceInput(row.costKurus) : '';
  $('row-delete').hidden = !row;
  $('row-match').textContent = '';
  showError('row-error');
  $('count-row').showModal();
  const product = row?.barcode && await getProduct(row.barcode);
  if (product && editing === row) $('row-match').textContent = `Kayıtlı ürünle eşleşti: ${product.name}`;
}
$('row-add').onclick = () => openRow(null);
$('row-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('row-name').value.trim();
  const casesText = $('row-cases').value.trim().replace(',', '.');
  const cases = casesText ? Number(casesText) : 0;
  const units = optionalCount($('row-units').value);
  const caseSize = optionalCount($('row-size').value);
  const costKurus = optionalPrice($('row-cost').value);
  if (!name) return showError('row-error', 'Ürün adını yaz.');
  if (!/^\d{0,5}(\.\d{1,2})?$/.test(casesText) || units === undefined || units < 0) {
    return showError('row-error', 'Koli ve adedi 12 gibi yaz.');
  }
  if (!cases && !units) return showError('row-error', 'Koli ya da adet yaz.');
  if (caseSize === undefined || (caseSize !== null && caseSize < 1)) return showError('row-error', 'Koli içi adedi 24 gibi yaz ya da boş bırak.');
  if (costKurus === undefined) return showError('row-error', 'Alış fiyatını 24,50 gibi yaz ya da boş bırak.');
  const values = { name, cases, units: units ?? 0, caseSize, costKurus };
  const ok = await saving('row-error', () =>
    editing ? saveCountRow({ ...editing, ...values }) : addCountRows(openId, [values]));
  if (ok) { $('count-row').close(); changed(); }
};
confirmTap($('row-delete'), async () => {
  if (await saving('row-error', () => removeCountRow(editing.id))) { $('count-row').close(); changed(); }
}, 'Silmek için tekrar dokun');

/* Excel: Türkçe Excel noktalı virgül ve virgüllü ondalık bekler */
$('count-export').onclick = async () => {
  const count = (await listCounts()).find((c) => c.id === openId);
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const num = (v) => (v == null ? '' : String(v).replace('.', ','));
  const money = (k) => (k == null ? '' : priceInput(k));
  const lines = [['Ürün', 'Koli', 'Adet', 'Koli içi', 'Toplam adet', 'Alış fiyatı (TL)', 'Tutar (TL)', 'Sayıldı'].map(cell).join(';'),
    ...count.rows.sort((a, b) => a.name.localeCompare(b.name, 'tr') || a.at - b.at).map((r) =>
      [cell(r.name), num(r.cases), num(r.units), num(r.caseSize), num(totalUnits(r)), money(r.costKurus), money(rowValue(r)), cell(formatTime(r.at))].join(';')),
    [cell('Toplam'), '', '', '', '', '', money(sumValue(count.rows)), ''].join(';')];
  await shareFile(new File([`\ufeff${lines.join('\r\n')}`], `${count.name}.csv`, { type: 'text/csv' }));
};

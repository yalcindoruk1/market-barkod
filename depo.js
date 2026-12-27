import { addCountRows, allProducts, applyStock, listCounts, photoKey, planStock, planUndo, removeCount, removeCountRows, renameCount, restoreCount, saveCountRow, savePhoto, startCount, undoStock } from './store.js';
import { formatPrice, formatSpan, formatTime, optionalCount, optionalPrice, priceInput } from './format.js';
import { parseCount, quantityText, rowValue, totalUnits } from './sayim.js';
import { learnLinks, matchProduct, nameKey, suggest, wordList } from './esles.js';
import { shrinkPhoto, thumb } from './photo.js';
import { drawFloors } from './katlar.js';
import { shareFile } from './backup.js';
import { $, button, changed, confirmTap, el, glow, markNew, press, saving, showError, toast } from './ui.js';

const OPEN_KEY = 'barkod-sayim', DRAFT_KEY = 'barkod-sayim-metin';
// Yenileyince açık sayım açık kalır; uygulama kapanıp açılınca Depo girişten başlar.
let openId = sessionStorage.getItem(OPEN_KEY);
let onlyMissing = false;
let openReceived = 0; // açık sayımdaki "Mal geldi" satırları; silmeden önce söylenir
// Açık kat: 1, 2, 3 ya da bütün depo için 0. Eklenen satır açık kata yazılır.
const FLOOR_KEY = 'barkod-kat';
let floor = Number(localStorage.getItem(FLOOR_KEY) ?? 1);
$('say-text').value = localStorage.getItem(DRAFT_KEY) ?? '';

function setOpen(id) {
  openId = id;
  if (id) sessionStorage.setItem(OPEN_KEY, id); else sessionStorage.removeItem(OPEN_KEY);
}
const newestFirst = (a, b) => b.at - a.at;
// Sayımın başladığı ve son satırın eklendiği saat
const countSpan = (c) => formatSpan(c.at, Math.max(c.at, ...c.rows.map((r) => r.at)));
const sumValue = (rows) => rows.reduce((sum, r) => sum + (rowValue(r) ?? 0), 0);

/* Sayım listesi ve açık sayım */
let known = [], learned = new Map(); // Ürünler ve önceden seçilmiş karşılıklar
export async function drawDepo() {
  const [counts, products] = await Promise.all([listCounts(), allProducts()]);
  known = wordList(products);
  learned = learnLinks(counts.flatMap((c) => c.rows), new Set(products.map((p) => p.barcode)));
  const count = counts.find((c) => c.id === openId);
  $('count-home').hidden = Boolean(count);
  $('count-open').hidden = !count;
  if (!count) {
    stopListening();
    $('count-list').replaceChildren(...counts.sort(newestFirst).map((c) => {
      const li = el('li'), b = button('', () => { setOpen(c.id); drawDepo(); scrollTo(0, 0); });
      const left = el('span', 'item-name', c.name);
      const floors = [1, 2, 3].filter((f) => c.rows.some((r) => r.floor === f)).map((f) => `${f}.`);
      if (c.autoName) left.append(el('span', 'code', c.autoName)); // hangi günün sayımı olduğu kaybolmasın
      left.append(el('span', 'code', `Saat ${countSpan(c)}`),
        el('span', 'code', `${c.rows.length} satır${floors.length ? `, ${floors.join(' ve ')} kat` : ''}`));
      b.append(left, el('span', 'item-price', formatPrice(sumValue(c.rows))));
      li.append(b);
      return li;
    }));
    if (!counts.length) $('count-list').append(el('li', 'hint', 'Henüz sayım yok.'));
    drawFloors(counts, products, floor, openCount);
    return;
  }

  const rows = count.rows.filter((r) => !floor || r.floor === floor).sort(newestFirst);
  press('floors', $('floors').querySelector(`[data-floor="${floor}"]`));
  $('say').hidden = !floor;
  $('floor-totals').hidden = $('count-all').hidden = Boolean(floor);
  if (!floor) {
    $('floor-totals').replaceChildren(...[1, 2, 3].map((f) => {
      const own = count.rows.filter((r) => r.floor === f), li = el('li', 'move');
      const left = el('span', 'item-name', `${f}. kat (${f === 1 ? 'dükkân' : 'depo'})`);
      left.append(el('span', 'code', `${own.length} satır`));
      li.append(left, el('strong', 'item-price', formatPrice(sumValue(own))));
      return li;
    }));
  }
  $('stock-undo').hidden = !count.transfer;
  $('count-scope').textContent = floor ? `${floor}. kat (satış)` : 'Toplam (satış)';
  const missing = rows.filter((r) => rowValue(r) == null);
  openReceived = count.rows.filter((r) => r.received).length;
  $('stock-open').hidden = Boolean(count.manual); // sayım değil, yalnız fark; stok buna eşitlenmez
  $('count-name').textContent = count.name;
  $('count-time').textContent = `${count.autoName ? `${count.autoName}, saat` : 'Saat'} ${countSpan(count)}`;
  $('count-value').textContent = formatPrice(sumValue(rows));
  $('count-kinds').textContent = rows.length;
  $('count-missing').textContent = missing.length ? `(${missing.length})` : '';
  $('count-note').textContent = missing.length
    ? `${missing.length} satır toplamda yok, çünkü fiyatı ya da koli içi adedi eksik.` : '';
  const shown = onlyMissing ? missing : rows;
  $('count-rows').replaceChildren(...shown.map(rowItem));
  if (!shown.length) $('count-rows').append(el('li', 'hint', rows.length ? 'Eksik satır yok.' : floor ? `${floor}. katta saydıkların burada listelenecek.` : 'Henüz satır yok.'));
  drawPreview();
}
async function startNew() {
  const day = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
  navigator.storage?.persist?.().catch(() => {});
  if (await saving(null, async () => setOpen(await startCount(day)))) {
    drawDepo();
    scrollTo(0, 0);
  }
}
$('count-start').onclick = startNew;
$('count-rename').onclick = async () => {
  const count = (await listCounts()).find((c) => c.id === openId);
  if (!count) return;
  $('rename-name').value = count.name;
  $('rename-name').placeholder = count.autoName ?? count.name;
  showError('rename-error');
  $('rename').showModal();
  $('rename-name').select();
};
$('rename-form').onsubmit = async (e) => {
  e.preventDefault();
  if (!await saving('rename-error', () => renameCount(openId, $('rename-name').value.trim()))) return;
  $('rename').close();
  changed();
};
$('count-back').onclick = () => { setOpen(null); drawDepo(); };
function setFloor(f) {
  floor = f;
  localStorage.setItem(FLOOR_KEY, f);
}
for (const id of ['floors', 'home-floors']) {
  $(id).querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      if (listening) stopListening();
      setFloor(Number(b.dataset.floor));
      drawDepo();
    };
  });
}
function openCount(id, f = floor) {
  setOpen(id);
  setFloor(f);
  drawDepo();
  scrollTo(0, 0);
}
// Depo girişi: katlardaki toplam ya da sayım listesi
$('home-tabs').querySelectorAll('button').forEach((b) => {
  b.onclick = () => {
    press('home-tabs', b);
    $('home-stock').hidden = b.dataset.home !== 'stock';
    $('home-counts').hidden = b.dataset.home !== 'counts';
  };
});
$('home-search').oninput = drawDepo;
// Eski sayıma yazmaz, yeni sayım açar. Eskisine eklemek isteyen onu Sayımlar'dan açar.
$('home-add').onclick = startNew;
export function depoHome() { setOpen(null); }
$('count-filter').querySelectorAll('button').forEach((b) => {
  b.onclick = () => { onlyMissing = Boolean(b.dataset.missing); press('count-filter', b); drawDepo(); };
});
confirmTap($('count-delete'), async () => {
  let gone;
  if (!await saving(null, async () => { gone = await removeCount(openId); })) return;
  setOpen(null);
  toast(gone.changed ? `Sayım silindi, ${gone.changed} ürünün stoğu düştü` : 'Sayım silindi',
    async () => { if (await saving(null, () => restoreCount(gone))) changed(); });
  changed();
}, () => {
  const n = openReceived;
  return `Bu sayımdaki mal stoktan da düşecek${n ? ` (${n} “Mal geldi” dahil)` : ''}. Tekrar dokun`;
});

/* Satır: kapalıyken özet, dokununca altında ayrıntı */
let expandedId = null;
const rowThumb = (r) => thumb(r.barcode ?? photoKey(r.name), r.name, r.barcode ? photoKey(r.name) : undefined);
const missingParts = (r) =>
  [totalUnits(r) == null && 'koli içi adet', r.priceKurus == null && 'fiyat'].filter(Boolean).join(' ve ');

function rowItem(r) {
  const li = el('li', 'count-item');
  glow(li, `r:${r.id}`, 'depo');
  const units = totalUnits(r), value = rowValue(r), lacks = missingParts(r);
  const head = button('', () => {
    expandedId = expandedId === r.id ? null : r.id;
    for (const item of $('count-rows').children) item.toggleOpen?.(item === li && expandedId === r.id);
  }, 'count-head');
  const left = el('span', 'item-name', r.name);
  const amounts = el('span', 'amounts');
  if (!floor) amounts.append(el('span', 'amount floor', `${r.floor}. kat`));
  if (r.cases) amounts.append(el('span', 'amount', quantityText({ cases: r.cases, units: 0 })));
  if (r.units || !r.cases) amounts.append(el('span', 'amount', `${r.units} adet`));
  left.append(amounts);
  if (lacks) left.append(el('span', 'code error', `Eksik: ${lacks}`));
  if (r.old) left.append(el('span', 'code', 'Sonra yeniden sayıldı, stoğa girmiyor'));
  const right = el('span', 'item-price', value == null ? '' : formatPrice(value));
  head.append(rowThumb(r), left, right, el('span', 'chevron'));

  const body = el('div', 'count-body');
  li.toggleOpen = (open) => {
    head.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    // Ayrıntı ancak açılınca çizilir; yüzlerce satırda liste hafif kalır.
    if (open && !body.firstChild) body.append(...rowDetails(r, units, value, lacks));
  };
  li.append(head, body);
  li.toggleOpen(expandedId === r.id);
  return li;
}

function rowDetails(r, units, value, lacks) {
  const photo = rowThumb(r);
  photo.classList.add('large');
  const facts = el('dl');
  const fact = (label, text, className) => {
    const div = el('div', className);
    div.append(el('dt', '', label), el('dd', text == null ? 'error' : '', text ?? 'Eksik'));
    facts.append(div);
  };
  if (r.cases) {
    fact('Koli', String(r.cases).replace('.', ','));
    fact('Bir kolide', r.caseSize && `${r.caseSize} adet`);
  }
  if (r.units || !r.cases) fact(r.cases ? 'Ayrıca tek tek' : 'Adet', `${r.units} adet`);
  if (r.cases) fact('Toplam adet', units == null ? null : `${units} adet`);
  fact('Tanesi', r.priceKurus == null ? null : formatPrice(r.priceKurus));
  fact('Tutar', value == null ? null : formatPrice(value), 'sum');
  const top = el('div', 'count-detail');
  top.append(photo, facts);

  const actions = el('div', 'row');
  actions.append(button('Sil', () => deleteRow(r), 'danger'),
    button('Fotoğraf', () => { photoRow = r; $('row-photo').click(); }),
    button(lacks ? 'Eksikleri yaz' : 'Düzenle', () => openRow(r), 'primary'));
  const parts = [top];
  if (r.received) parts.push(el('p', 'hint', `Mal geldi: ${formatTime(r.at)}`));
  const match = el('div', 'match');
  drawMatch(match, r).catch(console.error);
  parts.push(match);
  return [...parts, actions];
}
// Bağlı ürünü yazar; bağlı değilse adı benzeyen ürünleri tek dokunuşla bağlamak için gösterir.
async function drawMatch(box, r) {
  const products = await allProducts();
  const linked = products.find((p) => p.barcode === r.barcode);
  if (linked) return box.append(el('p', 'hint', `Stoğa eklendiği ürün: ${linked.name}`));
  const near = suggest(r.name, known, 5);
  box.append(el('p', 'hint', near.length
    ? 'Ürünler’deki stoğa eklenmedi. Hangi ürün olduğunu seç:' : 'Ürünler’de karşılığı yok, stoğa eklenmedi. Düzenle’den seçebilirsin.'));
  for (const p of near) {
    box.append(button(p.name, async () => {
      if (await saving(null, () => saveCountRow({ ...r, barcode: p.barcode, noMatch: false }))) changed();
    }, 'wide'));
  }
}
async function deleteRow(row, errorId = null) {
  if (!await saving(errorId, () => removeCountRows([row.id]))) return false;
  toast(`${row.name} silindi`, async () => { if (await saving(null, () => saveCountRow(row))) changed(); });
  changed();
  return true;
}
let photoRow = null;
$('row-photo').onchange = async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file || !photoRow) return;
  const row = photoRow;
  let photo;
  try { photo = await shrinkPhoto(file); } catch { return toast('Bu fotoğraf açılamadı. Başka bir tane dene.'); }
  // Kayıtlı ürüne bağlıysa ürünün fotoğrafı değişir, her ekranda aynı görünür.
  if (await saving(null, () => savePhoto(row.barcode ?? photoKey(row.name), photo))) changed();
};

/* Söyleyerek ya da yazarak ekleme */
const setText = (text) => {
  $('say-text').value = text;
  localStorage.setItem(DRAFT_KEY, text);
  drawPreview();
};
// Kutudaki ad için dokunarak seçilen ürünler: ad -> barkod
const chosen = new Map();
function findProduct(name) {
  const key = nameKey(name), code = chosen.get(key) ?? learned.get(key);
  return known.find((k) => k.product.barcode === code)?.product ?? matchProduct(name, known);
}
function drawPicks(rows, rest) {
  // Miktarı söylenmemiş ad önce gelir; yoksa hangi ürün olduğu belli olmayan ilk satır sorulur.
  let name = rest, near = rest ? suggest(rest, known, 6) : [];
  for (const r of rest ? [] : rows) {
    if (findProduct(r.name)) continue;
    name = r.name;
    near = suggest(name, known, 6);
    if (near.length) break;
  }
  $('say-picks').replaceChildren(...near.map((p) => {
    const b = button('', () => {
      if (rest) return openRow(null, p);
      chosen.set(nameKey(name), p.barcode);
      drawPreview();
    }, 'pick');
    b.append(thumb(p.barcode, p.name), el('span', 'item-name', p.name));
    return b;
  }));
  $('say-pick-title').textContent = !near.length ? '' : rest ? 'Ürüne dokun, kaç koli ya da adet olduğunu yaz:' : `“${name}” hangisi? Dokunup seç:`;
  return near.length;
}
function drawPreview() {
  const { rows, rest } = parseCount($('say-text').value);
  $('say-preview').replaceChildren(...rows.map((r) => {
    const li = el('li', 'move');
    const extra = [r.caseSize && `kolide ${r.caseSize}`, r.priceKurus && `tanesi ${formatPrice(r.priceKurus)}`].filter(Boolean).join(', ');
    const left = el('span', 'item-name', r.name);
    const product = findProduct(r.name);
    if (product && product.name !== r.name) left.append(el('span', 'code', `Ürün: ${product.name}`));
    if (extra) left.append(el('span', 'code', extra));
    li.append(left, el('strong', 'item-price', quantityText(r)));
    return li;
  }));
  const picks = drawPicks(rows, rest);
  $('say-rest').textContent = rest && !picks ? `Anlaşılmayan: “${rest}”. Önce miktarı, sonra adını söyle: 2 koli şeker.` : '';
  $('say-add').hidden = !rows.length;
  $('say-add').textContent = `${floor}. kata ekle (${rows.length})`;
}
$('say-text').oninput = () => {
  localStorage.setItem(DRAFT_KEY, $('say-text').value);
  drawPreview();
};
// Eklenenler kutudan silinir, anlaşılmayan kısım düzeltilsin diye kalır.
async function commit(text) {
  const { rows, rest } = parseCount(text);
  if (!rows.length || !openId || !floor) return false;
  const target = floor;
  let ids;
  if (!await saving(null, async () => { ids = await addCountRows(openId, rows.map((r) => ({ ...r, floor: target, barcode: findProduct(r.name)?.barcode }))); })) return false;
  setText(rest);
  markNew(ids.map((id) => `r:${id}`));
  toast(`${target}. kat: ${rows.length === 1 ? `${rows[0].name}, ${quantityText(rows[0])}` : `${rows.length} satır eklendi`}`,
    async () => { if (await saving(null, () => removeCountRows(ids))) changed(); });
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
let editing = null, linkBefore = '';
let fromBox = false; // kutudaki öneriden açıldı
async function openRow(row, product) {
  editing = row;
  $('row-title').textContent = row ? 'Satırı düzelt' : 'Elle ekle';
  $('row-floor').value = String(row?.floor ?? (floor || 1));
  fromBox = Boolean(product);
  $('row-name').value = row?.name ?? product?.name ?? '';
  $('row-cases').value = row?.cases ? String(row.cases).replace('.', ',') : '';
  $('row-units').value = row?.units || '';
  $('row-size').value = row?.caseSize ?? product?.caseSize ?? '';
  const price = row ? row.priceKurus : product?.priceKurus;
  $('row-price').value = price != null ? priceInput(price) : '';
  $('row-delete').hidden = !row;
  showError('row-error');
  const products = (await allProducts()).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  $('row-link').replaceChildren(new Option(row ? 'Bağlı değil' : 'Adından bul', ''), ...products.map((p) => new Option(p.name, p.barcode)));
  $('row-link').value = products.some((p) => p.barcode === row?.barcode) ? row.barcode : '';
  linkBefore = $('row-link').value;
  if (product) $('row-link').value = product.barcode;
  $('count-row').showModal();
  if (product) $('row-cases').focus();
}
$('row-add').onclick = () => openRow(null);
$('row-form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('row-name').value.trim();
  const casesText = $('row-cases').value.trim().replace(',', '.');
  const cases = casesText ? Number(casesText) : 0;
  const units = optionalCount($('row-units').value);
  const caseSize = optionalCount($('row-size').value);
  const priceKurus = optionalPrice($('row-price').value);
  if (!name) return showError('row-error', 'Ürün adını yaz.');
  if (!/^\d{0,5}(\.\d{1,2})?$/.test(casesText) || units === undefined || units < 0) {
    return showError('row-error', 'Koli ve adedi 12 gibi yaz.');
  }
  if (!cases && !units) return showError('row-error', 'Koli ya da adet yaz.');
  if (caseSize === undefined || (caseSize !== null && caseSize < 1)) return showError('row-error', 'Koli içi adedi 24 gibi yaz ya da boş bırak.');
  if (priceKurus === undefined) return showError('row-error', 'Fiyatı 24,50 gibi yaz ya da boş bırak.');
  const link = $('row-link').value;
  const values = { floor: Number($('row-floor').value), name, cases, units: units ?? 0, caseSize, priceKurus };
  if (link !== linkBefore) Object.assign(values, { barcode: link || null, noMatch: !link });
  let ids = [];
  const ok = await saving('row-error', async () => {
    if (editing) await saveCountRow({ ...editing, ...values }); else ids = await addCountRows(openId, [values]);
  });
  if (!ok) return;
  if (ids.length) markNew(ids.map((id) => `r:${id}`));
  if (fromBox && !parseCount($('say-text').value).rows.length) setText('');
  $('count-row').close();
  changed();
};
confirmTap($('row-delete'), async () => {
  if (await deleteRow(editing, 'row-error')) $('count-row').close();
}, 'Silmek için tekrar dokun');

/* Excel: Türkçe Excel noktalı virgül ve virgüllü ondalık bekler */
$('count-export').onclick = async () => {
  const count = (await listCounts()).find((c) => c.id === openId);
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const num = (v) => (v == null ? '' : String(v).replace('.', ','));
  const money = (k) => (k == null ? '' : priceInput(k));
  const lines = [['Kat', 'Ürün', 'Koli', 'Adet', 'Koli içi', 'Toplam adet', 'Satış fiyatı (TL)', 'Tutar (TL)', 'Sayıldı'].map(cell).join(';'),
    ...count.rows.sort((a, b) => a.floor - b.floor || a.name.localeCompare(b.name, 'tr') || a.at - b.at).map((r) =>
      [r.floor, cell(r.name), num(r.cases), num(r.units), num(r.caseSize), num(totalUnits(r)), money(r.priceKurus), money(rowValue(r)), cell(formatTime(r.at))].join(';')),
    ['', cell('Toplam'), '', '', '', '', '', money(sumValue(count.rows)), ''].join(';')];
  await shareFile(new File([`\ufeff${lines.join('\r\n')}`], `${count.name.replace(/[\\/:*?"<>|]/g, '-')}.csv`, { type: 'text/csv' }));
};

/* Stoklara aktarma ve geri alma: önce neyin değişeceğini göster, sonra yaz */
let plan = [], undoing = false;
const NAMES_SHOWN = 8;
const nameList = (names) => names.slice(0, NAMES_SHOWN).join(', ') + (names.length > NAMES_SHOWN ? ` ve ${names.length - NAMES_SHOWN} tane daha` : '');
function drawStockButton() {
  const n = $('stock-list').querySelectorAll('input:checked').length;
  $('stock-apply').hidden = !plan.length;
  $('stock-apply').disabled = !n;
  $('stock-apply').textContent = undoing ? `${n} ürünü geri al` : `${n} ürünün stoğunu değiştir`;
}
$('stock-open').onclick = () => openStock(false);
$('stock-undo').onclick = () => openStock(true);
async function openStock(undo) {
  const { changes, incomplete, unmatched, emptyFloors } = undo
    ? { changes: await planUndo(openId), incomplete: [], unmatched: [], emptyFloors: [] } : await planStock(openId);
  plan = changes;
  undoing = undo;
  $('stock-title').textContent = undo ? 'Eşitlemeyi geri al' : 'Stoğu sayıma eşitle';
  $('stock-help').textContent = undo
    ? 'Soldaki sayı şimdiki stok, sağdaki geri alınca olacak stok. Eşitlemeden sonra yaptığın satışlar korunur.'
    : 'Soldaki sayı şimdiki stok, sağdaki yeni stok. Yeni stok, üç katta saydıklarının toplamıdır, eskisinin yerine yazılır. Satışlar sayımdan düşmez, bu yüzden sayımı bitirir bitirmez yap. İşaretini kaldırdığın ürünün stoğu değişmez.';
  $('stock-list').replaceChildren(...changes.map((c, i) => {
    const li = el('li'), label = el('label', 'stock-line'), box = el('input');
    box.type = 'checkbox';
    box.checked = true;
    box.value = i;
    box.onchange = drawStockButton;
    const name = el('span', 'item-name', c.name);
    if (c.floors) name.append(el('span', 'code', c.floors.map((n, f) => n && `${f + 1}. kat: ${n}`).filter(Boolean).join(', ')));
    label.append(box, name, el('span', 'item-price', `${c.from ?? 'yok'} → ${c.to ?? 'yok'}`));
    li.append(label);
    return li;
  }));
  if (!changes.length) $('stock-list').append(el('li', 'hint', undo ? 'Geri alınacak ürün yok.' : 'Stoklar zaten sayımla aynı.'));
  $('stock-skipped').textContent = [
    incomplete.length && `Koli içi adedi eksik olduğu için eşitlenmeyecek: ${nameList(incomplete)}.`,
    unmatched.length && `Ürünler’de karşılığı bulunmadığı için eşitlenmeyecek: ${nameList(unmatched)}.`,
  ].filter(Boolean).join(' ');
  $('stock-empty').textContent = emptyFloors.length && changes.length
    ? `${emptyFloors.map((f) => `${f}.`).join(' ve ')} katta hiç sayım yok. Orada mal varsa önce onu say, yoksa stok eksik yazılır.` : '';
  showError('stock-error');
  drawStockButton();
  $('stock').showModal();
}
$('stock-apply').onclick = async () => {
  const chosen = [...$('stock-list').querySelectorAll('input:checked')].map((b) => plan[b.value]);
  $('stock-apply').disabled = true;
  const action = () => (undoing ? undoStock(openId, chosen.map((c) => c.barcode)) : applyStock(openId, chosen));
  if (await saving('stock-error', action)) {
    $('stock').close();
    toast(undoing ? `${chosen.length} ürün geri alındı` : `${chosen.length} ürünün stoğu güncellendi`);
    changed();
  } else drawStockButton();
};

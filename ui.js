import { ting } from './ses.js';

export const $ = (id) => document.getElementById(id);
export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
export const button = (text, onclick, className) => {
  const b = el('button', className, text);
  b.type = 'button';
  b.onclick = onclick;
  return b;
};

export const icon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
};
// Yan yana seçeneklerden birini işaretler.
export const press = (group, chosen) =>
  $(group).querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === chosen)));

// Yeni eklenen kayıt: zil çalar, göründüğü her listede 5 saniye yeşil çerçeveyle durur.
const fresh = new Map(); // anahtar -> { born, seen: yer -> ilk çizildiği an }
export function markNew(keys, quiet = false) {
  for (const key of keys) fresh.set(key, { born: Date.now(), seen: new Map() });
  if (!quiet) ting();
}
export function glow(node, key, place) {
  const f = fresh.get(key), now = Date.now();
  if (!f) return;
  if (!f.seen.has(place)) {
    if (now - f.born > 60000) return;
    f.seen.set(place, now);
  }
  const age = now - f.seen.get(place);
  if (age >= 5000) return;
  node.classList.add('fresh');
  node.style.animationDelay = `-${age}ms`; // liste yeniden çizilse de süre baştan başlamaz
}

// Veri değişince ekranda açık olan sekme kendini yeniler.
export const changed = () => document.dispatchEvent(new Event('data-changed'));

let toastTimer;
// undo verilirse yanında Geri al düğmesi çıkar ve yazı daha uzun kalır.
export function toast(text, undo) {
  $('toast').replaceChildren(el('span', '', text));
  if (undo) $('toast').append(button('Geri al', () => { $('toast').hidden = true; undo(); }));
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, undo ? 8000 : 2500);
}

// Geri dönüşü olmayan işler iki dokunuş ister.
export function confirmTap(b, action, question = 'Emin misin? Tekrar dokun') {
  const label = b.textContent;
  let armed = false;
  b.onclick = () => {
    if (armed) { armed = false; b.textContent = label; action(); return; }
    armed = true;
    b.textContent = typeof question === 'function' ? question() : question;
    setTimeout(() => { if (armed) { armed = false; b.textContent = label; } }, 4000);
  };
}

export function showError(id, text) {
  $(id).textContent = text ?? '';
  $(id).hidden = !text;
}
export async function saving(errorId, action) {
  try { await action(); return true; } catch (err) {
    console.error(err);
    const text = 'Kaydedilemedi. Telefonda boş yer olduğundan emin olup tekrar dene.';
    if (errorId) showError(errorId, text); else toast(text);
    return false;
  }
}

document.addEventListener('click', (e) => {
  if (e.target.matches?.('[data-close]')) e.target.closest('dialog').close();
});

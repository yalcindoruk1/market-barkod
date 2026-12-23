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

// Veri değişince ekranda açık olan sekme kendini yeniler.
export const changed = () => document.dispatchEvent(new Event('data-changed'));

let toastTimer;
export function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2500);
}

// Geri dönüşü olmayan işler iki dokunuş ister.
export function confirmTap(b, action, question = 'Emin misin? Tekrar dokun') {
  const label = b.textContent;
  let armed = false;
  b.onclick = () => {
    if (armed) { armed = false; b.textContent = label; action(); return; }
    armed = true;
    b.textContent = question;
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

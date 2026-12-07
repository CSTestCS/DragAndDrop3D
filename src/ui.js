// Small DOM helpers: element builder, modals and toasts.

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked') e.checked = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export function toast(msg, type = '', ms = 3200) {
  const t = el('div', { class: 'toast ' + type }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

/**
 * Show a modal. `body` is a node; buttons: [{label, value, primary}].
 * Resolves with the clicked button's value (or null when dismissed with Escape).
 */
export function modal(title, body, buttons = [{ label: 'OK', value: true, primary: true }]) {
  return new Promise((resolve) => {
    const root = document.getElementById('modalRoot');
    const close = (v) => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
        const primary = buttons.find((b) => b.primary);
        if (primary) { e.preventDefault(); e.stopPropagation(); close(primary.value); }
      }
    };
    const backdrop = el('div', { class: 'modal-backdrop' },
      el('div', { class: 'modal' },
        el('h3', {}, title),
        body,
        el('div', { class: 'modal-buttons' }, buttons.map((b) => el('button', { class: b.primary ? 'primary' : '', onclick: () => close(b.value) }, b.label)))));
    root.append(backdrop);
    document.addEventListener('keydown', onKey, true);
    const first = backdrop.querySelector('input, select');
    if (first) setTimeout(() => { first.focus(); first.select?.(); }, 0);
  });
}

export async function promptText(title, label, value = '') {
  const input = el('input', { type: 'text', value });
  const ok = await modal(title, el('div', { class: 'field' }, el('label', {}, label), input), [
    { label: 'Cancel', value: false },
    { label: 'OK', value: true, primary: true },
  ]);
  return ok ? input.value.trim() : null;
}

export async function confirmDialog(title, message, okLabel = 'OK') {
  return !!(await modal(title, el('p', {}, message), [
    { label: 'Cancel', value: false },
    { label: okLabel, value: true, primary: true },
  ]));
}

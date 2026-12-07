// File access: native dialogs in the desktop app, browser fallbacks otherwise.
const api = globalThis.nativeApi;
export const isDesktop = !!api;

export function base64ToText(b64) {
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

export function dataURLToBase64(url) {
  return url.slice(url.indexOf(',') + 1);
}

/** Returns {name, path, data} or null. encoding: 'utf8' | 'base64'. */
export async function openFile(filters, encoding = 'utf8') {
  if (api) return api.open(filters, encoding);
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = filters.flatMap((f) => f.extensions.map((e) => '.' + e)).join(',');
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => {
        const res = reader.result;
        resolve({ name: file.name, path: null, data: encoding === 'base64' ? dataURLToBase64(res) : res });
      };
      if (encoding === 'base64') reader.readAsDataURL(file);
      else reader.readAsText(file);
    };
    input.click();
  });
}

export async function readPath(path, encoding = 'utf8') {
  if (!api) throw new Error('Not available in browser');
  return api.read(path, encoding);
}

/** Save with a dialog. Returns {path, name} or null. */
export async function saveFile(defaultName, filters, data, encoding = 'utf8') {
  if (api) return api.save(defaultName, filters, data, encoding);
  download(defaultName, data, encoding);
  return { path: null, name: defaultName };
}

export async function writePath(path, data, encoding = 'utf8') {
  if (api && path) return api.write(path, data, encoding);
  return saveFile(path || 'file', [], data, encoding);
}

/** Write a file next to an already saved file (e.g. texture beside an FBX). */
export async function saveSibling(savedPath, newName, data, encoding = 'utf8') {
  if (api && savedPath) {
    const p = await api.sibling(savedPath, newName);
    return api.write(p, data, encoding);
  }
  download(newName, data, encoding);
  return { path: null, name: newName };
}

function download(name, data, encoding) {
  const blob = encoding === 'base64'
    ? new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))])
    : new Blob([data], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

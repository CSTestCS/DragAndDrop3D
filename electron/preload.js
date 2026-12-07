const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nativeApi', {
  open: (filters, encoding) => ipcRenderer.invoke('fs:open', { filters, encoding }),
  read: (filePath, encoding) => ipcRenderer.invoke('fs:read', { filePath, encoding }),
  save: (defaultPath, filters, data, encoding) => ipcRenderer.invoke('fs:save', { defaultPath, filters, data, encoding }),
  write: (filePath, data, encoding) => ipcRenderer.invoke('fs:write', { filePath, data, encoding }),
  sibling: (filePath, newName) => ipcRenderer.invoke('fs:sibling', { filePath, newName }),
  initialPath: () => ipcRenderer.invoke('app:initial-path'),
  onOpenPath: (cb) => ipcRenderer.on('app:open-path', (_e, p) => cb(p)),
  onRequestClose: (cb) => ipcRenderer.on('app:request-close', () => cb()),
  confirmClose: () => ipcRenderer.invoke('app:confirm-close'),
});

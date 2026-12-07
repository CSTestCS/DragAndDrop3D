// Electron main process: window creation and native file dialogs.
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

let win = null;
let pendingOpenPath = null;

function fileArgFrom(argv) {
  return argv.slice(1).find((a) => /\.dd3d$/i.test(a) && fs.existsSync(a)) || null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 950,
    minWidth: 1000,
    minHeight: 600,
    backgroundColor: '#1e1f24',
    title: 'DragAndDrop3D',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
  // Ask the renderer before closing if there are unsaved changes.
  let allowClose = false;
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('app:request-close');
  });
  ipcMain.removeHandler('app:confirm-close');
  ipcMain.handle('app:confirm-close', () => {
    allowClose = true;
    win.close();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const f = fileArgFrom(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (f) win.webContents.send('app:open-path', f);
    }
  });
  pendingOpenPath = fileArgFrom(process.argv);
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}

function readResult(filePath, encoding) {
  const buf = fs.readFileSync(filePath);
  return {
    path: filePath,
    name: path.basename(filePath),
    data: encoding === 'base64' ? buf.toString('base64') : buf.toString('utf8'),
  };
}

ipcMain.handle('app:initial-path', () => {
  const p = pendingOpenPath;
  pendingOpenPath = null;
  return p;
});

ipcMain.handle('fs:open', async (_e, { filters, encoding }) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths.length) return null;
  return readResult(r.filePaths[0], encoding);
});

ipcMain.handle('fs:read', async (_e, { filePath, encoding }) => readResult(filePath, encoding));

ipcMain.handle('fs:save', async (_e, { defaultPath, filters, data, encoding }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath, filters });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, encoding === 'base64' ? Buffer.from(data, 'base64') : data);
  return { path: r.filePath, name: path.basename(r.filePath) };
});

ipcMain.handle('fs:write', async (_e, { filePath, data, encoding }) => {
  fs.writeFileSync(filePath, encoding === 'base64' ? Buffer.from(data, 'base64') : data);
  return { path: filePath, name: path.basename(filePath) };
});

ipcMain.handle('fs:sibling', async (_e, { filePath, newName }) => path.join(path.dirname(filePath), newName));

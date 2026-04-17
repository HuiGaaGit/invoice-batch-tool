const fs = require('fs/promises');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { DEFAULT_CONFIG, runWorkflow, verifyFromSummary } = require('../src/workflow');

let mainWindow = null;
let activeWorkflow = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 980,
    minWidth: 1280,
    minHeight: 840,
    backgroundColor: '#0d1419',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, '发票整理台.html'));
}

function sendWorkflowEvent(sender, payload) {
  sender.send('workflow:event', payload);
}

function getDialogOwner(event) {
  return BrowserWindow.fromWebContents(event.sender) || mainWindow;
}

ipcMain.handle('config:get-default', async () => DEFAULT_CONFIG);

ipcMain.handle('dialog:pick-folder', async (event, currentPath = '') => {
  const result = await dialog.showOpenDialog(getDialogOwner(event), {
    defaultPath: currentPath || undefined,
    properties: ['openDirectory', 'createDirectory']
  });
  return result.canceled ? '' : (result.filePaths[0] || '');
});

ipcMain.handle('dialog:pick-summary', async (event, currentPath = '') => {
  const result = await dialog.showOpenDialog(getDialogOwner(event), {
    defaultPath: currentPath || undefined,
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  return result.canceled ? '' : (result.filePaths[0] || '');
});

ipcMain.handle('dialog:pick-adapter', async (event, currentPath = '') => {
  const result = await dialog.showOpenDialog(getDialogOwner(event), {
    defaultPath: currentPath || undefined,
    filters: [{ name: 'JavaScript', extensions: ['js', 'cjs', 'mjs'] }],
    properties: ['openFile']
  });
  return result.canceled ? '' : (result.filePaths[0] || '');
});

ipcMain.handle('dialog:pick-storage-state', async (event, currentPath = '') => {
  const result = await dialog.showOpenDialog(getDialogOwner(event), {
    defaultPath: currentPath || undefined,
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  return result.canceled ? '' : (result.filePaths[0] || '');
});

ipcMain.handle('shell:open-path', async (_event, targetPath) => shell.openPath(targetPath));

ipcMain.handle('summary:load', async (_event, summaryPath) => {
  const text = await fs.readFile(summaryPath, 'utf8');
  return JSON.parse(text);
});

ipcMain.handle('workflow:run', async (event, config) => {
  if (activeWorkflow) {
    throw new Error('已有任务正在运行，请等待当前任务结束。');
  }

  activeWorkflow = true;
  try {
    const result = await runWorkflow(config, {
      onEvent(payload) {
        sendWorkflowEvent(event.sender, payload);
      }
    });
    return result;
  } finally {
    activeWorkflow = false;
  }
});

ipcMain.handle('workflow:verify-from-summary', async (event, payload) => {
  if (activeWorkflow) {
    throw new Error('已有任务正在运行，请等待当前任务结束。');
  }

  activeWorkflow = true;
  try {
    const result = await verifyFromSummary(payload.summaryPath, payload.config, {
      onEvent(data) {
        sendWorkflowEvent(event.sender, data);
      }
    });
    return result;
  } finally {
    activeWorkflow = false;
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

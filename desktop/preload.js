const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('invoiceApp', {
  getDefaultConfig: () => ipcRenderer.invoke('config:get-default'),
  pickFolder: (currentPath) => ipcRenderer.invoke('dialog:pick-folder', currentPath),
  pickSummary: (currentPath) => ipcRenderer.invoke('dialog:pick-summary', currentPath),
  pickAdapter: (currentPath) => ipcRenderer.invoke('dialog:pick-adapter', currentPath),
  pickStorageState: (currentPath) => ipcRenderer.invoke('dialog:pick-storage-state', currentPath),
  openPath: (targetPath) => ipcRenderer.invoke('shell:open-path', targetPath),
  runWorkflow: (config) => ipcRenderer.invoke('workflow:run', config),
  verifyFromSummary: (payload) => ipcRenderer.invoke('workflow:verify-from-summary', payload),
  loadSummary: (summaryPath) => ipcRenderer.invoke('summary:load', summaryPath),
  onWorkflowEvent: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('workflow:event', listener);
    return () => ipcRenderer.removeListener('workflow:event', listener);
  }
});

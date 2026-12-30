const { contextBridge, ipcRenderer } = require('electron');
const channels = ['progress', 'log', 'exit', 'signin', 'state', 'update'];
contextBridge.exposeInMainWorld('ashlar', {
  call: (name, ...args) => ipcRenderer.invoke('api', name, ...args),
  on: (channel, listener) => { if (channels.includes(channel)) ipcRenderer.on(channel, (_event, data) => listener(data)); },
});

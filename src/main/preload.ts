const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('orbyt', {
  send: (channel: string, ...args: any[]) => {
    ipcRenderer.send(channel, ...args);
  },
  invoke: (channel: string, ...args: any[]) => {
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, callback: (...args: any[]) => void) => {
    const sub = (_event: any, ...args: any[]) => callback(...args);
    ipcRenderer.on(channel, sub);
    return () => {
      ipcRenderer.removeListener(channel, sub);
    };
  },
});

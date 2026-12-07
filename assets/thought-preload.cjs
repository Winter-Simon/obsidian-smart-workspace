// A sandboxed thought window can only send commands and receive projections.
// Vault/filesystem access stays in the plugin that created this webContents.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("smartThought", {
  send: (command) => ipcRenderer.send("sws-thought-command", command),
  onState: (listener) => {
    const receive = (_event, state) => listener(state);
    ipcRenderer.on("sws-thought-state", receive);
    return () => ipcRenderer.removeListener("sws-thought-state", receive);
  }
});

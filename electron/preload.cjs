const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApi", {
  onAppShortcut: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, shortcut) => callback(shortcut);
    ipcRenderer.on("app-shortcut", listener);
    return () => ipcRenderer.removeListener("app-shortcut", listener);
  },
  chooseSshKey: () => ipcRenderer.invoke("choose-ssh-key"),
  chooseDatabaseFile: (extensions) => ipcRenderer.invoke("choose-database-file", extensions),
  onRefreshDataShortcut: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = () => callback();
    ipcRenderer.on("refresh-data-shortcut", listener);
    return () => ipcRenderer.removeListener("refresh-data-shortcut", listener);
  },
  onCloseTabShortcut: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = () => callback();
    ipcRenderer.on("close-tab-shortcut", listener);
    return () => ipcRenderer.removeListener("close-tab-shortcut", listener);
  },
  onNewTabShortcut: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = () => callback();
    ipcRenderer.on("new-tab-shortcut", listener);
    return () => ipcRenderer.removeListener("new-tab-shortcut", listener);
  },
  closeWindow: () => ipcRenderer.send("close-window-shortcut")
});

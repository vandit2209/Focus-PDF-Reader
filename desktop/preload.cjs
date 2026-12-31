/** The only things a page in the app can ask of the app itself. */
const { contextBridge, ipcRenderer, webUtils } = require("electron");
const listen = channel => action => { ipcRenderer.on(channel, (_event, value) => action(value)); };
contextBridge.exposeInMainWorld("marginApp", {
  /** The page is ready to open PDFs. Answers with { version, platform, updates }. */
  hello: () => ipcRenderer.invoke("margin:hello"),
  /** Which PDF is open: its id, "" for one without a file, or null for none. */
  report: open => ipcRenderer.invoke("margin:report", open),
  /** Tells the app, not the page, where a dropped file is. Made-up files have no path. */
  offer: file => {
    const path = webUtils.getPathForFile(file);
    return path ? ipcRenderer.invoke("margin:offer", path) : Promise.resolve();
  },
  update: action => ipcRenderer.invoke("margin:update", String(action)),
  /** What is new in the version that can be installed, as Markdown; "" when there is none. */
  notes: () => ipcRenderer.invoke("margin:notes"),
  uninstall: () => ipcRenderer.invoke("margin:uninstall"),
  /** The marks of the open PDF are safe: "kept" beside it, then "done" once in the file. */
  left: stage => ipcRenderer.invoke("margin:left", String(stage)),
  onOpen: listen("margin:open"),
  onCommand: listen("margin:command"),
  onLeave: listen("margin:leave"),
  onUpdate: listen("margin:updates"),
});

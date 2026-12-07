// What the knitted window may ask of the app: its updates, and no more. main.mjs answers
// only knitted's own page, on the server it started (sandboxed, so this is CommonJS).
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload can only require
const { contextBridge, ipcRenderer } = require("electron");

const update = (verb) => ipcRenderer.invoke("knitted:update", verb);

contextBridge.exposeInMainWorld("knittedDesktop", {
  platform: process.platform,
  // Updates (Updates.tsx: the version by the logo, the card at the foot of the sidebar, Settings, About).
  update: {
    state: () => update("state"),
    check: () => update("check"),
    // Update: download, check its SHA-256, and restart once no knit is running.
    install: () => update("update"),
    cancel: () => update("cancel"),
    restart: (whenIdle) => update(whenIdle ? "restart-idle" : "restart"),
    dismiss: () => update("dismiss"),
    /** Look for new versions by itself, or not: the person's answer. */
    auto: (on) => update(on ? "auto-on" : "auto-off"),
    onChange: (cb) => {
      const h = (_e, v) => cb(v);
      ipcRenderer.on("knitted:update", h);
      return () => ipcRenderer.removeListener("knitted:update", h);
    },
  },
});

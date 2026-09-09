import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("omnexusAI", {
  generate: (prompt: string) => ipcRenderer.invoke("ai:generate", prompt),
});

contextBridge.exposeInMainWorld("omnexusFiles", {
  open: (file: File) =>
    ipcRenderer.invoke(
      "file:open",
      webUtils.getPathForFile(file)
    ),
});

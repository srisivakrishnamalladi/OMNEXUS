import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("omnexusAI", {
  generate: (prompt: string) => ipcRenderer.invoke("ai:generate", prompt),
});
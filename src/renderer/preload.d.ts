import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("omnexusAI", {
  generate: (request: {
    prompt: string;
    privacy: {
      mode: "local-only" | "ask-before-cloud" | "cloud-allowed";
      sensitivity: "public" | "personal" | "sensitive" | "secret";
      containsPII: boolean;
      allowCloud: boolean;
    };
  }) => ipcRenderer.invoke("ai:generate", request),
});
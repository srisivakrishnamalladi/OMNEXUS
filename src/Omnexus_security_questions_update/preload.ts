import { contextBridge, ipcRenderer, webUtils } from "electron";

contextBridge.exposeInMainWorld("omnexusAI", {
  generate: (prompt: string) => ipcRenderer.invoke("ai:generate", prompt),
});

contextBridge.exposeInMainWorld("omnexusSecurity", {
  status: () => ipcRenderer.invoke("security:status"),
  setPassword: (password: string) =>
    ipcRenderer.invoke("security:set-password", password),
  verifyPassword: (password: string) =>
    ipcRenderer.invoke("security:verify-password", password),
  setRecoveryQuestions: (
    questions: Array<{ question: string; answer: string }>
  ) => ipcRenderer.invoke("security:set-recovery-questions", questions),
  getRecoveryQuestions: () =>
    ipcRenderer.invoke("security:get-recovery-questions"),
  verifyRecovery: (answers: string[]) =>
    ipcRenderer.invoke("security:verify-recovery", answers),
  changePassword: (currentPassword: string, newPassword: string) =>
    ipcRenderer.invoke(
      "security:change-password",
      currentPassword,
      newPassword
    ),
  resetPasswordWithRecovery: (
    answers: string[],
    newPassword: string
  ) =>
    ipcRenderer.invoke(
      "security:reset-password-with-recovery",
      answers,
      newPassword
    ),
});

contextBridge.exposeInMainWorld("omnexusNotifications", {
  retentionExpired: (title: string) =>
    ipcRenderer.invoke("notification:retention-expired", title),
});

contextBridge.exposeInMainWorld("omnexusWallpaper", {
  list: () => ipcRenderer.invoke("wallpaper:list"),
  add: () => ipcRenderer.invoke("wallpaper:add"),
  remove: (filePath: string) =>
    ipcRenderer.invoke("wallpaper:remove", filePath),
});

contextBridge.exposeInMainWorld("omnexusFiles", {
  open: (file: File) =>
    ipcRenderer.invoke(
      "file:open",
      webUtils.getPathForFile(file)
    ),
});

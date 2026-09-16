import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("omnexusAI", {
  generate: (request: {
    prompt: string;
    privacy?: {
      mode?: string;
      sensitivity?: string;
      containsPII?: boolean;
      allowCloud?: boolean;
    };
  }) => ipcRenderer.invoke("ai:generate", request),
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


contextBridge.exposeInMainWorld("omnexusPermissions", {
  filesystemStatus: () =>
    ipcRenderer.invoke("permission:filesystem-status"),

  requestFilesystem: () =>
    ipcRenderer.invoke("permission:request-filesystem"),

  revokeFilesystem: () =>
    ipcRenderer.invoke("permission:revoke-filesystem"),

  computerStatus: () =>
    ipcRenderer.invoke("permission:computer-status"),

  requestComputer: () =>
    ipcRenderer.invoke("permission:request-computer"),

  revokeComputer: () =>
    ipcRenderer.invoke("permission:revoke-computer"),

  screenStatus: () =>
    ipcRenderer.invoke("permission:screen-status"),

  requestScreen: () =>
    ipcRenderer.invoke("permission:request-screen"),

  revokeScreen: () =>
    ipcRenderer.invoke("permission:revoke-screen"),

  visionPerceive: () =>
    ipcRenderer.invoke("vision:perceive"),
});

contextBridge.exposeInMainWorld("omnexusAutomations", {
  list: () =>
    ipcRenderer.invoke("automation:list"),

  create: (input: {
    name: string;
    prompt: string;
    schedule:
      | {
          type: "once";
          runAt: string;
        }
      | {
          type: "interval";
          intervalMinutes: number;
          startAt?: string;
        }
      | {
          type: "daily";
          time: string;
        };
  }) => ipcRenderer.invoke("automation:create", input),

  setEnabled: (id: string, enabled: boolean) =>
    ipcRenderer.invoke("automation:set-enabled", { id, enabled }),

  delete: (id: string) =>
    ipcRenderer.invoke("automation:delete", id),
});

contextBridge.exposeInMainWorld("omnexusFiles", {
  open: (filePath: string) =>
    ipcRenderer.invoke("file:open", filePath),

  exists: (filePath: string) =>
    ipcRenderer.invoke("file:exists", filePath),

  stat: (filePath: string) =>
    ipcRenderer.invoke("file:stat", filePath),

  createFolder: (folderPath: string) =>
    ipcRenderer.invoke("file:create-folder", folderPath),

  create: (filePath: string) =>
    ipcRenderer.invoke("file:create", filePath),

  read: (filePath: string) =>
    ipcRenderer.invoke("file:read", filePath),

  write: (filePath: string, content: string) =>
    ipcRenderer.invoke("file:write", filePath, content),

  list: (folderPath: string) =>
    ipcRenderer.invoke("file:list", folderPath),

  copy: (sourcePath: string, destinationPath: string) =>
    ipcRenderer.invoke("file:copy", sourcePath, destinationPath),

  move: (sourcePath: string, destinationPath: string) =>
    ipcRenderer.invoke("file:move", sourcePath, destinationPath),

  delete: (filePath: string) =>
    ipcRenderer.invoke("file:delete", filePath),
});

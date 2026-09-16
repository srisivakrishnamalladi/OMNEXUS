import { app, dialog, BrowserWindow } from "electron";

let filesystemPermissionGranted = false;

export function isFilesystemPermissionGranted(): boolean {
  return filesystemPermissionGranted;
}

export async function requestFilesystemPermission(): Promise<boolean> {
  if (filesystemPermissionGranted) return true;

  const win = BrowserWindow.getAllWindows()[0];

  const result = await dialog.showMessageBox(win ?? undefined, {
    type: "warning",
    title: "Omnexus Filesystem Permission",
    message: "Allow Omnexus to access files and folders on this Mac?",
    detail:
      "This permission allows Omnexus to perform filesystem operations such as reading, creating, writing, copying, moving, deleting, and opening files. Permission lasts only for this Omnexus session and resets when Omnexus exits.",
    buttons: ["Allow for this session", "Deny"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  filesystemPermissionGranted = result.response === 0;
  return filesystemPermissionGranted;
}

export function revokeFilesystemPermission(): void {
  filesystemPermissionGranted = false;
}

export function requireFilesystemPermission(): void {
  if (!filesystemPermissionGranted) {
    throw new Error(
      "Filesystem access is blocked. Grant filesystem permission in Omnexus first."
    );
  }
}

// Keep Electron's app import referenced so this module stays in the main-process boundary.
void app;

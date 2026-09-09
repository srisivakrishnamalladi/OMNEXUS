import { app, BrowserWindow, ipcMain, shell } from "electron";
import path from "path";
import "./ai";
import "./history";

ipcMain.handle("file:open", async (_event, filePath: string) => {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("Invalid file path.");
  }

  const errorMessage = await shell.openPath(filePath);

  if (errorMessage) {
    throw new Error(errorMessage);
  }

  return "opened";
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,

    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "../../dist/index.html"));
}

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

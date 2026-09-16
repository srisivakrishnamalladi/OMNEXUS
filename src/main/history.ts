import { ipcMain } from "electron";
import {
  createHistory,
  getHistory,
  updateChatHistory,
} from "../core/history/manager";
import type { ChatHistory } from "../core/history/types";

ipcMain.handle("history:list", () => {
  return getHistory();
});

ipcMain.handle(
  "history:create",
  (_event, chat: ChatHistory) => {
    return createHistory(chat);
  }
);

ipcMain.handle(
  "history:update",
  (_event, chat: ChatHistory) => {
    return updateChatHistory(chat);
  }
);
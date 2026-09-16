import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { ChatHistory } from "./types";

const HISTORY_FILE = "chat-history.json";

function getHistoryPath(): string {
  return path.join(app.getPath("userData"), HISTORY_FILE);
}

function ensureHistoryFile(): void {
  const filePath = getHistoryPath();

  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, "[]", "utf-8");
  }
}

export function loadHistory(): ChatHistory[] {
  ensureHistoryFile();

  const filePath = getHistoryPath();
  const data = fs.readFileSync(filePath, "utf-8");

  try {
    const history = JSON.parse(data);

    return Array.isArray(history)
      ? (history as ChatHistory[])
      : [];
  } catch {
    return [];
  }
}

export function saveHistory(history: ChatHistory[]): void {
  ensureHistoryFile();

  fs.writeFileSync(
    getHistoryPath(),
    JSON.stringify(history, null, 2),
    "utf-8"
  );
}

export function addHistory(chat: ChatHistory): void {
  const history = loadHistory();

  history.push(chat);

  saveHistory(history);
}

export function updateHistory(chat: ChatHistory): void {
  const history = loadHistory();

  const index = history.findIndex(
    (item) => item.id === chat.id
  );

  if (index === -1) {
    history.push(chat);
  } else {
    history[index] = chat;
  }

  saveHistory(history);
}
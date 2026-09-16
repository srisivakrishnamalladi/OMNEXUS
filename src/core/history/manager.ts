import type { ChatHistory } from "./types";
import {
  addHistory,
  loadHistory,
  updateHistory,
} from "./store";

export function getHistory(): ChatHistory[] {
  return loadHistory();
}

export function createHistory(
  chat: ChatHistory
): ChatHistory {
  addHistory(chat);
  return chat;
}

export function updateChatHistory(
  chat: ChatHistory
): ChatHistory {
  updateHistory(chat);
  return chat;
}
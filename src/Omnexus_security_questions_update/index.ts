export type CommandType = "question" | "task";

export interface Message {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

export interface OmnexusSession {
  id: string;
  messages: Message[];
  createdAt: number;
  saved: boolean;
}

export function createSession(): OmnexusSession {
  return {
    id: crypto.randomUUID(),
    messages: [],
    createdAt: Date.now(),
    saved: false,
  };
}
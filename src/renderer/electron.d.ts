import type { ChatHistory } from "../core/history/types";

interface Window {
  omnexusAI: {
    generate(request: {
      prompt: string;
      privacy: {
        mode: "local-only" | "ask-before-cloud" | "cloud-allowed";
        sensitivity: "public" | "personal" | "sensitive" | "secret";
        containsPII: boolean;
        allowCloud: boolean;
      };
    }): Promise<unknown>;
  };

  omnexusHistory: {
    list(): Promise<ChatHistory[]>;
    create(chat: ChatHistory): Promise<ChatHistory>;
    update(chat: ChatHistory): Promise<ChatHistory>;
  };
}
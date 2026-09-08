import { ipcMain } from "electron";
import { AIRouter } from "../core/ai/router";

const router = new AIRouter();

ipcMain.handle(
  "ai:generate",
  async (
    _event,
    request: {
      prompt: string;
      privacy: {
        mode: "local-only" | "ask-before-cloud" | "cloud-allowed";
        sensitivity: "public" | "personal" | "sensitive" | "secret";
        containsPII: boolean;
        allowCloud: boolean;
      };
    }
  ) => {
    const response = await router.generate(request);

    return response;
  }
);
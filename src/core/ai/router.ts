import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";

import { LocalAIProvider } from "./local";
import type { PrivacyMode } from "../privacy/types";

export class AIRouter {
  private localProvider: AIProvider;

  constructor() {
    this.localProvider = new LocalAIProvider();
  }

  async generate(request: AIRequest): Promise<AIResponse> {
    const mode: PrivacyMode = request.privacy.mode;

    if (mode === "local-only") {
      return this.localProvider.generate(request);
    }

    if (mode === "ask-before-cloud") {
      throw new Error(
        "Cloud AI requires user confirmation. Cloud provider is not connected yet."
      );
    }

    if (mode === "cloud-allowed") {
      throw new Error(
        "Cloud AI is permitted, but no cloud provider is connected yet."
      );
    }

    throw new Error("Unsupported privacy mode.");
  }
}
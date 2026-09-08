import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";

import { LocalAIProvider } from "./local";
import { GlobalAIProvider } from "./global";
import type { PrivacyMode } from "../privacy/types";

export class AIRouter {
  private localProvider: AIProvider;
  private globalProvider: AIProvider;

  constructor() {
    this.localProvider = new LocalAIProvider();
    this.globalProvider = new GlobalAIProvider();
  }

  async generate(request: AIRequest): Promise<AIResponse> {
    const mode: PrivacyMode = request.privacy.mode;

    if (mode === "local-only") {
      return this.localProvider.generate(request);
    }

    if (mode === "ask-before-cloud") {
      throw new Error(
        "Cloud AI requires user confirmation."
      );
    }

    if (mode === "cloud-allowed") {
      return this.globalProvider.generate(request);
    }

    throw new Error("Unsupported privacy mode.");
  }
}
import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";
import { LocalAIProvider } from "./local";

export type AIPrivacyMode =
  | "local-only"
  | "ask-cloud"
  | "cloud-allowed";

export class AIRouter {
  private localProvider: AIProvider;

  constructor() {
    this.localProvider = new LocalAIProvider();
  }

  async generate(
    request: AIRequest,
    mode: AIPrivacyMode = "local-only"
  ): Promise<AIResponse> {
    if (mode === "local-only") {
      return this.localProvider.generate(request);
    }

    if (mode === "ask-cloud") {
      // Cloud routing will be added after
      // the permission system is implemented.
      return this.localProvider.generate(request);
    }

    // Cloud provider will be added here.
    return this.localProvider.generate(request);
  }
}
import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";

import { LocalAIProvider } from "./local";
import { GlobalAIProvider } from "./global";
import { evaluatePrivacy } from "../privacy/gateway";

export class AIRouter {
  private localProvider: AIProvider;
  private globalProvider: AIProvider;

  constructor() {
    this.localProvider = new LocalAIProvider();
    this.globalProvider = new GlobalAIProvider();
  }

  async generate(
    request: AIRequest
  ): Promise<AIResponse> {
    /*
     * Omnexus architecture:
     *
     * Local AI is the default intelligence layer.
     * External AI is NEVER trusted merely because a caller
     * sets externalRequest=true.
     *
     * When an external request is requested, the actual
     * outbound prompt is inspected again by the Privacy
     * Gateway immediately before it reaches the Global
     * Provider.
     */

    if (!request.privacy.externalRequest) {
      return this.localProvider.generate(request);
    }

    // SECOND PRIVACY BOUNDARY:
    // Inspect the exact payload that would leave the device.
    const outboundPrivacy = evaluatePrivacy(
      request.prompt,
      true
    );

    if (!outboundPrivacy.decision.allowed) {
      if (outboundPrivacy.decision.requiresConfirmation) {
        throw new Error(
          `External AI access requires user confirmation. ${outboundPrivacy.decision.reason}`
        );
      }

      throw new Error(
        `External AI access blocked by Privacy Gateway. ${outboundPrivacy.decision.reason}`
      );
    }

    // Only the sanitized/minimized payload crosses the boundary.
    const sanitizedRequest: AIRequest = {
      ...request,
      prompt: outboundPrivacy.sanitizedPrompt,
      privacy: outboundPrivacy.context,
    };

    return this.globalProvider.generate(sanitizedRequest);
  }
}

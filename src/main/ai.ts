import { ipcMain } from "electron";

import { AIRouter } from "../core/ai/router";
import { evaluatePrivacy } from "../core/privacy/gateway";
import type { PrivacyMode } from "../core/privacy/types";

const router = new AIRouter();

ipcMain.handle(
  "ai:generate",
  async (
    _event,
    request: {
      prompt: string;
      privacy: {
        mode: PrivacyMode;
        allowCloud: boolean;
      };
    }
  ) => {
    const privacyResult = evaluatePrivacy(
      request.prompt,
      request.privacy.mode,
      request.privacy.allowCloud
    );

    console.log("Privacy Gateway:", {
      sensitivity:
        privacyResult.context.sensitivity,
      containsPII:
        privacyResult.context.containsPII,
      detectedItems:
        privacyResult.detectedItems,
      cloudAllowed:
        privacyResult.decision.allowed,
      confirmationRequired:
        privacyResult.decision.requiresConfirmation,
      reason:
        privacyResult.decision.reason,
    });

    if (
      privacyResult.decision.requiresConfirmation
    ) {
      return {
        status: "confirmation-required" as const,
        message:
          privacyResult.decision.reason,
        sensitivity:
          privacyResult.context.sensitivity,
        containsPII:
          privacyResult.context.containsPII,
        detectedItems:
          privacyResult.detectedItems,
      };
    }

    if (
  !privacyResult.decision.allowed &&
  request.privacy.mode !== "local-only"
) {
  return {
    status: "blocked" as const,
    message: privacyResult.decision.reason,
    sensitivity: privacyResult.context.sensitivity,
    containsPII: privacyResult.context.containsPII,
    detectedItems: privacyResult.detectedItems,
  };
}

    const prompt =
      request.privacy.mode === "cloud-allowed"
        ? privacyResult.sanitizedPrompt
        : request.prompt;

    return {
      status: "completed" as const,
      response: await router.generate({
        prompt,
        privacy: privacyResult.context,
      }),
    };
  }
);
import type {
  PrivacyContext,
  PrivacyDecision,
} from "./types";

export function evaluateCloudAccess(
  context: PrivacyContext
): PrivacyDecision {
  if (context.mode === "local-only") {
    return {
      allowed: false,
      requiresConfirmation: false,
      reason: "Cloud AI is disabled by the user.",
    };
  }

  if (context.sensitivity === "secret") {
    return {
      allowed: false,
      requiresConfirmation: false,
      reason: "Secret data must never be sent to cloud AI.",
    };
  }

  if (context.mode === "ask-before-cloud") {
    return {
      allowed: false,
      requiresConfirmation: true,
      reason: "Cloud AI requires user confirmation.",
    };
  }

  if (!context.allowCloud) {
    return {
      allowed: false,
      requiresConfirmation: true,
      reason: "Cloud processing is not currently authorized.",
    };
  }

  return {
    allowed: true,
    requiresConfirmation: false,
    reason: "Cloud processing is permitted by the current privacy policy.",
  };
}
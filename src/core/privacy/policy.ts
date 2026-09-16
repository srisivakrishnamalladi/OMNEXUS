import type {
  PrivacyContext,
  PrivacyDecision,
} from "./types";

export function evaluateExternalAccess(
  context: PrivacyContext
): PrivacyDecision {
  // Sensitive secrets are never allowed outside the device.
  if (context.sensitivity === "secret") {
    return {
      allowed: false,
      requiresConfirmation: false,
      reason:
        "Secret data must never be sent to external AI.",
    };
  }

  // Sensitive personal information requires sanitization
  // and explicit confirmation before external processing.
  if (
    context.sensitivity === "sensitive" ||
    context.sensitivity === "personal"
  ) {
    return {
      allowed: false,
      requiresConfirmation: true,
      reason:
        "Personal or sensitive data requires user confirmation before external AI processing.",
    };
  }

  // Public data can proceed externally.
  return {
    allowed: true,
    requiresConfirmation: false,
    reason:
      "The data is classified as public and may be processed by external AI.",
  };
}
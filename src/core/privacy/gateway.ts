import { analyzePrivacy } from "./index";
import { evaluateExternalAccess } from "./policy";
import type {
  DataSensitivity,
  PrivacyContext,
  PrivacyDecision,
} from "./types";

export interface PrivacyGatewayResult {
  context: PrivacyContext;
  decision: PrivacyDecision;
  sanitizedPrompt: string;
  detectedItems: string[];
}

function getSensitivity(
  detectedItems: string[]
): DataSensitivity {
  if (detectedItems.includes("secret")) {
    return "secret";
  }

  if (
    detectedItems.includes("email") ||
    detectedItems.includes("phone")
  ) {
    return "personal";
  }

  return "public";
}

/**
 * Privacy Gateway
 *
 * This function is used at BOTH privacy boundaries:
 *
 * 1. Incoming user request -> Local LLM
 * 2. Local LLM -> External/Global provider
 *
 * The second use is important: the exact outbound prompt is
 * analyzed again immediately before it can leave the device.
 */
export function evaluatePrivacy(
  prompt: string,
  externalRequest: boolean
): PrivacyGatewayResult {
  // All inspection happens locally.
  const analysis = analyzePrivacy(prompt);

  const sensitivity = getSensitivity(
    analysis.detectedItems
  );

  const context: PrivacyContext = {
    sensitivity,
    containsPII:
      analysis.detectedItems.includes("email") ||
      analysis.detectedItems.includes("phone"),
    externalRequest,
  };

  const decision = externalRequest
    ? evaluateExternalAccess(context)
    : {
        allowed: true,
        requiresConfirmation: false,
        reason: "Local processing is permitted.",
      };

  return {
    context,
    decision,
    sanitizedPrompt: analysis.sanitized,
    detectedItems: analysis.detectedItems,
  };
}

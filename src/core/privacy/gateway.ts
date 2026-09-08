import { analyzePrivacy } from "./index";
import { evaluateCloudAccess } from "./policy";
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

export function evaluatePrivacy(
  prompt: string,
  mode: PrivacyContext["mode"],
  allowCloud: boolean
): PrivacyGatewayResult {
  const analysis = analyzePrivacy(prompt);

  const sensitivity = getSensitivity(
    analysis.detectedItems
  );

  const context: PrivacyContext = {
    mode,
    sensitivity,
    containsPII:
      analysis.detectedItems.includes("email") ||
      analysis.detectedItems.includes("phone"),
    allowCloud,
  };

  const decision = evaluateCloudAccess(context);

  return {
    context,
    decision,
    sanitizedPrompt: analysis.sanitized,
    detectedItems: analysis.detectedItems,
  };
}
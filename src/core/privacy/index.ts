export type SensitivityLevel = "public" | "sensitive";

export interface PrivacyAnalysis {
  original: string;
  sanitized: string;
  sensitivity: SensitivityLevel;
  detectedItems: string[];
}

export function analyzePrivacy(input: string): PrivacyAnalysis {
  const detectedItems: string[] = [];
  let sanitized = input;

  const emailPattern =
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

  if (emailPattern.test(input)) {
    detectedItems.push("email");
    sanitized = sanitized.replace(
      emailPattern,
      "[REDACTED_EMAIL]"
    );
  }

  const phonePattern =
    /\b(?:\+?\d[\d\s-]{8,}\d)\b/g;

  if (phonePattern.test(input)) {
    detectedItems.push("phone");
    sanitized = sanitized.replace(
      phonePattern,
      "[REDACTED_PHONE]"
    );
  }

  const secretPattern =
    /\b(?:api[_-]?key|password|secret|token)\s*[:=]?\s*\S+/gi;

  if (secretPattern.test(input)) {
    detectedItems.push("secret");
    sanitized = sanitized.replace(
      secretPattern,
      "[REDACTED_SECRET]"
    );
  }

  return {
    original: input,
    sanitized,
    sensitivity:
      detectedItems.length > 0 ? "sensitive" : "public",
    detectedItems,
  };
}
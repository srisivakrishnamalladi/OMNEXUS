import type { PrivacyContext } from "../privacy/types";

export type AIProviderType = "local" | "global";

export interface AIRequest {
  prompt: string;
  privacy: PrivacyContext;
}

export interface AIResponse {
  content: string;
  provider: AIProviderType;
}

export interface AIProvider {
  type: AIProviderType;
  generate(request: AIRequest): Promise<AIResponse>;
}
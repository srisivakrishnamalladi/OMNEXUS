export type PrivacyMode =
  | "local-only"
  | "ask-before-cloud"
  | "cloud-allowed";

export type DataSensitivity =
  | "public"
  | "personal"
  | "sensitive"
  | "secret";

export interface PrivacyContext {
  mode: PrivacyMode;
  sensitivity: DataSensitivity;
  containsPII: boolean;
  allowCloud: boolean;
}

export interface PrivacyDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  reason: string;
}
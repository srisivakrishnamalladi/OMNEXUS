export type DataSensitivity =
  | "public"
  | "personal"
  | "sensitive"
  | "secret";

export interface PrivacyContext {
  sensitivity: DataSensitivity;
  containsPII: boolean;
  externalRequest: boolean;
}

export interface PrivacyDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  reason: string;
}
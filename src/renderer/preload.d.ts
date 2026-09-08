export {};

declare global {
  interface Window {
    omnexusAI: {
      generate: (request: {
        prompt: string;
        privacy: {
          mode:
            | "local-only"
            | "ask-before-cloud"
            | "cloud-allowed";
          sensitivity:
            | "public"
            | "personal"
            | "sensitive"
            | "secret";
          containsPII: boolean;
          allowCloud: boolean;
        };
      }) => Promise<
        | {
            status: "completed";
            response: {
              content: string;
              provider: "local" | "global";
            };
          }
        | {
            status: "confirmation-required";
            message: string;
            sensitivity:
              | "public"
              | "personal"
              | "sensitive"
              | "secret";
            containsPII: boolean;
            detectedItems: string[];
          }
          | {
    status: "blocked";
    message: string;
    sensitivity:
      | "public"
      | "personal"
      | "sensitive"
      | "secret";
    containsPII: boolean;
    detectedItems: string[];
  }
      >;
    };
  }
}
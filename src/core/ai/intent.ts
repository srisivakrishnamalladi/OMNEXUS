export type AIIntent =
  | "conversation"
  | "web-research"
  | "system-action"
  | "hybrid";

export interface IntentResult {
  intent: AIIntent;
  reason: string;
}

export function classifyIntent(prompt: string): IntentResult {
  const text = prompt.toLowerCase().trim();

  /*
   * System / local computer operations.
   *
   * These must remain local because they can affect
   * the user's machine or local data.
   */
  const systemPatterns = [
    "create a folder",
    "create a directory",
    "make a folder",
    "make a directory",
    "delete a file",
    "delete the file",
    "delete a folder",
    "move a file",
    "move the file",
    "rename a file",
    "rename the file",
    "rename a folder",
    "copy a file",
    "copy the file",
    "open a file",
    "open the file",
    "open an application",
    "launch an application",
    "run a program",
    "run this program",
    "execute this",
    "on my computer",
    "on my mac",
    "on my system",
    "on my desktop",
    "on my laptop",
  ];

  /*
   * External / current information.
   *
   * These are candidates for Gemini because they
   * require information outside the local machine.
   */
  const webPatterns = [
    "search the web",
    "search online",
    "browse the web",
    "browse online",
    "web search",
    "google",
    "latest news",
    "latest information",
    "current news",
    "current information",
    "today's news",
    "today news",
    "look up",
    "find online",
    "search for",
    "what is happening",
    "recent news",
    "recent information",
    "latest version",
    "current version",
  ];

  const requiresSystemAction = systemPatterns.some((pattern) =>
    text.includes(pattern)
  );

  const requiresWebResearch = webPatterns.some((pattern) =>
    text.includes(pattern)
  );

  if (requiresSystemAction && requiresWebResearch) {
    return {
      intent: "hybrid",
      reason:
        "The request requires both external information and a local system action.",
    };
  }

  if (requiresSystemAction) {
    return {
      intent: "system-action",
      reason:
        "The request requires an operation on the user's local computer or data.",
    };
  }

  if (requiresWebResearch) {
    return {
      intent: "web-research",
      reason:
        "The request requires external or current information.",
    };
  }

  return {
    intent: "conversation",
    reason:
      "The request does not currently require web research or a local system operation.",
  };
}
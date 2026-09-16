import "dotenv/config";

import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";

import Groq from "groq-sdk";

export class GlobalAIProvider implements AIProvider {
  type = "global" as const;

  async generate(request: AIRequest): Promise<AIResponse> {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
      throw new Error(
        "GROQ_API_KEY is not configured."
      );
    }

    const groq = new Groq({
      apiKey,
    });

    const response = await groq.chat.completions.create({
      model: "openai/gpt-oss-120b",
      messages: [
        {
          role: "user",
          content: request.prompt,
        },
      ],
      // Global AI is only used for requests that already passed
      // Omnexus' second Privacy Gateway boundary. Give it access
      // to Groq's built-in browser search so current/external
      // information can actually be retrieved.
      tools: [
        {
          type: "browser_search",
        },
      ],
    });

    return {
      content: response.choices[0]?.message?.content ?? "",
      provider: "global",
    };
  }
}
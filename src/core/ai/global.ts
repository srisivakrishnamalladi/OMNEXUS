import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";

export class GlobalAIProvider implements AIProvider {
  type = "global" as const;

  async generate(request: AIRequest): Promise<AIResponse> {
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is not configured."
      );
    }

    const { GoogleGenAI } = await import("@google/genai");

    const client = new GoogleGenAI({
      apiKey,
    });

    const response =
      await client.models.generateContent({
        model: "gemini-3.8-flash",
        contents: request.prompt,
      });

    return {
      content: response.text ?? "",
      provider: "global",
    };
  }
}
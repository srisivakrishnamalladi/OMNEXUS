import ollama from "ollama";
import type { AIProvider, AIRequest, AIResponse } from "./provider";

export const localProvider: AIProvider = {
  type: "local",

  async generate(request: AIRequest): Promise<AIResponse> {
    const response = await ollama.chat({
      model: "gemma3:4b",
      messages: [
        {
          role: "user",
          content: request.prompt,
        },
      ],
    });

    return {
      content: response.message.content,
      provider: "local",
    };
  },
};
import type {
  AIProvider,
  AIRequest,
  AIResponse,
} from "./provider";

export class LocalAIProvider implements AIProvider {
  type = "local" as const;

  async generate(request: AIRequest): Promise<AIResponse> {
    const response = await fetch("http://localhost:11434/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "qwen3:8b",
        messages: [
          {
            role: "user",
            content: request.prompt,
          },
        ],
        stream: false,
      }),
    });

    if (!response.ok) {
      throw new Error(
        `Ollama request failed: ${response.status}`
      );
    }

    const data = await response.json();

    return {
      content: data.message.content,
      provider: "local",
    };
  }
}
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LocalAIProvider = void 0;
class LocalAIProvider {
    type = "local";
    async generate(request) {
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
            throw new Error(`Ollama request failed: ${response.status}`);
        }
        const data = await response.json();
        return {
            content: data.message.content,
            provider: "local",
        };
    }
}
exports.LocalAIProvider = LocalAIProvider;

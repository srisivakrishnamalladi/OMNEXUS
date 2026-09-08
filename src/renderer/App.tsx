import { useState } from "react";
import {
  createSession,
  type Message,
  type OmnexusSession,
} from "../core";

function App() {
  const [session] = useState<OmnexusSession>(() => createSession());
  const [command, setCommand] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  async function handleRun() {
    const trimmedCommand = command.trim();

    if (!trimmedCommand || isRunning) {
      return;
    }

    const userMessage: Message = {
      role: "user",
      content: trimmedCommand,
      timestamp: Date.now(),
    };

    setMessages((current) => [...current, userMessage]);
    setCommand("");
    setIsRunning(true);

    try {
      const response = await window.omnexusAI.generate({
        prompt: trimmedCommand,
        privacy: {
          mode: "local-only",
          sensitivity: "public",
          containsPII: false,
          allowCloud: false,
        },
      });

      const assistantMessage: Message = {
        role: "assistant",
        content: response.content,
        timestamp: Date.now(),
      };

      setMessages((current) => [...current, assistantMessage]);
    } catch (error) {
      const errorMessage: Message = {
        role: "assistant",
        content: `Error: ${
          error instanceof Error ? error.message : "Unknown error"
        }`,
        timestamp: Date.now(),
      };

      setMessages((current) => [...current, errorMessage]);
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <div className="app">
      <h1>Omnexus</h1>
      <p>Privacy-first intelligent automation assistant.</p>

      <div>
        <strong>Session:</strong> {session.id}
      </div>

      <div className="messages">
        {messages.map((message) => (
          <div key={message.timestamp}>
            <strong>
              {message.role === "user" ? "You" : "Omnexus"}:
            </strong>{" "}
            {message.content}
          </div>
        ))}
      </div>

      <div className="command-box">
        <input
          type="text"
          value={command}
          disabled={isRunning}
          onChange={(event) => setCommand(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              handleRun();
            }
          }}
          placeholder="Tell Omnexus what you want to do..."
        />

        <button onClick={handleRun} disabled={isRunning}>
          {isRunning ? "Thinking..." : "Run"}
        </button>
      </div>
    </div>
  );
}

export default App;
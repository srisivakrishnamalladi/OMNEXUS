import { useEffect, useRef, useState } from "react";
import {
  createSession,
  type Message,
  type OmnexusSession,
} from "../core";
import type { PrivacyMode } from "../core/privacy/types";

interface PermissionRequest {
  message: string;
  sensitivity:
    | "public"
    | "personal"
    | "sensitive"
    | "secret";
  containsPII: boolean;
  detectedItems: string[];
}

type View =
  | "chat"
  | "workspace"
  | "knowledge"
  | "automations"
  | "settings";

interface ConversationPreview {
  id: string;
  title: string;
  time: number;
}

const HISTORY_STORAGE_KEY = "omnexus-ui-conversations";

function makeConversationTitle(message: string): string {
  const clean = message.replace(/\s+/g, " ").trim();

  if (!clean) {
    return "New conversation";
  }

  const words = clean.split(" ");
  const title = words.slice(0, 7).join(" ");

  return title.length > 42
    ? `${title.slice(0, 42).trim()}…`
    : title;
}

function App() {
  const [session, setSession] = useState<OmnexusSession>(() =>
    createSession()
  );
  const [command, setCommand] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [privacyMode, setPrivacyMode] =
    useState<PrivacyMode>("local-only");

  const [permissionRequest, setPermissionRequest] =
    useState<PermissionRequest | null>(null);

  const [blockedMessage, setBlockedMessage] =
    useState<string | null>(null);

  const [activeView, setActiveView] =
    useState<View>("chat");

  const [attachedFile, setAttachedFile] =
    useState<File | null>(null);

  const [search, setSearch] = useState("");
  const [conversations, setConversations] = useState<
    ConversationPreview[]
  >([]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const isLocal = privacyMode === "local-only";

  useEffect(() => {
    document.title = "Omnexus";
  }, []);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(
        HISTORY_STORAGE_KEY
      );

      if (stored) {
        const parsed = JSON.parse(stored);

        if (Array.isArray(parsed)) {
          setConversations(parsed);
        }
      }
    } catch {
      // Ignore malformed local UI history.
    }
  }, []);

  function saveConversationPreview(
    id: string,
    title: string,
    time: number
  ) {
    const next = [
      { id, title, time },
      ...conversations.filter(
        (item) => item.id !== id
      ),
    ];

    setConversations(next);

    try {
      localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(next.slice(0, 50))
      );
    } catch {
      // Local UI history is optional.
    }
  }

  async function handleRun(promptOverride?: string) {
    const trimmedCommand = (
      promptOverride ?? command
    ).trim();

    if (!trimmedCommand || isRunning) {
      return;
    }

    setPermissionRequest(null);
    setBlockedMessage(null);
    setActiveView("chat");

    const userMessage: Message = {
      role: "user",
      content: trimmedCommand,
      timestamp: Date.now(),
    };

    const nextMessages = [
      ...messages,
      userMessage,
    ];

    setMessages(nextMessages);
    setCommand("");
    setIsRunning(true);

    try {
      const response =
        await window.omnexusAI.generate({
          prompt: trimmedCommand,
          privacy: {
            mode: privacyMode,
            sensitivity: "public",
            containsPII: false,
            allowCloud:
              privacyMode === "cloud-allowed",
          },
        });

      if (
        response.status ===
        "confirmation-required"
      ) {
        setPermissionRequest({
          message: response.message,
          sensitivity: response.sensitivity,
          containsPII:
            response.containsPII,
          detectedItems:
            response.detectedItems,
        });
        return;
      }

      if (response.status === "blocked") {
        setBlockedMessage(response.message);
        return;
      }

      const assistantMessage: Message = {
        role: "assistant",
        content: response.response.content,
        timestamp: Date.now(),
      };

      const finalMessages = [
        ...nextMessages,
        assistantMessage,
      ];

      setMessages(finalMessages);

      if (messages.length === 0) {
        saveConversationPreview(
          session.id,
          makeConversationTitle(trimmedCommand),
          Date.now()
        );
      }
    } catch (error) {
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: `Error: ${
            error instanceof Error
              ? error.message
              : "Unknown error"
          }`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsRunning(false);
    }
  }

  function handleNewChat() {
    setMessages([]);
    setCommand("");
    setPermissionRequest(null);
    setBlockedMessage(null);
    setAttachedFile(null);
    setSession(createSession());
    setActiveView("chat");
  }

  function handleFileSelect(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];

    if (file) {
      setAttachedFile(file);
    }

    event.target.value = "";
  }

  async function copySession() {
    try {
      await navigator.clipboard.writeText(session.id);
    } catch {
      // Clipboard may be unavailable.
    }
  }

  async function openAttachedFile() {
    if (!attachedFile) {
      return;
    }

    try {
      await (
        window as Window & {
          omnexusFiles: {
            open: (file: File) => Promise<string>;
          };
        }
      ).omnexusFiles.open(attachedFile);
    } catch (error) {
      console.error("Failed to open file:", error);
    }
  }

  function handleDeny() {
    setPermissionRequest(null);
  }

  async function handleAllowOnce() {
    setPermissionRequest(null);

    const lastUserMessage = [...messages]
      .reverse()
      .find(
        (message) => message.role === "user"
      );

    if (!lastUserMessage) {
      return;
    }

    setIsRunning(true);

    try {
      const response =
        await window.omnexusAI.generate({
          prompt: lastUserMessage.content,
          privacy: {
            mode: "cloud-allowed",
            sensitivity: "public",
            containsPII: false,
            allowCloud: true,
          },
        });

      if (response.status === "blocked") {
        setBlockedMessage(response.message);
        return;
      }

      if (
        response.status ===
        "confirmation-required"
      ) {
        setPermissionRequest({
          message: response.message,
          sensitivity: response.sensitivity,
          containsPII:
            response.containsPII,
          detectedItems:
            response.detectedItems,
        });
        return;
      }

      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: response.response.content,
          timestamp: Date.now(),
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: `Error: ${
            error instanceof Error
              ? error.message
              : "Unknown error"
          }`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setIsRunning(false);
    }
  }

  const suggestions = [
    {
      icon: "</>",
      text: "Explain this code snippet",
      prompt:
        "Explain this code snippet clearly and show me how it works.",
    },
    {
      icon: "□",
      text: "Create a study plan for GATE",
      prompt:
        "Create a practical study plan for GATE CSE.",
    },
    {
      icon: "⌁",
      text: "Summarize a research paper",
      prompt:
        "Help me summarize and understand a research paper.",
    },
    {
      icon: "⌘",
      text: "Help me design a system",
      prompt:
        "Help me design a software system from requirements to architecture.",
    },
    {
      icon: "⌕",
      text: "Analyze this file",
      prompt:
        "Help me analyze the file I have attached.",
    },
    {
      icon: "◇",
      text: "Give me project ideas",
      prompt:
        "Give me practical and original computer science project ideas.",
    },
  ];

  const tools = [
    {
      icon: "□",
      title: "File Analyzer",
      description: "Analyze documents and code",
      action: () => fileInputRef.current?.click(),
    },
    {
      icon: "⌕",
      title: "Web Search",
      description: "Search with web when allowed",
      action: () =>
        setCommand("Search the web for "),
    },
    {
      icon: "▣",
      title: "Terminal",
      description: "Run system commands",
      action: () =>
        setCommand("Run this terminal command: "),
    },
    {
      icon: "↗",
      title: "Notes",
      description: "Save important information",
      action: () =>
        setCommand("Save this as a note: "),
    },
  ];

  const filteredConversations =
    conversations.filter((item) =>
      item.title
        .toLowerCase()
        .includes(search.toLowerCase())
    );

  function renderWorkspace() {
    if (activeView === "workspace") {
      return (
        <div className="page-shell">
          <div className="page-heading">
            <span>WORKSPACE</span>
            <h1>Build your workspace.</h1>
            <p>
              A private environment for building,
              thinking and executing ideas.
            </p>
          </div>

          <div className="page-grid">
            <div className="workspace-card">
              <div className="card-icon blue">□</div>
              <h3>Active Session</h3>
              <p>
                Your current Omnexus session is ready.
              </p>
              <small>
                {session.id.slice(0, 18)}...
              </small>
            </div>

            <div className="workspace-card">
              <div className="card-icon green">◎</div>
              <h3>Local Intelligence</h3>
              <p>
                Qwen3:8B running through Ollama.
              </p>
              <small className="green-text">
                ● CONNECTED
              </small>
            </div>

            <div className="workspace-card">
              <div className="card-icon blue">◇</div>
              <h3>Privacy Gateway</h3>
              <p>
                Requests are evaluated before AI
                processing.
              </p>
              <small className="green-text">
                ● ACTIVE
              </small>
            </div>
          </div>
        </div>
      );
    }

    if (activeView === "knowledge") {
      return (
        <div className="page-shell">
          <div className="page-heading">
            <span>KNOWLEDGE</span>
            <h1>Your knowledge layer.</h1>
            <p>
              Keep private documents and contextual
              information close to your work.
            </p>
          </div>

          <div className="empty-state">
            <div className="empty-icon">◇</div>
            <h2>No documents yet</h2>
            <p>
              Add a document to start building your
              private knowledge layer.
            </p>
            <button
              className="primary-button"
              onClick={() =>
                fileInputRef.current?.click()
              }
            >
              Add document
            </button>
          </div>
        </div>
      );
    }

    if (activeView === "automations") {
      return (
        <div className="page-shell">
          <div className="page-heading">
            <span>AUTOMATIONS</span>
            <h1>Automate the repetitive.</h1>
            <p>
              Intelligent workflows will run on your
              terms.
            </p>
          </div>

          <div className="empty-state">
            <div className="empty-icon">⌁</div>
            <h2>Automation engine</h2>
            <p>
              Automation workflows are coming into
              the next Omnexus layer.
            </p>
          </div>
        </div>
      );
    }

    if (activeView === "settings") {
      return (
        <div className="page-shell">
          <div className="page-heading">
            <span>SETTINGS</span>
            <h1>How Omnexus operates.</h1>
            <p>
              Configure privacy and local intelligence.
            </p>
          </div>

          <div className="settings-list">
            <div className="setting">
              <div>
                <strong>Privacy mode</strong>
                <span>
                  Controls where AI processing may occur.
                </span>
              </div>

              <select
                value={privacyMode}
                onChange={(event) =>
                  setPrivacyMode(
                    event.target.value as PrivacyMode
                  )
                }
              >
                <option value="local-only">
                  Local Only
                </option>
                <option value="ask-before-cloud">
                  Ask Before Cloud
                </option>
                <option value="cloud-allowed">
                  Cloud Allowed
                </option>
              </select>
            </div>

            <div className="setting">
              <div>
                <strong>Local AI engine</strong>
                <span>Ollama / Qwen3:8B</span>
              </div>
              <b className="green-text">READY</b>
            </div>

            <div className="setting">
              <div>
                <strong>Cloud access</strong>
                <span>
                  {isLocal
                    ? "Blocked by Local Only mode."
                    : "Available according to privacy policy."}
                </span>
              </div>
              <b
                className={
                  isLocal
                    ? "red-text"
                    : "green-text"
                }
              >
                {isLocal ? "BLOCKED" : "AVAILABLE"}
              </b>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="chat-view">
        {messages.length === 0 && (
        <section className="welcome">
          <div className="eyebrow">
            {isRunning
              ? "OMNEXUS IS THINKING"
              : "GOOD EVENING"}
          </div>

          <h1>
            What shall we{" "}
            <em>build</em> today?
          </h1>

          <p>
            Ideas. Answers. Tools. On your terms.
          </p>

          <div className="mode-cards">
            <button
              onClick={() =>
                handleRun(
                  "Help me solve a difficult programming problem."
                )
              }
            >
              <div className="mode-icon blue">{"<>"}</div>
              <strong>Solve</strong>
              <span>
                Debug code, fix errors,
                explain concepts.
              </span>
            </button>

            <button
              onClick={() =>
                handleRun(
                  "Help me plan a software project step by step."
                )
              }
            >
              <div className="mode-icon blue">□</div>
              <strong>Plan</strong>
              <span>
                Break ideas into
                step-by-step actions.
              </span>
            </button>

            <button
              onClick={() =>
                handleRun(
                  "Teach me a topic deeply but clearly."
                )
              }
            >
              <div className="mode-icon green">▱</div>
              <strong>Learn</strong>
              <span>
                Summarize, research,
                understand deeply.
              </span>
            </button>

            <button
              onClick={() =>
                handleRun(
                  "Help me design an automation workflow."
                )
              }
            >
              <div className="mode-icon yellow">ϟ</div>
              <strong>Automate</strong>
              <span>
                Turn repetitive work
                into workflows.
              </span>
            </button>
          </div>

          <div className="try-label">
            TRY ASKING
          </div>

          <div className="suggestions">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.text}
                onClick={() =>
                  handleRun(suggestion.prompt)
                }
              >
                <span>{suggestion.icon}</span>
                {suggestion.text}
              </button>
            ))}
          </div>
        </section>
        )}

        <section className="conversation">
          {messages.map((message) => (
            <div
              key={message.timestamp}
              className={`message ${message.role}`}
            >
              <div className="message-label">
                {message.role === "user"
                  ? "YOU"
                  : "OMNEXUS"}
              </div>

              <div className="message-bubble">
                {message.content}
              </div>
            </div>
          ))}

          {isRunning && (
            <div className="thinking">
              <span>OMNEXUS</span>
              <div className="thinking-dots">
                <i />
                <i />
                <i />
              </div>
            </div>
          )}
        </section>

        <div className="composer-area">
          <div className="composer">
            <button
              className="composer-icon"
              title="Attach file"
              onClick={() =>
                fileInputRef.current?.click()
              }
            >
              ↗
            </button>

            <div className="composer-input">
              {attachedFile && (
                <div className="attachment">
                  <span>□</span>
                  <span className="attachment-name">{attachedFile.name}</span>
                  <button
                    onClick={() =>
                      setAttachedFile(null)
                    }
                  >
                    ×
                  </button>
                </div>
              )}

              <input
                value={command}
                disabled={isRunning}
                onChange={(event) =>
                  setCommand(event.target.value)
                }
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey
                  ) {
                    event.preventDefault();
                    handleRun();
                  }
                }}
                placeholder="Ask Omnexus anything..."
              />
            </div>

            <select
              className="model-select"
              value="Qwen3 8B"
              disabled={isRunning}
              aria-label="AI model"
              onChange={() => undefined}
            >
              <option>Qwen3 8B</option>
            </select>

            <button
              className="send"
              disabled={
                isRunning || !command.trim()
              }
              onClick={() => handleRun()}
            >
              ↑
            </button>
          </div>

          <div className="composer-hints">
            <span>↵ Send</span>
            <span>⇧ + ↵ New line</span>
            <span>⌘ K Search</span>
            <span>/ Commands</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <style>{`
        * {
          box-sizing: border-box;
        }

        :root {
          font-family:
            -apple-system,
            BlinkMacSystemFont,
            "SF Pro Text",
            "SF Pro Display",
            "Segoe UI",
            sans-serif;
          color: #e8edf2;
          background: #090c10;
          font-synthesis: none;
        }

        html,
        body,
        #root {
          width: 100%;
          height: 100%;
          min-width: 0;
          min-height: 0;
          margin: 0;
        }

        body {
          overflow: hidden;
          background: #090c10;
        }

        button,
        input,
        select {
          font: inherit;
        }

        button {
          cursor: pointer;
        }

        .app {
          position: fixed;
          inset: 0;
          width: auto;
          height: auto;
          min-width: 0;
          min-height: 0;
          display: grid;
          grid-template-columns: minmax(220px, 282px) minmax(0, 1fr) minmax(220px, 282px);
          overflow: hidden;
          background: #090c10;
        }

        .sidebar {
          min-width: 0;
          min-height: 0;
          overflow-y: auto;
          overflow-x: hidden;
          border-right: 1px solid #202831;
          background: #0d1116;
          display: flex;
          flex-direction: column;
          padding: 0 14px 18px;
        }

        .brand {
          height: 86px;
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 0 13px;
        }

        .brand-mark {
          width: 39px;
          height: 39px;
          display: grid;
          place-items: center;
          border: 1px solid #2f9cff;
          border-radius: 12px;
          color: #5eb9ff;
          font-size: 19px;
          font-weight: 500;
          background: #0b1723;
          box-shadow: 0 0 18px rgba(47,156,255,.10);
        }

        .brand-name {
          font-size: 19px;
          font-weight: 600;
          letter-spacing: 5px;
        }

        .brand-subtitle {
          margin-top: 5px;
          color: #6f7c88;
          font-size: 8px;
          letter-spacing: 2px;
        }

        .search {
          height: 40px;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 0 11px;
          margin: 0 5px 16px;
          border: 1px solid #27313b;
          border-radius: 9px;
          background: #131920;
          color: #7f8b97;
        }

        .search span {
          font-size: 17px;
        }

        .search input {
          min-width: 0;
          flex: 1;
          border: 0;
          outline: 0;
          color: #d9e1e8;
          background: transparent;
          font-size: 11px;
        }

        .search input::placeholder {
          color: #697681;
        }

        .search kbd {
          color: #73808b;
          font-size: 10px;
        }

        .nav {
          display: grid;
          gap: 3px;
        }

        .nav button {
          height: 38px;
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 0 13px;
          border: 0;
          border-radius: 8px;
          color: #a7b1ba;
          background: transparent;
          text-align: left;
          font-size: 12px;
        }

        .nav button:hover {
          background: #151d25;
          color: #e8edf2;
        }

        .nav button.active {
          color: #f1f5f8;
          background: #182635;
          box-shadow: inset 2px 0 #258cff;
        }

        .nav-icon {
          width: 18px;
          color: #8eafc9;
          text-align: center;
          font-size: 14px;
        }

        .sidebar-divider {
          height: 1px;
          margin: 17px 5px 15px;
          background: #1d252d;
        }

        .section-heading {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 12px 9px;
          color: #aeb8c1;
          font-size: 11px;
          font-weight: 500;
        }

        .section-heading button {
          border: 0;
          color: #82909b;
          background: transparent;
        }

        .conversation-group {
          margin-bottom: 13px;
        }

        .conversation-date {
          padding: 0 12px 7px;
          color: #687681;
          font-size: 10px;
        }

        .conversation-list {
          display: grid;
          gap: 2px;
        }

        .conversation-item {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 9px;
          min-height: 35px;
          padding: 0 10px;
          border: 0;
          border-radius: 7px;
          color: #b9c2ca;
          background: transparent;
          text-align: left;
        }

        .conversation-item:hover {
          background: #151c23;
        }

        .conversation-item .file-icon {
          color: #84929e;
          font-size: 13px;
        }

        .conversation-item .conversation-title {
          min-width: 0;
          flex: 1;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          font-size: 10px;
        }

        .conversation-item time {
          flex: 0 0 auto;
          color: #65727d;
          font-size: 9px;
        }

        .sidebar-spacer {
          flex: 1;
        }

        .session-mini {
          margin: 0 5px;
          padding: 12px;
          border: 1px solid #222c35;
          border-radius: 10px;
          background: #11171d;
        }

        .session-mini-label {
          color: #64717d;
          font-size: 8px;
          letter-spacing: 1.5px;
        }

        .session-mini-id {
          margin-top: 7px;
          color: #8996a1;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 9px;
        }

        .session-mini button {
          margin-top: 8px;
          padding: 0;
          border: 0;
          color: #579ed5;
          background: transparent;
          font-size: 9px;
        }

        .main {
          min-width: 0;
          min-height: 0;
          height: 100%;
          display: flex;
          flex-direction: column;
          background: #0a0e13;
          overflow: hidden;
        }

        .topbar {
          flex: 0 0 72px;
          height: 72px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 24px;
          border-bottom: 1px solid #1c242c;
        }

        .breadcrumb {
          display: flex;
          align-items: center;
          gap: 11px;
          color: #9ba7b1;
          font-size: 11px;
        }

        .breadcrumb .back {
          color: #71808c;
          font-size: 19px;
        }

        .top-actions {
          display: flex;
          align-items: center;
          gap: 9px;
        }

        .model-pill {
          height: 37px;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 0 12px;
          border: 1px solid #28323c;
          border-radius: 9px;
          color: #cbd4dc;
          background: #11171d;
          font-size: 10px;
        }

        .green-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #32df8a;
          box-shadow: 0 0 8px rgba(50,223,138,.25);
        }

        .top-icon {
          width: 37px;
          height: 37px;
          border: 1px solid #28323c;
          border-radius: 9px;
          color: #aab5be;
          background: #11171d;
          font-size: 15px;
        }

        .profile {
          width: 37px;
          height: 37px;
          display: grid;
          place-items: center;
          margin-left: 4px;
          border-radius: 50%;
          color: #e6ebef;
          background: #27384b;
          font-size: 11px;
        }

        .chat-view {
          flex: 1 1 0;
          min-width: 0;
          min-height: 0;
          height: 0;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }

        .welcome {
          flex: 1 1 auto;
          min-width: 0;
          min-height: 0;
          overflow-y: auto;
          padding: clamp(36px, 7vh, 82px) clamp(24px, 4vw, 48px) 32px;
          text-align: center;
        }

        .eyebrow {
          color: #4aaeff;
          font-size: 10px;
          letter-spacing: 3px;
          font-weight: 500;
        }

        .welcome h1 {
          margin: 24px 0 10px;
          color: #edf1f5;
          font-size: clamp(36px, 4vw, 50px);
          line-height: 1.05;
          letter-spacing: -1.7px;
          font-weight: 600;
        }

        .welcome h1 em {
          color: #318df2;
          font-style: normal;
        }

        .welcome > p {
          margin: 0;
          color: #83919d;
          font-size: 15px;
        }

        .mode-cards {
          width: min(800px, 100%);
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 14px;
          margin: 48px auto 37px;
          text-align: left;
        }

        .mode-cards button {
          min-height: clamp(130px, 17vh, 165px);
          padding: 17px;
          border: 1px solid #27323c;
          border-radius: 12px;
          color: #e5ebf0;
          background: #10161c;
          text-align: left;
          transition: border-color .16s ease, transform .16s ease, background .16s ease;
        }

        .mode-cards button:hover {
          border-color: #365066;
          background: #131b23;
          transform: translateY(-1px);
        }

        .mode-icon {
          width: 39px;
          height: 39px;
          display: grid;
          place-items: center;
          margin-bottom: 18px;
          border: 1px solid #263b4e;
          border-radius: 9px;
          background: #0d1a26;
          color: #4faeff;
          font-size: 15px;
        }

        .mode-icon.green {
          color: #42d9a0;
          border-color: #25483f;
          background: #0c1b18;
        }

        .mode-icon.yellow {
          color: #f3c747;
          border-color: #4b4327;
          background: #1a180d;
        }

        .mode-cards strong {
          display: block;
          margin-bottom: 8px;
          font-size: 16px;
          font-weight: 500;
        }

        .mode-cards span {
          display: block;
          color: #7f8d99;
          font-size: 10px;
          line-height: 1.55;
        }

        .try-label {
          margin-bottom: 13px;
          color: #4aaeff;
          font-size: 9px;
          letter-spacing: 2px;
        }

        .suggestions {
          width: min(800px, 100%);
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 9px;
          margin: 0 auto;
        }

        .suggestions button {
          min-height: 42px;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 0 13px;
          border: 1px solid #27313a;
          border-radius: 9px;
          color: #bdc7d0;
          background: #10161c;
          text-align: left;
          font-size: 10px;
          transition: .16s ease;
        }

        .suggestions button:hover {
          color: #edf2f5;
          border-color: #365066;
          background: #141b22;
        }

        .suggestions button span {
          color: #7caed3;
          font-family: ui-monospace, monospace;
          font-size: 11px;
        }

        .conversation {
          width: min(800px, 92%);
          flex: 1 1 0;
          min-width: 0;
          min-height: 0;
          height: 0;
          overflow-y: auto;
          overflow-x: hidden;
          margin: 0 auto;
          padding: 25px 0;
          scrollbar-gutter: stable;
        }

        .message {
          margin-bottom: 24px;
        }

        .message.user {
          text-align: right;
        }

        .message-label {
          margin-bottom: 7px;
          color: #63717c;
          font-size: 8px;
          letter-spacing: 1.5px;
        }

        .message-bubble {
          display: inline-block;
          max-width: 82%;
          padding: 13px 16px;
          border: 1px solid #27313a;
          border-radius: 11px;
          color: #c8d1d8;
          background: #11171d;
          font-size: 12px;
          line-height: 1.65;
          white-space: pre-wrap;
          text-align: left;
        }

        .message.user .message-bubble {
          border-color: #24425c;
          background: #102031;
        }

        .thinking {
          display: flex;
          align-items: center;
          gap: 12px;
          color: #64727e;
          font-size: 8px;
          letter-spacing: 1.5px;
        }

        .thinking-dots {
          display: flex;
          gap: 4px;
        }

        .thinking-dots i {
          width: 4px;
          height: 4px;
          border-radius: 50%;
          background: #568fb8;
          animation: pulse 1.1s infinite ease-in-out;
        }

        .thinking-dots i:nth-child(2) {
          animation-delay: .12s;
        }

        .thinking-dots i:nth-child(3) {
          animation-delay: .24s;
        }

        @keyframes pulse {
          0%, 100% { opacity: .25; }
          50% { opacity: 1; }
        }

        .composer-area {
          width: min(840px, 92%);
          flex: 0 0 auto;
          margin: 0 auto;
          padding: 0 0 20px;
        }

        .composer {
          min-height: 76px;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 9px;
          border: 1px solid #355b7c;
          border-radius: 14px;
          background: #11181f;
          box-shadow: 0 8px 35px rgba(0,0,0,.18);
        }

        .composer-icon {
          width: 40px;
          height: 45px;
          border: 0;
          color: #a4b1bc;
          background: transparent;
          font-size: 20px;
        }

        .composer-input {
          flex: 1;
          min-width: 0;
        }

        .composer-input input {
          width: 100%;
          border: 0;
          outline: 0;
          color: #e4ebf0;
          background: transparent;
          font-size: 13px;
        }

        .composer-input input::placeholder {
          color: #71808c;
        }

        .attachment {
          max-width: min(100%, 430px);
          display: inline-flex;
          align-items: center;
          gap: 7px;
          margin: 0 0 5px 4px;
          padding: 4px 7px;
          border: 1px solid #29445a;
          border-radius: 6px;
          color: #83b9dc;
          background: #0e1c29;
          font-size: 9px;
        }

        .attachment-name {
          min-width: 0;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }

        .attachment button {
          border: 0;
          color: #71818d;
          background: transparent;
        }

        .model-select {
          height: 39px;
          padding: 0 9px;
          border: 1px solid #27343f;
          border-radius: 8px;
          color: #cbd4dc;
          background: #0e141a;
          font-size: 10px;
        }

        .send {
          width: 45px;
          height: 45px;
          border: 0;
          border-radius: 9px;
          color: white;
          background: #187bea;
          font-size: 22px;
          font-weight: 300;
        }

        .send:disabled {
          opacity: .35;
          cursor: default;
        }

        .composer-hints {
          display: flex;
          justify-content: center;
          gap: 18px;
          padding-top: 10px;
          color: #5f6d78;
          font-size: 9px;
        }

        .rightbar {
          min-width: 0;
          min-height: 0;
          height: 100%;
          padding: 86px 14px 18px;
          border-left: 1px solid #202831;
          background: #0c1116;
          overflow-y: auto;
          overflow-x: hidden;
        }

        .side-panel {
          margin-bottom: 13px;
          padding: 16px;
          border: 1px solid #25303a;
          border-radius: 11px;
          background: #11171d;
        }

        .side-title {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 15px;
          color: #a8e2f8;
          font-size: 14px;
          font-weight: 500;
        }

        .side-title button {
          border: 0;
          color: #8c9aa6;
          background: transparent;
          font-size: 18px;
        }

        .system-status {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 9px;
          margin-bottom: 12px;
          border-bottom: 1px solid #202932;
          color: #38dc91;
          font-size: 10px;
        }

        .system-row {
          display: flex;
          justify-content: space-between;
          padding: 7px 0;
          color: #8996a1;
          font-size: 10px;
        }

        .system-row strong {
          color: #d1d9df;
          font-weight: 400;
        }

        .system-row strong.red-text {
          color: #ff6868;
        }

        .tool-list,
        .recent-list {
          display: grid;
          gap: 5px;
        }

        .tool {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 8px 4px;
          border: 0;
          color: #d1d8de;
          background: transparent;
          text-align: left;
          border-radius: 7px;
        }

        .tool:hover {
          background: #171f27;
        }

        .tool-icon {
          width: 37px;
          height: 37px;
          flex: 0 0 37px;
          display: grid;
          place-items: center;
          border: 1px solid #2c3a47;
          border-radius: 8px;
          color: #8ecbfa;
          background: #14202b;
          font-size: 15px;
        }

        .tool:nth-child(2) .tool-icon {
          color: #d69cf3;
          background: #1b1522;
        }

        .tool:nth-child(3) .tool-icon {
          color: #a7c4dc;
        }

        .tool:nth-child(4) .tool-icon {
          color: #b4c6d4;
        }

        .tool-copy strong {
          display: block;
          font-size: 10px;
          font-weight: 500;
        }

        .tool-copy span {
          display: block;
          margin-top: 3px;
          color: #71808c;
          font-size: 8px;
        }

        .recent-item {
          width: 100%;
          min-width: 0;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 7px 4px;
          border: 0;
          border-radius: 7px;
          color: #b8c2ca;
          background: transparent;
          font-size: 9px;
          text-align: left;
          overflow: hidden;
        }

        .recent-item:hover {
          background: #171f27;
        }

        .recent-item .recent-file-icon {
          flex: 0 0 auto;
          color: #7f8d98;
        }

        .recent-item strong {
          min-width: 0;
          flex: 1 1 auto;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          font-size: 9px;
          font-weight: 400;
        }

        .recent-item time {
          flex: 0 0 auto;
          margin-left: auto;
          color: #697681;
          font-size: 8px;
        }

        .recent-empty {
          padding: 8px 2px;
          color: #687681;
          font-size: 9px;
        }

        .page-shell {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          padding: 72px 70px;
        }

        .page-heading span {
          color: #4aaeff;
          font-size: 9px;
          letter-spacing: 2px;
        }

        .page-heading h1 {
          margin: 17px 0 9px;
          color: #edf1f4;
          font-size: 40px;
          font-weight: 500;
          letter-spacing: -1.2px;
        }

        .page-heading p {
          margin: 0;
          color: #788692;
          font-size: 13px;
        }

        .page-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
          margin-top: 50px;
        }

        .workspace-card,
        .empty-state,
        .settings-list {
          border: 1px solid #26313b;
          border-radius: 12px;
          background: #11171d;
        }

        .workspace-card {
          min-height: 180px;
          padding: 20px;
        }

        .card-icon,
        .empty-icon {
          color: #55adfa;
          font-size: 25px;
        }

        .card-icon.green {
          color: #42d9a0;
        }

        .workspace-card h3 {
          margin: 25px 0 8px;
          font-size: 14px;
          font-weight: 500;
        }

        .workspace-card p {
          color: #74828d;
          font-size: 10px;
          line-height: 1.6;
        }

        .workspace-card small {
          color: #73808a;
          font-size: 9px;
        }

        .green-text {
          color: #3bd991 !important;
        }

        .red-text {
          color: #ff6868 !important;
        }

        .empty-state {
          max-width: 650px;
          margin-top: 50px;
          padding: 48px;
          text-align: center;
        }

        .empty-state h2 {
          margin: 20px 0 7px;
          font-size: 18px;
          font-weight: 500;
        }

        .empty-state p {
          margin: 0 0 24px;
          color: #778691;
          font-size: 11px;
        }

        .primary-button {
          padding: 10px 15px;
          border: 1px solid #2d9bf3;
          border-radius: 8px;
          color: white;
          background: #1479df;
          font-size: 10px;
        }

        .settings-list {
          max-width: 760px;
          margin-top: 48px;
        }

        .setting {
          min-height: 76px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 20px;
          padding: 18px 22px;
          border-bottom: 1px solid #202a33;
        }

        .setting:last-child {
          border-bottom: 0;
        }

        .setting strong {
          display: block;
          font-size: 12px;
          font-weight: 500;
        }

        .setting span {
          display: block;
          margin-top: 5px;
          color: #71808b;
          font-size: 9px;
        }

        .setting b {
          font-size: 9px;
          letter-spacing: 1px;
        }

        .setting select {
          min-width: 150px;
          padding: 8px;
          border: 1px solid #2a353f;
          border-radius: 7px;
          color: #d2dbe2;
          background: #0e141a;
          font-size: 10px;
        }

        .modal-backdrop {
          position: fixed;
          z-index: 100;
          inset: 0;
          display: grid;
          place-items: center;
          background: rgba(3,6,9,.72);
          backdrop-filter: blur(8px);
        }

        .modal {
          width: min(480px, 90vw);
          padding: 25px;
          border: 1px solid #334452;
          border-radius: 12px;
          background: #11181f;
          box-shadow: 0 25px 70px rgba(0,0,0,.55);
        }

        .modal h2 {
          margin: 0 0 15px;
          font-size: 17px;
          font-weight: 500;
        }

        .modal p {
          color: #8996a0;
          font-size: 10px;
          line-height: 1.7;
        }

        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 9px;
          margin-top: 20px;
        }

        .modal-actions button {
          padding: 9px 14px;
          border: 1px solid #2b3945;
          border-radius: 7px;
          color: #c8d2da;
          background: #151c23;
          font-size: 10px;
        }

        .modal-actions button:last-child {
          border-color: #287fc3;
          background: #125c9d;
          color: white;
        }

        @media (max-height: 760px) {
          .topbar {
            flex-basis: 60px;
            height: 60px;
          }

          .welcome {
            padding-top: 28px;
          }

          .welcome h1 {
            margin-top: 16px;
            font-size: clamp(32px, 4vw, 44px);
          }

          .mode-cards {
            margin-top: 30px;
            margin-bottom: 25px;
          }

          .composer-area {
            padding-bottom: 12px;
          }
        }

        @media (max-width: 1250px) {
          .app {
            grid-template-columns: 250px minmax(0, 1fr) 250px;
          }

          .rightbar {
            padding-left: 10px;
            padding-right: 10px;
          }

          .welcome {
            padding-left: 28px;
            padding-right: 28px;
          }

          .mode-cards {
            gap: 9px;
          }
        }

        @media (max-width: 1100px) {
          .app {
            grid-template-columns: 225px minmax(0, 1fr);
          }

          .topbar {
            padding-left: 18px;
            padding-right: 18px;
          }

          .rightbar {
            display: none;
          }

          .suggestions {
            grid-template-columns: repeat(2, 1fr);
          }
        }
      `}</style>

      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark">M</div>
            <div>
              <div className="brand-name">
                OMNEXUS
              </div>
              <div className="brand-subtitle">
                THINK&nbsp;&nbsp; BUILD&nbsp;&nbsp; AUTOMATE
              </div>
            </div>
          </div>

          <div className="search">
            <span>⌕</span>
            <input
              value={search}
              onChange={(event) =>
                setSearch(event.target.value)
              }
              placeholder="Search conversations..."
            />
            <kbd>⌘ K</kbd>
          </div>

          <nav className="nav">
            <button
              className={
                activeView === "chat"
                  ? "active"
                  : ""
              }
              onClick={handleNewChat}
            >
              <span className="nav-icon">□</span>
              New Chat
            </button>

            <button
              className={
                activeView === "workspace"
                  ? "active"
                  : ""
              }
              onClick={() =>
                setActiveView("workspace")
              }
            >
              <span className="nav-icon">▣</span>
              Workspace
            </button>

            <button
              className={
                activeView === "knowledge"
                  ? "active"
                  : ""
              }
              onClick={() =>
                setActiveView("knowledge")
              }
            >
              <span className="nav-icon">◇</span>
              Knowledge
            </button>

            <button
              className={
                activeView === "automations"
                  ? "active"
                  : ""
              }
              onClick={() =>
                setActiveView("automations")
              }
            >
              <span className="nav-icon">⌘</span>
              Automations
            </button>

            <button
              className={
                activeView === "settings"
                  ? "active"
                  : ""
              }
              onClick={() =>
                setActiveView("settings")
              }
            >
              <span className="nav-icon">⚙</span>
              Settings
            </button>
          </nav>

          <div className="sidebar-divider" />

          <div className="section-heading">
            <span>Conversations</span>
            <button>⌄</button>
          </div>

          <div className="conversation-group">
            <div className="conversation-date">
              Today
            </div>

            <div className="conversation-list">
              {filteredConversations.length > 0 ? (
                filteredConversations
                  .slice(0, 6)
                  .map((item) => (
                    <button
                      className="conversation-item"
                      key={item.id}
                      onClick={() => {
                        if (item.id === session.id) {
                          setActiveView("chat");
                        }
                      }}
                    >
                      <span className="file-icon">
                        □
                      </span>
                      <span className="conversation-title">
                        {item.title}
                      </span>
                      <time>
                        {new Date(
                          item.time
                        ).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </time>
                    </button>
                  ))
              ) : (
                <div className="recent-empty">
                  No conversations yet
                </div>
              )}
            </div>
          </div>

          <div className="sidebar-spacer" />

          <div className="session-mini">
            <div className="session-mini-label">
              SESSION
            </div>
            <div className="session-mini-id">
              {session.id.slice(0, 18)}...
            </div>
            <button onClick={copySession}>
              ⧉ Copy Session ID
            </button>
          </div>
        </aside>

        <main className="main">
          <header className="topbar">
            <div className="breadcrumb">
              <span className="back">‹</span>
              <span>/</span>
              <span>
                {activeView === "chat"
                  ? "Chat"
                  : activeView.charAt(0).toUpperCase() +
                    activeView.slice(1)}
              </span>
            </div>

            <div className="top-actions">
              <div className="model-pill">
                <span className="green-dot" />
                Qwen3 8B (Local)
                <span>⌄</span>
              </div>

              <button className="top-icon">
                □
              </button>
              <button className="top-icon">
                ↗
              </button>
              <div className="profile">S</div>
            </div>
          </header>

          {renderWorkspace()}
        </main>

        <aside className="rightbar">
          <div className="side-panel">
            <div className="side-title">
              <span>System</span>
            </div>

            <div className="system-status">
              <span className="green-dot" />
              All Systems Operational
            </div>

            <div className="system-row">
              <span>Local AI</span>
              <strong>Qwen3 8B</strong>
            </div>

            <div className="system-row">
              <span>Privacy Mode</span>
              <strong>
                {isLocal
                  ? "Local Only"
                  : "Cloud Allowed"}
              </strong>
            </div>

            <div className="system-row">
              <span>Cloud Access</span>
              <strong className="red-text">
                {isLocal ? "Blocked" : "Available"}
              </strong>
            </div>
          </div>

          <div className="side-panel">
            <div className="side-title">
              <span>Tools</span>
              <button>+</button>
            </div>

            <div className="tool-list">
              {tools.map((tool) => (
                <button
                  className="tool"
                  key={tool.title}
                  onClick={tool.action}
                >
                  <span className="tool-icon">
                    {tool.icon}
                  </span>
                  <span className="tool-copy">
                    <strong>{tool.title}</strong>
                    <span>{tool.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="side-panel">
            <div className="side-title">
              <span>Recent Files</span>
              <button
                onClick={() =>
                  fileInputRef.current?.click()
                }
              >
                +
              </button>
            </div>

            <div className="recent-list">
              {attachedFile ? (
                <button
                  className="recent-item"
                  title={`Open ${attachedFile.name}`}
                  onClick={() => void openAttachedFile()}
                >
                  <span className="recent-file-icon">□</span>
                  <strong>{attachedFile.name}</strong>
                  <time>now</time>
                </button>
              ) : (
                <div className="recent-empty">
                  No recent files
                </div>
              )}
            </div>
          </div>

        </aside>

        <input
          ref={fileInputRef}
          type="file"
          hidden
          onChange={handleFileSelect}
        />

        {permissionRequest && (
          <div className="modal-backdrop">
            <div className="modal">
              <h2>Cloud AI Permission</h2>

              <p>
                Omnexus wants to use Cloud AI for this
                request.
              </p>

              <p>
                <strong>Data detected:</strong>{" "}
                {permissionRequest.detectedItems
                  .length > 0
                  ? permissionRequest.detectedItems.join(
                      ", "
                    )
                  : "No sensitive data detected"}
              </p>

              <p>
                <strong>Sensitivity:</strong>{" "}
                {permissionRequest.sensitivity}
              </p>

              {permissionRequest.containsPII && (
                <p>
                  Personal information was detected.
                </p>
              )}

              <p>{permissionRequest.message}</p>

              <div className="modal-actions">
                <button onClick={handleDeny}>
                  Deny
                </button>
                <button onClick={handleAllowOnce}>
                  Allow Once
                </button>
              </div>
            </div>
          </div>
        )}

        {blockedMessage && (
          <div className="modal-backdrop">
            <div className="modal">
              <h2>Cloud AI Blocked</h2>
              <p>{blockedMessage}</p>
              <div className="modal-actions">
                <button
                  onClick={() =>
                    setBlockedMessage(null)
                  }
                >
                  Got it
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default App;

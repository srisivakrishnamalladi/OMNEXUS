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
    useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const isLocal = privacyMode === "local-only";

  useEffect(() => {
    document.title = "Omnexus";
  }, []);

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

    setMessages((current) => [
      ...current,
      userMessage,
    ]);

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
        setBlockedMessage(
          response.message
        );
        return;
      }

      const assistantMessage: Message = {
        role: "assistant",
        content: response.response.content,
        timestamp: Date.now(),
      };

      setMessages((current) => [
        ...current,
        assistantMessage,
      ]);
    } catch (error) {
      const errorMessage: Message = {
        role: "assistant",
        content: `Error: ${
          error instanceof Error
            ? error.message
            : "Unknown error"
        }`,
        timestamp: Date.now(),
      };

      setMessages((current) => [
        ...current,
        errorMessage,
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
      setAttachedFile(file.name);
    }

    event.target.value = "";
  }

  async function copySession() {
    try {
      await navigator.clipboard.writeText(
        session.id
      );
    } catch {
      // Clipboard may be unavailable in some environments.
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
        (message) =>
          message.role === "user"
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
        setBlockedMessage(
          response.message
        );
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

      const assistantMessage: Message = {
        role: "assistant",
        content: response.response.content,
        timestamp: Date.now(),
      };

      setMessages((current) => [
        ...current,
        assistantMessage,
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
      icon: "✦",
      text: "Explain a concept",
      prompt:
        "Explain an interesting computer science concept in a simple way.",
    },
    {
      icon: "⌘",
      text: "Help with code",
      prompt:
        "Help me understand how to write better code.",
    },
    {
      icon: "◈",
      text: "Plan a project",
      prompt:
        "Help me plan a software project from idea to prototype.",
    },
    {
      icon: "⌕",
      text: "Research a topic",
      prompt:
        "Help me research an interesting technology topic.",
    },
    {
      icon: "◇",
      text: "Brainstorm ideas",
      prompt:
        "Give me five creative ideas for a technology project.",
    },
  ];

  function renderWorkspace() {
    if (activeView === "workspace") {
      return (
        <div className="content-page">
          <div className="page-eyebrow">
            OMNEXUS / WORKSPACE
          </div>
          <h1>Workspace</h1>
          <p className="page-subtitle">
            Your private environment for building,
            thinking and executing ideas.
          </p>

          <div className="workspace-grid">
            <div className="feature-card">
              <span>◈</span>
              <h3>Active Session</h3>
              <p>
                Current Omnexus session is ready.
              </p>
              <strong>
                {session.id.slice(0, 13)}...
              </strong>
            </div>

            <div className="feature-card">
              <span>◎</span>
              <h3>Local Intelligence</h3>
              <p>
                Qwen3:8B running through Ollama.
              </p>
              <strong className="online">
                ● CONNECTED
              </strong>
            </div>

            <div className="feature-card">
              <span>⌁</span>
              <h3>Privacy Gateway</h3>
              <p>
                Requests are evaluated before AI
                processing.
              </p>
              <strong className="online">
                ● ACTIVE
              </strong>
            </div>
          </div>
        </div>
      );
    }

    if (activeView === "knowledge") {
      return (
        <div className="content-page">
          <div className="page-eyebrow">
            OMNEXUS / KNOWLEDGE
          </div>
          <h1>Knowledge</h1>
          <p className="page-subtitle">
            Your private knowledge layer.
          </p>

          <div className="empty-panel">
            <div className="big-icon">◇</div>
            <h2>Knowledge Layer</h2>
            <p>
              Private documents, notes and contextual
              memory will live here.
            </p>
            <button
              className="glass-button primary"
              onClick={() =>
                fileInputRef.current?.click()
              }
            >
              + Add Document
            </button>
          </div>
        </div>
      );
    }

    if (activeView === "automations") {
      return (
        <div className="content-page">
          <div className="page-eyebrow">
            OMNEXUS / AUTOMATIONS
          </div>
          <h1>Automations</h1>
          <p className="page-subtitle">
            Intelligent actions, orchestrated privately.
          </p>

          <div className="empty-panel">
            <div className="big-icon">⌁</div>
            <h2>Automation Engine</h2>
            <p>
              Automation workflows are part of the
              next Omnexus layer.
            </p>
            <button
              className="glass-button primary"
              onClick={() =>
                setActiveView("chat")
              }
            >
              Return to Core
            </button>
          </div>
        </div>
      );
    }

    if (activeView === "settings") {
      return (
        <div className="content-page">
          <div className="page-eyebrow">
            OMNEXUS / SETTINGS
          </div>
          <h1>Settings</h1>
          <p className="page-subtitle">
            Configure how Omnexus operates.
          </p>

          <div className="settings-panel">
            <div className="setting-row">
              <div>
                <strong>Privacy Mode</strong>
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

            <div className="setting-row">
              <div>
                <strong>Local AI Engine</strong>
                <span>
                  Ollama / Qwen3:8B
                </span>
              </div>

              <span className="status-pill">
                ● READY
              </span>
            </div>

            <div className="setting-row">
              <div>
                <strong>Cloud Access</strong>
                <span>
                  {isLocal
                    ? "Blocked by Local Only mode."
                    : "Available according to privacy policy."}
                </span>
              </div>

              <span
                className={
                  isLocal
                    ? "status-pill danger"
                    : "status-pill"
                }
              >
                {isLocal
                  ? "BLOCKED"
                  : "AVAILABLE"}
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="chat-view">
        <div className="hero-area">
          <div
            className={`core-orbit ${
              isRunning ? "processing" : ""
            }`}
          >
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="orbit orbit-three" />

            <div className="core-glow" />

            <div className="core-sphere">
              <div className="core-grid" />
              <div className="core-ring">
                O
              </div>
              <div className="core-name">
                OMNEXUS
              </div>
              <div className="core-caption">
                {isRunning
                  ? "PROCESSING"
                  : "INTELLIGENCE"}
              </div>
            </div>
          </div>

          <div className="hero-copy">
            <span>
              {isRunning
                ? "OMNEXUS IS THINKING"
                : "PRIVATE INTELLIGENCE"}
            </span>

            <h1>
              Think.
              <br />
              Build.
              <br />
              <em>Privately.</em>
            </h1>

            <p>
              A more capable you,
              <br />
              on your own terms.
            </p>
          </div>
        </div>

        <div className="conversation">
          {messages.length === 0 ? (
            <div className="welcome-card glass-panel">
              <div className="message-avatar omnexus-avatar">
                O
              </div>

              <div className="welcome-content">
                <div className="message-meta">
                  <strong>Omnexus</strong>
                  <span>READY</span>
                </div>

                <h2>
                  Your private AI companion.
                </h2>

                <p>
                  Intelligence that stays under
                  your control. Ask me anything.
                </p>

                <div className="suggestions">
                  {suggestions.map(
                    (suggestion) => (
                      <button
                        key={suggestion.text}
                        className="suggestion"
                        onClick={() =>
                          handleRun(
                            suggestion.prompt
                          )
                        }
                      >
                        <span>
                          {suggestion.icon}
                        </span>
                        {suggestion.text}
                      </button>
                    )
                  )}
                </div>
              </div>
            </div>
          ) : (
            messages.map((message) => (
              <div
                key={message.timestamp}
                className={`message ${
                  message.role
                }`}
              >
                <div
                  className={`message-avatar ${
                    message.role === "user"
                      ? "user-avatar"
                      : "omnexus-avatar"
                  }`}
                >
                  {message.role === "user"
                    ? "Y"
                    : "O"}
                </div>

                <div className="message-body">
                  <div className="message-meta">
                    <strong>
                      {message.role === "user"
                        ? "You"
                        : "Omnexus"}
                    </strong>
                    <span>
                      {new Date(
                        message.timestamp
                      ).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>

                  <div className="message-bubble">
                    {message.content}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="composer-wrap">
          <div className="composer glass-panel">
            <button
              className="icon-button"
              title="Attach file"
              onClick={() =>
                fileInputRef.current?.click()
              }
            >
              ⌕
            </button>

            <div className="composer-main">
              {attachedFile && (
                <div className="attachment-chip">
                  <span>◇</span>
                  {attachedFile}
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
                type="text"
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

            <button
              className="send-button"
              disabled={
                isRunning || !command.trim()
              }
              onClick={() => handleRun()}
              title="Send"
            >
              {isRunning ? "…" : "➤"}
            </button>
          </div>

          <div className="composer-footer">
            <span>
              {isLocal
                ? "🔒 LOCAL PROCESSING"
                : "☁ CLOUD PROCESSING AVAILABLE"}
            </span>

            <span>
              Press ↵ to run
            </span>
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
            Inter,
            -apple-system,
            BlinkMacSystemFont,
            "SF Pro Display",
            "Segoe UI",
            sans-serif;
          color: #e9f7ff;
          background: #02050b;
          font-synthesis: none;
        }

        body {
          margin: 0;
          min-width: 1100px;
          min-height: 100vh;
          overflow: hidden;
          background:
            radial-gradient(
              circle at 55% 35%,
              rgba(0, 140, 255, 0.14),
              transparent 30%
            ),
            radial-gradient(
              circle at 80% 75%,
              rgba(0, 255, 220, 0.07),
              transparent 28%
            ),
            linear-gradient(
              135deg,
              #010308 0%,
              #06111e 45%,
              #02050a 100%
            );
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
          position: relative;
          width: 100vw;
          height: 100vh;
          overflow: hidden;
          display: grid;
          grid-template-columns: 285px 1fr 310px;
          background:
            linear-gradient(
              90deg,
              rgba(0,0,0,.30),
              transparent 25%,
              transparent 75%,
              rgba(0,0,0,.25)
            );
        }

        .app::before {
          content: "";
          position: absolute;
          inset: 0;
          pointer-events: none;
          opacity: .45;
          background-image:
            radial-gradient(
              circle at 15% 30%,
              rgba(80,180,255,.6) 0 1px,
              transparent 1px
            ),
            radial-gradient(
              circle at 72% 17%,
              rgba(80,180,255,.45) 0 1px,
              transparent 1px
            ),
            radial-gradient(
              circle at 85% 70%,
              rgba(100,255,230,.4) 0 1px,
              transparent 1px
            );
          background-size:
            170px 170px,
            230px 230px,
            290px 290px;
          animation: stars 18s linear infinite;
        }

        @keyframes stars {
          from {
            transform: translateY(0);
          }
          to {
            transform: translateY(-80px);
          }
        }

        .glass-panel,
        .glass-card,
        .sidebar-panel,
        .status-panel,
        .privacy-panel,
        .engine-panel,
        .session-panel {
          background:
            linear-gradient(
              135deg,
              rgba(255,255,255,.105),
              rgba(255,255,255,.025)
            );
          border: 1px solid rgba(130,210,255,.25);
          box-shadow:
            inset 0 1px 0 rgba(255,255,255,.12),
            0 18px 60px rgba(0,0,0,.35),
            0 0 35px rgba(0,130,255,.08);
          backdrop-filter: blur(24px) saturate(140%);
          -webkit-backdrop-filter: blur(24px) saturate(140%);
        }

        .sidebar {
          position: relative;
          z-index: 3;
          padding: 28px 18px 20px;
          border-right: 1px solid rgba(130,210,255,.12);
          background:
            linear-gradient(
              180deg,
              rgba(1,8,18,.74),
              rgba(2,9,17,.45)
            );
          backdrop-filter: blur(30px);
        }

        .brand {
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 3px 10px 28px;
        }

        .brand-orb {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          border: 2px solid #66cfff;
          box-shadow:
            0 0 12px #169fff,
            inset 0 0 14px rgba(70,200,255,.4);
          display: grid;
          place-items: center;
          font-size: 23px;
          color: #bdeeff;
          animation: breathe 3s ease-in-out infinite;
        }

        @keyframes breathe {
          50% {
            box-shadow:
              0 0 25px #169fff,
              inset 0 0 20px rgba(70,200,255,.6);
          }
        }

        .brand-title {
          font-size: 20px;
          letter-spacing: 6px;
          font-weight: 500;
        }

        .brand-subtitle {
          margin-top: 3px;
          color: #6f9bb8;
          font-size: 8px;
          letter-spacing: 2px;
        }

        .nav-panel {
          padding: 10px;
          border-radius: 18px;
          margin-bottom: 12px;
        }

        .nav-item {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 14px;
          border: 0;
          background: transparent;
          color: #91b0c8;
          padding: 13px 14px;
          border-radius: 11px;
          text-align: left;
          transition: .2s ease;
        }

        .nav-item:hover,
        .nav-item.active {
          color: white;
          background:
            linear-gradient(
              90deg,
              rgba(45,154,255,.26),
              rgba(45,154,255,.04)
            );
          box-shadow:
            inset 0 0 20px rgba(50,170,255,.08),
            0 0 18px rgba(20,140,255,.08);
        }

        .nav-icon {
          width: 22px;
          text-align: center;
          color: #78cfff;
          font-size: 17px;
        }

        .section-title {
          color: #63869e;
          font-size: 9px;
          letter-spacing: 2px;
          margin: 20px 12px 9px;
        }

        .privacy-panel,
        .engine-panel,
        .session-panel {
          border-radius: 18px;
          padding: 16px;
          margin-bottom: 12px;
        }

        .privacy-select {
          width: 100%;
          margin-top: 8px;
          padding: 10px 11px;
          color: white;
          border: 1px solid rgba(83,208,255,.45);
          border-radius: 10px;
          outline: none;
          background: rgba(0,20,38,.7);
        }

        .privacy-status {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-top: 10px;
          color: #6affca;
          font-size: 10px;
        }

        .lock {
          color: #63ffcc;
        }

        .engine-row {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-top: 10px;
        }

        .engine-icon {
          width: 40px;
          height: 40px;
          display: grid;
          place-items: center;
          border-radius: 12px;
          background: rgba(0,150,255,.12);
          color: #70d8ff;
          font-size: 20px;
          box-shadow: 0 0 22px rgba(0,150,255,.15);
        }

        .engine-name {
          font-size: 12px;
        }

        .engine-model {
          color: #739bb6;
          font-size: 10px;
          margin-top: 3px;
        }

        .online {
          color: #59ffb9;
        }

        .session-id {
          color: #7394aa;
          font-family: monospace;
          font-size: 10px;
          margin-top: 10px;
        }

        .copy-button {
          margin-top: 9px;
          color: #6fcfff;
          background: transparent;
          border: 0;
          font-size: 10px;
          padding: 0;
        }

        .main {
          position: relative;
          z-index: 2;
          min-width: 0;
          overflow: hidden;
          display: flex;
          flex-direction: column;
        }

        .topbar {
          height: 72px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 34px;
          border-bottom: 1px solid rgba(130,210,255,.09);
        }

        .top-links {
          display: flex;
          gap: 25px;
          color: #63849a;
          font-size: 9px;
          letter-spacing: 2px;
        }

        .top-links span:first-child {
          color: #a5dcf8;
        }

        .top-status {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #5dffc1;
          font-size: 9px;
          letter-spacing: 1px;
        }

        .status-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #55ffbb;
          box-shadow: 0 0 12px #55ffbb;
        }

        .chat-view {
          flex: 1;
          min-height: 0;
          overflow: hidden;
          display: grid;
          grid-template-rows: 405px minmax(0, 1fr) auto;
          padding: 10px 30px 28px;
        }

        .chat-view::-webkit-scrollbar {
          width: 5px;
        }

        .chat-view::-webkit-scrollbar-thumb {
          background: rgba(90,190,255,.2);
          border-radius: 10px;
        }

        .hero-area {
          position: relative;
          height: 405px;
          min-height: 0;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .core-orbit {
          position: relative;
          width: 360px;
          height: 360px;
          display: grid;
          place-items: center;
          perspective: 900px;
        }

        .core-orbit.processing {
          animation: coreProcessing 1.4s ease-in-out infinite;
        }

        @keyframes coreProcessing {
          50% {
            transform: scale(1.035);
          }
        }

        .orbit {
          position: absolute;
          border: 1px solid rgba(73,191,255,.5);
          border-radius: 50%;
          box-shadow: 0 0 15px rgba(0,145,255,.18);
        }

        .orbit-one {
          width: 350px;
          height: 110px;
          transform: rotateX(67deg) rotateZ(-18deg);
          animation: orbitOne 9s linear infinite;
        }

        .orbit-two {
          width: 310px;
          height: 135px;
          transform: rotateX(68deg) rotateY(22deg) rotateZ(26deg);
          animation: orbitTwo 7s linear infinite reverse;
        }

        .orbit-three {
          width: 265px;
          height: 95px;
          transform: rotateY(72deg) rotateZ(20deg);
          animation: orbitThree 5s linear infinite;
        }

        @keyframes orbitOne {
          to {
            transform:
              rotateX(67deg)
              rotateZ(342deg);
          }
        }

        @keyframes orbitTwo {
          to {
            transform:
              rotateX(68deg)
              rotateY(22deg)
              rotateZ(-334deg);
          }
        }

        @keyframes orbitThree {
          to {
            transform:
              rotateY(72deg)
              rotateZ(380deg);
          }
        }

        .core-glow {
          position: absolute;
          width: 240px;
          height: 240px;
          border-radius: 50%;
          background:
            radial-gradient(
              circle,
              rgba(20,167,255,.30),
              rgba(0,100,255,.09) 45%,
              transparent 70%
            );
          filter: blur(12px);
          animation: glow 3s ease-in-out infinite;
        }

        @keyframes glow {
          50% {
            transform: scale(1.16);
            opacity: .72;
          }
        }

        .core-sphere {
          position: relative;
          width: 195px;
          height: 195px;
          border-radius: 50%;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          background:
            radial-gradient(
              circle at 35% 25%,
              rgba(105,222,255,.3),
              transparent 27%
            ),
            radial-gradient(
              circle,
              rgba(5,35,65,.95),
              rgba(0,8,18,.98)
            );
          border: 1px solid rgba(105,220,255,.85);
          box-shadow:
            0 0 22px rgba(30,168,255,.9),
            inset 0 0 50px rgba(10,123,255,.3);
        }

        .core-grid {
          position: absolute;
          inset: -20%;
          opacity: .4;
          background:
            linear-gradient(
              rgba(65,190,255,.25) 1px,
              transparent 1px
            ),
            linear-gradient(
              90deg,
              rgba(65,190,255,.25) 1px,
              transparent 1px
            );
          background-size: 18px 18px;
          transform: perspective(250px)
            rotateX(55deg)
            rotateZ(20deg);
          animation: gridMove 5s linear infinite;
        }

        @keyframes gridMove {
          to {
            transform:
              perspective(250px)
              rotateX(55deg)
              rotateZ(20deg)
              translate(18px, 18px);
          }
        }

        .core-ring {
          position: relative;
          z-index: 2;
          width: 55px;
          height: 55px;
          border: 2px solid #72d8ff;
          border-radius: 50%;
          display: grid;
          place-items: center;
          color: white;
          font-size: 28px;
          box-shadow:
            0 0 25px rgba(60,200,255,.9),
            inset 0 0 20px rgba(60,200,255,.4);
        }

        .core-name,
        .core-caption {
          position: relative;
          z-index: 2;
        }

        .core-name {
          margin-top: 10px;
          letter-spacing: 6px;
          font-size: 10px;
        }

        .core-caption {
          margin-top: 5px;
          color: #65c9ee;
          font-size: 7px;
          letter-spacing: 3px;
        }

        .hero-copy {
          position: absolute;
          left: 8%;
          top: 105px;
          width: 180px;
        }

        .hero-copy > span {
          color: #56cfff;
          font-size: 8px;
          letter-spacing: 2px;
        }

        .hero-copy h1 {
          margin: 14px 0;
          font-size: 34px;
          line-height: 1.08;
          font-weight: 300;
          letter-spacing: -1px;
        }

        .hero-copy em {
          color: #72d7ff;
          font-style: normal;
          text-shadow: 0 0 20px rgba(50,190,255,.5);
        }

        .hero-copy p {
          color: #66869b;
          font-size: 10px;
          line-height: 1.7;
        }

        .conversation {
  width: min(760px, 88%);
  height: 100%;
  min-height: 0;
  margin: -5px auto 20px;
  z-index: 4;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 6px;
}

.conversation::-webkit-scrollbar {
  width: 5px;
}

.conversation::-webkit-scrollbar-thumb {
  background: rgba(90, 190, 255, .2);
  border-radius: 10px;
}

        .welcome-card {
          border-radius: 22px;
          padding: 24px;
          display: flex;
          gap: 18px;
        }

        .message {
          display: flex;
          gap: 14px;
          margin-bottom: 22px;
        }

        .message.user {
          flex-direction: row-reverse;
        }

        .message-avatar {
          flex: 0 0 38px;
          width: 38px;
          height: 38px;
          border-radius: 50%;
          display: grid;
          place-items: center;
          font-size: 13px;
        }

        .omnexus-avatar {
          color: #bff0ff;
          border: 1px solid #43bfff;
          background: rgba(0,135,255,.12);
          box-shadow:
            0 0 20px rgba(0,150,255,.25);
        }

        .user-avatar {
          color: #d9e7f0;
          border: 1px solid rgba(200,230,245,.25);
          background: rgba(255,255,255,.06);
        }

        .welcome-content {
          flex: 1;
        }

        .message-meta {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 9px;
          font-size: 11px;
        }

        .message-meta span {
          color: #60869e;
          font-size: 8px;
          letter-spacing: 1px;
        }

        .welcome-content h2 {
          margin: 4px 0 6px;
          font-size: 20px;
          font-weight: 400;
        }

        .welcome-content p {
          margin: 0;
          color: #7698ad;
          font-size: 11px;
        }

        .suggestions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 17px;
        }

        .suggestion {
          color: #9bc5dc;
          background: rgba(5,28,45,.7);
          border: 1px solid rgba(90,180,230,.2);
          border-radius: 9px;
          padding: 8px 11px;
          font-size: 9px;
          transition: .2s;
        }

        .suggestion:hover {
          color: white;
          border-color: rgba(80,190,255,.55);
          box-shadow: 0 0 16px rgba(20,150,255,.12);
          transform: translateY(-1px);
        }

        .suggestion span {
          color: #68d3ff;
          margin-right: 6px;
        }

        .message-body {
          max-width: 75%;
        }

        .message.user .message-body {
          text-align: right;
        }

        .message-bubble {
          padding: 13px 16px;
          border: 1px solid rgba(90,180,230,.18);
          border-radius: 14px;
          background: rgba(255,255,255,.045);
          color: #b9d4e3;
          font-size: 12px;
          line-height: 1.6;
          white-space: pre-wrap;
        }

        .message.user .message-bubble {
          background:
            linear-gradient(
              135deg,
              rgba(30,130,210,.18),
              rgba(30,80,130,.08)
            );
        }

        .composer-wrap {
  width: min(800px, 92%);
  margin: 0 auto;
  position: relative;
  z-index: 10;
}

        .composer {
          min-height: 68px;
          border-radius: 20px;
          padding: 9px;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .icon-button {
          width: 45px;
          height: 45px;
          flex: 0 0 45px;
          border: 0;
          background: transparent;
          color: #75b9d8;
          font-size: 21px;
          border-radius: 12px;
        }

        .icon-button:hover {
          color: white;
          background: rgba(100,200,255,.08);
        }

        .composer-main {
          flex: 1;
          min-width: 0;
        }

        .composer input {
          width: 100%;
          border: 0;
          outline: none;
          color: #dff5ff;
          background: transparent;
          font-size: 13px;
          padding: 9px;
        }

        .composer input::placeholder {
          color: #547388;
        }

        .send-button {
          width: 47px;
          height: 47px;
          border: 1px solid rgba(100,210,255,.55);
          border-radius: 13px;
          color: white;
          background:
            linear-gradient(
              135deg,
              rgba(25,158,255,.75),
              rgba(0,80,180,.45)
            );
          box-shadow: 0 0 22px rgba(20,150,255,.22);
          font-size: 20px;
        }

        .send-button:hover:not(:disabled) {
          box-shadow:
            0 0 30px rgba(20,170,255,.55);
          transform: translateY(-1px);
        }

        .send-button:disabled {
          opacity: .35;
          cursor: default;
        }

        .attachment-chip {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          margin-left: 8px;
          padding: 4px 8px;
          color: #8dd8f8;
          background: rgba(20,130,200,.1);
          border: 1px solid rgba(80,190,240,.2);
          border-radius: 7px;
          font-size: 9px;
        }

        .attachment-chip button {
          border: 0;
          background: transparent;
          color: #7da8bb;
        }

        .composer-footer {
          display: flex;
          justify-content: space-between;
          padding: 8px 14px 0;
          color: #4f7185;
          font-size: 8px;
          letter-spacing: .8px;
        }

        .composer-footer span:first-child {
          color: #55dcae;
        }

        .rightbar {
          position: relative;
          z-index: 3;
          padding: 94px 18px 20px;
          border-left: 1px solid rgba(130,210,255,.12);
          background:
            linear-gradient(
              180deg,
              rgba(1,8,18,.42),
              rgba(2,9,17,.65)
            );
          backdrop-filter: blur(25px);
        }

        .status-panel,
        .data-panel,
        .local-panel {
          border-radius: 18px;
          padding: 18px;
          margin-bottom: 12px;
        }

        .panel-title {
          color: #87a9bf;
          font-size: 9px;
          letter-spacing: 2px;
          margin-bottom: 15px;
        }

        .system-ok {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px;
          border-radius: 10px;
          color: #62ffc2;
          background: rgba(20,180,120,.05);
          border: 1px solid rgba(70,220,170,.14);
          font-size: 10px;
        }

        .system-row {
          display: flex;
          justify-content: space-between;
          padding: 10px 2px 2px;
          color: #91b0c3;
          font-size: 10px;
        }

        .system-row strong {
          color: #62ffc2;
          font-weight: 400;
        }

        .data-panel {
          min-height: 105px;
        }

        .shield {
          float: left;
          margin-right: 13px;
          color: #63ffcf;
          font-size: 36px;
          filter: drop-shadow(0 0 9px rgba(50,255,200,.35));
        }

        .data-title {
          font-size: 11px;
          margin-bottom: 6px;
        }

        .data-copy {
          color: #7191a5;
          font-size: 9px;
          line-height: 1.6;
        }

        .local-panel {
          min-height: 180px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }

        .mini-orb {
          width: 92px;
          height: 92px;
          margin: 2px auto 10px;
          border-radius: 50%;
          border: 1px solid rgba(90,210,255,.6);
          background:
            radial-gradient(
              circle,
              rgba(0,130,255,.28),
              rgba(0,20,40,.8)
            );
          box-shadow:
            0 0 25px rgba(0,145,255,.35),
            inset 0 0 20px rgba(0,145,255,.25);
          display: grid;
          place-items: center;
          color: #83dbff;
          font-size: 29px;
          animation: miniSpin 8s linear infinite;
        }

        @keyframes miniSpin {
          to {
            transform: rotate(360deg);
          }
        }

        .local-title {
          text-align: center;
          font-size: 10px;
          letter-spacing: 1px;
        }

        .local-copy {
          text-align: center;
          color: #63c5e8;
          font-size: 8px;
          letter-spacing: 1.5px;
          margin-top: 6px;
        }

        .quote {
          color: #6d899c;
          font-family: monospace;
          font-size: 9px;
          line-height: 1.8;
          padding: 14px;
          border-left: 1px solid rgba(80,190,255,.3);
        }

        .content-page {
          height: 100%;
          overflow-y: auto;
          padding: 80px 70px;
        }

        .page-eyebrow {
          color: #5fcaff;
          font-size: 8px;
          letter-spacing: 3px;
          margin-bottom: 16px;
        }

        .content-page h1 {
          margin: 0;
          font-size: 42px;
          font-weight: 300;
        }

        .page-subtitle {
          color: #7191a7;
          font-size: 13px;
          margin-top: 10px;
        }

        .workspace-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 15px;
          margin-top: 50px;
        }

        .feature-card,
        .empty-panel,
        .settings-panel {
          border: 1px solid rgba(110,205,255,.2);
          border-radius: 18px;
          background: rgba(255,255,255,.045);
          backdrop-filter: blur(20px);
          box-shadow:
            inset 0 1px rgba(255,255,255,.08),
            0 20px 50px rgba(0,0,0,.25);
        }

        .feature-card {
          min-height: 180px;
          padding: 24px;
        }

        .feature-card > span,
        .big-icon {
          color: #65d3ff;
          font-size: 28px;
          text-shadow: 0 0 15px rgba(60,190,255,.5);
        }

        .feature-card h3 {
          margin: 24px 0 8px;
          font-size: 14px;
          font-weight: 400;
        }

        .feature-card p {
          color: #6e8da1;
          font-size: 10px;
          line-height: 1.6;
        }

        .feature-card strong {
          display: block;
          margin-top: 20px;
          font-size: 9px;
          letter-spacing: 1px;
        }

        .empty-panel {
          max-width: 650px;
          margin-top: 45px;
          padding: 50px;
          text-align: center;
        }

        .empty-panel h2 {
          font-weight: 400;
          margin-top: 18px;
        }

        .empty-panel p {
          color: #718ea0;
          font-size: 11px;
          margin-bottom: 25px;
        }

        .glass-button {
          padding: 10px 17px;
          border-radius: 10px;
          border: 1px solid rgba(100,205,255,.3);
          color: #b7e9ff;
          background: rgba(30,150,230,.09);
        }

        .glass-button:hover {
          border-color: rgba(100,205,255,.7);
          box-shadow: 0 0 20px rgba(40,170,255,.12);
        }

        .glass-button.primary {
          background: rgba(30,145,235,.22);
        }

        .settings-panel {
          max-width: 750px;
          margin-top: 45px;
        }

        .setting-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 20px 24px;
          border-bottom: 1px solid rgba(120,200,240,.08);
        }

        .setting-row:last-child {
          border-bottom: 0;
        }

        .setting-row strong {
          display: block;
          font-size: 12px;
          font-weight: 400;
        }

        .setting-row span:not(.status-pill) {
          display: block;
          margin-top: 5px;
          color: #68879b;
          font-size: 9px;
        }

        .setting-row select {
          color: #c7ebfa;
          background: #071522;
          border: 1px solid rgba(100,200,255,.25);
          border-radius: 8px;
          padding: 8px;
        }

        .status-pill {
          color: #5cffbd;
          border: 1px solid rgba(80,240,180,.22);
          background: rgba(40,220,150,.06);
          padding: 5px 8px;
          border-radius: 20px;
          font-size: 8px;
          letter-spacing: 1px;
        }

        .status-pill.danger {
          color: #ff8e8e;
          border-color: rgba(255,90,90,.2);
          background: rgba(255,70,70,.06);
        }

        .modal-backdrop {
          position: fixed;
          z-index: 100;
          inset: 0;
          display: grid;
          place-items: center;
          background: rgba(0,4,10,.62);
          backdrop-filter: blur(15px);
        }

        .modal {
          width: min(480px, 90vw);
          padding: 28px;
          border-radius: 20px;
          border: 1px solid rgba(100,205,255,.38);
          background:
            linear-gradient(
              135deg,
              rgba(12,35,52,.93),
              rgba(3,12,22,.95)
            );
          box-shadow:
            0 30px 100px rgba(0,0,0,.6),
            0 0 45px rgba(20,140,255,.14);
        }

        .modal h2 {
          margin-top: 0;
          font-size: 18px;
          font-weight: 400;
        }

        .modal p {
          color: #89a8ba;
          font-size: 11px;
          line-height: 1.7;
        }

        .modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 22px;
        }

        .modal-actions button {
          border-radius: 9px;
          padding: 9px 15px;
          color: #bce9fb;
          background: rgba(255,255,255,.06);
          border: 1px solid rgba(120,200,240,.2);
        }

        .modal-actions button:last-child {
          background: rgba(30,150,235,.24);
          border-color: rgba(80,190,255,.45);
        }

        @media (max-width: 1250px) {
          .app {
            grid-template-columns: 245px 1fr 260px;
          }

          .hero-copy {
            display: none;
          }

          .rightbar {
            padding-left: 12px;
            padding-right: 12px;
          }
        }
      `}</style>

      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-orb">O</div>
            <div>
              <div className="brand-title">
                OMNEXUS
              </div>
              <div className="brand-subtitle">
                YOUR PRIVATE AI COMPANION
              </div>
            </div>
          </div>

          <div className="nav-panel glass-panel">
            <button
              className={`nav-item ${
                activeView === "chat"
                  ? "active"
                  : ""
              }`}
              onClick={() =>
                setActiveView("chat")
              }
            >
              <span className="nav-icon">
                +
              </span>
              New Chat
            </button>

            <button
              className={`nav-item ${
                activeView === "workspace"
                  ? "active"
                  : ""
              }`}
              onClick={() =>
                setActiveView("workspace")
              }
            >
              <span className="nav-icon">
                ◈
              </span>
              Workspace
            </button>

            <button
              className={`nav-item ${
                activeView === "knowledge"
                  ? "active"
                  : ""
              }`}
              onClick={() =>
                setActiveView("knowledge")
              }
            >
              <span className="nav-icon">
                ◇
              </span>
              Knowledge
            </button>

            <button
              className={`nav-item ${
                activeView === "automations"
                  ? "active"
                  : ""
              }`}
              onClick={() =>
                setActiveView("automations")
              }
            >
              <span className="nav-icon">
                ⌁
              </span>
              Automations
            </button>

            <button
              className={`nav-item ${
                activeView === "settings"
                  ? "active"
                  : ""
              }`}
              onClick={() =>
                setActiveView("settings")
              }
            >
              <span className="nav-icon">
                ⚙
              </span>
              Settings
            </button>
          </div>

          <div className="section-title">
            PRIVACY MODE
          </div>

          <div className="privacy-panel">
            <div className="privacy-status">
              <span className="lock">
                🔒
              </span>
              {isLocal
                ? "Local processing active"
                : "Privacy policy active"}
            </div>

            <select
              className="privacy-select"
              value={privacyMode}
              disabled={isRunning}
              onChange={(event) =>
                setPrivacyMode(
                  event.target.value as PrivacyMode
                )
              }
            >
              <option value="local-only">
                🔒 Local Only
              </option>
              <option value="ask-before-cloud">
                🟡 Ask Before Cloud
              </option>
              <option value="cloud-allowed">
                ☁ Cloud Allowed
              </option>
            </select>
          </div>

          <div className="section-title">
            AI ENGINE
          </div>

          <div className="engine-panel">
            <div className="engine-row">
              <div className="engine-icon">
                ◎
              </div>

              <div>
                <div className="engine-name">
                  Ollama (Local)
                </div>
                <div className="engine-model">
                  Qwen3:8B
                </div>
              </div>
            </div>

            <div className="privacy-status">
              <span>●</span>
              Connected
            </div>
          </div>

          <div className="section-title">
            SESSION
          </div>

          <div className="session-panel">
            <div className="session-id">
              {session.id.slice(0, 18)}...
            </div>

            <button
              className="copy-button"
              onClick={copySession}
            >
              ⧉ Copy Session ID
            </button>
          </div>
        </aside>

        <main className="main">
          <header className="topbar">
            <div className="top-links">
              <span>THINK</span>
              <span>BUILD</span>
              <span>AUTOMATE</span>
              <span>PRIVATELY</span>
            </div>

            <div className="top-status">
              <span className="status-dot" />
              {isLocal
                ? "LOCAL • SECURE"
                : "SYSTEM • READY"}
            </div>
          </header>

          {renderWorkspace()}
        </main>

        <aside className="rightbar">
          <div className="status-panel">
            <div className="panel-title">
              SYSTEM STATUS
            </div>

            <div className="system-ok">
              <span className="status-dot" />
              All Systems Operational
            </div>

            <div className="system-row">
              <span>Local AI</span>
              <strong>Connected</strong>
            </div>

            <div className="system-row">
              <span>Privacy Gateway</span>
              <strong>Active</strong>
            </div>

            <div className="system-row">
              <span>Ollama</span>
              <strong>Running</strong>
            </div>

            <div className="system-row">
              <span>Qwen3:8B</span>
              <strong>Ready</strong>
            </div>
          </div>

          <div className="data-panel glass-panel">
            <div className="shield">
              ♢
            </div>

            <div className="data-title">
              YOUR DATA. YOUR CONTROL.
            </div>

            <div className="data-copy">
              Private by design.
              <br />
              In your hands. Always.
            </div>
          </div>

          <div className="local-panel glass-panel">
            <div className="mini-orb">
              O
            </div>

            <div>
              <div className="local-title">
                LOCAL PROCESSING
              </div>

              <div className="local-copy">
                {isLocal
                  ? "CLOUD ACCESS: BLOCKED"
                  : "CLOUD ACCESS: AVAILABLE"}
              </div>
            </div>
          </div>

          <div className="quote">
            “A more capable you,
            <br />
            on your own terms.”
            <br />
            <br />
            — OMNEXUS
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
              <h2>
                🔐 Cloud AI Permission
              </h2>

              <p>
                Omnexus wants to use Cloud AI
                for this request.
              </p>

              <p>
                <strong>
                  Data detected:
                </strong>{" "}
                {permissionRequest
                  .detectedItems.length > 0
                  ? permissionRequest.detectedItems.join(
                      ", "
                    )
                  : "No sensitive data detected"}
              </p>

              <p>
                <strong>
                  Sensitivity:
                </strong>{" "}
                {permissionRequest.sensitivity}
              </p>

              {permissionRequest.containsPII && (
                <p>
                  ⚠️ Personal information was
                  detected.
                </p>
              )}

              <p>
                {permissionRequest.message}
              </p>

              <div className="modal-actions">
                <button
                  onClick={handleDeny}
                >
                  Deny
                </button>

                <button
                  onClick={handleAllowOnce}
                >
                  Allow Once
                </button>
              </div>
            </div>
          </div>
        )}

        {blockedMessage && (
          <div className="modal-backdrop">
            <div className="modal">
              <h2>
                🔴 Cloud AI Blocked
              </h2>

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
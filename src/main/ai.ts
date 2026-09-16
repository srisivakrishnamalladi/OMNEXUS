import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";

let computerPermissionGranted = false;
let screenPermissionGranted = false;

export function setComputerPermissionGranted(granted: boolean): void {
  computerPermissionGranted = granted;
}

export function setScreenPermissionGranted(granted: boolean): void {
  screenPermissionGranted = granted;
}

function requireScreenPermission(): void {
  if (!screenPermissionGranted) {
    throw new Error(
      "Screen access is blocked. Grant Screen Access in Omnexus first."
    );
  }
}

function requireComputerPermission(): void {
  if (!computerPermissionGranted) {
    throw new Error(
      "Computer control is blocked. Grant Computer Access in Omnexus first."
    );
  }
}

import fs from "fs";
import path from "path";

import { AIRouter } from "../core/ai/router";
import { evaluatePrivacy } from "../core/privacy/gateway";
import { perceiveCurrentScreen } from "../core/perception";
import { perceiveScreenVisually } from "../core/vision";
import { executeUIInteraction, waitForUI } from "../core/computer";
import {
  isFilesystemPermissionGranted,
  requestFilesystemPermission,
  requireFilesystemPermission,
} from "./permissions";

const router = new AIRouter();

type TaskMemoryEntry = {
  description: string;
  result: unknown;
};

type TaskMemory = {
  originalRequest: string;
  completed: TaskMemoryEntry[];
};

function createTaskMemory(originalRequest: string): TaskMemory {
  return {
    originalRequest,
    completed: [],
  };
}

function recordTaskMemory(
  memory: TaskMemory,
  description: string,
  result: unknown
): void {
  memory.completed.push({ description, result });
}

function formatTaskMemory(memory: TaskMemory): string {
  if (memory.completed.length === 0) {
    return "No actions have completed yet.";
  }

  return memory.completed
    .map(
      (entry, index) =>
        `${index + 1}. ${entry.description}\n` +
        `   RESULT: ${JSON.stringify(entry.result)}`
    )
    .join("\n");
}


let externalPrivacyApprovalGranted = false;

ipcMain.handle("permission:external-status", async () => ({
  granted: externalPrivacyApprovalGranted,
}));

ipcMain.handle("permission:request-external", async () => {
  if (externalPrivacyApprovalGranted) {
    return { granted: true };
  }

  const win = BrowserWindow.getAllWindows()[0];

  const result = await dialog.showMessageBox(win ?? undefined, {
    type: "warning",
    title: "External AI Permission",
    message: "Allow this request to use external AI?",
    detail:
      "Omnexus detected personal or sensitive information. The Privacy Gateway will sanitize the request before anything leaves this device.",
    buttons: ["Allow for this session", "Deny"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  externalPrivacyApprovalGranted = result.response === 0;
  return { granted: externalPrivacyApprovalGranted };
});

ipcMain.handle("permission:revoke-external", async () => {
  externalPrivacyApprovalGranted = false;
  return { granted: false };
});

type ToolCall = {
  type: "tool_call";
  tool:
    | "perceive_screen"
    | "organize_desktop"
    | "create_folder"
    | "create_file"
    | "write_file"
    | "read_file"
    | "list_folder"
    | "copy"
    | "move"
    | "delete"
    | "open";
  arguments: Record<string, unknown>;
};

type ExternalRequestCall = {
  type: "external_request";
  query: string;
};

type UIInteractionCall = {
  type: "computer_action";
  action: "click" | "type" | "press_key";
  target?: string;
  text?: string;
  key?: string;
};

type ComputerActionCall = {
  type: "computer_action";
  action:
    | "open_application"
    | "open_url";
  target: string;
};

const FILESYSTEM_TOOLS = new Set<ToolCall["tool"]>([
  "organize_desktop",
  "create_folder",
  "create_file",
  "write_file",
  "read_file",
  "list_folder",
  "copy",
  "move",
  "delete",
  "open",
]);

function normalizeFilesystemRoute(parsed: Record<string, unknown>): ToolCall | null {
  // Gemma can occasionally label a filesystem operation as a
  // computer_action. Normalize that protocol mistake here rather than
  // exposing the JSON to the user or bypassing filesystem permissions.
  if (
    parsed.type !== "computer_action" ||
    typeof parsed.action !== "string" ||
    !FILESYSTEM_TOOLS.has(parsed.action as ToolCall["tool"])
  ) {
    return null;
  }

  const rawArguments =
    parsed.arguments && typeof parsed.arguments === "object"
      ? parsed.arguments
      : parsed.args && typeof parsed.args === "object"
        ? parsed.args
        : {};

  return {
    type: "tool_call",
    tool: parsed.action as ToolCall["tool"],
    arguments: rawArguments as Record<string, unknown>,
  };
}

function inferObviousLocalFilesystemRoute(userPrompt: string): ToolCall | null {
  const prompt = userPrompt.trim();

  // Gemma 3 4B can occasionally answer with a conversational acknowledgement
  // instead of emitting the action JSON. For unambiguous local filesystem
  // requests, recover the intended tool call deterministically. This does not
  // bypass permissions; executeLocalTool still enforces Filesystem Access.
  const createFolder = prompt.match(
    /^(?:please\s+)?create\s+(?:a\s+)?folder\s+(?:named|called)\s+["“']?(.+?)["”']?\s+(?:on|in)\s+(?:my\s+)?desktop\.?$/i
  );

  if (createFolder?.[1]) {
    const name = createFolder[1].trim().replace(/["“”']+$/g, "").trim();
    if (name && !name.includes("/")) {
      return {
        type: "tool_call",
        tool: "create_folder",
        arguments: { path: `~/Desktop/${name}` },
      };
    }
  }

  return null;
}

function extractFirstJsonObject(value: string): string | null {
  const start = value.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < value.length; index++) {
    const character = value[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }

    if (character === '"') inString = true;
    else if (character === "{") depth++;
    else if (character === "}") {
      depth--;
      if (depth === 0) return value.slice(start, index + 1);
    }
  }

  return null;
}

function parseAgentRoute(value: unknown): ToolCall | ExternalRequestCall | UIInteractionCall | ComputerActionCall | null {
  const candidates: string[] = [];

  if (typeof value === "string") candidates.push(value);
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    for (const key of ["content", "response", "text"]) {
      if (typeof object[key] === "string") candidates.push(object[key] as string);
    }
  }

  for (const candidate of candidates) {
    const cleaned = candidate
      .replace(/```json\s*/gi, "")
      .replace(/```\s*/g, "")
      .trim();

    const jsonObject = extractFirstJsonObject(cleaned);
    const protocolText = jsonObject ?? cleaned;

    try {
      const parsed = JSON.parse(protocolText);

      if (
        parsed?.type === "external_request" &&
        typeof parsed.query === "string" &&
        parsed.query.trim()
      ) {
        return {
          type: "external_request",
          query: parsed.query.trim(),
        };
      }

      const normalizedFilesystemRoute =
        parsed && typeof parsed === "object"
          ? normalizeFilesystemRoute(parsed as Record<string, unknown>)
          : null;

      if (normalizedFilesystemRoute) {
        return normalizedFilesystemRoute;
      }

      if (
        parsed?.type === "computer_action" &&
        (parsed.action === "open_application" || parsed.action === "open_url") &&
        typeof parsed.target === "string" &&
        parsed.target.trim()
      ) {
        return {
          type: "computer_action",
          action: parsed.action,
          target: parsed.target.trim(),
        };
      }

      if (
        parsed?.type === "computer_action" &&
        (parsed.action === "click" ||
          parsed.action === "type" ||
          parsed.action === "press_key")
      ) {
        return parsed as UIInteractionCall;
      }

      if (
        parsed?.type === "tool_call" &&
        (parsed.action === "open_application" || parsed.action === "open_url") &&
        typeof parsed.target === "string" &&
        parsed.target.trim()
      ) {
        return {
          type: "computer_action",
          action: parsed.action,
          target: parsed.target.trim(),
        };
      }

      if (
        parsed?.type === "tool_call" &&
        typeof parsed.tool === "string" &&
        (
          parsed.tool === "perceive_screen" ||
          FILESYSTEM_TOOLS.has(parsed.tool as ToolCall["tool"])
        )
      ) {
        return parsed as ToolCall;
      }
    } catch {
      const externalMatch = cleaned.match(
        /\{\s*"type"\s*:\s*"external_request"[\s\S]*?\}/
      );

      if (externalMatch) {
        try {
          const parsed = JSON.parse(externalMatch[0]);
          if (
            parsed?.type === "external_request" &&
            typeof parsed.query === "string" &&
            parsed.query.trim()
          ) {
            return {
              type: "external_request",
              query: parsed.query.trim(),
            };
          }
        } catch {
          // Continue and try tool-call parsing below.
        }
      }

      const toolMatch = extractFirstJsonObject(cleaned);

      if (toolMatch) {
        try {
          const parsed = JSON.parse(toolMatch[0]);
          if (parsed?.type === "tool_call" && typeof parsed.tool === "string") {
            return parsed as ToolCall;
          }
        } catch {
          // Not a structured route.
        }
      }
    }
  }

  return null;
}

function hasDesktopIntent(prompt: string): boolean {
  const normalized = prompt.toLowerCase().replace(/\s+/g, " ").trim();

  return (
    /\b(on|in|to|from|onto|inside)\s+(my\s+)?desktop\b/.test(normalized) ||
    /\bmy\s+desktop\b/.test(normalized) ||
    /\bdesktop\b/.test(normalized)
  );
}

function normalizePath(value: unknown, userPrompt = ""): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("A valid filesystem path is required.");
  }

  const trimmed = value.trim();

  // Never allow shell-style wildcard paths to reach fs operations.
  if (trimmed.includes("*") || trimmed.includes("?")) {
    throw new Error(
      "Wildcard filesystem paths are not allowed. Omnexus must resolve each actual item explicitly."
    );
  }

  // Absolute paths are preserved, but the Local Agent must not invent a
  // different base directory for an explicitly requested Desktop operation.
  if (path.isAbsolute(trimmed)) {
    return path.normalize(trimmed);
  }

  // Explicit home-relative paths remain home-relative.
  if (trimmed === "~") {
    return path.resolve(app.getPath("home"));
  }

  if (trimmed.startsWith("~/")) {
    return path.resolve(app.getPath("home"), trimmed.slice(2));
  }

  /*
   * IMPORTANT SAFETY RULE:
   * A bare relative path must NEVER be resolved against Omnexus's working
   * directory. If the user's request mentions Desktop, resolve the relative
   * path from ~/Desktop instead.
   *
   * Example:
   *   user: "delete the folder siva on my desktop"
   *   LLM:  {"path":"siva"}
   *   result: ~/Desktop/siva
   *
   * Previously this became:
   *   /Users/<user>/omnexus/siva
   */
  if (hasDesktopIntent(userPrompt)) {
    return path.resolve(app.getPath("home"), "Desktop", trimmed);
  }

  /*
   * No explicit location means we refuse to guess. This prevents relative
   * paths from silently landing inside the Omnexus project directory.
   */
  throw new Error(
    `The filesystem path "${trimmed}" is relative and no explicit destination was provided. ` +
      `Omnexus will not guess a location.`
  );
}

function parseToolCall(value: unknown): ToolCall | null {
  const candidates: string[] = [];

  if (typeof value === "string") candidates.push(value);
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    for (const key of ["content", "response", "text"]) {
      if (typeof object[key] === "string") candidates.push(object[key] as string);
    }
  }

  for (const candidate of candidates) {
    const cleaned = candidate
      .replace(/```json\s*/gi, "")
      .replace(/```\s*/g, "")
      .trim();

    const jsonObject = extractFirstJsonObject(cleaned);
    const protocolText = jsonObject ?? cleaned;

    try {
      const parsed = JSON.parse(protocolText);
      if (
        parsed?.type === "tool_call" &&
        typeof parsed.tool === "string" &&
        (
          parsed.tool === "perceive_screen" ||
          FILESYSTEM_TOOLS.has(parsed.tool as ToolCall["tool"])
        )
      ) {
        return parsed as ToolCall;
      }
    } catch {
      const match = extractFirstJsonObject(cleaned);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          if (parsed?.type === "tool_call" && typeof parsed.tool === "string") {
            return parsed as ToolCall;
          }
        } catch {
          // Not a tool call.
        }
      }
    }
  }

  return null;
}

async function organizeDesktop(): Promise<unknown> {
  const desktop = path.resolve(app.getPath("home"), "Desktop");
  const organizationRoot = path.join(desktop, "Desktop Organization");

  if (!fs.existsSync(desktop)) {
    throw new Error(`Desktop folder does not exist: ${desktop}`);
  }

  const categories: Record<string, string[]> = {
    Documents: [
      ".pdf", ".doc", ".docx", ".txt", ".rtf", ".odt",
      ".xls", ".xlsx", ".csv", ".ppt", ".pptx", ".key",
      ".pages", ".md",
    ],
    Images: [
      ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg",
      ".bmp", ".tif", ".tiff", ".heic",
    ],
    Videos: [
      ".mp4", ".mov", ".mkv", ".avi", ".webm", ".m4v",
    ],
    Audio: [
      ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg",
    ],
    Archives: [
      ".zip", ".tar", ".gz", ".tgz", ".rar", ".7z", ".dmg",
    ],
    Code: [
      ".js", ".jsx", ".ts", ".tsx", ".py", ".java", ".c",
      ".cpp", ".h", ".hpp", ".html", ".css", ".json", ".xml",
      ".yml", ".yaml", ".sh",
    ],
  };

  const categoryByExtension = new Map<string, string>();
  for (const [category, extensions] of Object.entries(categories)) {
    for (const extension of extensions) {
      categoryByExtension.set(extension, category);
    }
  }

  const entries = fs.readdirSync(desktop, { withFileTypes: true });
  const moved: Array<{ from: string; to: string; category: string }> = [];
  const skipped: Array<{ path: string; reason: string }> = [];

  for (const entry of entries) {
    // Preserve existing folders and hidden/system items.
    if (entry.isDirectory() || entry.name.startsWith(".")) {
      skipped.push({
        path: path.join(desktop, entry.name),
        reason: entry.isDirectory() ? "existing folder preserved" : "hidden item",
      });
      continue;
    }

    if (!entry.isFile()) {
      skipped.push({
        path: path.join(desktop, entry.name),
        reason: "unsupported filesystem entry",
      });
      continue;
    }

    const source = path.join(desktop, entry.name);
    const extension = path.extname(entry.name).toLowerCase();
    const category = categoryByExtension.get(extension) ?? "Other";
    const destinationFolder = path.join(organizationRoot, category);

    fs.mkdirSync(destinationFolder, { recursive: true });

    let destination = path.join(destinationFolder, entry.name);
    if (fs.existsSync(destination)) {
      const parsed = path.parse(entry.name);
      let counter = 2;
      do {
        destination = path.join(
          destinationFolder,
          `${parsed.name} (${counter})${parsed.ext}`
        );
        counter += 1;
      } while (fs.existsSync(destination));
    }

    fs.renameSync(source, destination);
    moved.push({ from: source, to: destination, category });
  }

  return {
    success: true,
    operation: "organize_desktop",
    path: desktop,
    organizationRoot,
    movedCount: moved.length,
    moved,
    skippedCount: skipped.length,
    skipped,
  };
}

function inferObviousExternalRequest(
  prompt: string
): ExternalRequestCall | null {
  const normalized = prompt
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  /*
   * The Local LLM remains the central planner. This is only a deterministic
   * recovery path for requests whose defining requirement is information that
   * changes over time. A weak local model must not be able to turn a clearly
   * current-information request into a static "I can't provide that" answer.
   *
   * This deliberately does not answer the request itself. It only routes the
   * original request to the existing external-information path, where the
   * Privacy Gateway is applied before Global AI is reached.
   */
  const currentInformationPatterns = [
    /\bcurrent\b/,
    /\bright now\b/,
    /\blive\b/,
    /\bcurrently\b/,
    /\btoday\b/,
    /\btonight\b/,
    /\bthis morning\b/,
    /\bthis afternoon\b/,
    /\bthis evening\b/,
    /\bnow\b/,
    /\blatest\b/,
    /\brecent\b/,
    /\bup[- ]to[- ]date\b/,
    /\brealtime\b/,
    /\breal[- ]time\b/,
  ];

  if (!currentInformationPatterns.some((pattern) => pattern.test(normalized))) {
    return null;
  }

  return {
    type: "external_request",
    query: prompt.trim(),
  };
}

function hasEmailIntent(prompt: string): boolean {
  const normalized = prompt.toLowerCase().replace(/\s+/g, " ").trim();
  return (
    /\b(write|draft|compose|create|send)\b.*\b(email|e-mail|mail)\b/.test(normalized) ||
    /\b(email|e-mail)\b.*\b(write|draft|compose|create|send)\b/.test(normalized) ||
    /\bmail\b.*\b(to|for)\b/.test(normalized)
  );
}

/*
 * Computer Control must only be entered when the user's request actually
 * requires interaction with the Mac UI.
 *
 * IMPORTANT:
 * A normal conversational request such as "hello", "what is recursion?",
 * or "explain this" must never be allowed to enter the computer-agent loop
 * merely because the Local LLM happened to return perceive_screen or another
 * computer_action route.
 *
 * Email is intentionally included because Omnexus performs email tasks
 * through the local Mail UI.
 */
function hasComputerIntent(prompt: string): boolean {
  const normalized = prompt.toLowerCase().replace(/\s+/g, " ").trim();

  if (hasEmailIntent(normalized)) {
    return true;
  }

  return (
    // Opening/launching/closing a named application is a computer action.
    // Do not restrict this to a hard-coded application list: Calculator,
    // Preview, Terminal, Finder, and future applications must all work.
    /\b(open|launch|start|quit|close)\b\s+(?:the\s+)?[a-z0-9][a-z0-9 .&'_-]*(?:\s+(?:app|application|program))?\s*$/i.test(normalized) ||
    /\b(open|launch|start|quit|close)\b.*\b(app|application|program|browser)\b/.test(normalized) ||
    /\b(click|tap|press|type|enter|scroll|drag)\b/.test(normalized) ||
    /\b(my\s+)?screen\b/.test(normalized) ||
    /\bwhat(?:'s| is)\s+(?:on|visible on|showing on)\s+(?:my\s+)?screen\b/.test(normalized) ||
    /\bcomputer\b/.test(normalized) ||
    /\bdesktop\b/.test(normalized)
  );
}
//------------------------------------------------------
function isComputerRoute(
  route: ToolCall | ExternalRequestCall | UIInteractionCall | ComputerActionCall | null
): boolean {
  if (!route) return false;

  if (route.type === "computer_action") {
    return true;
  }

  return route.type === "tool_call" && route.tool === "perceive_screen";
}


//_____________________________________________________
function isComputerOpenTargetGrounded(
  originalRequest: string,
  route: UIInteractionCall | ComputerActionCall
): boolean {
  if (
    route.action !== "open_application" &&
    route.action !== "open_url"
  ) {
    return true;
  }

  if (!("target" in route)) {
    return false;
  }

  const target = String(route.target ?? "").trim().toLowerCase();
  if (!target) return false;

  const request = originalRequest.toLowerCase();

  // Generic target grounding: applications must be named by the user;
  // website URLs may be derived from a website name explicitly present
  // in the request. No application or website names are hardcoded.
  const normalizedTarget = target
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[\/?#].*$/, "")
    .replace(/[^a-z0-9._&' -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const hostnamePart = normalizedTarget.split(/[\s/]+/)[0];
  const hostnameTokens = hostnamePart
    .split(/[._-]+/)
    .filter((token) => token.length >= 2);

  if (route.action === "open_url") {
    // For a URL, only the meaningful hostname labels need to be grounded.
    // The user does not have to type the URL or its TLD.
    return (
      hostnameTokens.length > 0 &&
      hostnameTokens.some((token) => request.includes(token))
    );
  }

  // For an application launch, the application target itself must be
  // represented in the original request.
  const tokens = normalizedTarget
    .split(/[\s._-]+/)
    .filter((token) => token.length >= 2);

  return (
    tokens.length > 0 &&
    tokens.every((token) => request.includes(token))
  );
}

function isComputerRouteGroundedInRequest(
  originalRequest: string,
  route:
    | ToolCall
    | ExternalRequestCall
    | UIInteractionCall
    | ComputerActionCall
    | null
): boolean {
  if (!route || route.type !== "computer_action") {
    return true;
  }

  return isComputerOpenTargetGrounded(originalRequest, route);
}

function isFilesystemOperationAuthorized(
  prompt: string,
  tool: ToolCall["tool"]
): boolean {
  const normalized = prompt
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  switch (tool) {
    case "organize_desktop":
      return /\b(clean|clean up|tidy|organize|arrange)\b.*\bdesktop\b/.test(
        normalized
      );

    case "create_folder":
      return (
        /\b(create|make|new)\b.*\b(folder|directory)\b/.test(normalized) ||
        /\b(folder|directory)\b.*\b(create|make)\b/.test(normalized)
      );

    case "create_file":
      return (
        /\b(create|make|new)\b.*\b(file|document)\b/.test(normalized) ||
        /\b(file|document)\b.*\b(create|make)\b/.test(normalized)
      );

    case "write_file":
      return (
        /\b(write|edit|modify|update|change|append|save)\b.*\b(file|document)\b/.test(
          normalized
        ) ||
        /\b(file|document)\b.*\b(write|edit|modify|update|change|append|save)\b/.test(
          normalized
        )
      );

    case "read_file":
      return (
        /\b(read|show|display|view|inspect|check)\b.*\b(file|document)\b/.test(
          normalized
        ) ||
        /\b(file|document)\b.*\b(read|show|display|view|inspect|check)\b/.test(
          normalized
        )
      );

    case "list_folder":
      return (
        /\b(list|show|display|view|check)\b.*\b(folder|directory|files)\b/.test(
          normalized
        ) ||
        /\bwhat('?s| is)\b.*\b(in|inside)\b.*\b(folder|directory|desktop)\b/.test(
          normalized
        )
      );

    case "copy":
      return /\b(copy|duplicate)\b/.test(normalized);

    case "move":
      return /\b(move|relocate|transfer)\b/.test(normalized);

    case "delete":
      return /\b(delete|remove|erase|trash)\b/.test(normalized);

    case "open":
      return /\b(open|launch)\b.*\b(file|folder|directory|document)\b/.test(
        normalized
      );

    case "perceive_screen":
      return false;

    default:
      return false;
  }
}
//_____________________________________________________


async function executeLocalTool(
  call: ToolCall,
  userPrompt: string
): Promise<unknown> {
  const args = call.arguments ?? {};

  // Email tasks must be performed through the local Mail UI, never by
  // creating or writing a file. This prevents the Local LLM from
  // misrouting an email request into a filesystem operation.
  if (
    hasEmailIntent(userPrompt) &&
    ["create_file", "write_file", "read_file", "list_folder", "copy", "move", "delete", "open"].includes(call.tool)
  ) {
    throw new Error(
      "Email requests must use the local Mail application. Filesystem operations are not valid for this task."
    );
  }

  if (call.tool === "perceive_screen") {
    requireScreenPermission();

    // Primary perception: true local multimodal vision.
    // The screen image is captured on-device and sent only to the
    // local Gemma 3 4B instance. It never reaches Global AI.
    try {
      return await perceiveScreenVisually();
    } catch (visionError) {
      // Accessibility remains a local fallback if visual perception
      // temporarily fails (for example, Screen Recording permission).
      const accessibilityState = await perceiveCurrentScreen();

      return {
        ...accessibilityState,
        visionFallback: true,
        visionError:
          visionError instanceof Error
            ? visionError.message
            : String(visionError),
        imageProcessedLocally: false,
        imageSentExternally: false,
      };
    }
  }

    if (!isFilesystemOperationAuthorized(userPrompt, call.tool)) {
    throw new Error(
      `The requested filesystem operation "${call.tool}" was not explicitly authorized by the user's request. No filesystem operation was performed.`
    );
  }

  requireFilesystemPermission();

  switch (call.tool) {

    case "organize_desktop":
      return organizeDesktop();

    case "create_folder": {
      const target = normalizePath(args.path, userPrompt);
      fs.mkdirSync(target, { recursive: true });
      return { success: true, operation: "create_folder", path: target };
    }

    case "create_file": {
      const target = normalizePath(args.path, userPrompt);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, "", { flag: "wx" });
      return { success: true, operation: "create_file", path: target };
    }

    case "write_file": {
      const target = normalizePath(args.path, userPrompt);
      const content = typeof args.content === "string" ? args.content : "";
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, "utf8");
      return { success: true, operation: "write_file", path: target };
    }

    case "read_file": {
      const target = normalizePath(args.path, userPrompt);
      return {
        success: true,
        operation: "read_file",
        path: target,
        content: fs.readFileSync(target, "utf8"),
      };
    }

    case "list_folder": {
      const target = normalizePath(args.path, userPrompt);
      return {
        success: true,
        operation: "list_folder",
        path: target,
        entries: fs.readdirSync(target, { withFileTypes: true }).map((entry) => ({
          name: entry.name,
          path: path.join(target, entry.name),
          isFile: entry.isFile(),
          isDirectory: entry.isDirectory(),
        })),
      };
    }

    case "copy": {
      const source = normalizePath(args.source, userPrompt);
      const destination = normalizePath(args.destination, userPrompt);
      fs.cpSync(source, destination, { recursive: true });
      return { success: true, operation: "copy", source, destination };
    }

    case "move": {
      const source = normalizePath(args.source, userPrompt);
      const destination = normalizePath(args.destination, userPrompt);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.renameSync(source, destination);
      return { success: true, operation: "move", source, destination };
    }

    case "delete": {
      const target = normalizePath(args.path, userPrompt);
      const win = BrowserWindow.getAllWindows()[0];

      const confirmation = await dialog.showMessageBox(win ?? undefined, {
        type: "warning",
        title: "Confirm Delete",
        message: "Delete this item?",
        detail: target,
        buttons: ["Delete", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });

      if (confirmation.response !== 0) {
        return {
          success: false,
          operation: "delete",
          cancelled: true,
          path: target,
        };
      }

      fs.rmSync(target, { recursive: true, force: true });
      return { success: true, operation: "delete", path: target };
    }

    case "open": {
      const target = normalizePath(args.path, userPrompt);
      const result = await shell.openPath(target);
      if (result) throw new Error(result);
      return { success: true, operation: "open", path: target };
    }

    default:
      throw new Error(`Unsupported local tool: ${call.tool}`);
  }
}

//-----------------------------------------------------
function deriveWebsiteUrlFromRequestedTarget(
  target: string
): string | null {
  const normalized = target.trim();

  if (!normalized) return null;

  if (/^https?:\/\/\S+$/i.test(normalized)) {
    return normalized;
  }

  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(normalized)) {
    return `https://${normalized}`;
  }

  // Generic recovery for a single-word website name. No website names
  // are hardcoded into Omnexus.
  if (/^[a-z0-9-]+$/i.test(normalized)) {
    return `https://www.${normalized}.com`;
  }

  return null;
}

async function executeComputerAction(
  call: UIInteractionCall | ComputerActionCall
): Promise<unknown> {
  requireComputerPermission();

  if (call.action === "open_application") {
    const target = call.target?.trim();

    if (!target) {
      throw new Error("A valid application name is required.");
    }

    const { execFile } = await import("child_process");

    await new Promise<void>((resolve, reject) => {
      execFile("/usr/bin/open", ["-a", target], (error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    return {
      success: true,
      operation: "open_application",
      target,
      imageCaptured: false,
    };
  }

  if (call.action === "open_url") {
    const target = call.target.trim();

    if (!target) {
      throw new Error("A valid URL is required.");
    }

    await shell.openExternal(target);

    return {
      success: true,
      operation: "open_url",
      target,
      imageCaptured: false,
    };
  }

  if (call.action === "click") {
    if (!call.target?.trim()) {
      throw new Error("A target is required for a click action.");
    }

    return executeUIInteraction({
      action: "click",
      target: call.target.trim(),
    });
  }

  if (call.action === "type") {
    if (typeof call.text !== "string") {
      throw new Error("Text is required for a type action.");
    }

    return executeUIInteraction({
      action: "type",
      text: call.text,
    });
  }

  if (call.action === "press_key") {
    if (!call.key?.trim()) {
      throw new Error("A key is required for a press_key action.");
    }

    return executeUIInteraction({
      action: "press_key",
      key: call.key.trim(),
    });
  }

  throw new Error(`Unsupported computer action: ${String(call.action)}`);
}

ipcMain.handle(
  "ai:external-generate",
  async (
    _event,
    request: {
      prompt: string;
    }
  ) => {
    if (!request || typeof request.prompt !== "string" || !request.prompt.trim()) {
      throw new Error("Invalid external AI request.");
    }

    const outboundPrivacy = evaluatePrivacy(request.prompt.trim(), true);

    if (!outboundPrivacy.decision.allowed) {
      if (!outboundPrivacy.decision.requiresConfirmation) {
        return {
          status: "blocked" as const,
          message: outboundPrivacy.decision.reason,
        };
      }

      if (!externalPrivacyApprovalGranted) {
        const win = BrowserWindow.getAllWindows()[0];

        const approval = await dialog.showMessageBox(win ?? undefined, {
          type: "warning",
          title: "External AI Approval Required",
          message: "Omnexus wants to use external AI for this request.",
          detail:
            `${outboundPrivacy.decision.reason}\n\n` +
            `Detected: ${outboundPrivacy.detectedItems.join(", ") || "sensitive data"}. ` +
            `Only the sanitized request will be sent.`,
          buttons: ["Allow for this session", "Deny"],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });

        externalPrivacyApprovalGranted = approval.response === 0;
      }

      if (!externalPrivacyApprovalGranted) {
        return {
          status: "blocked" as const,
          message: "External AI access was denied. No external request was sent.",
        };
      }
    }

    // Gateway #2 is enforced again inside the router immediately before
    // the Global Provider receives the request.
    const response = await router.generate({
      prompt: outboundPrivacy.sanitizedPrompt,
      privacy: {
        ...outboundPrivacy.context,
        externalRequest: true,
      },
    });

    return {
      status: "completed" as const,
      response,
      privacy: {
        detectedItems: outboundPrivacy.detectedItems,
        sensitivity: outboundPrivacy.context.sensitivity,
        sanitized: outboundPrivacy.sanitizedPrompt,
      },
    };
  }
);

function naturalFallbackForCompletedTool(
  userPrompt: string,
  toolResponse: unknown
): string {
  const result =
    toolResponse && typeof toolResponse === "object"
      ? (toolResponse as Record<string, unknown>)
      : null;

  const operation =
    result && typeof result.operation === "string"
      ? result.operation
      : "";

  const success = result?.success === true;
  const rawPath =
    result && typeof result.path === "string" ? result.path : "";

  const displayPath = rawPath
    .replace(/^\/Users\/[^/]+\/Desktop\b/, "your Desktop")
    .replace(/^\/Users\/[^/]+/, "your home folder")
    .replace(/^~\/Desktop\b/, "your Desktop")
    .replace(/^~\b/, "your home folder");

  const itemName = rawPath
    ? rawPath.split("/").filter(Boolean).pop() || ""
    : "";

  // The model is not allowed to make the user see our internal protocol.
  // If it returned JSON, a terse "Okay", or another canned acknowledgement
  // after a successful action, replace it with a human confirmation.
  const modelText =
    typeof toolResponse === "string" ? toolResponse.trim() : "";

  const looksLikeProtocol =
    modelText.startsWith("{") ||
    modelText.startsWith("```") ||
    /^(okay|ok|sure|alright|understood|done)[.!]?$/i.test(modelText) ||
    /^(okay|ok|sure|alright)[,\s]+(i\s+)?(understand|got it|will do)/i.test(
      modelText
    );

  if (success || looksLikeProtocol) {
    switch (operation) {
      case "create_folder":
        return itemName
          ? `Done — I created “${itemName}” on your Desktop.`
          : "Done — I created the folder on your Desktop.";

      case "create_file":
        return itemName
          ? `Done — I created “${itemName}”.`
          : "Done — I created the file you asked for.";

      case "write_file":
        return itemName
          ? `Done — I updated “${itemName}” with the content you requested.`
          : "Done — I updated the file with the content you requested.";

      case "read_file":
        return itemName
          ? `I’ve read “${itemName}” and have the contents ready.`
          : "I’ve read the file and have its contents ready.";

      case "list_folder":
        return displayPath
          ? `Done — I checked ${displayPath}.`
          : "Done — I checked the folder.";

      case "copy":
        return "Done — I copied the item to the requested location.";

      case "move":
        return "Done — I moved the item to the requested location.";

      case "delete":
        return "Done — I deleted the item you asked me to remove.";

      case "open":
        return "Done — I opened it for you.";

      case "organize_desktop":
        return "Done — I organized your Desktop.";

      default:
        if (success) {
          return "Done — I took care of that for you.";
        }
    }
  }

  // Never surface an internal JSON/protocol response even if the operation
  // metadata was unavailable.
  if (looksLikeProtocol) {
    const lower = userPrompt.toLowerCase();
    if (lower.includes("folder") && lower.includes("create")) {
      return "Done — I created the folder you requested.";
    }
    if (lower.includes("file") && lower.includes("create")) {
      return "Done — I created the file you requested.";
    }
    return "Done — I took care of that for you.";
  }

  return modelText || "Done — I took care of that for you.";
}


function taskLikelyNeedsAnotherComputerAction(
  originalRequest: string,
  memory: TaskMemory
): boolean {
  const normalized = originalRequest.toLowerCase().replace(/\s+/g, " ").trim();

  const successfulDescriptions = memory.completed
    .filter((entry) => {
      const result =
        entry.result && typeof entry.result === "object"
          ? (entry.result as Record<string, unknown>)
          : null;
      return result?.success === true;
    })
    .map((entry) => entry.description.toLowerCase());

  const hasSuccessfulAction = (action: string): boolean =>
    successfulDescriptions.some((description) =>
      description.includes(`computer_action ${action}`)
    );

  // An explicit search requirement is not complete until the local UI has
  // received the search text and the search has been submitted.
  if (/\bsearch\b/.test(normalized) && /\bfor\b/.test(normalized)) {
    if (!hasSuccessfulAction("type") || !hasSuccessfulAction("press_key")) {
      return true;
    }
  }

  // An explicit open/launch requirement is incomplete until an open action
  // has succeeded. The exact target is handled by the planner/grounding
  // checks; this only prevents a premature natural-language "done".
  if (/\b(open|launch|start)\b/.test(normalized)) {
    const hasSuccessfulOpen =
      hasSuccessfulAction("open_application") ||
      hasSuccessfulAction("open_url");

    if (!hasSuccessfulOpen) {
      return true;
    }
  }

  // If the request explicitly asks for a UI interaction, don't allow a
  // natural-language acknowledgement to terminate the task before the
  // interaction loop has actually executed one.
  if (/\b(click|tap|press|type|enter|scroll|drag)\b/.test(normalized)) {
    const hasSuccessfulInteraction =
      hasSuccessfulAction("click") ||
      hasSuccessfulAction("type") ||
      hasSuccessfulAction("press_key");

    if (!hasSuccessfulInteraction) {
      return true;
    }
  }

  return false;
}

function hasSuccessfulComputerAction(
  memory: TaskMemory,
  action: string
): boolean {
  return memory.completed.some((entry) => {
    if (!entry.description.startsWith(`computer_action ${action}`)) {
      return false;
    }

    const result =
      entry.result && typeof entry.result === "object"
        ? (entry.result as Record<string, unknown>)
        : null;

    return result?.success === true;
  });
}

function taskRequiresSearchUI(
  originalRequest: string,
  memory: TaskMemory
): boolean {
  const normalized = originalRequest
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  if (!/\bsearch\b/.test(normalized)) {
    return false;
  }

  // A search is considered started only after an open destination has
  // succeeded. This prevents perception from happening before the requested
  // website/application has been opened.
  const hasOpenedDestination =
    hasSuccessfulComputerAction(memory, "open_application") ||
    hasSuccessfulComputerAction(memory, "open_url");

  if (!hasOpenedDestination) {
    return false;
  }

  // Search remains unfinished until text has been entered and submitted.
  return (
    !hasSuccessfulComputerAction(memory, "type") ||
    !hasSuccessfulComputerAction(memory, "press_key")
  );
}

async function getNextComputerRoute(params: {
  toolInstruction: string;
  originalRequest: string;
  result: unknown;
  screenState: unknown | null;
  taskMemory: TaskMemory;
  completedAction: string;
}): Promise<{ route: ReturnType<typeof parseAgentRoute>; response: any }> {
  const {
    toolInstruction,
    originalRequest,
    result,
    screenState,
    taskMemory,
    completedAction,
  } = params;

  recordTaskMemory(taskMemory, completedAction, result);

  /*
   * Once a requested destination has successfully opened, an explicit search
   * requirement necessarily depends on the current UI. Do not ask the small
   * local model whether it should perceive the screen; make that transition
   * explicit. This is generic and does not contain website/search-specific
   * behavior.
   */
  if (
    screenState === null &&
    taskRequiresSearchUI(originalRequest, taskMemory) &&
    !hasSuccessfulComputerAction(taskMemory, "type")
  ) {
    return {
      route: {
        type: "tool_call",
        tool: "perceive_screen",
        arguments: {},
      },
      response: "",
    };
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const resultObject =
      result && typeof result === "object"
        ? (result as Record<string, unknown>)
        : null;

    const openFailureNote =
      resultObject?.success === false &&
      (resultObject?.operation === "open_application" ||
        resultObject?.operation === "open_url")
        ? `\nOPEN DESTINATION FAILURE:\n` +
          `The requested destination failed to open using the attempted method. ` +
          `Do NOT repeat the same failed open method. ` +
          `If the original request names a website rather than a local macOS application, ` +
          `return exactly one open_url action for that requested website. ` +
          `Do not substitute another application or website.\n`
        : "";

    const retryNote =
      attempt === 0
        ? ""
        : `\nIMPORTANT RETRY NOTICE:\n` +
          `Your previous continuation response did not provide a valid NEW action. ` +
          `Choose the next unfinished requirement from the ORIGINAL USER REQUEST. ` +
          `Do not repeat the most recently completed action.\n`;

    const response = await router.generate({
      prompt:
        `${toolInstruction}\n` +
        `A local action just completed:\n${JSON.stringify(result)}\n\n` +
        `TEMPORARY TASK MEMORY:\n${formatTaskMemory(taskMemory)}\n\n` +
        `CURRENT LOCAL UI STATE:\n${
          screenState === null
            ? "No screen capture was performed for the completed action. Use the completed action result and the ORIGINAL USER REQUEST to determine the next unfinished requirement."
            : JSON.stringify(screenState, null, 2)
        }\n\n` +
        `ORIGINAL USER REQUEST:\n${originalRequest}\n\n` +
        `AGENT CONTINUATION RULES:\n` +
        `- The ORIGINAL USER REQUEST is the complete task goal; do not replace it with the latest action.\n` +
        `- TEMPORARY TASK MEMORY is the working memory for this task.\n` +
        `- Treat actions recorded as completed as already done.\n` +
        `- Determine the NEXT UNFINISHED requirement, not the first requirement again.\n` +
        `- If ANY requirement remains, return EXACTLY ONE NEW JSON action object and NOTHING ELSE.\n` +
        `- Never return the same action that was just completed unless its result shows failure.\n` +
        `- Never return a sequence of multiple JSON objects.\n` +
        `- Never describe the plan or give progress commentary before or after the JSON.\n` +
        `- Do NOT claim completion while any original requirement remains unfinished.\n` +
        `- If the next action depends on the visible UI, use click/type/press_key.\n` +
        `- If the UI state is insufficient, return perceive_screen.\n` +
        `- If every requirement is genuinely complete, return a short natural-language confirmation instead of JSON.\n` +
        `- Never reopen an application or URL that is already open unless the ORIGINAL USER REQUEST explicitly requires reopening it.\n` +
        `- Never invent a website, search term, application, recipient, or target not grounded in the original request or current UI.\n` +
        `- If an open_application action fails because the requested target is not a local macOS application, and the same target is clearly a website requested by the user, retry that same destination as open_url rather than substituting a different application.\n` +
        `- If an open_url action fails, do not substitute another website; re-evaluate the exact destination requested by the user.\n` +
        `- Do not use external_request for this local computer task.\n` +
        openFailureNote +
        retryNote,
      privacy: {
        mode: "local",
        sensitivity: "low",
        containsPII: false,
        allowCloud: false,
        externalRequest: false,
      } as any,
    });

    const route = parseAgentRoute(response);

    if (
      route &&
      !isComputerRouteGroundedInRequest(originalRequest, route)
    ) {
      continue;
    }

    if (route) {
      let repeated = false;

      if (route.type === "tool_call") {
        repeated =
          route.tool === completedAction.replace(/^filesystem\s+/, "") ||
          taskMemory.completed.some((entry) => {
            if (!entry.description.startsWith("filesystem ")) return false;
            const operation = String(
              (entry.result as Record<string, unknown> | null)?.operation ?? ""
            );
            return operation === route.tool;
          });
      } else if (route.type === "computer_action") {
        repeated = taskMemory.completed.some((entry) => {
          if (
            route.action === "click" ||
            route.action === "type" ||
            route.action === "press_key"
          ) {
            return false;
          }

          if (!entry.description.startsWith(`computer_action ${route.action}`)) {
            return false;
          }

          const entryResult =
            entry.result && typeof entry.result === "object"
              ? (entry.result as Record<string, unknown>)
              : null;

          // Failed opens are not completed actions and may be retried
          // using a corrected method.
          if (entryResult?.success !== true) {
            return false;
          }

          if (
            route.action === "open_application" ||
            route.action === "open_url"
          ) {
            const entryTarget =
              typeof entryResult?.target === "string"
                ? entryResult.target.trim().toLowerCase()
                : "";
            const routeTarget =
              typeof route.target === "string"
                ? route.target.trim().toLowerCase()
                : "";

            return entryTarget === routeTarget;
          }

          return true;
        });
      }

      if (!repeated) {
        return { route, response };
      }

      // The Local LLM repeated an already completed operation. Retry with
      // explicit task-memory context rather than executing it again.
      continue;
    }

    const responseText =
      typeof response === "string"
        ? response
        : response && typeof response === "object"
          ? String(
              (response as any).content ??
                (response as any).response ??
                ""
            )
          : "";

    if (taskLikelyNeedsAnotherComputerAction(originalRequest, taskMemory)) {
      // Any natural-language continuation is insufficient while the
      // original request still contains unfinished computer work.
      continue;
    }

    if (
      /\b(done|completed|finished|successfully)\b/i.test(responseText) &&
      !/\b(let'?s|get started|understand|okay|ok|sure)\b/i.test(responseText)
    ) {
      return { route: null, response };
    }
  }

  if (
    screenState === null &&
    taskRequiresSearchUI(originalRequest, taskMemory) &&
    !hasSuccessfulComputerAction(taskMemory, "type")
  ) {
    return {
      route: {
        type: "tool_call",
        tool: "perceive_screen",
        arguments: {},
      },
      response: "",
    };
  }

  return {
    route: null,
    response: await router.generate({
      prompt:
        `Answer the ORIGINAL USER REQUEST naturally.\n\n` +
        `ORIGINAL USER REQUEST:\n${originalRequest}\n\n` +
        `TEMPORARY TASK MEMORY:\n${formatTaskMemory(taskMemory)}\n\n` +
        `The action loop could not obtain another valid action. ` +
        `Do not output JSON or internal protocol. Do not claim an unfinished action is complete. ` +
        `State only what is supported by the completed task memory.`,
      privacy: {
        mode: "local",
        sensitivity: "low",
        containsPII: false,
        allowCloud: false,
        externalRequest: false,
      } as any,
    }),
  };
}

async function handleAIRequest(
  request: {
    prompt: string;
    privacy?: {
      mode?: string;
      sensitivity?: string;
      containsPII?: boolean;
      allowCloud?: boolean;
    };
  }
) {
    if (!request || typeof request.prompt !== "string" || !request.prompt.trim()) {
      throw new Error("Invalid AI request.");
    }

    const userPrompt = request.prompt.trim();
    const taskMemory = createTaskMemory(userPrompt);
    const localPrivacyResult = evaluatePrivacy(userPrompt, false);

    // The Local Agent is ALWAYS local. Privacy classification must never
    // accidentally route the central agent or its post-action confirmations
    // to Global AI. Global AI is reached only by the explicit
    // external_request path below, after the second privacy boundary.
    const localAgentPrivacy = {
      ...localPrivacyResult.context,
      externalRequest: false,
      allowCloud: false,
    };

    const toolInstruction = `
You are the central Local Agent of Omnexus.
You are the only agent allowed to plan computer actions.
Do not use cloud AI for computer control.

For local computer/filesystem actions, return ONLY ONE JSON OBJECT and NOTHING ELSE.
Never return multiple JSON objects in one response.
Never describe the action before or after the JSON.
For a filesystem action, return:
{"type":"tool_call","tool":"<tool>","arguments":{...}}

FILESYSTEM PROTOCOL RULE:
- create_folder, create_file, write_file, read_file, list_folder, copy, move,
  delete, open, and organize_desktop are ALWAYS "tool_call" operations.
- NEVER label a filesystem operation as "computer_action".
- Example for creating a Desktop folder:
  {"type":"tool_call","tool":"create_folder","arguments":{"path":"~/Desktop/OmnexusTest"}}
- After a tool result confirms the task is complete, answer the user naturally.
  Do not repeat the JSON protocol in the user-facing response.

For requests that require understanding the current computer UI,
return ONLY:
{"type":"tool_call","tool":"perceive_screen","arguments":{}}

For simple computer actions that do not require inspecting the current UI,
return ONLY ONE JSON OBJECT and NOTHING ELSE.
For a named macOS application:
{"type":"computer_action","action":"open_application","target":"<exact application name>"}
For a website or web address:
{"type":"computer_action","action":"open_url","target":"<exact URL>"}

Use open_application for launching a named macOS application.
Use open_url for opening a website or web address.
If the requested destination is ambiguous between a local application and a website,
prefer the destination type supported by the user's wording and current task context.
If an open_application attempt fails because the requested target is not installed
as a macOS application, the next continuation may retry the same requested destination
as open_url if it is clearly a website.

CRITICAL COMPUTER TARGET RULE:
- Preserve the exact application name or URL requested by the user.
- NEVER substitute, guess, or replace the requested application with another application.
- If the user says "Open Apple Music", the target MUST be exactly "Apple Music".
- If the user says "Open Spotify", the target MUST be exactly "Spotify".
- If the user says "Open Notes", the target MUST be exactly "Notes".
- Do not use an example application's name unless the user actually requested that application.
These actions are executed locally by Omnexus. They never require Global AI.

IMPORTANT EMAIL RULE:
- If the user asks to write, draft, compose, or send an email, NEVER use create_file,
  write_file, or any filesystem tool to represent the email.
- Email tasks must use the local Mail application through computer_action.
- For an email task, first open the local Mail application with:
  {"type":"computer_action","action":"open_application","target":"Mail"}
- Then use perceive_screen to inspect the Mail UI before clicking or typing.
- Use local UI interactions to compose the message.
- "Write/draft an email" means compose it but DO NOT send it unless the user explicitly asks to send it.
- "To myself" means use the user's configured Mail account/address shown by the local Mail UI;
  do not invent an email address.

For interacting with an already-open local UI, use:
{"type":"computer_action","action":"click","target":"<accessible element name or description>"}
{"type":"computer_action","action":"type","text":"<text>"}
{"type":"computer_action","action":"press_key","key":"Enter"}

Before clicking an element whose identity depends on the current UI,
use perceive_screen first. Never invent an element name when the UI state
has not established it.
All computer interactions execute locally through macOS Accessibility APIs.
Do not request or send screenshots to external AI.

perceive_screen is LOCAL visual perception. It captures the current
screen on-device and sends the image only to the local Gemma 3 4B multimodal
model. The image is never sent to Global AI. The result contains a concise
visual description and approximate UI element coordinates.

Use perceive_screen before browser/computer actions when the current visual
UI state is needed. Accessibility perception may be used as a local fallback
if local visual perception is temporarily unavailable.

NEVER ask Global AI to inspect the screen image.

For requests that require current or external information (for example current
weather, current news, live online information, or web research), return ONLY:
{"type":"external_request","query":"<minimal information request>"}

The external_request query MUST contain only the minimum information required
to obtain the answer. Do not include private context unless it is essential.

Allowed tools:
- perceive_screen: {}
- organize_desktop: {}
- create_folder: {"path":"..."}
- create_file: {"path":"..."}
- write_file: {"path":"...","content":"..."}
- read_file: {"path":"..."}
- list_folder: {"path":"..."}
- copy: {"source":"...","destination":"..."}
- move: {"source":"...","destination":"..."}
- delete: {"path":"..."}
- open: {"path":"..."}

IMPORTANT DESKTOP ORGANIZATION RULE:
- "clean my desktop", "clean up my desktop", "tidy my desktop", "organize my desktop", and "arrange my desktop" mean ACTUALLY ORGANIZE the Desktop. Return:
  {"type":"tool_call","tool":"organize_desktop","arguments":{}}
- Do NOT respond to these requests with list_folder.
- Do NOT invent wildcard move commands such as ~/Desktop/*.
- organize_desktop preserves existing folders and hidden items and organizes loose files into category folders.

IMPORTANT PATH RULES:
- "Desktop", "my Desktop", "on my Desktop", "in my Desktop", "to my Desktop", and "on the desktop" ALWAYS mean ~/Desktop.
- When the user explicitly mentions the Desktop, ALWAYS return a path beginning with ~/Desktop.
- Example: "Create a folder named siva on my Desktop" MUST produce:
  {"type":"tool_call","tool":"create_folder","arguments":{"path":"~/Desktop/siva"}}
- Example: "Delete the folder siva on my Desktop" MUST produce:
  {"type":"tool_call","tool":"delete","arguments":{"path":"~/Desktop/siva"}}
- Example: "Create a file called hello.txt in the siva folder on my Desktop" MUST produce:
  {"type":"tool_call","tool":"create_file","arguments":{"path":"~/Desktop/siva/hello.txt"}}
- Never use ~/ itself as a create/write/copy/move/delete destination unless the user explicitly requests the home directory.
- Never use a bare relative path such as "siva" when the user has specified Desktop; use ~/Desktop/siva instead.
- Never use wildcard paths such as ~/Desktop/*.
- If no location is specified, do not assume the Omnexus project directory or home directory; ask where the user wants the item.

Use ~/ for the user's home directory and ~/Desktop for the Desktop.
For ordinary questions, answer normally.
Never invent a tool that is not in the allowlist.
`;

    const first = await router.generate({
      prompt: `${toolInstruction}\nUSER REQUEST:\n${userPrompt}`,
      privacy: localAgentPrivacy,
    });

    const route =
      parseAgentRoute(first) ??
      inferObviousLocalFilesystemRoute(userPrompt) ??
      inferObviousExternalRequest(userPrompt);

    let currentRoute = route;
    let currentResponse = first;

    if (
      currentRoute &&
      !isComputerRouteGroundedInRequest(userPrompt, currentRoute)
    ) {
      const replanned = await getNextComputerRoute({
        toolInstruction,
        originalRequest: userPrompt,
        result: {
          success: false,
          rejected: true,
          reason:
            "The initial computer open target was not grounded in the original user request. Replan from the user's actual request.",
        },
        screenState: null,
        taskMemory,
        completedAction: "rejected ungrounded initial computer target",
      });

      currentResponse = replanned.response;
      currentRoute = replanned.route;
    }
    
    /*
     * Safety boundary for filesystem operations:
     *
     * A filesystem tool may only execute when the ORIGINAL USER REQUEST
     * explicitly authorizes that specific filesystem operation.
     *
     * If the Local LLM incorrectly proposes a filesystem operation for a
     * normal conversational request, discard that route and ask the Local
     * LLM for a normal conversational answer instead.
     */
    if (
      currentRoute?.type === "tool_call" &&
      currentRoute.tool !== "perceive_screen" &&
      !isFilesystemOperationAuthorized(userPrompt, currentRoute.tool)
    ) {
      currentResponse = await router.generate({
        prompt:
          `Answer the user's request as a normal conversation. ` +
          `This is NOT a filesystem task. ` +
          `Do not create, modify, read, move, copy, delete, open, or organize ` +
          `any files or folders. ` +
          `Do not return JSON. Return only the natural-language answer.\n\n` +
          `USER REQUEST:\n${userPrompt}`,
        privacy: localAgentPrivacy,
      });

      currentRoute = null;
    }

    /*
     * Safety boundary for ordinary chat:
     *
     * The Local LLM is allowed to plan computer actions, but a model mistake
     * must never turn a normal conversation into a Computer Control request.
     *
     * If the initial route is a computer route but the user's request contains
     * no computer intent, ask the Local LLM again for a normal conversational
     * answer. This keeps the correction entirely local and does not grant,
     * request, or bypass Computer Access.
     */
    if (isComputerRoute(currentRoute) && !hasComputerIntent(userPrompt)) {
      currentResponse = await router.generate({
        prompt:
          `Answer the user's request as a normal conversation. ` +
          `This is NOT a computer-control task. ` +
          `Do not call perceive_screen, computer_action, or any filesystem tool. ` +
          `Do not return JSON. Return only the natural-language answer.

` +
          `USER REQUEST:\n${userPrompt}`,
        privacy: localAgentPrivacy,
      });

      currentRoute = null;
    }

    // Bounded local computer-agent loop. Every perception and computer action
    // stays on-device; no screenshot is captured or sent to external AI.
    const MAX_AGENT_STEPS = 8;

    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
      if (!currentRoute) {
        return {
          status: "completed" as const,
          response: currentResponse,
        };
      }

      if (currentRoute.type === "external_request") {
        break;
      }
      
      if (
        currentRoute.type === "computer_action" &&
        (currentRoute.action === "open_application" ||
          currentRoute.action === "open_url")
      ) {
        if (!isComputerRouteGroundedInRequest(userPrompt, currentRoute)) {
          const continuation = await getNextComputerRoute({
            toolInstruction,
            originalRequest: userPrompt,
            result: {
              success: false,
              operation: currentRoute.action,
              rejected: true,
              proposedTarget: currentRoute.target,
              reason:
                "The proposed open target was not grounded in the original user request. Replan using the requested destination exactly.",
            },
            screenState: null,
            taskMemory,
            completedAction:
              `rejected computer_action ${currentRoute.action}`,
          });

          currentResponse = continuation.response;
          currentRoute = continuation.route;
          continue;
        }

        let result: unknown;

        try {
          result = await executeComputerAction(currentRoute);
        } catch (error) {
          const originalError =
            error instanceof Error ? error.message : String(error);

          // In a multitask, the Local LLM can misclassify a website name as
          // a macOS application. If macOS rejects that app launch, retry the
          // SAME requested destination as a website. This is generic and
          // contains no site-specific mappings.
          if (currentRoute.action === "open_application") {
            const websiteUrl = deriveWebsiteUrlFromRequestedTarget(
              currentRoute.target
            );

            if (websiteUrl) {
              try {
                await shell.openExternal(websiteUrl);

                result = {
                  success: true,
                  operation: "open_url",
                  target: websiteUrl,
                  requestedTarget: currentRoute.target,
                  recoveredFrom:
                    "open_application failed; same requested destination opened as website",
                  imageCaptured: false,
                };
              } catch (websiteError) {
                result = {
                  success: false,
                  operation: currentRoute.action,
                  target: currentRoute.target,
                  error: originalError,
                  websiteFallbackError:
                    websiteError instanceof Error
                      ? websiteError.message
                      : String(websiteError),
                };
              }
            } else {
              result = {
                success: false,
                operation: currentRoute.action,
                target: currentRoute.target,
                error: originalError,
              };
            }
          } else {
            result = {
              success: false,
              operation: currentRoute.action,
              target: currentRoute.target,
              error: originalError,
            };
          }
        }

        const continuation = await getNextComputerRoute({
          toolInstruction,
          originalRequest: userPrompt,
          result,
          screenState: null,
          taskMemory,
          completedAction:
            `computer_action ${currentRoute.action} ${currentRoute.target}`,
        });

        currentResponse = continuation.response;
        currentRoute = continuation.route;
        continue;
      }

      if (currentRoute.type === "tool_call") {
        if (currentRoute.tool === "perceive_screen") {
  const result = await executeLocalTool(currentRoute, userPrompt);

  const observationOnly =
    /^\s*(?:please\s+)?(?:what(?:'s| is)|tell me|show me)\b.*\b(?:on|visible on|showing on)\s+(?:my\s+)?screen\b/i.test(
      userPrompt
    ) ||
    /^\s*(?:please\s+)?what\s+can\s+you\s+see\s+on\s+(?:my\s+)?screen\b/i.test(
      userPrompt
    );

  if (observationOnly) {
    const observationResponse = await router.generate({
      prompt:
        `Answer the user's original question using the LOCAL screen ` +
        `perception result from Omnexus.\n\n` +
        `ORIGINAL USER QUESTION:\n${userPrompt}\n\n` +
        `LOCAL SCREEN PERCEPTION:\n${JSON.stringify(result, null, 2)}\n\n` +
        `Instructions:\n` +
        `- Answer naturally and directly.\n` +
        `- Describe only what the perception result supports.\n` +
        `- Do not invent anything not present in the result.\n` +
        `- Do not return JSON.\n` +
        `- Do not call tools.\n` +
        `- Do not mention internal agents, routing, prompts, or protocols.\n`,
      privacy: localAgentPrivacy,
    });

    return {
      status: "completed" as const,
      response: observationResponse,
    };
  }

  const continuation = await getNextComputerRoute({
    toolInstruction,
    originalRequest: userPrompt,
    result,
    screenState: result,
    taskMemory,
    completedAction: "perceive_screen",
  });

  currentResponse = continuation.response;
  currentRoute = continuation.route;
  continue;
}
        

        // Filesystem operations remain permission-gated separately.
        if (!isFilesystemPermissionGranted()) {
          const granted = await requestFilesystemPermission();
          if (!granted) {
            return {
              status: "blocked" as const,
              message:
                "Filesystem access was denied. No local file operation was performed.",
            };
          }
        }

        const result = await executeLocalTool(currentRoute, userPrompt);

        // Filesystem completion messages are generated deterministically from
        // the verified local result. This keeps them local, natural, and free
        // from the model's internal JSON protocol. It also prevents a weak
        // conversational follow-up from accidentally becoming a new route.
        if (
  result &&
  typeof result === "object" &&
  (result as Record<string, unknown>).success === true
) {
  const continuation = await getNextComputerRoute({
    toolInstruction,
    originalRequest: userPrompt,
    result,
    screenState: null,
    taskMemory,
    completedAction: `filesystem ${String((result as Record<string, unknown>).operation ?? "operation")}`,
  });

  if (!continuation.route) {
    if (taskLikelyNeedsAnotherComputerAction(userPrompt, taskMemory)) {
      const forcedContinuation = await getNextComputerRoute({
        toolInstruction,
        originalRequest: userPrompt,
        result: {
          success: false,
          reason:
            "The previous response ended without producing the next required computer action. The original request still contains unfinished UI work.",
        },
        screenState: null,
        taskMemory,
        completedAction: "rejected premature completion",
      });

      currentResponse = forcedContinuation.response;
      currentRoute = forcedContinuation.route;

      if (currentRoute) {
        continue;
      }
    }

    return {
      status: "completed" as const,
      response: continuation.response,
    };
  }

  currentResponse = continuation.response;
  currentRoute = continuation.route;
  continue;
}

        currentResponse = await router.generate({
          prompt:
            `${toolInstruction}\n` +
            `LOCAL TOOL RESULT:\n${JSON.stringify(result)}\n\n` +
            `ORIGINAL USER REQUEST:\n${userPrompt}\n\n` +
            `Continue only if another action is genuinely required. Otherwise ` +
            `respond naturally to the user. Never output JSON or internal routing. ` +
            `Do not use external_request.`,
          privacy: localAgentPrivacy,
        });

        currentRoute = parseAgentRoute(currentResponse);
        continue;
      }

      if (
        currentRoute.type === "computer_action" &&
        (currentRoute.action === "click" ||
          currentRoute.action === "type" ||
          currentRoute.action === "press_key")
      ) {
        const result = await executeComputerAction(currentRoute);

        await waitForUI(700);
        requireScreenPermission();
        const screenState = await perceiveScreenVisually();

        const continuation = await getNextComputerRoute({
          toolInstruction,
          originalRequest: userPrompt,
          result,
          screenState,
          taskMemory,
          completedAction: `computer_action ${currentRoute.action}`,
        });

        currentResponse = continuation.response;
        currentRoute = continuation.route;
        continue;
      }
    }

    if (currentRoute && currentRoute.type === "external_request") {
      // Fall through to the existing external-information path below.
    } else if (currentRoute) {
      return {
        status: "completed" as const,
        response: naturalFallbackForCompletedTool(userPrompt, currentResponse),
      };
    } else {
      return {
        status: "completed" as const,
        response: naturalFallbackForCompletedTool(userPrompt, currentResponse),
      };
    }

    // The Local LLM can explicitly route an information request to the
    // external-information path. The request is still inspected by the
    // Privacy Gateway immediately before it leaves the device.
    if (currentRoute?.type === "external_request") {
      const outboundPrivacy = evaluatePrivacy(currentRoute.query, true);

      if (!outboundPrivacy.decision.allowed) {
        if (!outboundPrivacy.decision.requiresConfirmation) {
          return {
            status: "blocked" as const,
            message: outboundPrivacy.decision.reason,
            privacy: {
              detectedItems: outboundPrivacy.detectedItems,
              sensitivity: outboundPrivacy.context.sensitivity,
            },
          };
        }

        if (!externalPrivacyApprovalGranted) {
          const win = BrowserWindow.getAllWindows()[0];

          const approval = await dialog.showMessageBox(win ?? undefined, {
            type: "warning",
            title: "External AI Approval Required",
            message: "Omnexus wants to use external AI for this request.",
            detail:
              `${outboundPrivacy.decision.reason}\n\n` +
              `Detected: ${outboundPrivacy.detectedItems.join(", ") || "sensitive data"}. ` +
              `Only the sanitized request will be sent.`,
            buttons: ["Allow for this session", "Deny"],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          });

          externalPrivacyApprovalGranted = approval.response === 0;
        }

        if (!externalPrivacyApprovalGranted) {
          return {
            status: "blocked" as const,
            message: "External AI access was denied. No external request was sent.",
          };
        }
      }

      const externalResponse = await router.generate({
        prompt: outboundPrivacy.sanitizedPrompt,
        privacy: {
          ...outboundPrivacy.context,
          externalRequest: true,
        },
      });

      // Keep the Local LLM as the central brain: the Global Provider only
      // supplies external information; the Local LLM produces the final answer.
      const finalResponse = await router.generate({
        prompt:
          `An external-information provider returned the following result. ` +
          `Use it as information only and answer the original user request concisely. ` +
          `Do not invent facts beyond the returned result.\n\n` +
          `ORIGINAL REQUEST:\n${userPrompt}\n\n` +
          `EXTERNAL RESULT:\n${externalResponse.content}`,
        privacy: localAgentPrivacy,
      });

      return {
        status: "completed" as const,
        response: finalResponse,
        external: {
          provider: externalResponse.provider,
          privacy: {
            detectedItems: outboundPrivacy.detectedItems,
            sensitivity: outboundPrivacy.context.sensitivity,
          },
        },
      };
    }

}

ipcMain.handle("ai:generate", async (_event, request) => handleAIRequest(request));

export async function runAutomationPrompt(prompt: string): Promise<string> {
  const result = await handleAIRequest({ prompt });
  if (typeof result?.message === "string") return result.message;
  if (result?.response && typeof result.response === "object" && "content" in result.response) {
    const content = (result.response as { content?: unknown }).content;
    if (typeof content === "string") return content;
  }
  return "";
}

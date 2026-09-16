import { app, BrowserWindow, dialog, ipcMain, Notification, safeStorage, shell } from "electron";
import path from "path";
import {
  setComputerPermissionGranted,
  setScreenPermissionGranted,
} from "./ai";
import { perceiveScreenVisually } from "../core/vision";
import {
  initializeAutomationEngine,
  listAutomations,
  createAutomation,
  setAutomationEnabled,
  deleteAutomation,
  type AutomationSchedule,
} from "../core/automation";
import "./history";
import {
  isFilesystemPermissionGranted,
  requestFilesystemPermission,
  revokeFilesystemPermission,
  requireFilesystemPermission,
} from "./permissions";


const fs = require("fs");
const crypto = require("crypto");

const securityFile = path.join(
  app.getPath("userData"),
  "omnexus-security.json"
);

type SecurityPayload = {
  version: 2;
  password: {
    salt: string;
    hash: string;
  };
  recovery: {
    questions: Array<{
      question: string;
      salt: string;
      hash: string;
    }>;
  };
};

function readSecurityRecord(): { encrypted: string } | null {
  try {
    if (!fs.existsSync(securityFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(securityFile, "utf-8"));
    return parsed && typeof parsed.encrypted === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function normalizeRecoveryAnswer(answer: string): string {
  return answer.trim().replace(/\s+/g, " ").toLowerCase();
}

function deriveHash(value: string, salt: string): Buffer {
  return crypto.scryptSync(value, salt, 64);
}

function hashValue(value: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = deriveHash(value, salt).toString("hex");
  return { salt, hash };
}

function verifyDerivedValue(value: string, salt: string, storedHash: string): boolean {
  try {
    const candidate = deriveHash(value, salt);
    const stored = Buffer.from(storedHash, "hex");

    return (
      stored.length === candidate.length &&
      crypto.timingSafeEqual(stored, candidate)
    );
  } catch {
    return false;
  }
}

function encryptSecurityPayload(payload: SecurityPayload): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Secure local storage is unavailable.");
  }

  const encrypted = safeStorage
    .encryptString(JSON.stringify(payload))
    .toString("base64");

  fs.writeFileSync(
    securityFile,
    JSON.stringify({ encrypted }, null, 2),
    "utf-8"
  );
}

function decryptSecurityPayload(): SecurityPayload | null {
  const record = readSecurityRecord();

  if (!record || !safeStorage.isEncryptionAvailable()) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      safeStorage.decryptString(
        Buffer.from(record.encrypted, "base64")
      )
    );

    if (
      parsed?.version !== 2 ||
      !parsed?.password ||
      typeof parsed.password.salt !== "string" ||
      typeof parsed.password.hash !== "string" ||
      !parsed?.recovery ||
      !Array.isArray(parsed.recovery.questions)
    ) {
      return null;
    }

    return parsed as SecurityPayload;
  } catch {
    return null;
  }
}

function readLegacyPasswordPayload(): { salt: string; hash: string } | null {
  const record = readSecurityRecord();

  if (!record || !safeStorage.isEncryptionAvailable()) {
    return null;
  }

  try {
    const payload = JSON.parse(
      safeStorage.decryptString(
        Buffer.from(record.encrypted, "base64")
      )
    );

    if (
      typeof payload?.salt === "string" &&
      typeof payload?.hash === "string"
    ) {
      return payload;
    }
  } catch {
    // Not a legacy payload or it could not be decrypted.
  }

  return null;
}

function createSecurityPayload(
  password: string,
  questions: Array<{ question: string; answer: string }>
): SecurityPayload {
  const passwordRecord = hashValue(password);

  return {
    version: 2,
    password: passwordRecord,
    recovery: {
      questions: questions.map(({ question, answer }) => {
        const answerRecord = hashValue(
          normalizeRecoveryAnswer(answer)
        );

        return {
          question: question.trim(),
          ...answerRecord,
        };
      }),
    },
  };
}

function writeSecurityRecord(
  password: string,
  questions: Array<{ question: string; answer: string }>
) {
  encryptSecurityPayload(
    createSecurityPayload(password, questions)
  );
}

function verifyStoredPassword(password: string): boolean {
  const payload = decryptSecurityPayload();

  if (payload) {
    return verifyDerivedValue(
      password,
      payload.password.salt,
      payload.password.hash
    );
  }

  // Preserve compatibility with the already-created test password.
  const legacy = readLegacyPasswordPayload();
  return legacy
    ? verifyDerivedValue(password, legacy.salt, legacy.hash)
    : false;
}

function validateRecoveryQuestions(
  questions: Array<{ question: string; answer: string }>
): string | null {
  if (!Array.isArray(questions) || questions.length !== 2) {
    return "Exactly 2 security questions are required.";
  }

  const normalizedQuestions = questions.map((item) =>
    typeof item?.question === "string"
      ? item.question.trim().replace(/\s+/g, " ").toLowerCase()
      : ""
  );

  if (normalizedQuestions.some((question) => !question)) {
    return "Both security questions are required.";
  }

  if (new Set(normalizedQuestions).size !== 2) {
    return "The two security questions must be different.";
  }

  if (
    questions.some(
      (item) =>
        typeof item?.answer !== "string" ||
        !normalizeRecoveryAnswer(item.answer)
    )
  ) {
    return "Both security answers are required.";
  }

  return null;
}

function verifyRecoveryAnswers(
  questions: SecurityPayload["recovery"]["questions"],
  answers: string[]
): boolean {
  if (questions.length !== 2 || answers.length !== 2) {
    return false;
  }

  return questions.every((question, index) =>
    verifyDerivedValue(
      normalizeRecoveryAnswer(answers[index]),
      question.salt,
      question.hash
    )
  );
}

ipcMain.handle("security:status", async () => {
  const payload = decryptSecurityPayload();
  const legacy = readLegacyPasswordPayload();

  return {
    configured: Boolean(payload || legacy),
    recoveryConfigured: Boolean(payload && payload.recovery.questions.length === 2),
    secureStorageAvailable: safeStorage.isEncryptionAvailable(),
  };
});

ipcMain.handle("security:set-password", async (_event, password: string) => {
  if (typeof password !== "string" || password.length < 6) {
    throw new Error("Unlock password must be at least 6 characters.");
  }

  // Initial password setup creates the credential record. Recovery questions
  // are configured separately immediately after this step.
  const existing = decryptSecurityPayload();

  if (existing) {
    throw new Error("An unlock password is already configured.");
  }

  const legacy = readLegacyPasswordPayload();

  if (legacy) {
    throw new Error("An unlock password is already configured.");
  }

  encryptSecurityPayload({
    version: 2,
    password: hashValue(password),
    recovery: { questions: [] },
  });

  return { configured: true };
});

ipcMain.handle("security:verify-password", async (_event, password: string) => {
  if (typeof password !== "string") {
    return false;
  }

  return verifyStoredPassword(password);
});

ipcMain.handle(
  "security:set-recovery-questions",
  async (
    _event,
    questions: Array<{ question: string; answer: string }>
  ) => {
    const validationError = validateRecoveryQuestions(questions);

    if (validationError) {
      throw new Error(validationError);
    }

    let payload = decryptSecurityPayload();

    if (!payload) {
      const legacy = readLegacyPasswordPayload();

      if (!legacy) {
        throw new Error("Set an unlock password before configuring recovery questions.");
      }

      // Migrate the existing test credential into the versioned security
      // payload without ever needing the plaintext password.
      payload = {
        version: 2,
        password: legacy,
        recovery: { questions: [] },
      };
    }

    payload.recovery.questions = questions.map(({ question, answer }) => ({
      question: question.trim().replace(/\s+/g, " "),
      ...hashValue(normalizeRecoveryAnswer(answer)),
    }));

    encryptSecurityPayload(payload);

    return { configured: true };
  }
);

ipcMain.handle(
  "security:verify-recovery",
  async (_event, answers: string[]) => {
    const payload = decryptSecurityPayload();

    if (!payload || payload.recovery.questions.length !== 2) {
      return false;
    }

    if (
      !Array.isArray(answers) ||
      answers.length !== 2 ||
      answers.some((answer) => typeof answer !== "string")
    ) {
      return false;
    }

    return verifyRecoveryAnswers(payload.recovery.questions, answers);
  }
);

ipcMain.handle(
  "security:get-recovery-questions",
  async () => {
    const payload = decryptSecurityPayload();

    if (!payload || payload.recovery.questions.length !== 2) {
      return [];
    }

    return payload.recovery.questions.map(({ question }) => question);
  }
);

ipcMain.handle(
  "security:change-password",
  async (
    _event,
    currentPassword: string,
    newPassword: string
  ) => {
    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string"
    ) {
      throw new Error("Invalid password.");
    }

    if (newPassword.length < 6) {
      throw new Error("New password must be at least 6 characters.");
    }

    if (!verifyStoredPassword(currentPassword)) {
      throw new Error("Current password is incorrect.");
    }

    const payload = decryptSecurityPayload();

    if (!payload) {
      throw new Error("Security configuration could not be loaded.");
    }

    payload.password = hashValue(newPassword);
    encryptSecurityPayload(payload);

    return { changed: true };
  }
);

ipcMain.handle(
  "security:reset-password-with-recovery",
  async (
    _event,
    answers: string[],
    newPassword: string
  ) => {
    if (typeof newPassword !== "string" || newPassword.length < 6) {
      throw new Error("New password must be at least 6 characters.");
    }

    const payload = decryptSecurityPayload();

    if (!payload || payload.recovery.questions.length !== 2) {
      throw new Error("Security questions are not configured.");
    }

    if (!verifyRecoveryAnswers(payload.recovery.questions, answers)) {
      throw new Error("Security answers are incorrect.");
    }

    payload.password = hashValue(newPassword);
    encryptSecurityPayload(payload);

    return { changed: true };
  }
);

ipcMain.handle("notification:retention-expired", async (_event, title: string) => {
  if (!Notification.isSupported()) {
    return "unsupported";
  }

  const safeTitle =
    typeof title === "string" && title.trim()
      ? title.trim()
      : "Conversation";

  const notification = new Notification({
    title: "Omnexus — Conversation Expired",
    body: `"${safeTitle}" is ready for your retention decision.`,
  });

  notification.on("click", () => {
    const windows = BrowserWindow.getAllWindows();
    const win = windows[0];

    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  notification.show();
  return "shown";
});

// ============================================================
// OMNEXUS FILESYSTEM PERMISSION GATE
// Permission is shared by the Local Agent and renderer filesystem API.
// It is session-scoped and resets when Omnexus exits.
// ============================================================

// ============================================================
// OMNEXUS LOCAL VISION
// The screen is captured and analyzed only on-device by the
// local multimodal model. It never crosses the Global AI boundary.
// ============================================================

// ============================================================
// OMNEXUS SCREEN ACCESS PERMISSION GATE
// Session-scoped. Screen capture / local vision is independent
// from Computer Access and never grants UI control.
// ============================================================

let screenPermissionGranted = false;

ipcMain.handle("permission:screen-status", async () => ({
  granted: screenPermissionGranted,
}));

ipcMain.handle("permission:request-screen", async () => {
  if (screenPermissionGranted) {
    return { granted: true };
  }

  const result = await dialog.showMessageBox({
    type: "warning",
    title: "Omnexus Screen Access",
    message: "Allow Omnexus to see your screen?",
    detail:
      "This permission allows Omnexus to capture and analyze your screen locally using its on-device vision system. The captured screen is not sent to the Global AI. Access is valid only for this Omnexus session.",
    buttons: ["Allow for this session", "Deny"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  screenPermissionGranted = result.response === 0;
  setScreenPermissionGranted(screenPermissionGranted);

  return { granted: screenPermissionGranted };
});

ipcMain.handle("permission:revoke-screen", async () => {
  screenPermissionGranted = false;
  setScreenPermissionGranted(false);

  return { granted: false };
});

ipcMain.handle("vision:perceive", async () => {
  if (!screenPermissionGranted) {
    throw new Error(
      "Screen access is blocked. Grant Screen Access before using local vision."
    );
  }

  return perceiveScreenVisually();
});

/* ============================================================
 * OMNEXUS AUTOMATION ENGINE
 * Automations are stored locally and execute through the same
 * Local Agent pathway as ordinary user requests.
 * ============================================================ */

ipcMain.handle("automation:list", async () => {
  return listAutomations();
});

ipcMain.handle(
  "automation:create",
  async (
    _event,
    input: {
      name: string;
      prompt: string;
      schedule: AutomationSchedule;
    }
  ) => {
    return createAutomation(input);
  }
);

ipcMain.handle(
  "automation:set-enabled",
  async (
    _event,
    input: {
      id: string;
      enabled: boolean;
    }
  ) => {
    return setAutomationEnabled(input.id, input.enabled);
  }
);

ipcMain.handle("automation:delete", async (_event, id: string) => {
  deleteAutomation(id);
  return { success: true };
});

ipcMain.handle("permission:filesystem-status", async () => ({
  granted: isFilesystemPermissionGranted(),
}));

ipcMain.handle("permission:request-filesystem", async () => ({
  granted: await requestFilesystemPermission(),
}));

ipcMain.handle("permission:revoke-filesystem", async () => {
  revokeFilesystemPermission();
  return { granted: false };
});


/* ============================================================
 * OMNEXUS COMPUTER CONTROL PERMISSION GATE
 * Session-scoped. UI perception remains local, while active
 * click/type/key control requires explicit user approval.
 * ============================================================ */

let computerPermissionGranted = false;

ipcMain.handle("permission:computer-status", async () => ({
  granted: computerPermissionGranted,
}));

ipcMain.handle("permission:request-computer", async () => {
  if (computerPermissionGranted) {
    return { granted: true };
  }

  const result = await dialog.showMessageBox({
    type: "warning",
    title: "Omnexus Computer Access",
    message: "Allow Omnexus to control this Mac?",
    detail:
      "This permission allows Omnexus to interact with applications using local macOS Accessibility controls, including clicking, typing, and pressing keys. Access is valid only for this Omnexus session.",
    buttons: ["Allow for this session", "Deny"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  computerPermissionGranted = result.response === 0;
  setComputerPermissionGranted(computerPermissionGranted);

  return { granted: computerPermissionGranted };
});

ipcMain.handle("permission:revoke-computer", async () => {
  computerPermissionGranted = false;
  setComputerPermissionGranted(false);

  return { granted: false };
});

// ============================================================
// OMNEXUS FILE & FOLDER EXECUTOR
// Filesystem operations stay in the Electron main process.
// The renderer can only access the explicitly exposed IPC API.
// ============================================================

function validateFilePath(filePath: unknown): string {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new Error("Invalid file path.");
  }

  const trimmed = filePath.trim();
  const expanded = trimmed === "~"
    ? app.getPath("home")
    : trimmed.startsWith("~/")
      ? path.join(app.getPath("home"), trimmed.slice(2))
      : trimmed;

  return path.resolve(expanded);
}

ipcMain.handle("file:open", async (_event, filePath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(filePath);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error("File or folder does not exist.");
  }

  const errorMessage = await shell.openPath(resolvedPath);

  if (errorMessage) {
    throw new Error(errorMessage);
  }

  return {
    success: true,
    path: resolvedPath,
  };
});

ipcMain.handle("file:exists", async (_event, filePath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(filePath);

  return {
    exists: fs.existsSync(resolvedPath),
    path: resolvedPath,
  };
});

ipcMain.handle("file:stat", async (_event, filePath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(filePath);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error("File or folder does not exist.");
  }

  const stats = fs.statSync(resolvedPath);

  return {
    path: resolvedPath,
    name: path.basename(resolvedPath),
    isFile: stats.isFile(),
    isDirectory: stats.isDirectory(),
    size: stats.size,
    createdAt: stats.birthtimeMs,
    modifiedAt: stats.mtimeMs,
  };
});

ipcMain.handle("file:create-folder", async (_event, folderPath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(folderPath);

  if (fs.existsSync(resolvedPath)) {
    throw new Error("A file or folder already exists at this path.");
  }

  fs.mkdirSync(resolvedPath, { recursive: true });

  return {
    success: true,
    operation: "create-folder",
    path: resolvedPath,
  };
});

ipcMain.handle("file:create", async (_event, filePath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(filePath);

  if (fs.existsSync(resolvedPath)) {
    throw new Error("A file or folder already exists at this path.");
  }

  fs.writeFileSync(resolvedPath, "", "utf-8");

  return {
    success: true,
    operation: "create-file",
    path: resolvedPath,
  };
});

ipcMain.handle("file:read", async (_event, filePath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(filePath);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error("File does not exist.");
  }

  if (!fs.statSync(resolvedPath).isFile()) {
    throw new Error("The specified path is not a file.");
  }

  return {
    success: true,
    path: resolvedPath,
    content: fs.readFileSync(resolvedPath, "utf-8"),
  };
});

ipcMain.handle(
  "file:write",
  async (_event, filePath: string, content: string) => {
    requireFilesystemPermission();
    const resolvedPath = validateFilePath(filePath);

    if (typeof content !== "string") {
      throw new Error("File content must be a string.");
    }

    fs.writeFileSync(resolvedPath, content, "utf-8");

    return {
      success: true,
      operation: "write-file",
      path: resolvedPath,
    };
  }
);

ipcMain.handle("file:list", async (_event, folderPath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(folderPath);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error("Folder does not exist.");
  }

  if (!fs.statSync(resolvedPath).isDirectory()) {
    throw new Error("The specified path is not a folder.");
  }

  return fs.readdirSync(resolvedPath, { withFileTypes: true }).map((entry: {
      name: string;
      isFile: () => boolean;
      isDirectory: () => boolean;
    }) => ({
    name: entry.name,
    path: path.join(resolvedPath, entry.name),
    isFile: entry.isFile(),
    isDirectory: entry.isDirectory(),
  }));
});

ipcMain.handle(
  "file:copy",
  async (_event, sourcePath: string, destinationPath: string) => {
    requireFilesystemPermission();
    const source = validateFilePath(sourcePath);
    const destination = validateFilePath(destinationPath);

    if (!fs.existsSync(source)) {
      throw new Error("Source does not exist.");
    }

    if (fs.existsSync(destination)) {
      throw new Error("Destination already exists.");
    }

    const stats = fs.statSync(source);

    if (stats.isDirectory()) {
      fs.cpSync(source, destination, { recursive: true });
    } else {
      fs.copyFileSync(source, destination);
    }

    return {
      success: true,
      operation: "copy",
      source,
      destination,
    };
  }
);

ipcMain.handle(
  "file:move",
  async (_event, sourcePath: string, destinationPath: string) => {
    requireFilesystemPermission();
    const source = validateFilePath(sourcePath);
    const destination = validateFilePath(destinationPath);

    if (!fs.existsSync(source)) {
      throw new Error("Source does not exist.");
    }

    if (fs.existsSync(destination)) {
      throw new Error("Destination already exists.");
    }

    fs.renameSync(source, destination);

    return {
      success: true,
      operation: "move",
      source,
      destination,
    };
  }
);

ipcMain.handle("file:delete", async (_event, filePath: string) => {
  requireFilesystemPermission();
  const resolvedPath = validateFilePath(filePath);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error("File or folder does not exist.");
  }

  fs.rmSync(resolvedPath, {
    recursive: true,
    force: false,
  });

  return {
    success: true,
    operation: "delete",
    path: resolvedPath,
  };
});

const wallpaperDirectory = path.join(app.getPath("userData"), "wallpapers");

function ensureWallpaperDirectory() {
  const fs = require("fs");
  fs.mkdirSync(wallpaperDirectory, { recursive: true });
}

function getWallpaperFiles() {
  const fs = require("fs");
  ensureWallpaperDirectory();

  return fs.readdirSync(wallpaperDirectory)
    .filter((name: string) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(name))
    .map((name: string) => path.join(wallpaperDirectory, name));
}

ipcMain.handle("wallpaper:list", async () => {
  return getWallpaperFiles();
});

ipcMain.handle("wallpaper:add", async () => {
  ensureWallpaperDirectory();

  const result = await dialog.showOpenDialog({
    title: "Add Wallpaper",
    properties: ["openFile"],
    filters: [
      {
        name: "Images",
        extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
      },
    ],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const fs = require("fs");
  const source = result.filePaths[0];
  const ext = path.extname(source).toLowerCase();
  const safeBase = path.basename(source, ext)
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .slice(0, 80) || "wallpaper";

  let destination = path.join(
    wallpaperDirectory,
    `${safeBase}${ext}`
  );

  let counter = 2;
  while (fs.existsSync(destination)) {
    destination = path.join(
      wallpaperDirectory,
      `${safeBase}-${counter}${ext}`
    );
    counter += 1;
  }

  fs.copyFileSync(source, destination);
  return destination;
});

ipcMain.handle("wallpaper:remove", async (_event, filePath: string) => {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("Invalid wallpaper path.");
  }

  const fs = require("fs");
  const resolvedDirectory = path.resolve(wallpaperDirectory);
  const resolvedFile = path.resolve(filePath);

  if (
    resolvedFile !== resolvedDirectory &&
    !resolvedFile.startsWith(`${resolvedDirectory}${path.sep}`)
  ) {
    throw new Error("Wallpaper path is outside the Omnexus wallpaper library.");
  }

  if (fs.existsSync(resolvedFile)) {
    fs.unlinkSync(resolvedFile);
  }

  return "removed";
});


function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    backgroundColor: "#090c10",

    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "../../dist/index.html"));

  win.once("ready-to-show", () => {
    win.maximize();
    win.show();
  });
}

app.whenReady().then(() => {
  createWindow();

  initializeAutomationEngine(async (automation) => {
    const win = BrowserWindow.getAllWindows()[0];

    if (!win || win.isDestroyed()) {
      return {
        success: false,
        message: "Omnexus window is not available.",
      };
    }

    try {
      await win.webContents.executeJavaScript(
        `window.__omnexusRunAutomation?.(${JSON.stringify(automation.prompt)})`,
        true
      );

      return {
        success: true,
        message: `Automation "${automation.name}" executed.`,
      };
    } catch (error) {
      return {
        success: false,
        message:
          error instanceof Error ? error.message : String(error),
      };
    }
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

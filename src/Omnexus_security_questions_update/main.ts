import { app, BrowserWindow, dialog, ipcMain, Notification, safeStorage, shell } from "electron";
import path from "path";
import "./ai";
import "./history";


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

ipcMain.handle("file:open", async (_event, filePath: string) => {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("Invalid file path.");
  }

  const errorMessage = await shell.openPath(filePath);

  if (errorMessage) {
    throw new Error(errorMessage);
  }

  return "opened";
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

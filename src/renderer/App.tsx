import "@fontsource-variable/geist/wght.css";
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import {
  createSession,
  type Message,
  type OmnexusSession,
} from "../core";
import type { PrivacyMode } from "../core/privacy/types";

declare global {
  interface Window {
    omnexusWallpaper: {
      list: () => Promise<string[]>;
      add: () => Promise<string | null>;
      remove: (filePath: string) => Promise<string>;
    };
    omnexusNotifications: {
      retentionExpired: (title: string) => Promise<string>;
    };
    omnexusPermissions: {
      filesystemStatus: () => Promise<{ granted: boolean }>;
      requestFilesystem: () => Promise<{ granted: boolean }>;
      revokeFilesystem: () => Promise<{ granted: boolean }>;
      computerStatus: () => Promise<{ granted: boolean }>;
      requestComputer: () => Promise<{ granted: boolean }>;
      revokeComputer: () => Promise<{ granted: boolean }>;
      screenStatus: () => Promise<{ granted: boolean }>;
      requestScreen: () => Promise<{ granted: boolean }>;
      revokeScreen: () => Promise<{ granted: boolean }>;
    };

    omnexusAutomations: {
      list: () => Promise<Array<{
        id: string;
        name: string;
        prompt: string;
        schedule:
          | { type: "once"; runAt: string }
          | { type: "interval"; intervalMinutes: number; startAt?: string }
          | { type: "daily"; time: string };
        enabled: boolean;
        createdAt: string;
        updatedAt: string;
        lastRunAt?: string;
        nextRunAt?: string;
      }>>;
      create: (input: {
        name: string;
        prompt: string;
        schedule:
          | { type: "once"; runAt: string }
          | { type: "interval"; intervalMinutes: number; startAt?: string }
          | { type: "daily"; time: string };
      }) => Promise<unknown>;
      setEnabled: (id: string, enabled: boolean) => Promise<unknown>;
      delete: (id: string) => Promise<unknown>;
    };

    omnexusFiles: {
      open: (filePath: string) => Promise<{
        success: boolean;
        path: string;
      }>;
      exists: (filePath: string) => Promise<{
        exists: boolean;
        path: string;
      }>;
      stat: (filePath: string) => Promise<{
        path: string;
        name: string;
        isFile: boolean;
        isDirectory: boolean;
        size: number;
        createdAt: number;
        modifiedAt: number;
      }>;
      createFolder: (folderPath: string) => Promise<{
        success: boolean;
        operation: string;
        path: string;
      }>;
      create: (filePath: string) => Promise<{
        success: boolean;
        operation: string;
        path: string;
      }>;
      read: (filePath: string) => Promise<{
        success: boolean;
        path: string;
        content: string;
      }>;
      write: (filePath: string, content: string) => Promise<{
        success: boolean;
        operation: string;
        path: string;
      }>;
      list: (folderPath: string) => Promise<Array<{
        name: string;
        path: string;
        isFile: boolean;
        isDirectory: boolean;
      }>>;
      copy: (sourcePath: string, destinationPath: string) => Promise<{
        success: boolean;
        operation: string;
        source: string;
        destination: string;
      }>;
      move: (sourcePath: string, destinationPath: string) => Promise<{
        success: boolean;
        operation: string;
        source: string;
        destination: string;
      }>;
      delete: (filePath: string) => Promise<{
        success: boolean;
        operation: string;
        path: string;
      }>;
    };
    omnexusSecurity: {
      status: () => Promise<{
        configured: boolean;
        recoveryConfigured: boolean;
        secureStorageAvailable: boolean;
      }>;
      setPassword: (password: string) => Promise<{ configured: boolean }>;
      verifyPassword: (password: string) => Promise<boolean>;
      setRecoveryQuestions: (
        questions: Array<{ question: string; answer: string }>
      ) => Promise<{ configured: boolean }>;
      getRecoveryQuestions: () => Promise<string[]>;
      verifyRecovery: (answers: string[]) => Promise<boolean>;
      changePassword: (
        currentPassword: string,
        newPassword: string
      ) => Promise<{ changed: boolean }>;
      resetPasswordWithRecovery: (
        answers: string[],
        newPassword: string
      ) => Promise<{ changed: boolean }>;
    };
  }
}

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
  | "settings"
  | "customization";

interface ConversationPreview {
  id: string;
  title: string;
  time: number;
  expiresAt: number;
  retention: "temporary" | "permanent";
}

interface RedemptionRequest {
  conversation: ConversationPreview;
}

const HISTORY_STORAGE_KEY = "omnexus-ui-conversations";
const MESSAGE_HISTORY_STORAGE_KEY = "omnexus-ui-message-history";

// TEST MODE: conversations expire after 5 minutes.
// Production value will be restored to 24 hours after validation.
const RETENTION_PERIOD_MS = 5 * 60 * 1000;

// SESSION SECURITY TEST MODE: lock after 2 minutes of inactivity.
// This is independent of chat retention.
const SESSION_TIMEOUT_MS = 2 * 60 * 1000;

function getGreeting(): string {
  const hour = new Date().getHours();

  if (hour >= 5 && hour < 12) {
    return "GOOD MORNING";
  }

  if (hour >= 12 && hour < 17) {
    return "GOOD AFTERNOON";
  }

  if (hour >= 17 && hour < 21) {
    return "GOOD EVENING";
  }

  return "GOOD NIGHT";
}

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


interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  ariaLabel?: string;
  showRequirements?: boolean;
}


const PASSWORD_MIN_LENGTH = 8;

function isStrongPassword(password: string): boolean {
  return (
    password.length >= PASSWORD_MIN_LENGTH &&
    /[A-Z]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

function getPasswordRequirements(password: string) {
  return {
    length: password.length >= PASSWORD_MIN_LENGTH,
    capital: /[A-Z]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };
}

function PasswordField({
  ariaLabel,
  className = "",
  value,
  showRequirements = false,
  ...props
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const secretValue = typeof value === "string" ? value : "";

  return (
    <div className="omnexus-secret-field">
      <div className="omnexus-secret-input-wrap">
        <input
          {...props}
          value={value}
          type={visible ? "text" : "password"}
          className={className}
          aria-label={ariaLabel}
        />
        <button
        type="button"
        className={`omnexus-eye-toggle ${visible ? "is-visible" : ""}`}
        aria-label={visible ? "Hide value" : "Show value"}
        title={visible ? "Hide value" : "Show value"}
        onClick={() => setVisible((current) => !current)}
      >
          {visible ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
              <circle cx="12" cy="12" r="2.6" />
              <path d="m4 4 16 16" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
              <circle cx="12" cy="12" r="2.6" />
            </svg>
          )}
        </button>
      </div>
      {showRequirements && secretValue.length > 0 && (
        <div className="password-requirements" aria-live="polite">
          {(() => {
            const req = getPasswordRequirements(secretValue);
            return (
              <>
                <span className={req.length ? "met" : ""}>8+ characters</span>
                <span className={req.capital ? "met" : ""}>1 capital</span>
                <span className={req.special ? "met" : ""}>1 special character</span>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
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

  const [redemptionRequest, setRedemptionRequest] =
    useState<RedemptionRequest | null>(null);

  const [sessionLocked, setSessionLocked] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [recoveryConfigured, setRecoveryConfigured] = useState(false);
  const [passwordSetupOpen, setPasswordSetupOpen] = useState(false);
  const [setupPassword, setSetupPassword] = useState("");
  const [setupPasswordConfirm, setSetupPasswordConfirm] = useState("");
  const [setupError, setSetupError] = useState<string | null>(null);

  const [recoverySetupOpen, setRecoverySetupOpen] = useState(false);
  const [recoverySetupQuestion1, setRecoverySetupQuestion1] = useState("");
  const [recoverySetupAnswer1, setRecoverySetupAnswer1] = useState("");
  const [recoverySetupConfirm1, setRecoverySetupConfirm1] = useState("");
  const [recoverySetupQuestion2, setRecoverySetupQuestion2] = useState("");
  const [recoverySetupAnswer2, setRecoverySetupAnswer2] = useState("");
  const [recoverySetupConfirm2, setRecoverySetupConfirm2] = useState("");
  const [recoverySetupError, setRecoverySetupError] = useState<string | null>(null);

  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [changePasswordCurrent, setChangePasswordCurrent] = useState("");
  const [changePasswordNew, setChangePasswordNew] = useState("");
  const [changePasswordConfirm, setChangePasswordConfirm] = useState("");
  const [changePasswordError, setChangePasswordError] = useState<string | null>(null);
  const [changePasswordSuccess, setChangePasswordSuccess] = useState(false);

  const [changeQuestionsOpen, setChangeQuestionsOpen] = useState(false);
  const [changeQuestionsCurrentPassword, setChangeQuestionsCurrentPassword] = useState("");
  const [changeQuestions, setChangeQuestions] = useState<string[]>(["", ""]);
  const [changeAnswers, setChangeAnswers] = useState<string[]>(["", ""]);
  const [changeAnswerConfirms, setChangeAnswerConfirms] = useState<string[]>(["", ""]);
  const [changeQuestionsError, setChangeQuestionsError] = useState<string | null>(null);

  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryQuestions, setRecoveryQuestions] = useState<string[]>([]);
  const [recoveryAnswers, setRecoveryAnswers] = useState<string[]>(["", ""]);
  const [recoveryNewPassword, setRecoveryNewPassword] = useState("");
  const [recoveryNewPasswordConfirm, setRecoveryNewPasswordConfirm] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const sessionActivityRef = useRef(Date.now());
  const sessionTimeoutTimerRef = useRef<number | null>(null);

  const [messageHistories, setMessageHistories] = useState<
    Record<string, Message[]>
  >({});
  const [conversationsOpen, setConversationsOpen] =
    useState(true);

  type AutomationItem = Awaited<
    ReturnType<typeof window.omnexusAutomations.list>
  >[number];

  const [automations, setAutomations] = useState<AutomationItem[]>([]);
  const [automationName, setAutomationName] = useState("");
  const [automationPrompt, setAutomationPrompt] = useState("");
  const [automationScheduleType, setAutomationScheduleType] =
    useState<"once" | "interval" | "daily">("daily");
  const [automationDate, setAutomationDate] = useState("");
  const [automationTime, setAutomationTime] = useState("09:00");
  const [automationInterval, setAutomationInterval] = useState("60");
  const [automationBusy, setAutomationBusy] = useState(false);
  const [automationError, setAutomationError] = useState<string | null>(null);
  const [automationNotice, setAutomationNotice] = useState<string | null>(null);

  const [sidebarCollapsed, setSidebarCollapsed] =
    useState(false);

  //---------------------------------------------------------------------------------------------------------------------------------------------------------    
  // TEMPORARY FILESYSTEM TEST
const [filesystemPermissionGranted, setFilesystemPermissionGranted] =
  useState(false);
const [filesystemPermissionBusy, setFilesystemPermissionBusy] =
  useState(false);

async function refreshFilesystemPermission() {
  try {
    const result = await window.omnexusPermissions.filesystemStatus();
    setFilesystemPermissionGranted(Boolean(result?.granted));
  } catch {
    setFilesystemPermissionGranted(false);
  }
}

async function requestFilesystemPermission() {
  setFilesystemPermissionBusy(true);
  setFilesystemTestOutput("");
  try {
    const result = await window.omnexusPermissions.requestFilesystem();
    const granted = Boolean(result?.granted);
    setFilesystemPermissionGranted(granted);
    setFilesystemTestOutput(
      granted
        ? "Filesystem permission granted for this Omnexus session."
        : "Filesystem permission denied."
    );
  } catch (error) {
    setFilesystemPermissionGranted(false);
    setFilesystemTestOutput(
      `ERROR: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    setFilesystemPermissionBusy(false);
  }
}

async function revokeFilesystemPermission() {
  try {
    await window.omnexusPermissions.revokeFilesystem();
    setFilesystemPermissionGranted(false);
    setFilesystemTestOutput("Filesystem permission revoked.");
  } catch (error) {
    setFilesystemTestOutput(
      `ERROR: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

useEffect(() => {
  refreshFilesystemPermission();
}, []);

//-------------------------------------------------------------********************--------------------------------------------------------------------------------
// COMPUTER ACCESS PERMISSION
const [computerPermissionGranted, setComputerPermissionGranted] =
  useState(false);
const [computerPermissionBusy, setComputerPermissionBusy] =
  useState(false);

async function refreshComputerPermission() {
  try {
    const result = await window.omnexusPermissions.computerStatus();
    setComputerPermissionGranted(Boolean(result?.granted));
  } catch {
    setComputerPermissionGranted(false);
  }
}

async function requestComputerPermission() {
  setComputerPermissionBusy(true);

  try {
    const result = await window.omnexusPermissions.requestComputer();
    const granted = Boolean(result?.granted);
    setComputerPermissionGranted(granted);

    setFilesystemTestOutput(
      granted
        ? "Computer access granted for this Omnexus session."
        : "Computer access denied."
    );
  } catch (error) {
    setComputerPermissionGranted(false);
    setFilesystemTestOutput(
      `ERROR: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    setComputerPermissionBusy(false);
  }
}

async function revokeComputerPermission() {
  try {
    await window.omnexusPermissions.revokeComputer();
    setComputerPermissionGranted(false);
    setFilesystemTestOutput("Computer access revoked.");
  } catch (error) {
    setFilesystemTestOutput(
      `ERROR: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

useEffect(() => {
  refreshComputerPermission();
}, []);

// SCREEN ACCESS PERMISSION
const [screenPermissionGranted, setScreenPermissionGranted] =
  useState(false);
const [screenPermissionBusy, setScreenPermissionBusy] =
  useState(false);

async function refreshScreenPermission() {
  try {
    const result = await window.omnexusPermissions.screenStatus();
    setScreenPermissionGranted(Boolean(result?.granted));
  } catch {
    setScreenPermissionGranted(false);
  }
}

async function requestScreenPermission() {
  setScreenPermissionBusy(true);

  try {
    const result = await window.omnexusPermissions.requestScreen();
    const granted = Boolean(result?.granted);
    setScreenPermissionGranted(granted);

    setFilesystemTestOutput(
      granted
        ? "Screen access granted for this Omnexus session."
        : "Screen access denied."
    );
  } catch (error) {
    setScreenPermissionGranted(false);
    setFilesystemTestOutput(
      `ERROR: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    setScreenPermissionBusy(false);
  }
}

async function revokeScreenPermission() {
  try {
    await window.omnexusPermissions.revokeScreen();
    setScreenPermissionGranted(false);
    setFilesystemTestOutput("Screen access revoked.");
  } catch (error) {
    setFilesystemTestOutput(
      `ERROR: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

useEffect(() => {
  refreshScreenPermission();
}, []);
//--------------------------------------------------------------------------------------------------------------------------------------------------------------
const [filesystemTestPath, setFilesystemTestPath] = useState(
    "~/Desktop/Omnexus-Test"
  );
  const [filesystemTestFile, setFilesystemTestFile] = useState(
    "~/Desktop/Omnexus-Test/test.txt"
  );
  const [filesystemTestContent, setFilesystemTestContent] = useState(
    "Omnexus filesystem test — local execution confirmed."
  );
  const [filesystemTestOutput, setFilesystemTestOutput] = useState("");
  const [filesystemTestBusy, setFilesystemTestBusy] = useState(false);

  const [wallpapers, setWallpapers] = useState<string[]>([]);
  const [selectedWallpaper, setSelectedWallpaper] =
    useState<string | null>(() => {
      try {
        return localStorage.getItem("omnexus-selected-wallpaper");
      } catch {
        return null;
      }
    });
  const [wallpaperOverlay, setWallpaperOverlay] =
    useState(0.42);

  const [themeMenuOpen, setThemeMenuOpen] =
    useState(false);
  const [wallpaperQuickPickerOpen, setWallpaperQuickPickerOpen] =
    useState(false);
  const [theme, setTheme] = useState<"dark" | "light" | "system">(() => {
    try {
      const stored = localStorage.getItem("omnexus-theme");
      return stored === "light" || stored === "system" ? stored : "dark";
    } catch {
      return "dark";
    }
  });
  const [systemTheme, setSystemTheme] = useState<"dark" | "light">(() =>
    window.matchMedia?.("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark"
  );
  // Finite rotary dial: one total 360° travel range.
  const [themeDialAngle, setThemeDialAngle] = useState(0);
  const themeDialStartRef = useRef<{
    lastPointerAngle: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLInputElement>(null);
  const globalSearchInputRef = useRef<HTMLInputElement>(null);
  const runIdRef = useRef(0);

  const isLocal = privacyMode === "local-only";
  const effectiveTheme = theme === "system" ? systemTheme : theme;

  useEffect(() => {
    try {
      localStorage.setItem("omnexus-theme", theme);
    } catch {
      // Local preference is optional.
    }
  }, [theme]);

  useEffect(() => {
    const mediaQuery = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!mediaQuery) {
      return;
    }

    const handleSystemThemeChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? "light" : "dark");
    };

    mediaQuery.addEventListener?.("change", handleSystemThemeChange);
    return () =>
      mediaQuery.removeEventListener?.("change", handleSystemThemeChange);
  }, []);

  useEffect(() => {
    document.title = "Omnexus";
  }, []);

  useEffect(() => {
    let mounted = true;

    window.omnexusSecurity?.status().then((status) => {
      if (!mounted) return;

      if (!status.secureStorageAvailable) {
        setSetupError("Secure local storage is unavailable on this Mac.");
        setPasswordSetupOpen(false);
        return;
      }

      setPasswordConfigured(status.configured);
      setRecoveryConfigured(status.recoveryConfigured);

      if (!status.configured) {
        setPasswordSetupOpen(true);
      } else if (!status.recoveryConfigured) {
        setRecoverySetupOpen(true);
      }
    }).catch(() => {
      if (mounted) {
        setSetupError("Unable to initialize Omnexus session security.");
      }
    });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!passwordConfigured || sessionLocked) {
      if (sessionTimeoutTimerRef.current !== null) {
        window.clearTimeout(sessionTimeoutTimerRef.current);
        sessionTimeoutTimerRef.current = null;
      }
      return;
    }

    const scheduleTimeout = () => {
      if (sessionTimeoutTimerRef.current !== null) {
        window.clearTimeout(sessionTimeoutTimerRef.current);
      }

      const elapsed = Date.now() - sessionActivityRef.current;
      const remaining = Math.max(0, SESSION_TIMEOUT_MS - elapsed);

      sessionTimeoutTimerRef.current = window.setTimeout(() => {
        if (Date.now() - sessionActivityRef.current >= SESSION_TIMEOUT_MS) {
          setSessionLocked(true);
          setUnlockPassword("");
          setUnlockError(null);
        } else {
          scheduleTimeout();
        }
      }, remaining);
    };

    const markActivity = () => {
      sessionActivityRef.current = Date.now();
      scheduleTimeout();
    };

    const events: Array<keyof WindowEventMap> = [
      "mousedown",
      "keydown",
      "wheel",
      "pointermove",
      "touchstart",
    ];

    events.forEach((event) => window.addEventListener(event, markActivity, { passive: true }));
    scheduleTimeout();

    return () => {
      events.forEach((event) => window.removeEventListener(event, markActivity));
      if (sessionTimeoutTimerRef.current !== null) {
        window.clearTimeout(sessionTimeoutTimerRef.current);
        sessionTimeoutTimerRef.current = null;
      }
    };
  }, [passwordConfigured, sessionLocked]);

  useEffect(() => {
    let mounted = true;

    window.omnexusWallpaper?.list().then((files: string[]) => {
      if (mounted) {
        setWallpapers(files);
      }
    }).catch(() => {
      // Wallpaper library is optional.
    });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    try {
      if (selectedWallpaper) {
        localStorage.setItem(
          "omnexus-selected-wallpaper",
          selectedWallpaper
        );
      } else {
        localStorage.removeItem("omnexus-selected-wallpaper");
      }
    } catch {
      // Local preference is optional.
    }
  }, [selectedWallpaper]);

  useEffect(() => {
    if (!isRunning && activeView === "chat") {
      composerInputRef.current?.focus();
    }
  }, [isRunning, activeView]);

  useEffect(() => {
    const handleGlobalSearchShortcut = (event: KeyboardEvent) => {
      if (event.metaKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();

        globalSearchInputRef.current?.focus();
        globalSearchInputRef.current?.select();
      }

      if (event.key === "Escape" && document.activeElement === globalSearchInputRef.current) {
        globalSearchInputRef.current?.blur();
      }
    };

    window.addEventListener("keydown", handleGlobalSearchShortcut);

    return () => {
      window.removeEventListener("keydown", handleGlobalSearchShortcut);
    };
  }, []);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(
        HISTORY_STORAGE_KEY
      );

      if (stored) {
        const parsed = JSON.parse(stored);

        if (Array.isArray(parsed)) {
          const migrated = parsed
            .filter(
              (item): item is Record<string, unknown> =>
                item &&
                typeof item === "object" &&
                typeof item.id === "string" &&
                typeof item.title === "string" &&
                typeof item.time === "number"
            )
            .map((item) => ({
              id: item.id as string,
              title: item.title as string,
              time: item.time as number,
              expiresAt:
                typeof item.expiresAt === "number"
                  ? item.expiresAt
                  : (item.time as number) + RETENTION_PERIOD_MS,
              retention:
                item.retention === "permanent"
                  ? "permanent"
                  : "temporary",
            }));

          setConversations(migrated);
        }
      }

      const storedMessages = localStorage.getItem(
        MESSAGE_HISTORY_STORAGE_KEY
      );

      if (storedMessages) {
        const parsedMessages = JSON.parse(storedMessages);

        if (
          parsedMessages &&
          typeof parsedMessages === "object" &&
          !Array.isArray(parsedMessages)
        ) {
          setMessageHistories(parsedMessages);
        }
      }
    } catch {
      // Ignore malformed local UI history.
    }
  }, []);

  function saveMessageHistory(
    id: string,
    history: Message[]
  ) {
    setMessageHistories((current) => {
      const next = {
        ...current,
        [id]: history,
      };

      try {
        localStorage.setItem(
          MESSAGE_HISTORY_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // Local message history is optional.
      }

      return next;
    });
  }

  function saveConversationPreview(
    id: string,
    title: string,
    time: number
  ) {
    const next = [
      {
        id,
        title,
        time,
        expiresAt: time + RETENTION_PERIOD_MS,
        retention: "temporary" as const,
      },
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

  function removeConversation(id: string) {
    setConversations((current) => {
      const next = current.filter((item) => item.id !== id);

      try {
        localStorage.setItem(
          HISTORY_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // Local UI history is optional.
      }

      return next;
    });

    setMessageHistories((current) => {
      const next = { ...current };
      delete next[id];

      try {
        localStorage.setItem(
          MESSAGE_HISTORY_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // Local message history is optional.
      }

      return next;
    });

    if (session.id === id) {
      setMessages([]);
    }
  }

  function keepConversationForAnotherPeriod(
    conversation: ConversationPreview
  ) {
    const next = conversations.map((item) =>
      item.id === conversation.id
        ? {
            ...item,
            expiresAt: Date.now() + RETENTION_PERIOD_MS,
            retention: "temporary" as const,
          }
        : item
    );

    setConversations(next);
    setRedemptionRequest(null);

    try {
      localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(next.slice(0, 50))
      );
    } catch {
      // Local UI history is optional.
    }
  }

  function saveConversationPermanently(
    conversation: ConversationPreview
  ) {
    const next = conversations.map((item) =>
      item.id === conversation.id
        ? {
            ...item,
            retention: "permanent" as const,
            expiresAt: Number.POSITIVE_INFINITY,
          }
        : item
    );

    setConversations(next);
    setRedemptionRequest(null);

    try {
      localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(next.slice(0, 50))
      );
    } catch {
      // Local UI history is optional.
    }
  }

  useEffect(() => {
    const checkRetention = () => {
      if (redemptionRequest) {
        return;
      }

      const expired = conversations.find(
        (conversation) =>
          conversation.retention !== "permanent" &&
          conversation.expiresAt <= Date.now()
      );

      if (expired) {
        setRedemptionRequest({
          conversation: expired,
        });
      }
    };

    checkRetention();

    const interval = window.setInterval(
      checkRetention,
      1000
    );

    return () => {
      window.clearInterval(interval);
    };
  }, [conversations, redemptionRequest]);

  async function handleRun(promptOverride?: string) {
    const trimmedCommand = (
      promptOverride ?? command
    ).trim();

    if (!trimmedCommand || isRunning) {
      return;
    }

    const runId = ++runIdRef.current;
    const runSessionId = session.id;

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
        runId !== runIdRef.current ||
        runSessionId !== session.id
      ) {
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
      saveMessageHistory(session.id, finalMessages);

      if (messages.length === 0) {
        saveConversationPreview(
          session.id,
          makeConversationTitle(trimmedCommand),
          Date.now()
        );
      }
    } catch (error) {
      if (
        runId !== runIdRef.current ||
        runSessionId !== session.id
      ) {
        return;
      }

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
      if (runId === runIdRef.current) {
        setIsRunning(false);
      }
    }
  }

  function handleConversationSelect(
    conversation: ConversationPreview
  ) {
    ++runIdRef.current;
    setIsRunning(false);

    const history = messageHistories[conversation.id];

    setSession((current) =>
      current.id === conversation.id
        ? current
        : {
            ...current,
            id: conversation.id,
          }
    );
    setMessages(history ?? []);
    setCommand("");
    setPermissionRequest(null);
    setBlockedMessage(null);
    setAttachedFile(null);
    setActiveView("chat");
  }

  function handleNewChat() {
    ++runIdRef.current;
    setIsRunning(false);

    setMessages([]);
    setCommand("");
    setPermissionRequest(null);
    setBlockedMessage(null);
    setAttachedFile(null);
    setSession(createSession());
    setActiveView("chat");
  }

  async function runFilesystemTest(
    operation: "create-folder" | "create-file" | "write" | "read" | "list" | "open"
  ) {
    if (filesystemTestBusy) return;

    setFilesystemTestBusy(true);
    setFilesystemTestOutput("Running...");

    try {
      let result: unknown;

      if (operation === "create-folder") {
        result = await window.omnexusFiles.createFolder(filesystemTestPath);
      } else if (operation === "create-file") {
        result = await window.omnexusFiles.create(filesystemTestFile);
      } else if (operation === "write") {
        result = await window.omnexusFiles.write(
          filesystemTestFile,
          filesystemTestContent
        );
      } else if (operation === "read") {
        result = await window.omnexusFiles.read(filesystemTestFile);
      } else if (operation === "list") {
        result = await window.omnexusFiles.list(filesystemTestPath);
      } else {
        result = await window.omnexusFiles.open(filesystemTestPath);
      }

      setFilesystemTestOutput(JSON.stringify(result, null, 2));
    } catch (error) {
      setFilesystemTestOutput(
        `ERROR: ${error instanceof Error ? error.message : "Unknown error"}`
      );
    } finally {
      setFilesystemTestBusy(false);
    }
  }

  async function handleAddWallpaper() {
    try {
      const wallpaper =
        await window.omnexusWallpaper.add();

      if (!wallpaper) {
        return;
      }

      setWallpapers((current) =>
        current.includes(wallpaper)
          ? current
          : [...current, wallpaper]
      );
      setSelectedWallpaper(wallpaper);
    } catch (error) {
      console.error("Failed to add wallpaper:", error);
    }
  }

  async function handleRemoveWallpaper(
    wallpaper: string
  ) {
    try {
      await window.omnexusWallpaper.remove(wallpaper);

      setWallpapers((current) =>
        current.filter((item) => item !== wallpaper)
      );

      if (selectedWallpaper === wallpaper) {
        setSelectedWallpaper(null);
      }
    } catch (error) {
      console.error("Failed to remove wallpaper:", error);
    }
  }

  function handleBackFromCustomization() {
    setActiveView("settings");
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
      // The Electron bridge accepts a filesystem path, not a browser File object.
      // This attachment preview is kept separate from the temporary executor test.
      console.warn(
        "Attached browser files do not expose a local filesystem path through the current bridge.",
        attachedFile.name
      );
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

  async function handleSetUnlockPassword() {
    if (!isStrongPassword(setupPassword)) {
      setSetupError("Password must be at least 8 characters and include one capital letter and one special character.");
      return;
    }

    if (setupPassword !== setupPasswordConfirm) {
      setSetupError("Passwords do not match.");
      return;
    }

    try {
      await window.omnexusSecurity.setPassword(setupPassword);
      setPasswordConfigured(true);
      setPasswordSetupOpen(false);
      setSetupPassword("");
      setSetupPasswordConfirm("");
      setSetupError(null);
      setRecoverySetupOpen(true);
      sessionActivityRef.current = Date.now();
    } catch (error) {
      setSetupError(
        error instanceof Error
          ? error.message
          : "Unable to set the unlock password."
      );
    }
  }

  function validateRecoveryForm(
    questions: string[],
    answers: string[],
    confirms: string[]
  ): string | null {
    const normalizedQuestions = questions.map((value) =>
      value.trim().replace(/\s+/g, " ").toLowerCase()
    );

    if (normalizedQuestions.some((value) => !value)) {
      return "Both security questions are required.";
    }

    if (new Set(normalizedQuestions).size !== 2) {
      return "The two security questions must be different.";
    }

    if (answers.some((value) => !value.trim())) {
      return "Both security answers are required.";
    }

    if (answers.some((value, index) => value !== confirms[index])) {
      return "Security answers do not match their confirmations.";
    }

    return null;
  }

  async function saveRecoveryQuestions(
    questions: string[],
    answers: string[],
    confirms: string[],
    afterSave?: () => void
  ) {
    const validationError = validateRecoveryForm(
      questions,
      answers,
      confirms
    );

    if (validationError) {
      setRecoverySetupError(validationError);
      setChangeQuestionsError(validationError);
      return;
    }

    try {
      await window.omnexusSecurity.setRecoveryQuestions(
        questions.map((question, index) => ({
          question: question.trim().replace(/\s+/g, " "),
          answer: answers[index],
        }))
      );

      setRecoveryConfigured(true);
      setRecoverySetupError(null);
      setChangeQuestionsError(null);
      afterSave?.();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to save security questions.";
      setRecoverySetupError(message);
      setChangeQuestionsError(message);
    }
  }

  async function handleSetRecoveryQuestions() {
    await saveRecoveryQuestions(
      [recoverySetupQuestion1, recoverySetupQuestion2],
      [recoverySetupAnswer1, recoverySetupAnswer2],
      [recoverySetupConfirm1, recoverySetupConfirm2],
      () => {
        setRecoverySetupOpen(false);
        setRecoverySetupQuestion1("");
        setRecoverySetupAnswer1("");
        setRecoverySetupConfirm1("");
        setRecoverySetupQuestion2("");
        setRecoverySetupAnswer2("");
        setRecoverySetupConfirm2("");
      }
    );
  }

  async function handleUnlock() {
    if (!unlockPassword) {
      setUnlockError("Enter your unlock password.");
      return;
    }

    try {
      const valid = await window.omnexusSecurity.verifyPassword(unlockPassword);

      if (!valid) {
        setUnlockError("Incorrect password.");
        setUnlockPassword("");
        return;
      }

      setSessionLocked(false);
      setUnlockPassword("");
      setUnlockError(null);
      sessionActivityRef.current = Date.now();
    } catch {
      setUnlockError("Unable to verify the password.");
    }
  }

  async function handleChangePassword() {
    if (changePasswordCurrent.length === 0) {
      setChangePasswordError("Enter your current password.");
      return;
    }

    if (!isStrongPassword(changePasswordNew)) {
      setChangePasswordError("New Password must be at least 8 characters and include one capital letter and one special character.");
      return;
    }

    if (changePasswordNew !== changePasswordConfirm) {
      setChangePasswordError("New passwords do not match.");
      return;
    }

    try {
      await window.omnexusSecurity.changePassword(
        changePasswordCurrent,
        changePasswordNew
      );
      setChangePasswordError(null);
      setChangePasswordSuccess(true);
      setChangePasswordCurrent("");
      setChangePasswordNew("");
      setChangePasswordConfirm("");
    } catch (error) {
      setChangePasswordError(
        error instanceof Error
          ? error.message
          : "Unable to change the password."
      );
      setChangePasswordSuccess(false);
    }
  }

  async function openChangeQuestions() {
    try {
      const questions =
        await window.omnexusSecurity.getRecoveryQuestions();

      if (questions.length !== 2) {
        setRecoverySetupOpen(true);
        return;
      }

      setChangeQuestions(questions);
      setChangeAnswers(["", ""]);
      setChangeAnswerConfirms(["", ""]);
      setChangeQuestionsCurrentPassword("");
      setChangeQuestionsError(null);
      setChangeQuestionsOpen(true);
    } catch {
      setChangeQuestionsError("Unable to load security questions.");
      setChangeQuestionsOpen(true);
    }
  }

  async function handleChangeQuestions() {
    if (!changeQuestionsCurrentPassword) {
      setChangeQuestionsError("Enter your current password.");
      return;
    }

    try {
      const valid = await window.omnexusSecurity.verifyPassword(
        changeQuestionsCurrentPassword
      );

      if (!valid) {
        setChangeQuestionsError("Current password is incorrect.");
        return;
      }

      await saveRecoveryQuestions(
        changeQuestions,
        changeAnswers,
        changeAnswerConfirms,
        () => {
          setChangeQuestionsOpen(false);
          setChangeQuestionsCurrentPassword("");
          setChangeQuestions(["", ""]);
          setChangeAnswers(["", ""]);
          setChangeAnswerConfirms(["", ""]);
        }
      );
    } catch (error) {
      setChangeQuestionsError(
        error instanceof Error
          ? error.message
          : "Unable to change security questions."
      );
    }
  }

  async function handleForgotPassword() {
    setRecoveryError(null);
    setRecoveryAnswers(["", ""]);
    setRecoveryNewPassword("");
    setRecoveryNewPasswordConfirm("");

    try {
      const questions =
        await window.omnexusSecurity.getRecoveryQuestions();

      if (questions.length !== 2) {
        setRecoveryError(
          "Security questions are not configured for this Omnexus installation."
        );
        return;
      }

      setRecoveryQuestions(questions);
      setRecoveryOpen(true);
    } catch {
      setRecoveryError("Unable to load security questions.");
    }
  }

  async function handleRecoveryPasswordReset() {
    if (recoveryAnswers.some((answer) => !answer.trim())) {
      setRecoveryError("Answer both security questions.");
      return;
    }

    if (!isStrongPassword(recoveryNewPassword)) {
      setRecoveryError("New Password must be at least 8 characters and include one capital letter and one special character.");
      return;
    }

    if (recoveryNewPassword !== recoveryNewPasswordConfirm) {
      setRecoveryError("New passwords do not match.");
      return;
    }

    try {
      await window.omnexusSecurity.resetPasswordWithRecovery(
        recoveryAnswers,
        recoveryNewPassword
      );

      setRecoveryOpen(false);
      setRecoveryAnswers(["", ""]);
      setRecoveryNewPassword("");
      setRecoveryNewPasswordConfirm("");
      setRecoveryError(null);
      setSessionLocked(false);
      sessionActivityRef.current = Date.now();
    } catch (error) {
      setRecoveryError(
        error instanceof Error
          ? error.message
          : "Unable to recover the Omnexus password."
      );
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

  function handleThemeDialPointerDown(
    event: React.PointerEvent<HTMLButtonElement>
  ) {
    const rect = event.currentTarget.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const pointerAngle =
      Math.atan2(event.clientY - centerY, event.clientX - centerX) *
      (180 / Math.PI);

    themeDialStartRef.current = {
      lastPointerAngle: pointerAngle,
    };

    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleThemeDialPointerMove(
    event: React.PointerEvent<HTMLButtonElement>
  ) {
    const start = themeDialStartRef.current;
    if (!start) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const currentPointerAngle =
      Math.atan2(event.clientY - centerY, event.clientX - centerX) *
      (180 / Math.PI);

    // Measure rotation incrementally so crossing -180°/180° never creates
    // a huge jump. The pointer position becomes the new reference every move.
    let delta = currentPointerAngle - start.lastPointerAngle;

    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    start.lastPointerAngle = currentPointerAngle;

    // HARD LIMIT: the sun can travel only from 0° to 360°.
    const nextDialAngle = Math.min(
      360,
      Math.max(0, themeDialAngle + delta)
    );

    setThemeDialAngle(nextDialAngle);

    // Map the finite dial directly to the existing overlay range.
    // 0° = 75% dark overlay, 360° = 0% dark overlay.
    setWallpaperOverlay(0.75 * (1 - nextDialAngle / 360));
  }

  function handleThemeDialPointerUp(
    event: React.PointerEvent<HTMLButtonElement>
  ) {
    themeDialStartRef.current = null;

    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already have been released.
    }
  }

  function handleWallpaperQuickPickerDoubleClick(
    event: React.MouseEvent<HTMLButtonElement>
  ) {
    event.preventDefault();
    event.stopPropagation();
    setThemeMenuOpen(false);
    setWallpaperQuickPickerOpen((current) => !current);
  }

  function handleThemeButtonClick(
    event: React.MouseEvent<HTMLButtonElement>
  ) {
    if (event.detail >= 2) return;
    setWallpaperQuickPickerOpen(false);
    setThemeMenuOpen((current) => !current);
  }

  function handleThemeSelect(nextTheme: "dark" | "light" | "system") {
    setTheme(nextTheme);
    setThemeMenuOpen(false);
    setWallpaperQuickPickerOpen(false);
  }

  async function refreshAutomations() {
    try {
      const items = await window.omnexusAutomations.list();
      setAutomations(items);
    } catch (error) {
      setAutomationError(
        error instanceof Error ? error.message : "Unable to load automations."
      );
    }
  }

  useEffect(() => {
    if (activeView === "automations") {
      refreshAutomations();
    }
  }, [activeView]);

  function formatAutomationSchedule(automation: AutomationItem): string {
    const schedule = automation.schedule;

    if (schedule.type === "daily") {
      return `Every day at ${schedule.time}`;
    }

    if (schedule.type === "interval") {
      const minutes = schedule.intervalMinutes;
      if (minutes < 60) return `Every ${minutes} minutes`;
      if (minutes % 60 === 0) {
        const hours = minutes / 60;
        return `Every ${hours} hour${hours === 1 ? "" : "s"}`;
      }
      return `Every ${minutes} minutes`;
    }

    return `Once · ${new Date(schedule.runAt).toLocaleString()}`;
  }

  function formatNextRun(automation: AutomationItem): string {
    if (!automation.nextRunAt) return "No future run";
    return new Date(automation.nextRunAt).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function buildAutomationSchedule() {
    if (automationScheduleType === "daily") {
      return { type: "daily" as const, time: automationTime };
    }

    if (automationScheduleType === "interval") {
      return {
        type: "interval" as const,
        intervalMinutes: Math.max(1, Number(automationInterval) || 1),
      };
    }

    if (!automationDate) {
      throw new Error("Choose a date for a one-time automation.");
    }

    // The date/time inputs represent the user's local time.
    // Build the Date from numeric local components so the browser/Electron
    // runtime does not reinterpret the value as UTC or shift it unexpectedly.
    const [year, month, day] = automationDate.split("-").map(Number);
    const [hours, minutes] = automationTime.split(":").map(Number);

    const runAtDate = new Date(
      year,
      month - 1,
      day,
      hours,
      minutes,
      0,
      0
    );

    if (
      !Number.isFinite(runAtDate.getTime()) ||
      runAtDate.getFullYear() !== year ||
      runAtDate.getMonth() !== month - 1 ||
      runAtDate.getDate() !== day ||
      runAtDate.getHours() !== hours ||
      runAtDate.getMinutes() !== minutes
    ) {
      throw new Error("Choose a valid date and time.");
    }

    if (runAtDate.getTime() <= Date.now()) {
      throw new Error("Choose a future date and time.");
    }

    return {
      type: "once" as const,
      runAt: runAtDate.toISOString(),
    };
  }

  async function handleCreateAutomation() {
    const name = automationName.trim();
    const prompt = automationPrompt.trim();

    if (!name || !prompt) {
      setAutomationError("Give the automation a name and a task.");
      return;
    }

    setAutomationBusy(true);
    setAutomationError(null);
    setAutomationNotice(null);

    try {
      const schedule = buildAutomationSchedule();

      await window.omnexusAutomations.create({
        name,
        prompt,
        schedule,
      });

      setAutomationName("");
      setAutomationPrompt("");
      setAutomationDate("");
      setAutomationNotice("Automation created locally.");
      await refreshAutomations();
    } catch (error) {
      setAutomationError(
        error instanceof Error ? error.message : "Unable to create automation."
      );
    } finally {
      setAutomationBusy(false);
    }
  }

  async function handleToggleAutomation(
    automation: AutomationItem
  ) {
    try {
      setAutomationError(null);
      await window.omnexusAutomations.setEnabled(
        automation.id,
        !automation.enabled
      );
      await refreshAutomations();
    } catch (error) {
      setAutomationError(
        error instanceof Error ? error.message : "Unable to update automation."
      );
    }
  }

  async function handleDeleteAutomation(id: string) {
    try {
      setAutomationError(null);
      await window.omnexusAutomations.delete(id);
      setAutomations((current) =>
        current.filter((automation) => automation.id !== id)
      );
    } catch (error) {
      setAutomationError(
        error instanceof Error ? error.message : "Unable to delete automation."
      );
    }
  }

  function renderWorkspace() {
    if (activeView === "customization") {
      return (
        <div className="customization-page">
          <div className="customization-header">
            <button
              className="back-button"
              onClick={handleBackFromCustomization}
              aria-label="Back to Settings"
              title="Back to Settings"
            >
              ←
            </button>

            <div>
              <span>CUSTOMIZATION</span>
              <h1>Make Omnexus yours.</h1>
              <p>
                Choose a wallpaper from your Omnexus library.
              </p>
            </div>
          </div>

          <section className="wallpaper-section">
            <div className="wallpaper-section-heading">
              <div>
                <span>WALLPAPER</span>
                <h2>Choose your background</h2>
              </div>

              <button
                className="wallpaper-add-button"
                onClick={handleAddWallpaper}
              >
                + Add Wallpaper
              </button>
            </div>

            <div className="wallpaper-grid">
              <button
                className={`wallpaper-card default-wallpaper ${
                  selectedWallpaper === null ? "selected" : ""
                }`}
                onClick={() => setSelectedWallpaper(null)}
                aria-label="Use default Omnexus wallpaper"
              >
                <div className="wallpaper-preview default-preview">
                  <div className="default-preview-glow" />
                  <span>OMNEXUS</span>
                </div>
                <div className="wallpaper-card-label">
                  <strong>Omnexus Default</strong>
                  <span>Original atmosphere</span>
                </div>
                {selectedWallpaper === null && (
                  <div className="wallpaper-check">✓</div>
                )}
              </button>

              {wallpapers.map((wallpaper) => (
                <div
                  className={`wallpaper-card-wrap ${
                    selectedWallpaper === wallpaper ? "selected" : ""
                  }`}
                  key={wallpaper}
                >
                  <button
                    className="wallpaper-card"
                    onClick={() => setSelectedWallpaper(wallpaper)}
                    aria-label={`Use ${wallpaper} as wallpaper`}
                  >
                    <div
                      className="wallpaper-preview"
                      style={{
                        backgroundImage: `url(${encodeURI(wallpaper)})`,
                      }}
                    />
                    <div className="wallpaper-card-label">
                      <strong>
                        {wallpaper.split(/[\\/]/).pop() || "Wallpaper"}
                      </strong>
                      <span>My Wallpaper</span>
                    </div>
                    {selectedWallpaper === wallpaper && (
                      <div className="wallpaper-check">✓</div>
                    )}
                  </button>

                  <button
                    className="wallpaper-remove"
                    onClick={() => handleRemoveWallpaper(wallpaper)}
                    aria-label="Remove wallpaper"
                    title="Remove from Omnexus"
                  >
                    ×
                  </button>
                </div>
              ))}

              {wallpapers.length === 0 && (
                <button
                  className="wallpaper-card add-wallpaper-card"
                  onClick={handleAddWallpaper}
                >
                  <div className="add-wallpaper-icon">+</div>
                  <strong>Add your first wallpaper</strong>
                  <span>
                    Choose an image once and it will stay in your library.
                  </span>
                </button>
              )}
            </div>
          </section>

          <section className="appearance-section">
            <div>
              <span>APPEARANCE</span>
              <h2>Wallpaper visibility</h2>
              <p>
                Add a dark layer over your wallpaper to keep text and glass
                panels readable.
              </p>
            </div>

            <label className="overlay-control">
              <span>{Math.round(wallpaperOverlay * 100)}%</span>
              <input
                type="range"
                min="0"
                max="0.75"
                step="0.01"
                value={wallpaperOverlay}
                onChange={(event) =>
                  setWallpaperOverlay(Number(event.target.value))
                }
              />
            </label>
          </section>
        </div>
      );
    }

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
                Gemma 3 4B running through Ollama.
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
        <div className="page-shell automations-page">
          <div className="page-heading">
            <span>AUTOMATIONS</span>
            <h1>Automate the repetitive.</h1>
            <p>
              Local workflows that run on your terms.
            </p>
          </div>

          <div className="automation-layout">
            <section className="automation-create-card">
              <div className="automation-card-kicker">NEW WORKFLOW</div>
              <h2>Create an automation</h2>
              <p className="automation-card-description">
                Describe what Omnexus should do. The local agent will execute
                the task when the schedule arrives.
              </p>

              <label className="automation-field">
                <span>Name</span>
                <input
                  value={automationName}
                  onChange={(event) => {
                    setAutomationName(event.target.value);
                    setAutomationError(null);
                  }}
                  placeholder="Morning briefing"
                />
              </label>

              <label className="automation-field">
                <span>Task for Omnexus</span>
                <textarea
                  value={automationPrompt}
                  onChange={(event) => {
                    setAutomationPrompt(event.target.value);
                    setAutomationError(null);
                  }}
                  placeholder="Summarize my important tasks for today."
                  rows={4}
                />
              </label>

              <div className="automation-field">
                <span>Schedule</span>
                <div className="automation-schedule-tabs">
                  <button
                    className={automationScheduleType === "daily" ? "active" : ""}
                    onClick={() => setAutomationScheduleType("daily")}
                  >
                    Daily
                  </button>
                  <button
                    className={automationScheduleType === "interval" ? "active" : ""}
                    onClick={() => setAutomationScheduleType("interval")}
                  >
                    Interval
                  </button>
                  <button
                    className={automationScheduleType === "once" ? "active" : ""}
                    onClick={() => setAutomationScheduleType("once")}
                  >
                    Once
                  </button>
                </div>
              </div>

              {automationScheduleType === "daily" && (
                <label className="automation-field compact">
                  <span>Run every day at</span>
                  <input
                    type="time"
                    value={automationTime}
                    onChange={(event) => setAutomationTime(event.target.value)}
                  />
                </label>
              )}

              {automationScheduleType === "interval" && (
                <label className="automation-field compact">
                  <span>Run every</span>
                  <select
                    value={automationInterval}
                    onChange={(event) => setAutomationInterval(event.target.value)}
                  >
                    <option value="30">30 minutes</option>
                    <option value="60">1 hour</option>
                    <option value="120">2 hours</option>
                    <option value="360">6 hours</option>
                    <option value="720">12 hours</option>
                    <option value="1440">24 hours</option>
                  </select>
                </label>
              )}

              {automationScheduleType === "once" && (
                <div className="automation-date-time">
                  <label className="automation-field compact">
                    <span>Date</span>
                    <input
                      type="date"
                      value={automationDate}
                      onChange={(event) => setAutomationDate(event.target.value)}
                    />
                  </label>
                  <label className="automation-field compact">
                    <span>Time</span>
                    <input
                      type="time"
                      value={automationTime}
                      onChange={(event) => setAutomationTime(event.target.value)}
                    />
                  </label>
                </div>
              )}

              {automationError && (
                <div className="automation-feedback error">{automationError}</div>
              )}
              {automationNotice && (
                <div className="automation-feedback success">{automationNotice}</div>
              )}

              <button
                className="automation-create-button"
                disabled={automationBusy}
                onClick={handleCreateAutomation}
              >
                {automationBusy ? "Creating..." : "Create Automation"}
              </button>

              <div className="automation-local-note">
                <span className="model-status-dot" />
                Stored locally · executed by the local Omnexus agent
              </div>
            </section>

            <section className="automation-list-card">
              <div className="automation-list-header">
                <div>
                  <div className="automation-card-kicker">YOUR WORKFLOWS</div>
                  <h2>Active automations</h2>
                </div>
                <span className="automation-count">{automations.length}</span>
              </div>

              {automations.length === 0 ? (
                <div className="automation-empty">
                  <div className="empty-icon">⌁</div>
                  <h3>Nothing scheduled yet</h3>
                  <p>
                    Create your first workflow and Omnexus will keep the
                    schedule locally.
                  </p>
                </div>
              ) : (
                <div className="automation-items">
                  {automations.map((automation) => (
                    <article
                      className={`automation-item ${
                        automation.enabled ? "enabled" : "disabled"
                      }`}
                      key={automation.id}
                    >
                      <div className="automation-item-main">
                        <div className="automation-item-icon">ϟ</div>
                        <div className="automation-item-copy">
                          <div className="automation-item-title-row">
                            <h3>{automation.name}</h3>
                            <span className={automation.enabled ? "automation-status on" : "automation-status"}>
                              {automation.enabled ? "ON" : "OFF"}
                            </span>
                          </div>
                          <p>{automation.prompt}</p>
                          <div className="automation-meta">
                            <span>{formatAutomationSchedule(automation)}</span>
                            <span>Next · {formatNextRun(automation)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="automation-item-actions">
                        <button onClick={() => handleToggleAutomation(automation)}>
                          {automation.enabled ? "Pause" : "Enable"}
                        </button>
                        <button
                          className="danger"
                          onClick={() => handleDeleteAutomation(automation.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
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
            <div className="setting customization-setting">
              <div>
                <strong>Customization</strong>
                <span>Wallpaper and appearance</span>
              </div>
              <button
                className="customization-button"
                onClick={() => setActiveView("customization")}
              >
                Customize
              </button>
            </div>

            <div className="setting">
              <div>
                <strong>Unlock password</strong>
                <span>Change the password used after session timeout.</span>
              </div>
              <button
                className="customization-button"
                onClick={() => {
                  setChangePasswordError(null);
                  setChangePasswordSuccess(false);
                  setChangePasswordOpen(true);
                }}
              >
                Change Password
              </button>
            </div>

            <div className="setting">
              <div>
                <strong>Security questions</strong>
                <span>
                  Two private questions used to recover a forgotten password.
                </span>
              </div>
              <button
                className="customization-button"
                onClick={openChangeQuestions}
              >
                {recoveryConfigured ? "Change Questions" : "Set Questions"}
              </button>
            </div>

            <div className="setting">
              <div>
                <strong>Recovery status</strong>
                <span>
                  {recoveryConfigured
                    ? "Two security questions are configured."
                    : "Recovery questions still need to be configured."}
                </span>
              </div>
              <b className={recoveryConfigured ? "green-text" : "red-text"}>
                {recoveryConfigured ? "READY" : "SETUP REQUIRED"}
              </b>
            </div>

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

            <div className="setting filesystem-test-setting">
              <div className="filesystem-test-content">
                <strong>Filesystem Executor Test</strong>
                <span>
                  Temporary validation of Omnexus local file and folder execution.
                </span>

                <input
                  className="filesystem-test-input"
                  value={filesystemTestPath}
                  onChange={(event) => setFilesystemTestPath(event.target.value)}
                  placeholder="Folder path"
                  aria-label="Filesystem test folder path"
                />

                <input
                  className="filesystem-test-input"
                  value={filesystemTestFile}
                  onChange={(event) => setFilesystemTestFile(event.target.value)}
                  placeholder="File path"
                  aria-label="Filesystem test file path"
                />

                <input
                  className="filesystem-test-input"
                  value={filesystemTestContent}
                  onChange={(event) => setFilesystemTestContent(event.target.value)}
                  placeholder="File content"
                  aria-label="Filesystem test content"
                />

                <div
            className="filesystem-permission-panel"
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 14,
              marginBottom: 12,
              background: "var(--panel)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>
                  Filesystem Permission
                </div>
                <div
                  style={{
                    fontSize: 12,
                    opacity: 0.65,
                    marginTop: 4,
                  }}
                >
                  Required before Omnexus can access files or folders.
                  Permission lasts only for this session.
                </div>
              </div>

              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  letterSpacing: "0.04em",
                  color: filesystemPermissionGranted
                    ? "#22c55e"
                    : "#ef4444",
                }}
              >
                {filesystemPermissionGranted ? "GRANTED" : "BLOCKED"}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                gap: 8,
                marginTop: 12,
                flexWrap: "wrap",
              }}
            >
              <button
                className="filesystem-test-button"
                onClick={requestFilesystemPermission}
                disabled={filesystemPermissionBusy || filesystemPermissionGranted}
              >
                {filesystemPermissionBusy
                  ? "Requesting..."
                  : filesystemPermissionGranted
                    ? "Permission Granted"
                    : "Grant Filesystem Access"}
              </button>

              <button
                className="filesystem-test-button"
                onClick={revokeFilesystemPermission}
                disabled={!filesystemPermissionGranted}
              >
                Revoke
              </button>
            </div>
          </div>

          <div className="filesystem-test-actions">
                  <button
                    className="customization-button"
                    disabled={filesystemTestBusy}
                    onClick={() => runFilesystemTest("create-folder")}
                  >
                    Create Folder
                  </button>
                  <button
                    className="customization-button"
                    disabled={filesystemTestBusy}
                    onClick={() => runFilesystemTest("create-file")}
                  >
                    Create File
                  </button>
                  <button
                    className="customization-button"
                    disabled={filesystemTestBusy}
                    onClick={() => runFilesystemTest("write")}
                  >
                    Write
                  </button>
                  <button
                    className="customization-button"
                    disabled={filesystemTestBusy}
                    onClick={() => runFilesystemTest("read")}
                  >
                    Read
                  </button>
                  <button
                    className="customization-button"
                    disabled={filesystemTestBusy}
                    onClick={() => runFilesystemTest("list")}
                  >
                    List
                  </button>
                  <button
                    className="customization-button"
                    disabled={filesystemTestBusy}
                    onClick={() => runFilesystemTest("open")}
                  >
                    Open Finder
                  </button>
                </div>

                {filesystemTestOutput && (
                  <pre className="filesystem-test-output">
                    {filesystemTestOutput}
                  </pre>
                )}
              </div>
            </div>

            <div className="setting">
              <div>
                <strong>Local AI engine</strong>
                <span>Ollama / Gemma 3 4B</span>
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
              : getGreeting()}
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

            <button
              type="button"
              className={`computer-access-control ${
                computerPermissionGranted ? "granted" : ""
              }`}
              onClick={
                computerPermissionGranted
                  ? revokeComputerPermission
                  : requestComputerPermission
              }
              disabled={computerPermissionBusy}
              title={
                computerPermissionGranted
                  ? "Computer access is enabled for this Omnexus session"
                  : "Give Omnexus access to files and folders on this Mac"
              }
              aria-label={
                computerPermissionGranted
                  ? "Computer Access enabled"
                  : "Give Computer Access"
              }
            >
              <span className="computer-access-hand" aria-hidden="true">♧</span>
              <span>
                {computerPermissionGranted
                  ? "Computer Access"
                  : "Give Computer Access"}
              </span>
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
                ref={composerInputRef}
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

            <div
              className="model-status"
              aria-label="Active AI model: Gemma 3 4B, local"
            >
              <span className="model-status-dot" />
              Gemma 3 4B · Local
            </div>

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
        * { box-sizing: border-box; }
        :root {
          font-family: "Geist Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          color: #eef3f7;
          background: #05080d;
          font-synthesis: none;
          --bg: #05080d;
          --panel: rgba(8, 13, 19, .78);
          --line: rgba(142, 163, 180, .16);
          --muted: #788490;
          --text: #edf2f5;
          --blue: #49a8ff;
          --ease: cubic-bezier(.22,.8,.2,1); --squircle-radius:14px;
          --theme-bg:#05080d;
          --theme-text:#eef3f7;
          --theme-muted:#788490;
          --theme-panel:rgba(8,13,19,.78);
          --theme-border:#263441;
        }
        /*
         * LIGHT THEME — light chrome, dark canvas.
         * The wallpaper stays untouched so Light mode never washes it out.
         */
        /*
         * LIGHT THEME — bright, airy version of the same Omnexus composition.
         * The wallpaper is preserved, but lifted with a soft white treatment so
         * the overall result matches the approved light-theme reference.
         */
        .app.theme-light {
          --theme-bg:#f4f8fb;
          --theme-text:#17232d;
          --theme-muted:#6f7d87;
          --theme-panel:rgba(255,255,255,.90);
          --theme-border:#d7e0e7;
          color:#17232d;
          background:
            radial-gradient(ellipse 78% 58% at 72% 42%, rgba(112,176,220,.12), transparent 62%),
            radial-gradient(ellipse 58% 48% at 45% 84%, rgba(210,225,236,.42), transparent 70%),
            linear-gradient(180deg,#f8fbfd 0%,#eef4f8 58%,#e5edf2 100%);
        }
        .app.theme-light::before {
          background:
            radial-gradient(circle at 74% 38%, rgba(91,146,184,.08) 0 1px, transparent 1.5px),
            radial-gradient(circle at 64% 62%, rgba(111,157,187,.06) 0 1px, transparent 1.5px);
          opacity:.42;
          transition:opacity 480ms var(--ease),background 480ms var(--ease);
        }
        .app.theme-light::after {
          /* Approved light-theme horizon/curve: bright white, subtle glow. */
          border-top-color:rgba(255,255,255,.96);
          box-shadow:
            0 -2px 14px rgba(255,255,255,.82),
            0 -7px 38px rgba(255,255,255,.42),
            inset 0 20px 50px rgba(255,255,255,.12);
          background:
            radial-gradient(
              ellipse at 45% 100%,
              rgba(255,255,255,.58),
              rgba(238,246,250,.28) 58%,
              transparent 72%
            );
          transition:
            border-color 480ms var(--ease),
            box-shadow 480ms var(--ease),
            background 480ms var(--ease);
        }
        html, body, #root { width:100%; height:100%; margin:0; min-width:0; min-height:0; }
        body { overflow:hidden; background:#05080d; }
        button,input,select { font:inherit; }
        button { cursor:pointer; -webkit-tap-highlight-color:transparent; }
        button:focus-visible,input:focus-visible,select:focus-visible { outline:1px solid rgba(73,168,255,.65); outline-offset:2px; }

        /*
         * SMOOTH THEME TRANSITION
         * Keeps the existing layout/interaction animations untouched while
         * allowing theme-sensitive surfaces to glide between Dark and Light.
         */
        .app,
        .app .sidebar,
        .app .history-panel,
        .app .history-search,
        .app .topbar .global-search,
        .app .topbar .model-pill,
        .app .theme-button,
        .app .theme-menu,
        .app .composer,
        .app .model-status,
        .app .message-bubble,
        .app .workspace-card,
        .app .empty-state,
        .app .settings-list,
        .app .setting,
        .app .wallpaper-card,
        .app .appearance-section,
        .app .back-button,
        .app .sidebar-collapse,
        .app .collapsed-sidebar-toggle,
        .app .mode-icon,
        .app .modal,
        .app .modal-backdrop,
        .app .theme-menu button {
          transition:
            background-color 480ms var(--ease),
            color 480ms var(--ease),
            border-color 480ms var(--ease),
            box-shadow 480ms var(--ease),
            fill 480ms var(--ease),
            stroke 480ms var(--ease);
        }

        .app::before,
        .app::after {
          transition:
            opacity 480ms var(--ease),
            border-color 480ms var(--ease),
            box-shadow 480ms var(--ease),
            background 480ms var(--ease);
        }

        .app .global-search input,
        .app .history-search input,
        .app .composer-input input {
          transition: color 480ms var(--ease);
        }

        .app {
          position:fixed; inset:0; width:100vw; height:100vh; display:grid;
          grid-template-columns:314px minmax(0,1fr); overflow:hidden; isolation:isolate;
          transition:grid-template-columns 500ms var(--ease);
          background:
            radial-gradient(ellipse 80% 55% at 72% 43%, rgba(26,74,117,.13), transparent 62%),
            radial-gradient(ellipse 55% 45% at 48% 84%, rgba(10,37,65,.18), transparent 70%),
            linear-gradient(180deg,#07101a 0%,#03070c 56%,#02050a 100%);
        }
        .app::before {
          content:""; position:absolute; inset:0; z-index:-2; pointer-events:none;
          background:
            radial-gradient(circle at 74% 38%, rgba(110,171,220,.10) 0 1px, transparent 1.5px),
            radial-gradient(circle at 64% 62%, rgba(150,190,220,.07) 0 1px, transparent 1.5px);
          background-size:220px 220px, 310px 310px;
          opacity:.45;
        }
        .app::after {
          content:""; position:absolute; z-index:-1; pointer-events:none;
          width:125%; height:48%; right:-31%; bottom:-22%; border-radius:50% 50% 0 0;
          border-top:1px solid rgba(155,208,255,.58);
          box-shadow:0 -3px 18px rgba(98,178,255,.38), 0 -9px 55px rgba(42,117,196,.18), inset 0 20px 50px rgba(7,23,38,.6);
          transform:rotate(-17deg); background:radial-gradient(ellipse at 45% 100%,rgba(6,18,31,.98),rgba(2,6,11,.97) 58%,transparent 72%);
        }

        .app.sidebar-collapsed { grid-template-columns:0 minmax(0,1fr); }

        .sidebar {
          min-width:0; height:100%; overflow:hidden; display:flex; flex-direction:column;
          background-color:#070d13;
          transition:padding 220ms var(--ease), width 220ms var(--ease), border-radius 500ms var(--ease);
          padding:18px 15px 16px; border-right:1px solid rgba(134,155,173,.17);
          border-radius:0 22px 22px 0;
          corner-shape:squircle;
          background:linear-gradient(180deg,rgba(8,14,21,.91),rgba(4,9,14,.84));
          backdrop-filter:blur(22px); -webkit-backdrop-filter:blur(22px); z-index:5;
        }
        .brand { height:66px; display:flex; align-items:center; gap:12px; padding:0 10px; }
        .brand-mark { width:38px;height:38px;display:grid;place-items:center;color:#dff3ff;font-size:22px;font-weight:300; }
        .brand-name { font-size:20px; font-weight:600; letter-spacing:-.7px; color:#f2f6f8; }
        .brand-subtitle { margin-top:3px;color:#6e7b87;font-size:7px;letter-spacing:2.6px; }
        .sidebar-collapse { margin-left:auto;width:48px;height:48px;border:1px solid #222d38;border-radius:var(--squircle-radius);corner-shape:squircle;color:#9ca9b4;background:#0b1219;font-size:18px;display:grid;place-items:center;padding:0; }
        .sidebar-collapse:hover { background:#121b24;border-color:#334454;transform:translateY(-1px); }
        .nav { display:grid; gap:3px; margin-top:15px; }
        .nav button { position:relative;width:100%;height:42px;display:flex;align-items:center;gap:14px;padding:0 13px;border:1px solid transparent;border-radius:8px;color:#a6b0b9;background:transparent;text-align:left;font-size:12px;transition:all 180ms var(--ease); }
        .nav button:hover { color:#edf2f5;background:#101820;transform:translateX(2px); }
        .nav button.active { color:#f4f7f9;background:linear-gradient(90deg,#12325b,#103260 60%,#12345f);border-color:rgba(61,145,235,.28);box-shadow:inset 2px 0 #3c9dff,0 8px 20px rgba(0,0,0,.12); }
        .nav-icon { width:20px;display:grid;place-items:center;color:#c1ccd5; }
        .nav button.active .nav-icon { color:#f0f7ff; }

        .history-panel { margin-top:17px;background-color:rgba(11,16,22,.86);border:1px solid #25303a;border-radius:10px;background:rgba(11,16,22,.86);overflow:hidden; }
        .history-heading { height:39px;display:flex;align-items:center;justify-content:space-between;padding:0 11px 0 12px;color:#d2d9df;font-size:9px;letter-spacing:2.1px; }
        .history-heading button { border:0;background:transparent;color:#75818c;font-size:14px; }
        .history-search { margin:0 7px 8px;height:36px;display:flex;align-items:center;gap:8px;padding:0 9px;border:1px solid #27323c;border-radius:7px;background:#0c131a;color:#788692; }
        .history-search input { flex:1;min-width:0;border:0;outline:0;background:transparent;color:#d9e1e7;font-size:10px; }
        .history-search input::placeholder { color:#66737e; }
        .history-list { padding:0 6px 7px;display:grid;gap:1px; }
        .history-item { position:relative;width:100%;min-height:34px;display:flex;align-items:center;gap:7px;padding:0 6px 0 10px;border:0;border-radius:5px;color:#b4bdc5;background:transparent;text-align:left;font-size:9px;transition:all 160ms ease; }
        .history-item:hover { background:#121c25;color:#e9eef2; }
        .history-item.active { background:#12304f;color:#eef5fa; }
        .history-item.active::before { content:"";position:absolute;left:-6px;top:4px;bottom:4px;width:2px;background:#3c9dff; }
        .history-item .history-title { min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
        .history-item time { color:#65717c;font-size:8px;white-space:nowrap; }
        .history-empty { padding:9px;color:#65717c;font-size:9px; }
        .sidebar-spacer { flex:1; }
        .profile-card { display:flex;align-items:center;gap:10px;margin:8px 2px 0;padding:10px 9px;border-radius:9px;background:transparent;transition:background 160ms ease; }
        .profile-card:hover { background:#10171e; }
        .profile-avatar { width:35px;height:35px;display:grid;place-items:center;border-radius:50%;background:#25384c;color:#e9eff4;font-size:11px; }
        .profile-copy { min-width:0;flex:1; }
        .profile-copy strong { display:block;color:#dce3e8;font-size:10px;font-weight:500; }
        .profile-copy span { display:block;margin-top:3px;color:#687581;font-size:8px; }
        .profile-more { border:0;background:transparent;color:#8c98a3;font-size:15px; }

        .main { position:relative;min-width:0;min-height:0;height:100%;overflow:hidden;display:flex;flex-direction:column; }
        .topbar { position:absolute;top:0;left:0;right:0;z-index:10;height:88px;display:flex;align-items:center;justify-content:space-between;padding:0 28px 0 44px; }
        .global-search { background-color:rgba(12,20,28,.78);width:min(360px,38vw);height:48px;display:flex;align-items:center;gap:11px;padding:0 15px;border:1px solid #263441;border-radius:var(--squircle-radius);corner-shape:squircle;background:rgba(12,20,28,.78);box-shadow:0 10px 30px rgba(0,0,0,.16);backdrop-filter:blur(14px); }
        .global-search svg { color:#d7e0e7; }
        .global-search input { min-width:0;flex:1;border:0;outline:0;background:transparent;color:#e4eaf0;font-size:12px; }
        .global-search input::placeholder { color:#7d8994; }
        .search-shortcut { display:flex;align-items:center;gap:4px;color:#9aa6b0;font-size:11px; }
        .top-actions { display:flex;align-items:center;gap:17px; }
        .theme-button-wrap {
          position:relative;
          display:grid;
          place-items:center;
        }
        .theme-button {
          width:48px;height:48px;border:1px solid transparent;border-radius:var(--squircle-radius);corner-shape:squircle;
          background:transparent;color:#dbe3e9;display:grid;place-items:center;
          touch-action:none;user-select:none;
          transition:background 180ms var(--ease),color 180ms var(--ease),transform 180ms var(--ease);
        }
        .theme-button svg {
          transform:rotate(var(--theme-dial-angle, 0deg));
          transition:transform 220ms var(--ease);
          will-change:transform;
        }
        .theme-button:hover { background:rgba(20,30,40,.42);color:#f2f7fa;transform:scale(1.035); }
        .theme-button:active { transform:scale(.97); }
        .theme-button.is-dialing svg { transition:none; }
        .wallpaper-quick-picker {
          position:absolute;
          top:58px;
          right:-8px;
          width:340px;
          padding:12px;
          border:1px solid rgba(255,255,255,.12);
          border-radius:20px;
          corner-shape:squircle;
          background:rgba(18,24,31,.94);
          box-shadow:0 22px 55px rgba(0,0,0,.34);
          backdrop-filter:blur(24px) saturate(135%);
          -webkit-backdrop-filter:blur(24px) saturate(135%);
          z-index:80;
          animation:quickPickerIn .24s cubic-bezier(.22,.8,.2,1) both;
        }
        .wallpaper-quick-picker-title {
          display:flex;
          align-items:baseline;
          justify-content:space-between;
          gap:12px;
          padding:2px 4px 10px;
        }
        .wallpaper-quick-picker-title span {
          font-size:9px;
          letter-spacing:.24em;
          font-weight:700;
          color:rgba(255,255,255,.78);
        }
        .wallpaper-quick-picker-title small {
          font-size:9px;
          color:rgba(255,255,255,.42);
        }
        .wallpaper-quick-row {
          display:flex;
          gap:9px;
          overflow-x:auto;
          padding:2px;
          scrollbar-width:none;
        }
        .wallpaper-quick-row::-webkit-scrollbar { display:none; }
        .wallpaper-quick-item,
        .wallpaper-quick-add {
          flex:0 0 66px;
          display:flex;
          flex-direction:column;
          align-items:center;
          gap:6px;
          padding:0;
          border:0;
          background:none;
          color:rgba(255,255,255,.58);
          cursor:pointer;
        }
        .wallpaper-quick-preview,
        .wallpaper-quick-add {
          width:66px;
          height:46px;
          border-radius:13px;
          corner-shape:squircle;
          border:1px solid rgba(255,255,255,.12);
          overflow:hidden;
          box-sizing:border-box;
          background-size:cover;
          background-position:center;
          transition:transform .22s cubic-bezier(.22,.8,.2,1),
            border-color .22s ease, box-shadow .22s ease;
        }
        .wallpaper-quick-item:hover .wallpaper-quick-preview,
        .wallpaper-quick-add:hover {
          transform:translateY(-2px) scale(1.025);
          border-color:rgba(255,255,255,.32);
        }
        .wallpaper-quick-item.active .wallpaper-quick-preview {
          border-color:#4aa8ff;
          box-shadow:0 0 0 2px rgba(74,168,255,.20),
            0 8px 20px rgba(0,0,0,.22);
        }
        .wallpaper-quick-item span,
        .wallpaper-quick-add span {
          width:66px;
          overflow:hidden;
          text-overflow:ellipsis;
          white-space:nowrap;
          text-align:center;
          font-size:9px;
        }
        .wallpaper-quick-add {
          justify-content:center;
          background:rgba(255,255,255,.06);
        }
        .wallpaper-quick-add strong {
          font-size:21px;
          font-weight:400;
          line-height:1;
          color:rgba(255,255,255,.72);
        }
        @keyframes quickPickerIn {
          from { opacity:0; transform:translateY(-7px) scale(.97); }
          to { opacity:1; transform:translateY(0) scale(1); }
        }
        .app.theme-light .wallpaper-quick-picker {
          border-color:rgba(55,76,94,.14);
          background:rgba(255,255,255,.94);
          box-shadow:0 22px 55px rgba(35,55,70,.18);
        }
        .app.theme-light .wallpaper-quick-picker-title span { color:#31404b; }
        .app.theme-light .wallpaper-quick-picker-title small { color:#7a8790; }
        .app.theme-light .wallpaper-quick-item,
        .app.theme-light .wallpaper-quick-add { color:#667480; }
        .app.theme-light .wallpaper-quick-preview,
        .app.theme-light .wallpaper-quick-add { border-color:#d5e0e6; }
        .app.theme-light .wallpaper-quick-add { background:rgba(35,55,70,.04); }
        .app.theme-light .wallpaper-quick-add strong { color:#42535e; }

        .theme-menu {
          position:absolute;
          top:58px;
          right:0;
          width:210px;
          padding:8px;
          border:1px solid #2b3945;
          border-radius:14px;
          corner-shape:squircle;
          background:rgba(12,19,26,.96);
          box-shadow:0 20px 50px rgba(0,0,0,.42);
          backdrop-filter:blur(18px);
          -webkit-backdrop-filter:blur(18px);
          animation:themeMenuIn 220ms var(--ease) both;
          z-index:40;
        }
        .theme-menu-title {
          padding:7px 9px 8px;
          color:#74818c;
          font-size:8px;
          letter-spacing:1.8px;
        }
        .theme-menu button {
          width:100%;
          height:38px;
          display:flex;
          align-items:center;
          gap:10px;
          padding:0 10px;
          border:0;
          border-radius:9px;
          color:#cbd5dc;
          background:transparent;
          text-align:left;
          font-size:10px;
          transition:background 160ms ease,color 160ms ease;
        }
        .theme-menu button:hover {
          background:#16212b;
          color:#f1f5f8;
        }
        .theme-menu button.active {
          background:#12304d;
          color:#edf7ff;
        }
        .theme-menu-note {
          margin:6px 8px 3px;
          padding-top:8px;
          border-top:1px solid #202b35;
          color:#64727d;
          font-size:8px;
          line-height:1.5;
        }
        .top-divider { width:1px;height:46px;background:#52606b;opacity:.65; }
        .model-pill { background-color:rgba(12,20,28,.82);height:48px;min-width:210px;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 14px 0 16px;border:1px solid #273542;border-radius:var(--squircle-radius);corner-shape:squircle;color:#d8e0e6;background:rgba(12,20,28,.82);font-size:11px;box-shadow:0 8px 24px rgba(0,0,0,.13); }
        .model-pill-left { display:flex;align-items:center;gap:9px; }
        .green-dot { width:9px;height:9px;border-radius:50%;background:#42e7a0;box-shadow:0 0 12px rgba(66,231,160,.45); }
        .model-chevron { color:#aab5bd; }

        .chat-view { width:100%;height:100%;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden; }
        .welcome { flex:1;min-width:0;min-height:0;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:82px 40px 120px;text-align:center; }
        .eyebrow { color:#7e8994;font-size:9px;letter-spacing:4.2px;font-weight:500; }
        .welcome h1 { margin:16px 0 10px;color:#f2f5f7;font-size:clamp(42px,4.1vw,61px);line-height:1.02;letter-spacing:-2.8px;font-weight:500; }
        .welcome h1 em { color:#3e9df6;font-style:normal; }
        .welcome > p { margin:0;color:#98a4ae;font-size:14px; }
        .mode-cards { width:min(900px,100%);display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:40px;margin:58px auto 0;text-align:center; }
        .mode-cards button { min-width:0;padding:0 8px;border:0;background:transparent;color:#edf2f5;text-align:center;transition:all 180ms var(--ease); }
        .mode-cards button:hover { transform:translateY(-3px); }
        .mode-icon { width:58px;height:58px;margin:0 auto 18px;display:grid;place-items:center;border:1px solid #293d4f;border-radius:10px;background:rgba(15,30,43,.82);color:#cfe9fb;box-shadow:inset 0 0 20px rgba(49,145,223,.05);font-size:22px; }
        .mode-icon.green { color:#cfeee3;border-color:#2d4b43;background:#10201c; }
        .mode-icon.yellow { color:#f0d58c;border-color:#4a432f;background:#201d12; }
        .mode-cards strong { display:block;margin-bottom:7px;font-size:14px;font-weight:500; }
        .mode-cards span { display:block;color:#8c99a3;font-size:10px;line-height:1.45; }
        .try-label,.suggestions { display:none; }

        .conversation { width:min(900px,calc(100% - 80px));flex:1;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;margin:0 auto;padding:110px 0 20px;scrollbar-width:thin;scrollbar-color:#31485b transparent; }
        .message { margin-bottom:22px;animation:messageIn 240ms var(--ease) both; }
        .message.user { text-align:right; }
        .message-label { margin-bottom:7px;color:#66737e;font-size:8px;letter-spacing:1.7px; }
        .message-bubble { display:inline-block;max-width:82%;padding:13px 16px;border:1px solid #27323c;border-radius:11px;background:#0d141b;color:#d0d8df;font-size:12px;line-height:1.65;text-align:left;white-space:pre-wrap; }
        .message.user .message-bubble { border-color:#254664;background:#102438; }
        .thinking { display:flex;align-items:center;gap:11px;color:#697783;font-size:8px;letter-spacing:1.5px;animation:messageIn 220ms var(--ease) both; }
        .thinking-dots { display:flex;gap:4px; }.thinking-dots i { width:4px;height:4px;border-radius:50%;background:#568fb8;animation:pulse 1.1s infinite ease-in-out; }.thinking-dots i:nth-child(2){animation-delay:.12s}.thinking-dots i:nth-child(3){animation-delay:.24s}
        @keyframes pulse{0%,100%{opacity:.25}50%{opacity:1}} @keyframes messageIn{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:none}}

        .composer-area { width:min(940px,calc(100% - 70px));flex:0 0 auto;margin:0 auto;padding:0 0 22px; }
        .composer { background-color:rgba(12,18,24,.9);min-height:142px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;padding:16px 10px 9px;border:1px solid #26333e;border-radius:var(--squircle-radius);corner-shape:squircle;background:rgba(12,18,24,.9);box-shadow:0 15px 45px rgba(0,0,0,.24);transition:border-color 180ms ease,box-shadow 180ms ease; }
        .composer:focus-within { border-color:#354552;box-shadow:0 17px 48px rgba(0,0,0,.28),0 0 24px rgba(54,130,190,.06); }
        .composer-input-row { flex:1;min-height:54px;display:flex;align-items:flex-start; }
        .composer-icon { width:40px;height:38px;border:0;border-radius:8px;background:transparent;color:#e6edf2;font-size:27px;font-weight:300;line-height:1;display:grid;place-items:center;padding:0; }.composer-icon:hover{background:#141d25;color:#fff;}
        .composer-toolbar { min-height:42px;display:flex;align-items:center;justify-content:space-between;gap:12px; }
        .composer-toolbar-left,.composer-toolbar-right { display:flex;align-items:center;gap:7px;min-width:0; }
        .approval-button { height:38px;display:flex;align-items:center;gap:9px;padding:0 9px;border:0;border-radius:9px;background:transparent;color:#9da8b1;font:inherit;font-size:13px;white-space:nowrap;cursor:pointer;transition:background 150ms ease,color 150ms ease; }
        .approval-button:hover:not(:disabled) { background:#141b21;color:#e7edf1; }
        .approval-button.granted { color:#dce9e1; }
        .approval-button:disabled { opacity:.55;cursor:default; }
        .approval-hand { flex:0 0 auto;color:currentColor; }
        .approval-screen { flex:0 0 auto;color:currentColor; }
        .approval-button.granted .approval-hand,
        .approval-button.granted .approval-screen { color:#42e7a0; }
        .composer-input { flex:1;min-width:0; }.composer-input input{width:100%;border:0;outline:0;background:transparent;color:#e5ebef;font-size:20px;line-height:1.35}.composer-input input::placeholder{color:#626c74}
        .composer-toolbar-right .model-status { height:38px; }
        .attachment { max-width:min(100%,430px);display:inline-flex;align-items:center;gap:7px;margin:0 0 5px 3px;padding:4px 7px;border:1px solid #29445a;border-radius:6px;color:#83b9dc;background:#0e1c29;font-size:9px }.attachment-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.attachment button{border:0;background:transparent;color:#71818d}
        .model-status { height:38px;display:flex;align-items:center;gap:7px;padding:0 11px;border:1px solid #28343f;border-radius:var(--squircle-radius);corner-shape:squircle;color:#aeb9c1;background:#0c1319;font-size:9px;white-space:nowrap; }
        .model-status-dot { width:6px;height:6px;border-radius:50%;background:#42e7a0;box-shadow:0 0 8px rgba(66,231,160,.35); }
        .send { width:43px;height:43px;border:0;border-radius:var(--squircle-radius);corner-shape:squircle;background:#1679e7;color:white;font-size:21px;transition:all 150ms var(--ease); }.send:hover:not(:disabled){background:#2387f4;transform:translateY(-2px);box-shadow:0 8px 20px rgba(24,123,234,.2)}.send:disabled{opacity:.32;cursor:default}
        .composer-hints { display:flex;justify-content:center;gap:19px;padding-top:9px;color:#5d6a75;font-size:8px; }

        .ideas-rail { position:absolute;right:0;top:0;bottom:0;width:188px;z-index:3;pointer-events:none; }
        .ideas-copy { position:absolute;right:25px;top:123px;padding-left:19px;border-left:1px solid #596570;color:#76838e;font-size:7px;line-height:3.25;letter-spacing:4px;text-align:left; }
        .ideas-copy::after { content:"";display:block;width:46px;height:2px;margin-top:8px;background:#318fe9; }
        .brand-footer { position:absolute;right:25px;bottom:20px;display:flex;align-items:center;gap:28px;color:#edf2f5;font-size:20px;font-weight:500; }
        .brand-footer::before { content:"";width:48px;height:1px;background:#d6dde2; }

        .page-shell { flex:1;min-height:0;overflow-y:auto;padding:120px 60px 50px;animation:pageIn 260ms var(--ease) both; }.page-heading span{color:#4aaeff;font-size:9px;letter-spacing:2px}.page-heading h1{margin:17px 0 9px;font-size:40px;font-weight:500;letter-spacing:-1.2px}.page-heading p{margin:0;color:#788692;font-size:13px}.page-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:50px}.workspace-card,.empty-state,.settings-list{border:1px solid #26313b;border-radius:12px;background:#0e151b}.workspace-card{min-height:180px;padding:20px}.card-icon,.empty-icon{color:#55adfa;font-size:25px}.card-icon.green{color:#42d9a0}.workspace-card h3{margin:25px 0 8px;font-size:14px;font-weight:500}.workspace-card p{color:#74828d;font-size:10px;line-height:1.6}.workspace-card small{color:#73808a;font-size:9px}.green-text{color:#3bd991!important}.red-text{color:#ff6868!important}.empty-state{max-width:650px;margin-top:50px;padding:48px;text-align:center}.empty-state h2{margin:20px 0 7px;font-size:18px;font-weight:500}.empty-state p{margin:0 0 24px;color:#778691;font-size:11px}.primary-button{padding:10px 15px;border:1px solid #2d9bf3;border-radius:var(--squircle-radius);corner-shape:squircle;color:#fff;background:#1479df;font-size:10px}.settings-list{max-width:760px;margin-top:48px}.setting{min-height:76px;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:18px 22px;border-bottom:1px solid #202a33}.setting:last-child{border-bottom:0}.setting strong{display:block;font-size:12px;font-weight:500}.setting span{display:block;margin-top:5px;color:#71808b;font-size:9px}.setting b{font-size:9px;letter-spacing:1px}.setting select{min-width:150px;padding:8px;border:1px solid #2a353f;border-radius:7px;color:#d2dbe2;background:#0e141a;font-size:10px}
        .filesystem-test-setting { align-items:flex-start; }
        .filesystem-test-content { width:100%; min-width:0; }
        .filesystem-test-input {
          display:block;
          width:100%;
          height:36px;
          margin-top:8px;
          padding:0 10px;
          border:1px solid #2a353f;
          border-radius:7px;
          outline:0;
          color:#dce5eb;
          background:#0c1319;
          font-size:10px;
        }
        .filesystem-test-input:focus { border-color:#3d8fc9; }
        .filesystem-test-actions {
          display:flex;
          flex-wrap:wrap;
          gap:7px;
          margin-top:10px;
        }
        .filesystem-test-actions .customization-button {
          padding:7px 10px;
          font-size:9px;
        }
        .filesystem-test-actions .customization-button:disabled {
          opacity:.45;
          cursor:default;
        }
        .filesystem-test-output {
          max-height:180px;
          overflow:auto;
          margin:12px 0 0;
          padding:10px;
          border:1px solid #26343f;
          border-radius:8px;
          background:#080e14;
          color:#83b9dc;
          font-family:"Geist Mono Variable",ui-monospace,monospace;
          font-size:9px;
          line-height:1.55;
          white-space:pre-wrap;
        }
        .app.theme-light .filesystem-test-input {
          border-color:#d1dce3;
          color:#33424c;
          background:#f7f9fa;
        }
        .app.theme-light .filesystem-test-output {
          border-color:#d4dfe6;
          background:#f5f8fa;
          color:#256a98;
        }

        .modal-backdrop{position:fixed;z-index:100;inset:0;display:grid;place-items:center;background:rgba(2,5,9,.72);backdrop-filter:blur(9px);animation:fadeIn 180ms ease both}.modal{width:min(480px,90vw);padding:25px;border:1px solid #334452;border-radius:12px;background:#10171e;box-shadow:0 25px 70px rgba(0,0,0,.55);animation:modalIn 240ms var(--ease) both}.modal h2{margin:0 0 15px;font-size:17px;font-weight:500}.modal p{color:#8996a0;font-size:10px;line-height:1.7}.modal input{display:block;width:100%;height:40px;margin-top:9px;padding:0 11px;border:1px solid #2b3945;border-radius:7px;outline:0;color:#dce5eb;background:#0c1319;font-size:11px}.modal input:focus{border-color:#3d8fc9}.modal-actions{display:flex;justify-content:flex-end;gap:9px;margin-top:20px}.modal-actions button{padding:9px 14px;border:1px solid #2b3945;border-radius:7px;color:#c8d2da;background:#151c23;font-size:10px}.modal-actions button:last-child{border-color:#287fc3;background:#125c9d;color:#fff}
        @keyframes themeMenuIn{from{opacity:0;transform:translateY(-5px) scale(.98)}to{opacity:1;transform:none}}\n        @keyframes pageIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}} @keyframes fadeIn{from{opacity:0}to{opacity:1}} @keyframes modalIn{from{opacity:0;transform:translateY(7px) scale(.98)}to{opacity:1;transform:none}}

        .automations-page { padding-bottom:60px; }
        .automation-layout {
          display:grid;
          grid-template-columns:minmax(320px, .82fr) minmax(420px, 1.18fr);
          gap:18px;
          max-width:1100px;
          margin:48px auto 0;
        }
        .automation-create-card,
        .automation-list-card {
          min-width:0;
          border:1px solid #26343f;
          border-radius:14px;
          background:rgba(10,17,23,.76);
          padding:24px;
        }
        .automation-card-kicker {
          color:#4aaeff;
          font-size:8px;
          font-weight:700;
          letter-spacing:2px;
        }
        .automation-create-card h2,
        .automation-list-card h2 {
          margin:10px 0 7px;
          color:#e8eef2;
          font-size:18px;
          font-weight:500;
          letter-spacing:-.2px;
        }
        .automation-card-description {
          margin:0 0 22px;
          color:#71808b;
          font-size:10px;
          line-height:1.6;
        }
        .automation-field {
          display:block;
          margin-top:15px;
        }
        .automation-field > span {
          display:block;
          margin-bottom:7px;
          color:#8c9aa5;
          font-size:9px;
          letter-spacing:.3px;
        }
        .automation-field input,
        .automation-field textarea,
        .automation-field select {
          width:100%;
          border:1px solid #2a3945;
          border-radius:9px;
          outline:0;
          color:#dce5eb;
          background:#0b131a;
          padding:10px 11px;
          font-size:10px;
          transition:border-color 160ms ease,box-shadow 160ms ease;
        }
        .automation-field input { height:40px; }
        .automation-field textarea {
          min-height:92px;
          resize:vertical;
          line-height:1.55;
        }
        .automation-field input:focus,
        .automation-field textarea:focus,
        .automation-field select:focus {
          border-color:#3d8fc9;
          box-shadow:0 0 0 3px rgba(61,143,201,.08);
        }
        .automation-schedule-tabs {
          display:grid;
          grid-template-columns:repeat(3,1fr);
          gap:6px;
        }
        .automation-schedule-tabs button {
          height:36px;
          border:1px solid #2a3945;
          border-radius:8px;
          color:#8997a2;
          background:#0b131a;
          font-size:9px;
          transition:all 150ms ease;
        }
        .automation-schedule-tabs button:hover {
          color:#dce7ee;
          border-color:#3b5365;
        }
        .automation-schedule-tabs button.active {
          color:#edf7ff;
          border-color:#328ed0;
          background:#12304b;
          box-shadow:inset 0 0 18px rgba(49,143,208,.10);
        }
        .automation-field.compact { max-width:210px; }
        .automation-date-time {
          display:grid;
          grid-template-columns:1fr 1fr;
          gap:10px;
        }
        .automation-date-time .automation-field { min-width:0; }
        .automation-create-button {
          width:100%;
          height:42px;
          margin-top:20px;
          border:1px solid #3a9ae3;
          border-radius:10px;
          color:#fff;
          background:#1479df;
          font-size:10px;
          font-weight:600;
          transition:all 160ms var(--ease);
        }
        .automation-create-button:hover:not(:disabled) {
          background:#2388ed;
          transform:translateY(-1px);
          box-shadow:0 8px 24px rgba(22,125,220,.20);
        }
        .automation-create-button:disabled { opacity:.55; cursor:default; }
        .automation-feedback {
          margin-top:12px;
          padding:9px 10px;
          border-radius:8px;
          font-size:9px;
          line-height:1.5;
        }
        .automation-feedback.error {
          color:#ff9292;
          border:1px solid rgba(255,104,104,.22);
          background:rgba(120,20,20,.12);
        }
        .automation-feedback.success {
          color:#78dfae;
          border:1px solid rgba(59,217,145,.20);
          background:rgba(20,120,78,.10);
        }
        .automation-local-note {
          display:flex;
          align-items:center;
          gap:7px;
          margin-top:12px;
          color:#65737d;
          font-size:8px;
        }
        .automation-list-header {
          display:flex;
          align-items:flex-start;
          justify-content:space-between;
          gap:14px;
          margin-bottom:18px;
        }
        .automation-count {
          min-width:27px;
          height:27px;
          display:grid;
          place-items:center;
          border:1px solid #2a3b48;
          border-radius:8px;
          color:#8ebfe1;
          background:#0d1821;
          font-size:9px;
        }
        .automation-empty {
          min-height:300px;
          display:grid;
          place-items:center;
          align-content:center;
          padding:35px;
          border:1px dashed #293945;
          border-radius:11px;
          text-align:center;
        }
        .automation-empty h3 {
          margin:14px 0 6px;
          color:#dbe4ea;
          font-size:13px;
          font-weight:500;
        }
        .automation-empty p {
          max-width:300px;
          margin:0;
          color:#6f7e89;
          font-size:9px;
          line-height:1.6;
        }
        .automation-items { display:grid; gap:9px; }
        .automation-item {
          display:flex;
          align-items:center;
          justify-content:space-between;
          gap:16px;
          padding:14px;
          border:1px solid #273640;
          border-radius:11px;
          background:#0c141b;
          transition:border-color 160ms ease,transform 160ms ease;
        }
        .automation-item:hover {
          border-color:#3a5263;
          transform:translateY(-1px);
        }
        .automation-item.disabled { opacity:.62; }
        .automation-item-main {
          min-width:0;
          display:flex;
          align-items:flex-start;
          gap:11px;
        }
        .automation-item-icon {
          width:32px;
          height:32px;
          flex:0 0 32px;
          display:grid;
          place-items:center;
          border:1px solid #2b5068;
          border-radius:9px;
          color:#69baf1;
          background:#102131;
          font-size:15px;
        }
        .automation-item-copy { min-width:0; }
        .automation-item-title-row {
          display:flex;
          align-items:center;
          gap:8px;
          min-width:0;
        }
        .automation-item-title-row h3 {
          min-width:0;
          margin:0;
          overflow:hidden;
          text-overflow:ellipsis;
          white-space:nowrap;
          color:#e2e9ee;
          font-size:11px;
          font-weight:500;
        }
        .automation-status {
          flex:0 0 auto;
          padding:3px 6px;
          border:1px solid #34414b;
          border-radius:999px;
          color:#77858f;
          font-size:7px;
          letter-spacing:1px;
        }
        .automation-status.on {
          border-color:rgba(59,217,145,.28);
          color:#56d79a;
          background:rgba(59,217,145,.06);
        }
        .automation-item-copy > p {
          margin:5px 0 8px;
          color:#788791;
          font-size:9px;
          line-height:1.45;
          display:-webkit-box;
          -webkit-line-clamp:2;
          -webkit-box-orient:vertical;
          overflow:hidden;
        }
        .automation-meta {
          display:flex;
          flex-wrap:wrap;
          gap:9px;
          color:#61717c;
          font-size:8px;
        }
        .automation-item-actions {
          flex:0 0 auto;
          display:flex;
          gap:5px;
        }
        .automation-item-actions button {
          height:30px;
          padding:0 9px;
          border:1px solid #2b3a45;
          border-radius:7px;
          color:#9eabb4;
          background:#111a22;
          font-size:8px;
        }
        .automation-item-actions button:hover {
          color:#edf4f8;
          border-color:#416076;
          background:#16222c;
        }
        .automation-item-actions button.danger:hover {
          color:#ff9a9a;
          border-color:rgba(255,104,104,.30);
        }

        .app.theme-light .automation-create-card,
        .app.theme-light .automation-list-card {
          border-color:#d4dfe6;
          background:rgba(255,255,255,.72);
        }
        .app.theme-light .automation-create-card h2,
        .app.theme-light .automation-list-card h2 {
          color:#182630;
        }
        .app.theme-light .automation-card-description,
        .app.theme-light .automation-item-copy > p {
          color:#71808a;
        }
        .app.theme-light .automation-field > span {
          color:#65747e;
        }
        .app.theme-light .automation-field input,
        .app.theme-light .automation-field textarea,
        .app.theme-light .automation-field select {
          border-color:#d1dce3;
          color:#293943;
          background:#f7f9fa;
        }
        .app.theme-light .automation-schedule-tabs button {
          border-color:#d1dce3;
          color:#687780;
          background:#f7f9fa;
        }
        .app.theme-light .automation-schedule-tabs button.active {
          border-color:#62a8d5;
          color:#173b55;
          background:#e0f0fc;
        }
        .app.theme-light .automation-local-note,
        .app.theme-light .automation-meta {
          color:#788791;
        }
        .app.theme-light .automation-count {
          border-color:#d1dce3;
          color:#3778a2;
          background:#f5f8fa;
        }
        .app.theme-light .automation-empty {
          border-color:#d3dfe6;
        }
        .app.theme-light .automation-empty h3 {
          color:#293a44;
        }
        .app.theme-light .automation-item {
          border-color:#d4dfe6;
          background:#f9fbfc;
        }
        .app.theme-light .automation-item:hover {
          border-color:#aec3d0;
        }
        .app.theme-light .automation-item-icon {
          border-color:#c9dce8;
          color:#2476a9;
          background:#edf6fb;
        }
        .app.theme-light .automation-item-title-row h3 {
          color:#24343e;
        }
        .app.theme-light .automation-status {
          border-color:#d2dde3;
          color:#71808a;
        }
        .app.theme-light .automation-status.on {
          border-color:#a7d8c0;
          color:#27845c;
          background:#effaf4;
        }
        .app.theme-light .automation-item-actions button {
          border-color:#d2dde3;
          color:#596973;
          background:#f3f6f8;
        }
        .app.theme-light .automation-item-actions button:hover {
          color:#263842;
          border-color:#aebfca;
          background:#e9eff3;
        }

        @media (max-width:980px) {
          .automation-layout { grid-template-columns:1fr; }
        }
        @media (max-width:620px) {
          .automation-item { align-items:flex-start; flex-direction:column; }
          .automation-item-actions { width:100%; }
          .automation-item-actions button { flex:1; }
          .automation-date-time { grid-template-columns:1fr; }
        }

        .customization-page { flex:1;min-height:0;overflow-y:auto;padding:112px 60px 55px;animation:pageIn 260ms var(--ease) both; }
        .customization-header { display:flex;align-items:flex-start;gap:18px;max-width:1100px;margin:0 auto; }
        .customization-header > div { min-width:0; }
        .customization-header > div > span,.wallpaper-section-heading > div > span,.appearance-section > div > span { color:#4aaeff;font-size:9px;letter-spacing:2px; }
        .customization-header h1 { margin:14px 0 8px;color:#f2f5f7;font-size:40px;font-weight:500;letter-spacing:-1.3px; }
        .customization-header p { margin:0;color:#788692;font-size:12px; }
        .back-button { width:42px;height:42px;flex:0 0 42px;margin-top:1px;border:1px solid #2b3945;border-radius:10px;color:#cdd8df;background:#0d151c;font-size:21px;transition:all 160ms ease; }
        .back-button:hover { color:#fff;background:#15202a;border-color:#3b5366;transform:translateX(-2px); }
        .wallpaper-section { max-width:1100px;margin:52px auto 0; }
        .wallpaper-section-heading { display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-bottom:18px; }
        .wallpaper-section-heading h2,.appearance-section h2 { margin:10px 0 0;color:#e8eef2;font-size:17px;font-weight:500;letter-spacing:-.2px; }
        .wallpaper-add-button,.customization-button { border:1px solid #2d8bd0;border-radius:var(--squircle-radius);corner-shape:squircle;color:#eef8ff;background:#126fc0;padding:9px 13px;font-size:10px;transition:all 160ms ease; }
        .wallpaper-add-button:hover,.customization-button:hover { background:#1782dc;border-color:#48aaf5;box-shadow:0 7px 22px rgba(22,125,220,.18); }
        .wallpaper-grid { display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px; }
        .wallpaper-card-wrap { position:relative;min-width:0; }
        .wallpaper-card { position:relative;width:100%;padding:0;overflow:hidden;border:1px solid #293743;border-radius:12px;background:#0d151c;color:#dfe8ee;text-align:left;transition:transform 180ms var(--ease),border-color 180ms ease,box-shadow 180ms ease; }
        .wallpaper-card:hover { transform:translateY(-3px);border-color:#3b6078;box-shadow:0 16px 34px rgba(0,0,0,.24); }
        .wallpaper-card.selected,.wallpaper-card-wrap.selected .wallpaper-card { border-color:#3d9ff0;box-shadow:0 0 0 1px rgba(61,159,240,.18),0 16px 34px rgba(0,0,0,.24); }
        .wallpaper-preview { width:100%;aspect-ratio:16/9;background-color:#081018;background-size:cover;background-position:center; }
        .default-preview { position:relative;display:grid;place-items:center;overflow:hidden;background:radial-gradient(circle at 70% 35%,rgba(54,143,220,.42),transparent 38%),radial-gradient(circle at 30% 80%,rgba(17,72,119,.34),transparent 42%),linear-gradient(135deg,#07121d,#02060b 75%); }
        .default-preview-glow { position:absolute;width:55%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,rgba(80,183,255,.24),transparent 68%);filter:blur(12px); }
        .default-preview span { position:relative;color:#dff3ff;font-size:13px;letter-spacing:4px; }
        .wallpaper-card-label { padding:11px 12px 12px; }
        .wallpaper-card-label strong { display:block;color:#dce5ea;font-size:10px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
        .wallpaper-card-label span { display:block;margin-top:4px;color:#697883;font-size:8px; }
        .wallpaper-check { position:absolute;top:9px;right:9px;width:23px;height:23px;display:grid;place-items:center;border-radius:50%;color:#fff;background:#1683df;border:1px solid rgba(255,255,255,.35);font-size:12px;box-shadow:0 5px 16px rgba(0,0,0,.35); }
        .wallpaper-remove { position:absolute;top:8px;left:8px;width:23px;height:23px;border:1px solid rgba(255,255,255,.14);border-radius:50%;color:#d4dde3;background:rgba(5,10,15,.75);backdrop-filter:blur(8px);font-size:14px;opacity:0;transition:opacity 160ms ease; }
        .wallpaper-card-wrap:hover .wallpaper-remove { opacity:1; }
        .add-wallpaper-card { min-height:180px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:20px;border-style:dashed;background:rgba(13,21,28,.58); }
        .add-wallpaper-card:hover { border-color:#3d9ff0; }
        .add-wallpaper-icon { width:42px;height:42px;display:grid;place-items:center;margin-bottom:12px;border:1px solid #345267;border-radius:10px;color:#63b9f5;font-size:22px;background:#101c25; }
        .add-wallpaper-card strong { font-size:10px;font-weight:500; }
        .add-wallpaper-card span { margin-top:6px;color:#6f7e89;font-size:8px;line-height:1.5; }
        .appearance-section { max-width:1100px;margin:42px auto 0;padding:20px 22px;display:flex;align-items:center;justify-content:space-between;gap:30px;border:1px solid #26343f;border-radius:12px;background:rgba(10,17,23,.72); }
        .appearance-section p { margin:7px 0 0;color:#71808b;font-size:9px;line-height:1.6;max-width:600px; }
        .overlay-control { min-width:220px;display:flex;align-items:center;gap:12px;color:#8b9aa5;font-size:9px; }
        .overlay-control input { width:180px;accent-color:#3c9df0; }
        .app.has-wallpaper::before {
          background-image:
            linear-gradient(
              rgba(3,8,13,var(--omnexus-wallpaper-overlay)),
              rgba(3,8,13,var(--omnexus-wallpaper-overlay))
            ),
            var(--omnexus-wallpaper),
            radial-gradient(ellipse 80% 55% at 72% 43%,rgba(26,74,117,.13),transparent 62%),
            radial-gradient(ellipse 55% 45% at 48% 84%,rgba(10,37,65,.18),transparent 70%),
            linear-gradient(180deg,#07101a 0%,#03070c 56%,#02050a 100%);
          background-size:cover,cover,auto,auto,auto;
          background-position:center,center,center,center,center;
          background-repeat:no-repeat;
          transition:background-image 480ms var(--ease),opacity 480ms var(--ease);
        }

        /*
         * Light wallpaper treatment.
         * Keep the exact same wallpaper position/composition, but add a soft
         * white lift so the car becomes the pale cinematic watermark seen in
         * the approved light-theme reference.
         */
        .app.theme-light.has-wallpaper::before {
          background-image:
            linear-gradient(
              rgba(247,251,253,.72),
              rgba(247,251,253,.72)
            ),
            var(--omnexus-wallpaper),
            radial-gradient(ellipse 80% 55% at 72% 43%,rgba(112,176,220,.10),transparent 62%),
            radial-gradient(ellipse 55% 45% at 48% 84%,rgba(215,228,237,.38),transparent 70%),
            linear-gradient(180deg,#f8fbfd 0%,#eef4f8 56%,#e5edf2 100%);
          background-size:cover,cover,auto,auto,auto;
          background-position:center,center,center,center,center;
          background-repeat:no-repeat;
        }
        .app.has-wallpaper .sidebar,.app.has-wallpaper .topbar { background-color:rgba(4,9,14,.56); }

        .app.sidebar-collapsed {
          grid-template-columns:0 minmax(0,1fr);
        }

        .app.sidebar-collapsed .sidebar {
          width:0;
          min-width:0;
          padding:0;
          margin:0;
          border:0;
          overflow:hidden;
          visibility:hidden;
          pointer-events:none;
        }

        .app.sidebar-collapsed .main {
          width:100%;
          min-width:0;
        }

        .app.sidebar-collapsed .topbar {
          padding-left:100px;
        }

        .collapsed-sidebar-toggle {
          position:absolute;
          top:20px;
          left:28px;
          z-index:30;
          width:48px;
          height:48px;
          box-sizing:border-box;
          display:grid;
          place-items:center;
          padding:0;
          border:1px solid #2b3945;
          border-radius:14px;
          corner-shape:squircle;
          color:#cdd8df;
          background:rgba(13,21,28,.94);
          font-size:21px;
          line-height:1;
          cursor:pointer;
          transition:all 160ms ease;
        }

        .collapsed-sidebar-toggle:hover {
          color:#fff;
          background:#15202a;
          border-color:#3b5366;
          transform:translateX(2px);
        }

        .app.theme-light .sidebar {
          background-color:rgba(250,252,253,.96);
          border-right-color:rgba(55,76,94,.16);
          border-radius:0 22px 22px 0;
          corner-shape:squircle;
          background:linear-gradient(180deg,rgba(250,252,253,.96),rgba(240,245,248,.94));
          backdrop-filter:blur(22px);
          -webkit-backdrop-filter:blur(22px);
        }
        .app.theme-light .brand-name {
          color:#18212a;
        }
        .app.theme-light .brand-subtitle {
          color:#667480;
        }
        .app.theme-light .nav button { color:#5d6a75; }
        .app.theme-light .nav button:hover { color:#1d2a34;background:#e8eef3; }
        .app.theme-light .nav button.active {
          color:#15314a;
          background:linear-gradient(90deg,#dceeff,#d5eaff 60%,#dceeff);
          border-color:rgba(61,145,235,.25);
        }
        .app.theme-light .nav button.active .nav-icon { color:#17466b; }
        .app.theme-light .history-panel,
        .app.theme-light .settings-list,
        .app.theme-light .workspace-card,
        .app.theme-light .empty-state {
          border-color:#d7e0e7;
          background:rgba(255,255,255,.72);
          background-color:rgba(255,255,255,.72);
        }
        .app.theme-light .history-heading { color:#384752; }
        .app.theme-light .history-search {
          border-color:#d8e1e7;background:#f5f8fa;color:#64727d;
        }
        .app.theme-light .history-search input { color:#25323c; }
        .app.theme-light .history-search input::placeholder { color:#8b98a2; }
        .app.theme-light .history-item { color:#52616c; }
        .app.theme-light .history-item:hover { background:#eaf0f4;color:#1f2b34; }
        .app.theme-light .history-item.active { background:#dcecff;color:#17364f; }
        .app.theme-light .profile-card:hover { background:#eaf0f4; }
        .app.theme-light .profile-avatar { background:#d9e5ee;color:#294052; }
        .app.theme-light .topbar .global-search,
        .app.theme-light .topbar .model-pill {
          background-color:rgba(255,255,255,.94);
          border-color:#d4dee5;
          background:rgba(255,255,255,.94);
          color:#31404b;
          box-shadow:0 10px 30px rgba(35,55,70,.10);
          backdrop-filter:blur(18px);
          -webkit-backdrop-filter:blur(18px);
        }
        .app.theme-light .global-search input { color:#24323d; }
        .app.theme-light .global-search input::placeholder { color:#84919b; }
        .app.theme-light .global-search svg,
        .app.theme-light .theme-button {
          /* Theme control uses the alternate contrast colour in Light mode. */
          color:#11181e;
        }
        .app.theme-light .theme-button:hover {
          background:rgba(255,255,255,.72);
          color:#00070c;
        }
        .app.theme-light .top-divider { background:rgba(190,202,210,.72); }
        .app.theme-light .green-dot { box-shadow:0 0 12px rgba(32,177,120,.28); }
        .app.theme-light .model-status {
          border-color:#d3dee5;background:#f5f8fa;color:#52616c;
        }
        .app.theme-light .composer {
          background-color:rgba(255,255,255,.94);
          border-color:#d2dde4;background:rgba(255,255,255,.94);
          box-shadow:0 15px 45px rgba(0,0,0,.18);
          backdrop-filter:blur(18px);
          -webkit-backdrop-filter:blur(18px);
        }
        .app.theme-light .composer:focus-within { border-color:#9bb7ca; }
        .app.theme-light .composer-input input { color:#23323d; }
        .app.theme-light .composer-input input::placeholder { color:#87949e; }
        .app.theme-light .composer-icon:hover { background:#eaf0f4;color:#25343e; }
        .app.theme-light .approval-button { color:#727f89; }
        .app.theme-light .approval-button:hover:not(:disabled) { background:#edf2f5;color:#25343e; }
        .app.theme-light .approval-button.granted { color:#2f4b3e; }
        .app.theme-light .message-bubble {
          border-color:#d3dee5;background:#fff;color:#31404a;
        }
        .app.theme-light .message.user .message-bubble {
          border-color:#b9d7ee;background:#e8f4ff;
        }
        .app.theme-light .theme-menu {
          background-color:rgba(250,252,253,.97);
          border-color:#d0dbe2;
          background:rgba(250,252,253,.97);
          box-shadow:0 20px 50px rgba(35,55,70,.20);
        }
        .app.theme-light .theme-menu-title { color:#7a8892; }
        .app.theme-light .theme-menu button { color:#43525d; }
        .app.theme-light .theme-menu button:hover { background:#e8eef3;color:#1e2b34; }
        .app.theme-light .theme-menu button.active { background:#dcecff;color:#173b57; }
        .app.theme-light .theme-menu-note { border-top-color:#dbe3e8;color:#788791; }
        .app.theme-light .collapsed-sidebar-toggle,
        .app.theme-light .sidebar-collapse,
        .app.theme-light .back-button {
          border-color:#d0dbe2;background:rgba(255,255,255,.88);color:#41515c;
        }
        .app.theme-light .collapsed-sidebar-toggle:hover,
        .app.theme-light .sidebar-collapse:hover,
        .app.theme-light .back-button:hover {
          background:#e9eff3;border-color:#aebfca;color:#172731;
        }
        .app.theme-light .wallpaper-card,
        .app.theme-light .appearance-section {
          border-color:#d4dfe6;background:rgba(255,255,255,.70);
          background-color:rgba(255,255,255,.70);
        }
        .app.theme-light .wallpaper-card { color:#263640; }
        .app.theme-light .wallpaper-card-label strong { color:#2b3a44; }
        .app.theme-light .wallpaper-card-label span { color:#75838d; }
        .app.theme-light .add-wallpaper-card { background:rgba(246,249,251,.82); }
        .app.theme-light .setting { border-bottom-color:#e0e7ec; }
        .app.theme-light .setting select {
          border-color:#d1dce3;color:#33424c;background:#f7f9fa;
        }
        .app.theme-light .mode-cards button {
          color:#eef3f7;
        }
        .app.theme-light .mode-icon {
          background:rgba(255,255,255,.94);
          border-color:#d2dee6;
          color:#2b78ad;
          box-shadow:0 10px 26px rgba(0,0,0,.14);
        }
        .app.theme-light .mode-icon.green {
          background:rgba(255,255,255,.94);
          border-color:#d0e4db;
          color:#238461;
        }
        .app.theme-light .mode-icon.yellow {
          background:rgba(255,255,255,.94);
          border-color:#e4dac0;
          color:#94752b;
        }
        .app.theme-light .modal-backdrop { background:rgba(227,235,241,.72); }
        .app.theme-light .modal {
          border-color:#ccd8df;background:#fbfcfd;box-shadow:0 25px 70px rgba(35,55,70,.25);
        }
        .app.theme-light .modal p { color:#65737d; }
        .app.theme-light .modal-actions button { border-color:#d0dbe2;color:#46555f;background:#edf2f5; }
        .app.theme-light .modal-actions button:last-child { color:#fff;background:#1679e7;border-color:#287fc3; }

        @media (max-width:1200px){.app:not(.sidebar-collapsed){grid-template-columns:270px minmax(0,1fr)}.ideas-rail{display:none}.mode-cards{gap:20px}.welcome{padding-left:30px;padding-right:30px}}
        @media (max-width:850px){.app:not(.sidebar-collapsed) .sidebar{width:230px}.app:not(.sidebar-collapsed){grid-template-columns:230px minmax(0,1fr)}.topbar{padding-left:20px}.global-search{width:300px}.mode-cards{grid-template-columns:repeat(2,1fr);margin-top:35px}.welcome{overflow:auto;padding-bottom:40px}.model-status{display:none}}
        @media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;}}

        /*
         * LIGHT THEME — REFERENCE-ONLY OVERRIDES
         * ---------------------------------------------------------------
         * Dark theme is intentionally untouched. Every rule in this block
         * is scoped to .app.theme-light so the existing dark appearance,
         * wallpaper treatment and interactions remain exactly as-is.
         */
        .app.theme-light {
          color:#111820;
          background:
            radial-gradient(ellipse 78% 62% at 72% 40%, rgba(190,210,224,.18), transparent 64%),
            radial-gradient(ellipse 62% 50% at 46% 86%, rgba(220,231,238,.34), transparent 72%),
            linear-gradient(180deg,#f7fafc 0%,#eef3f6 58%,#e6edf1 100%);
        }

        /* Keep the reference's soft, pale cinematic BMW wallpaper. */
        .app.theme-light.has-wallpaper::before {
          background-image:
            linear-gradient(
              rgba(248,251,253,.60),
              rgba(248,251,253,.60)
            ),
            var(--omnexus-wallpaper),
            radial-gradient(ellipse 80% 55% at 72% 43%,rgba(173,199,216,.10),transparent 62%),
            radial-gradient(ellipse 55% 45% at 48% 84%,rgba(219,230,237,.34),transparent 70%),
            linear-gradient(180deg,#f7fafc 0%,#edf3f6 56%,#e5edf1 100%);
          background-size:cover,cover,auto,auto,auto;
          background-position:center,center,center,center,center;
          background-repeat:no-repeat;
          opacity:1;
        }

        /* The light reference uses a white, not blue, horizon. */
        .app.theme-light::after {
          border-top-color:rgba(255,255,255,.98);
          box-shadow:
            0 -2px 12px rgba(255,255,255,.92),
            0 -8px 34px rgba(255,255,255,.46);
          background:
            radial-gradient(
              ellipse at 45% 100%,
              rgba(255,255,255,.32),
              rgba(247,250,252,.12) 58%,
              transparent 73%
            );
        }

        /* Light chrome: white glass surfaces, dark readable content. */
        .app.theme-light .sidebar {
          background:linear-gradient(180deg,rgba(252,253,254,.95),rgba(244,248,250,.93));
          border-right-color:rgba(63,82,96,.14);
          color:#27343e;
          box-shadow:0 12px 36px rgba(46,66,80,.06);
        }

        .app.theme-light.has-wallpaper .sidebar,
        .app.theme-light.has-wallpaper .topbar {
          background-color:rgba(255,255,255,.28);
        }

        .app.theme-light .brand-name,
        .app.theme-light .nav button,
        .app.theme-light .history-heading,
        .app.theme-light .profile-copy strong {
          color:#18232c;
        }

        .app.theme-light .brand-subtitle,
        .app.theme-light .profile-copy span {
          color:#71808a;
        }

        .app.theme-light .nav button {
          color:#566671;
        }

        .app.theme-light .nav button:hover {
          color:#182731;
          background:rgba(224,233,239,.72);
        }

        .app.theme-light .nav button.active {
          color:#16354e;
          background:linear-gradient(90deg,#dceeff,#d3e9fb 60%,#dceeff);
          border-color:rgba(61,145,235,.25);
          box-shadow:inset 2px 0 #3c9dff,0 8px 20px rgba(47,91,122,.08);
        }

        .app.theme-light .nav button.active .nav-icon {
          color:#17466b;
        }

        .app.theme-light .sidebar-collapse {
          border-color:#d2dde4;
          background:rgba(255,255,255,.78);
          color:#40515d;
        }

        .app.theme-light .sidebar-collapse:hover {
          background:#edf3f6;
          border-color:#b8c8d2;
          color:#172630;
        }

        .app.theme-light .history-panel {
          border-color:#d4dfe6;
          background:rgba(255,255,255,.66);
          box-shadow:0 8px 24px rgba(49,72,88,.04);
        }

        .app.theme-light .history-search {
          border-color:#d7e1e7;
          background:rgba(248,250,252,.82);
          color:#6a7983;
        }

        .app.theme-light .history-search input {
          color:#26343e;
        }

        .app.theme-light .history-search input::placeholder {
          color:#8a98a2;
        }

        .app.theme-light .history-item {
          color:#566671;
        }

        .app.theme-light .history-item:hover {
          background:#e9f0f4;
          color:#1c2a34;
        }

        .app.theme-light .history-item.active {
          background:#dcecff;
          color:#17364f;
        }

        .app.theme-light .profile-card:hover {
          background:rgba(226,235,240,.72);
        }

        .app.theme-light .profile-avatar {
          background:#dce8ef;
          color:#294252;
        }

        /* Top controls in the reference are bright glass. */
        .app.theme-light .global-search,
        .app.theme-light .model-pill {
          background:rgba(255,255,255,.88);
          border-color:#d5dfe6;
          color:#354650;
          box-shadow:0 10px 30px rgba(40,62,77,.09);
          backdrop-filter:blur(18px);
          -webkit-backdrop-filter:blur(18px);
        }

        .app.theme-light .global-search input {
          color:#24323c;
        }

        .app.theme-light .global-search input::placeholder {
          color:#87949e;
        }

        .app.theme-light .global-search svg,
        .app.theme-light .theme-button {
          color:#11181e;
        }

        .app.theme-light .theme-button:hover {
          background:rgba(255,255,255,.68);
          color:#00070c;
        }

        .app.theme-light .top-divider {
          background:rgba(157,173,183,.72);
        }

        .app.theme-light .model-pill {
          color:#33434e;
        }

        /* The central Home content is dark in the light reference. */
        .app.theme-light .eyebrow {
          color:#82909a;
        }

        .app.theme-light .welcome h1 {
          color:#10171d;
        }

        .app.theme-light .welcome h1 em {
          color:#1879e6;
        }

        .app.theme-light .welcome > p {
          color:#6f7e88;
        }

        .app.theme-light .mode-cards button {
          color:#1b2831;
        }

        .app.theme-light .mode-cards strong {
          color:#16232c;
        }

        .app.theme-light .mode-cards span {
          color:#6d7c86;
        }

        .app.theme-light .mode-icon {
          background:rgba(255,255,255,.90);
          border-color:#d5e0e6;
          color:#1679e7;
          box-shadow:0 9px 24px rgba(45,68,83,.10);
        }

        .app.theme-light .mode-icon.green {
          background:rgba(255,255,255,.90);
          border-color:#d1e4db;
          color:#238461;
        }

        /* Right-side reference rail. */
        .app.theme-light .ideas-copy {
          color:#7c8a94;
          border-left-color:#8e9ca5;
        }

        .app.theme-light .ideas-copy::after {
          background:#258be9;
        }

        .app.theme-light .brand-footer {
          color:#18232c;
        }

        .app.theme-light .brand-footer::before {
          background:#7f8d96;
        }

        /* Bright reference composer. */
        .app.theme-light .composer {
          background:rgba(255,255,255,.90);
          border-color:#d3dee5;
          color:#26343e;
          box-shadow:0 15px 45px rgba(39,61,76,.13);
          backdrop-filter:blur(18px);
          -webkit-backdrop-filter:blur(18px);
        }

        .app.theme-light .composer:focus-within {
          border-color:#a9bfcd;
          box-shadow:0 17px 48px rgba(39,61,76,.15),0 0 24px rgba(54,130,190,.05);
        }

        .app.theme-light .composer-icon {
          color:#63737e;
        }

        .app.theme-light .composer-icon:hover {
          background:#edf2f5;
          color:#25343e;
        }

        .app.theme-light .composer-input input {
          color:#23323d;
        }

        .app.theme-light .composer-input input::placeholder {
          color:#87949e;
        }

        .app.theme-light .model-status {
          border-color:#d4dfe6;
          background:#f7f9fa;
          color:#52616c;
        }

        .app.theme-light .send {
          background:#4a9ff1;
          color:#fff;
        }

        .app.theme-light .send:hover:not(:disabled) {
          background:#3d94e8;
        }

        .app.theme-light .composer-hints {
          color:#65737d;
        }

        /* Keep all other light-theme pages coherent without affecting Dark. */
        .app.theme-light .page-heading h1,
        .app.theme-light .customization-header h1 {
          color:#18242d;
        }

        .app.theme-light .page-heading p,
        .app.theme-light .customization-header p {
          color:#72808a;
        }

        .app.theme-light .workspace-card,
        .app.theme-light .empty-state,
        .app.theme-light .settings-list,
        .app.theme-light .wallpaper-card,
        .app.theme-light .appearance-section {
          border-color:#d4dfe6;
          background:rgba(255,255,255,.72);
          color:#273640;
        }

        /* LIGHT THEME — WELCOME HEADLINE */
        .app.theme-light .welcome h1 {
          color:#05080b;
        }

        .app.theme-light .welcome h1 em {
          color:#1879e6;
        }

        /* LIGHT THEME — FINAL WALLPAPER OVERRIDE: NO WHITE FOG */
        .app.theme-light.has-wallpaper::before {
          background-image:var(--omnexus-wallpaper);
          background-size:cover;
          background-position:center;
          background-repeat:no-repeat;
          opacity:1;
        }


        /*
         * WALLPAPER CANVAS — FINAL
         * ---------------------------------------------------------------
         * When a wallpaper is selected, it is the canvas itself.
         * No dark veil, no white veil, no cinematic gradient and no
         * decorative dark horizon layer. UI surfaces float above it.
         */
        .app.has-wallpaper {
          background:transparent;
        }

        .app.has-wallpaper::before {
          background-image:
            linear-gradient(
              rgba(3,8,13,var(--omnexus-wallpaper-overlay)),
              rgba(3,8,13,var(--omnexus-wallpaper-overlay))
            ),
            var(--omnexus-wallpaper);
          background-size:cover, cover;
          background-position:center, center;
          background-repeat:no-repeat;
          opacity:1;
        }

        .app.has-wallpaper::after {
          display:none;
        }

        .app.has-wallpaper .topbar {
          background:transparent;
        }

        /* Keep the sidebar as a floating UI object, not a canvas overlay. */
        .app.has-wallpaper .sidebar {
          background:linear-gradient(
            180deg,
            rgba(8,14,21,.91),
            rgba(4,9,14,.84)
          );
        }

        /* Light theme: same raw wallpaper canvas; only the UI objects change. */
        .app.theme-light.has-wallpaper {
          background:transparent;
        }

        .app.theme-light.has-wallpaper::before {
          background-image:
            linear-gradient(
              rgba(247,251,253,var(--omnexus-wallpaper-overlay)),
              rgba(247,251,253,var(--omnexus-wallpaper-overlay))
            ),
            var(--omnexus-wallpaper);
          background-size:cover, cover;
          background-position:center, center;
          background-repeat:no-repeat;
          opacity:1;
        }

        .app.theme-light.has-wallpaper::after {
          display:none;
        }

        .app.theme-light.has-wallpaper .topbar {
          background:transparent;
        }

        .app.theme-light.has-wallpaper .sidebar {
          background:linear-gradient(
            180deg,
            rgba(252,253,254,.95),
            rgba(244,248,250,.93)
          );
        }


        .omnexus-secret-field {
          position: relative;
          width: 100%;
          display: block;
        }

        .omnexus-secret-input-wrap {
          position: relative;
          width: 100%;
        }

        .omnexus-secret-input-wrap > input {
          width: 100%;
          padding-right: 48px !important;
        }

        .omnexus-eye-toggle {
          position: absolute;
          top: 50%;
          right: 9px;
          width: 34px;
          height: 34px;
          transform: translateY(-50%);
          display: grid;
          place-items: center;
          padding: 0;
          border: 1px solid transparent;
          border-radius: 10px;
          background: transparent;
          color: #71808c;
          opacity: .72;
          transition:
            color 180ms ease,
            opacity 180ms ease,
            background-color 180ms ease,
            border-color 180ms ease,
            box-shadow 180ms ease,
            transform 180ms ease;
        }

        .omnexus-eye-toggle:hover {
          color: #a9d9ff;
          opacity: 1;
          background: rgba(73,168,255,.08);
          border-color: rgba(109,191,255,.18);
          box-shadow: 0 0 18px rgba(73,168,255,.10);
        }

        .omnexus-eye-toggle:active {
          transform: translateY(-50%) scale(.92);
        }

        .omnexus-eye-toggle.is-visible {
          color: #72c3ff;
          opacity: 1;
          background: rgba(73,168,255,.10);
          border-color: rgba(109,191,255,.22);
          box-shadow: 0 0 20px rgba(73,168,255,.12);
        }

        .omnexus-eye-toggle svg {
          width: 18px;
          height: 18px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.65;
          stroke-linecap: round;
          stroke-linejoin: round;
          transition: transform 180ms ease;
        }

        .omnexus-eye-toggle:hover svg {
          transform: scale(1.06);
        }

        .app.theme-light .omnexus-eye-toggle {
          color: #65727d;
        }

        .app.theme-light .omnexus-eye-toggle:hover,
        .app.theme-light .omnexus-eye-toggle.is-visible {
          color: #1779bb;
          background: rgba(39,143,210,.08);
          border-color: rgba(39,143,210,.18);
          box-shadow: 0 0 18px rgba(39,143,210,.10);
        }

      .password-requirements {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 7px;
        font-size: 11px;
        opacity: .72;
      }
      .password-requirements span {
        padding: 3px 7px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,.10);
        transition: all .18s ease;
      }
      .password-requirements span.met {
        opacity: 1;
        border-color: rgba(92, 214, 150, .45);
      }
      `}
</style>

      <div
        className={`app ${
          effectiveTheme === "light" ? "theme-light" : ""
        } ${selectedWallpaper ? "has-wallpaper" : ""} ${
          sidebarCollapsed ? "sidebar-collapsed" : ""
        }`}
        style={
          selectedWallpaper
            ? ({
                "--omnexus-wallpaper":
                  `url("${encodeURI(selectedWallpaper)}")`,
                "--omnexus-wallpaper-overlay":
                  wallpaperOverlay,
              } as React.CSSProperties)
            : undefined
        }
      >
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <svg width="34" height="34" viewBox="0 0 34 34" fill="none"><path d="M17 2v9M17 23v9M2 17h9M23 17h9M6.4 6.4l6.4 6.4M21.2 21.2l6.4 6.4M27.6 6.4l-6.4 6.4M12.8 21.2l-6.4 6.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="m17 8 2.1 6.9L26 17l-6.9 2.1L17 26l-2.1-6.9L8 17l6.9-2.1L17 8Z" stroke="#6dbfff" strokeWidth="1.3"/></svg>
            </div>
            <div><div className="brand-name">OMNEXUS</div><div className="brand-subtitle">THINK&nbsp;&nbsp;&nbsp; BUILD&nbsp;&nbsp;&nbsp; AUTOMATE</div></div>
            <button
              className="sidebar-collapse"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              onClick={() => setSidebarCollapsed(true)}
            >
              «
            </button>
          </div>

          <nav className="nav">
            <button className={activeView === "chat" ? "active" : ""} onClick={handleNewChat}><span className="nav-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M4 10.5 12 4l8 6.5v9H15v-5h-6v5H4v-9Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg></span>Home</button>
            <button onClick={() => setActiveView("automations")}><span className="nav-icon">✦</span>Agents</button>
            <button onClick={() => setActiveView("workspace")}><span className="nav-icon">▦</span>Models</button>
            <button onClick={() => setActiveView("knowledge")}><span className="nav-icon">□</span>Projects</button>
            <button onClick={() => setActiveView("knowledge")}><span className="nav-icon">⬡</span>Tools</button>
            <button onClick={() => setActiveView("automations")}><span className="nav-icon">☁</span>Deployments</button>
            <button onClick={() => setActiveView("knowledge")}><span className="nav-icon">◎</span>Datasets</button>
            <button className={activeView === "settings" ? "active" : ""} onClick={() => setActiveView("settings")}><span className="nav-icon">⚙</span>Settings</button>
          </nav>

          <div className="history-panel">
            <div className="history-heading"><span>CHART HISTORY</span><button aria-label="History options">···</button></div>
            <div className="history-search"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search history..." /></div>
            <div className="history-list">
              {filteredConversations.length > 0 ? filteredConversations.slice(0, 8).map((item) => (
                <button className={`history-item ${item.id === session.id ? "active" : ""}`} key={item.id} onClick={() => handleConversationSelect(item)}>
                  <span aria-hidden="true">▥</span><span className="history-title">{item.title}</span><time>{new Date(item.time).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"})}</time>
                </button>
              )) : <div className="history-empty">No conversations yet</div>}
            </div>
          </div>

          <div className="sidebar-spacer" />
          <div className="profile-card"><div className="profile-avatar">S</div><div className="profile-copy"><strong>Siva</strong><span>Personal Workspace</span></div><button className="profile-more" aria-label="Profile options">···</button></div>
        </aside>

        <main className="main">
          {sidebarCollapsed && (
            <button
              className="collapsed-sidebar-toggle"
              title="Expand sidebar"
              aria-label="Expand sidebar"
              onClick={() => setSidebarCollapsed(false)}
            >
              »
            </button>
          )}

          <header className="topbar">
            <div className="global-search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6.7" stroke="currentColor" strokeWidth="1.7"/><path d="m16 16 5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg><input ref={globalSearchInputRef} placeholder="Search tools, models, projects..." /><span className="search-shortcut">⌘ K</span></div>
            <div className="top-actions">
              <div className="theme-button-wrap">
                <button
                  className={`theme-button ${
                    themeDialStartRef.current ? "is-dialing" : ""
                  }`}
                  aria-label="Themes and wallpaper visibility"
                  title="Click for Themes · Rotate for wallpaper visibility · Double-click for Wallpapers"
                  style={{
                    "--theme-dial-angle": `${themeDialAngle}deg`,
                  } as React.CSSProperties}
                  onClick={handleThemeButtonClick}
                  onDoubleClick={handleWallpaperQuickPickerDoubleClick}
                  onPointerDown={handleThemeDialPointerDown}
                  onPointerMove={handleThemeDialPointerMove}
                  onPointerUp={handleThemeDialPointerUp}
                  onPointerCancel={handleThemeDialPointerUp}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                    <circle cx="12" cy="12" r="4.2" stroke="currentColor" strokeWidth="1.5"/>
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
                  </svg>
                </button>

                {themeMenuOpen && (
                  <div className="theme-menu">
                    <div className="theme-menu-title">THEME</div>
                    <button
                      className={theme === "dark" ? "active" : ""}
                      onClick={() => handleThemeSelect("dark")}
                    >
                      ☾ <span>Dark</span>
                    </button>
                    <button
                      className={theme === "system" ? "active" : ""}
                      onClick={() => handleThemeSelect("system")}
                    >
                      ◐ <span>System</span>
                    </button>
                    <button
                      className={theme === "light" ? "active" : ""}
                      onClick={() => handleThemeSelect("light")}
                    >
                      ☼ <span>Light</span>
                    </button>
                    <div className="theme-menu-note">
                      Rotate the sun to adjust wallpaper visibility.
                    </div>
                  </div>
                )}

                {wallpaperQuickPickerOpen && (
                  <div className="wallpaper-quick-picker">
                    <div className="wallpaper-quick-picker-title">
                      <span>WALLPAPER</span>
                      <small>Choose a background</small>
                    </div>
                    <div className="wallpaper-quick-row">
                      <button
                        className={`wallpaper-quick-item ${
                          selectedWallpaper === null ? "active" : ""
                        }`}
                        onClick={() => {
                          setSelectedWallpaper(null);
                          setWallpaperQuickPickerOpen(false);
                        }}
                        aria-label="Use default Omnexus wallpaper"
                        title="Omnexus Default"
                      >
                        <div className="wallpaper-quick-preview default-preview">
                          <div className="default-preview-glow" />
                        </div>
                        <span>Default</span>
                      </button>

                      {wallpapers.map((wallpaper) => (
                        <button
                          key={wallpaper}
                          className={`wallpaper-quick-item ${
                            selectedWallpaper === wallpaper ? "active" : ""
                          }`}
                          onClick={() => {
                            setSelectedWallpaper(wallpaper);
                            setWallpaperQuickPickerOpen(false);
                          }}
                          aria-label={`Use ${wallpaper} as wallpaper`}
                          title={wallpaper.split(/[\\/]/).pop() || "Wallpaper"}
                        >
                          <div
                            className="wallpaper-quick-preview"
                            style={{
                              backgroundImage: `url(${encodeURI(wallpaper)})`,
                            }}
                          />
                          <span>
                            {wallpaper.split(/[\\/]/).pop() || "Wallpaper"}
                          </span>
                        </button>
                      ))}

                      <button
                        className="wallpaper-quick-add"
                        onClick={async () => {
                          await handleAddWallpaper();
                          setWallpaperQuickPickerOpen(false);
                        }}
                        aria-label="Add wallpaper"
                        title="Add wallpaper"
                      >
                        <strong>+</strong>
                        <span>Add</span>
                      </button>
                    </div>
                  </div>
                )}

              </div>
              <div className="top-divider"/><div className="model-pill"><span className="model-pill-left"><span className="green-dot"/>Local Mode</span><span className="model-chevron">⌄</span></div></div>
          </header>

          {activeView === "chat" ? (
            <div className="chat-view">
              {messages.length === 0 ? <section className="welcome">
                <div className="eyebrow">WELCOME TO OMNEXUS</div>
                <h1>Build What’s <em>Next.</em></h1>
                <p>Select a tool from the sidebar to get started, or just do what you want.</p>
                <div className="mode-cards">
                  <button onClick={() => handleRun("Help me solve a difficult programming problem.")}><div className="mode-icon">ϟ</div><strong>Run an Agent</strong><span>Automate complex tasks<br/>in seconds.</span></button>
                  <button onClick={() => setActiveView("workspace")}><div className="mode-icon">▦</div><strong>Explore Models</strong><span>Use the right model<br/>for your workflow.</span></button>
                  <button onClick={() => setActiveView("knowledge")}><div className="mode-icon green">◎</div><strong>Manage Data</strong><span>Connect, prepare,<br/>and deploy datasets.</span></button>
                </div>
              </section> : null}

              <section className="conversation">
                {messages.map((message) => <div key={message.timestamp} className={`message ${message.role}`}><div className="message-label">{message.role === "user" ? "YOU" : "OMNEXUS"}</div><div className="message-bubble">{message.content}</div></div>)}
                {isRunning && <div className="thinking"><span>OMNEXUS</span><div className="thinking-dots"><i/><i/><i/></div></div>}
              </section>

              <div className="composer-area">
                <div className="composer">
                  <div className="composer-input-row">
                    <div className="composer-input">
                      {attachedFile && (
                        <div className="attachment">
                          <span>□</span>
                          <span className="attachment-name">{attachedFile.name}</span>
                          <button onClick={() => setAttachedFile(null)}>×</button>
                        </div>
                      )}
                      <input
                        ref={composerInputRef}
                        value={command}
                        disabled={isRunning}
                        onChange={(event) => setCommand(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            handleRun();
                          }
                        }}
                        placeholder="Do anything"
                      />
                    </div>
                  </div>

                  <div className="composer-toolbar">
                    <div className="composer-toolbar-left">
                      <button
                        className="composer-icon"
                        title="Attach file"
                        aria-label="Attach file"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        +
                      </button>

                      <button
                        type="button"
                        className={`approval-button ${
                          computerPermissionGranted ? "granted" : ""
                        }`}
                        onClick={
                          computerPermissionGranted
                            ? revokeComputerPermission
                            : requestComputerPermission
                        }
                        disabled={computerPermissionBusy}
                        title={
                          computerPermissionGranted
                            ? "Computer access is enabled for this Omnexus session. Click to revoke."
                            : "Ask for approval to let Omnexus control this Mac."
                        }
                        aria-label={
                          computerPermissionGranted
                            ? "Computer Access enabled"
                            : "Ask for approval for computer access"
                        }
                      >
                        <svg
                          className="approval-hand"
                          width="22"
                          height="22"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M8.2 11.1V6.7a1.35 1.35 0 0 1 2.7 0v3.6V5.6a1.35 1.35 0 0 1 2.7 0v4.7V6.5a1.35 1.35 0 0 1 2.7 0v4.2V8.1a1.3 1.3 0 0 1 2.6 0v5.1c0 4.3-2.4 6.8-6.5 6.8h-1.1c-2.1 0-3.6-.8-4.8-2.3l-1.8-2.3a1.35 1.35 0 0 1 2.1-1.7l1.4 1.7V11.1Z"
                            stroke="currentColor"
                            strokeWidth="1.35"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                        <span>
                          {computerPermissionGranted
                            ? "Computer Access"
                            : "Ask for approval"}
                        </span>
                      </button>

                      <button
                        type="button"
                        className={`approval-button ${
                          screenPermissionGranted ? "granted" : ""
                        }`}
                        onClick={
                          screenPermissionGranted
                            ? revokeScreenPermission
                            : requestScreenPermission
                        }
                        disabled={screenPermissionBusy}
                        title={
                          screenPermissionGranted
                            ? "Screen access is enabled for this Omnexus session. Click to revoke."
                            : "Ask for approval to let Omnexus see your screen."
                        }
                        aria-label={
                          screenPermissionGranted
                            ? "Screen Access enabled"
                            : "Ask for approval for screen access"
                        }
                      >
                        <svg
                          className="approval-screen"
                          width="22"
                          height="22"
                          viewBox="0 0 24 24"
                          fill="none"
                          aria-hidden="true"
                        >
                          <rect
                            x="3"
                            y="4"
                            width="18"
                            height="13"
                            rx="2"
                            stroke="currentColor"
                            strokeWidth="1.6"
                          />
                          <path
                            d="M8 21h8M12 17v4"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                          />
                        </svg>
                        <span>
                          {screenPermissionGranted
                            ? "Screen Access"
                            : "Ask for Screen Access"}
                        </span>
                      </button>
                    </div>

                    <div className="composer-toolbar-right">
                      <div
                        className="model-status"
                        aria-label="Active AI model: Gemma 3 4B, local"
                      >
                        <span className="model-status-dot" />
                        Gemma 3 4B · Local
                      </div>

                      <button
                        className="send"
                        disabled={isRunning || !command.trim()}
                        onClick={() => handleRun()}
                        aria-label="Send"
                      >
                        ↑
                      </button>
                    </div>
                  </div>
                </div>

                <div className="composer-hints">
                  <span>↵ Send</span>
                  <span>⇧ + ↵ New line</span>
                  <span>⌘ K Search</span>
                  <span>/ Commands</span>
                </div>
              </div>
            </div>
          ) : renderWorkspace()}

          {activeView === "chat" && <div className="ideas-rail" aria-hidden="true"><div className="ideas-copy">IDEAS<br/>AUTOMATION<br/>INTELLIGENCE<br/>REAL IMPACT</div><div className="brand-footer">Omnexus</div></div>}
        </main>

        <input ref={fileInputRef} type="file" hidden onChange={handleFileSelect}/>
        {passwordSetupOpen && (
          <div className="modal-backdrop">
            <div className="modal">
              <h2>Set Unlock Password</h2>
              <p>
                Omnexus will use this password to unlock the application
                after a session timeout. Your conversations are not affected.
              </p>
              <PasswordField
                
                value={setupPassword}
                onChange={(event) => setSetupPassword(event.target.value)}
                placeholder="Create password"
                showRequirements

                autoFocus
              />
              <PasswordField
                
                value={setupPasswordConfirm}
                onChange={(event) => setSetupPasswordConfirm(event.target.value)}
                placeholder="Confirm password"
                showRequirements

              />
              {setupError && <p className="red-text">{setupError}</p>}
              <div className="modal-actions">
                <button onClick={handleSetUnlockPassword}>
                  Set Password
                </button>
              </div>
            </div>
          </div>
        )}

        {recoverySetupOpen && (
          <div className="modal-backdrop" style={{ zIndex: 190 }}>
            <div className="modal">
              <h2>Set Security Questions</h2>
              <p>
                Create exactly two questions and answers. These can be used
                to recover access if you forget your unlock password.
              </p>

              <input
                type="text"
                value={recoverySetupQuestion1}
                onChange={(event) => setRecoverySetupQuestion1(event.target.value)}
                placeholder="Question 1 — write your own question"
                autoFocus
              />
              <PasswordField
                
                value={recoverySetupAnswer1}
                onChange={(event) => setRecoverySetupAnswer1(event.target.value)}
                placeholder="Answer 1"
              />
              <PasswordField
                
                value={recoverySetupConfirm1}
                onChange={(event) => setRecoverySetupConfirm1(event.target.value)}
                placeholder="Confirm answer 1"
              />

              <input
                type="text"
                value={recoverySetupQuestion2}
                onChange={(event) => setRecoverySetupQuestion2(event.target.value)}
                placeholder="Question 2 — write your own question"
              />
              <PasswordField
                
                value={recoverySetupAnswer2}
                onChange={(event) => setRecoverySetupAnswer2(event.target.value)}
                placeholder="Answer 2"
              />
              <PasswordField
                
                value={recoverySetupConfirm2}
                onChange={(event) => setRecoverySetupConfirm2(event.target.value)}
                placeholder="Confirm answer 2"
              />

              {recoverySetupError && (
                <p className="red-text">{recoverySetupError}</p>
              )}

              <div className="modal-actions">
                <button onClick={handleSetRecoveryQuestions}>
                  Save Security Questions
                </button>
              </div>
            </div>
          </div>
        )}

        {sessionLocked && (
          <div className="modal-backdrop" style={{ zIndex: 200 }}>
            <div className="modal">
              <h2>Omnexus Locked</h2>
              <p>
                Your Omnexus session timed out after inactivity.
                Your current chat and chat retention are unchanged.
              </p>
              <PasswordField
                
                value={unlockPassword}
                onChange={(event) => {
                  setUnlockPassword(event.target.value);
                  setUnlockError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleUnlock();
                  }
                }}
                placeholder="Unlock password"

                autoFocus
              />
              {unlockError && <p className="red-text">{unlockError}</p>}
              <div className="modal-actions">
                <button onClick={handleForgotPassword}>
                  Forgot Password?
                </button>
                <button onClick={handleUnlock}>
                  Unlock Omnexus
                </button>
              </div>
            </div>
          </div>
        )}

        {recoveryOpen && (
          <div className="modal-backdrop" style={{ zIndex: 220 }}>
            <div className="modal">
              <h2>Recover Omnexus</h2>
              <p>
                Answer both security questions correctly, then create a new
                unlock password.
              </p>

              {recoveryQuestions.map((question, index) => (
                <div key={question} style={{ marginTop: index === 0 ? 8 : 14 }}>
                  <p style={{ marginBottom: 4 }}>
                    <strong>{index + 1}. {question}</strong>
                  </p>
                  <PasswordField
                    
                    value={recoveryAnswers[index] ?? ""}
                    onChange={(event) => {
                      const next = [...recoveryAnswers];
                      next[index] = event.target.value;
                      setRecoveryAnswers(next);
                      setRecoveryError(null);
                    }}
                    placeholder={`Answer ${index + 1}`}
                  />
                </div>
              ))}

              <PasswordField
                
                value={recoveryNewPassword}
                onChange={(event) => {
                  setRecoveryNewPassword(event.target.value);
                  setRecoveryError(null);
                }}
                placeholder="New password"
                showRequirements

              />
              <PasswordField
                
                value={recoveryNewPasswordConfirm}
                onChange={(event) => {
                  setRecoveryNewPasswordConfirm(event.target.value);
                  setRecoveryError(null);
                }}
                placeholder="Confirm new password"
                showRequirements

              />

              {recoveryError && <p className="red-text">{recoveryError}</p>}

              <div className="modal-actions">
                <button onClick={() => setRecoveryOpen(false)}>
                  Cancel
                </button>
                <button onClick={handleRecoveryPasswordReset}>
                  Reset Password
                </button>
              </div>
            </div>
          </div>
        )}

        {changePasswordOpen && (
          <div className="modal-backdrop" style={{ zIndex: 210 }}>
            <div className="modal">
              <h2>Change Unlock Password</h2>
              <p>
                Enter your current password, then choose a new password.
              </p>
              <PasswordField
                
                value={changePasswordCurrent}
                onChange={(event) => {
                  setChangePasswordCurrent(event.target.value);
                  setChangePasswordError(null);
                  setChangePasswordSuccess(false);
                }}
                placeholder="Current password"

                autoFocus
              />
              <PasswordField
                
                value={changePasswordNew}
                onChange={(event) => {
                  setChangePasswordNew(event.target.value);
                  setChangePasswordError(null);
                  setChangePasswordSuccess(false);
                }}
                placeholder="New password"
                showRequirements

              />
              <PasswordField
                
                value={changePasswordConfirm}
                onChange={(event) => {
                  setChangePasswordConfirm(event.target.value);
                  setChangePasswordError(null);
                  setChangePasswordSuccess(false);
                }}
                placeholder="Confirm new password"
                showRequirements

              />
              {changePasswordError && (
                <p className="red-text">{changePasswordError}</p>
              )}
              {changePasswordSuccess && (
                <p className="green-text">Password changed successfully.</p>
              )}
              <div className="modal-actions">
                <button onClick={() => setChangePasswordOpen(false)}>
                  Close
                </button>
                <button onClick={handleChangePassword}>
                  Change Password
                </button>
              </div>
            </div>
          </div>
        )}

        {changeQuestionsOpen && (
          <div className="modal-backdrop" style={{ zIndex: 210 }}>
            <div className="modal">
              <h2>Change Security Questions</h2>
              <p>
                Verify your current password, then define two new questions
                and answers.
              </p>

              <PasswordField
                
                value={changeQuestionsCurrentPassword}
                onChange={(event) => {
                  setChangeQuestionsCurrentPassword(event.target.value);
                  setChangeQuestionsError(null);
                }}
                placeholder="Current password"

                autoFocus
              />

              <input
                type="text"
                value={changeQuestions[0] ?? ""}
                onChange={(event) => {
                  const next = [...changeQuestions];
                  next[0] = event.target.value;
                  setChangeQuestions(next);
                  setChangeQuestionsError(null);
                }}
                placeholder="Question 1"
              />
              <PasswordField
                
                value={changeAnswers[0] ?? ""}
                onChange={(event) => {
                  const next = [...changeAnswers];
                  next[0] = event.target.value;
                  setChangeAnswers(next);
                  setChangeQuestionsError(null);
                }}
                placeholder="Answer 1"
              />
              <PasswordField
                
                value={changeAnswerConfirms[0] ?? ""}
                onChange={(event) => {
                  const next = [...changeAnswerConfirms];
                  next[0] = event.target.value;
                  setChangeAnswerConfirms(next);
                  setChangeQuestionsError(null);
                }}
                placeholder="Confirm answer 1"
              />

              <input
                type="text"
                value={changeQuestions[1] ?? ""}
                onChange={(event) => {
                  const next = [...changeQuestions];
                  next[1] = event.target.value;
                  setChangeQuestions(next);
                  setChangeQuestionsError(null);
                }}
                placeholder="Question 2"
              />
              <PasswordField
                
                value={changeAnswers[1] ?? ""}
                onChange={(event) => {
                  const next = [...changeAnswers];
                  next[1] = event.target.value;
                  setChangeAnswers(next);
                  setChangeQuestionsError(null);
                }}
                placeholder="Answer 2"
              />
              <PasswordField
                
                value={changeAnswerConfirms[1] ?? ""}
                onChange={(event) => {
                  const next = [...changeAnswerConfirms];
                  next[1] = event.target.value;
                  setChangeAnswerConfirms(next);
                  setChangeQuestionsError(null);
                }}
                placeholder="Confirm answer 2"
              />

              {changeQuestionsError && (
                <p className="red-text">{changeQuestionsError}</p>
              )}

              <div className="modal-actions">
                <button onClick={() => setChangeQuestionsOpen(false)}>
                  Cancel
                </button>
                <button onClick={handleChangeQuestions}>
                  Save Questions
                </button>
              </div>
            </div>
          </div>
        )}

        {redemptionRequest && (
          <div className="modal-backdrop">
            <div className="modal">
              <h2>Conversation Retention</h2>
              <p>
                The temporary retention period for{" "}
                <strong>{redemptionRequest.conversation.title}</strong>{" "}
                has expired.
              </p>
              <p>
                Your conversation has <strong>not</strong> been deleted.
                Choose what Omnexus should do with it.
              </p>
              <div className="modal-actions">
                <button
                  onClick={() => {
                    const id =
                      redemptionRequest.conversation.id;
                    setRedemptionRequest(null);
                    removeConversation(id);
                  }}
                >
                  Delete
                </button>
                <button
                  onClick={() =>
                    keepConversationForAnotherPeriod(
                      redemptionRequest.conversation
                    )
                  }
                >
                  Keep another 5 min
                </button>
                <button
                  onClick={() =>
                    saveConversationPermanently(
                      redemptionRequest.conversation
                    )
                  }
                >
                  Save permanently
                </button>
              </div>
            </div>
          </div>
        )}
        {permissionRequest && <div className="modal-backdrop"><div className="modal"><h2>Cloud AI Permission</h2><p>Omnexus wants to use Cloud AI for this request.</p><p><strong>Data detected:</strong> {permissionRequest.detectedItems.length > 0 ? permissionRequest.detectedItems.join(", ") : "No sensitive data detected"}</p><p><strong>Sensitivity:</strong> {permissionRequest.sensitivity}</p>{permissionRequest.containsPII && <p>Personal information was detected.</p>}<p>{permissionRequest.message}</p><div className="modal-actions"><button onClick={handleDeny}>Deny</button><button onClick={handleAllowOnce}>Allow Once</button></div></div></div>}
        {blockedMessage && <div className="modal-backdrop"><div className="modal"><h2>Cloud AI Blocked</h2><p>{blockedMessage}</p><div className="modal-actions"><button onClick={() => setBlockedMessage(null)}>Got it</button></div></div></div>}
      </div>
    </>
  );
}

export default App;

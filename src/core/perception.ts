import { execFile } from "child_process";

export type UIElementState = {
  role: string;
  title: string;
  description: string;
  value: string;
  position: { x: number; y: number } | null;
  size: { width: number; height: number } | null;
  enabled: boolean | null;
};

export type ScreenState = {
  platform: "macOS";
  application: string;
  window: string;
  elements: UIElementState[];
  capturedImage: false;
};

function runAppleScript(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "osascript",
      ["-e", script],
      { timeout: 8000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              stderr?.trim() ||
                "Omnexus could not access the macOS UI accessibility tree."
            )
          );
          return;
        }
        resolve(stdout.trim());
      }
    );
  });
}

/**
 * Local UI perception for macOS.
 *
 * This intentionally does NOT capture a screenshot.
 * It asks macOS Accessibility/System Events for the currently
 * frontmost application's UI hierarchy and converts it into a
 * compact structured screen state.
 */
export async function perceiveCurrentScreen(): Promise<ScreenState> {
  const script = `
set outputItems to {}
tell application "System Events"
  set frontProcess to first application process whose frontmost is true
  set appName to name of frontProcess
  set windowName to ""
  try
    set windowName to name of front window of frontProcess
  end try

  set uiElements to {}
  try
    set uiElements to entire contents of front window of frontProcess
  end try

  repeat with uiElement in uiElements
    try
      set elementRole to ""
      set elementTitle to ""
      set elementDescription to ""
      set elementValue to ""
      set elementEnabled to ""

      try
        set elementRole to role of uiElement as text
      end try
      try
        set elementTitle to title of uiElement as text
      end try
      try
        set elementDescription to description of uiElement as text
      end try
      try
        set elementValue to value of uiElement as text
      end try
      try
        set elementEnabled to enabled of uiElement as text
      end try

      set end of outputItems to (elementRole & tab & elementTitle & tab & elementDescription & tab & elementValue & tab & elementEnabled)
    end try
  end repeat
end tell

set AppleScript's text item delimiters to linefeed
return appName & linefeed & windowName & linefeed & (outputItems as text)
`;

  const raw = await runAppleScript(script);
  const lines = raw.split(/\r?\n/);

  const application = (lines.shift() ?? "").trim();
  const window = (lines.shift() ?? "").trim();

  const elements: UIElementState[] = lines
    .filter(Boolean)
    .slice(0, 300)
    .map((line) => {
      const parts = line.split("\t");
      const enabledText = (parts[4] ?? "").toLowerCase();

      return {
        role: (parts[0] ?? "").trim(),
        title: (parts[1] ?? "").trim(),
        description: (parts[2] ?? "").trim(),
        value: (parts[3] ?? "").trim(),
        enabled:
          enabledText === "true"
            ? true
            : enabledText === "false"
              ? false
              : null,
        position: null,
        size: null,
      };
    })
    .filter(
      (element) =>
        element.role ||
        element.title ||
        element.description ||
        element.value
    );

  return {
    platform: "macOS",
    application,
    window,
    elements,
    capturedImage: false,
  };
}

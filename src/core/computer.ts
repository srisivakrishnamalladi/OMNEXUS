import { execFile } from "child_process";

export type UIInteraction =
  | {
      action: "click";
      target: string;
    }
  | {
      action: "type";
      text: string;
    }
  | {
      action: "press_key";
      key: string;
    };

function runAppleScript(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "osascript",
      ["-e", script],
      { timeout: 10000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              stderr?.trim() ||
                "Omnexus could not interact with the macOS UI."
            )
          );
          return;
        }

        resolve(stdout.trim());
      }
    );
  });
}

function quoteAppleScript(value: string): string {
  return JSON.stringify(value);
}

function keyCodeFor(key: string): number | null {
  const codes: Record<string, number> = {
    return: 36,
    enter: 36,
    escape: 53,
    esc: 53,
    tab: 48,
    space: 49,
    delete: 51,
    backspace: 51,
    left: 123,
    right: 124,
    down: 125,
    up: 126,
  };

  return codes[key.trim().toLowerCase()] ?? null;
}

/**
 * Click a UI element by its accessibility title/description.
 *
 * The target is intentionally textual rather than a raw screen coordinate.
 * This keeps the first executor layer grounded in the local Accessibility tree.
 */
export async function clickUIElement(target: string): Promise<void> {
  const safeTarget = quoteAppleScript(target.trim());

  const script = `

on lowerText(valueText)
  set oldDelimiters to AppleScript's text item delimiters
  set AppleScript's text item delimiters to ""
  set resultText to valueText as text
  set AppleScript's text item delimiters to oldDelimiters
  return resultText's lowercase
end lowerText

tell application "System Events"
  set frontProcess to first application process whose frontmost is true
  set frontWindow to front window of frontProcess

  set targetElement to missing value

  -- Search the complete local Accessibility hierarchy. Different macOS
  -- applications expose controls through different attributes, so try
  -- name, description, title, and value rather than relying on one field.
  set allElements to {}
  try
    set allElements to entire contents of frontWindow
  end try

  repeat with candidate in allElements
    if targetElement is missing value then
      try
        if (name of candidate as text) is ${safeTarget} then
          set targetElement to candidate
        end if
      end try
    end if

    if targetElement is missing value then
      try
        if (description of candidate as text) is ${safeTarget} then
          set targetElement to candidate
        end if
      end try
    end if

    if targetElement is missing value then
      try
        if (title of candidate as text) is ${safeTarget} then
          set targetElement to candidate
        end if
      end try
    end if

    if targetElement is missing value then
      try
        if (value of candidate as text) is ${safeTarget} then
          set targetElement to candidate
        end if
      end try
    end if

    if targetElement is missing value then
      try
        if (my lowerText(name of candidate as text)) is (my lowerText(${safeTarget})) then
          set targetElement to candidate
        end if
      end try
    end if

    if targetElement is missing value then
      try
        if (my lowerText(description of candidate as text)) is (my lowerText(${safeTarget})) then
          set targetElement to candidate
        end if
      end try
    end if
  end repeat

  if targetElement is missing value then
    error "UI element not found in the local Accessibility tree: " & ${safeTarget}
  end if

  -- Text/search fields need focus, not AXPress. This is especially
  -- important for browser controls such as YouTube's search box.
  set targetRole to ""
  try
    set targetRole to role of targetElement as text
  end try

  if targetRole is "AXTextField" or targetRole is "AXSearchField" or targetRole is "AXComboBox" then
    try
      set focused of targetElement to true
    on error
      try
        click targetElement
      on error
        error "UI field was found but could not be focused: " & ${safeTarget}
      end try
    end try
  else
    -- Prefer the Accessibility press action for buttons/links.
    try
      perform action "AXPress" of targetElement
    on error
      try
        click targetElement
      on error
        error "UI element was found but could not be activated: " & ${safeTarget}
      end try
    end try
  end if
end tell
`;

  await runAppleScript(script);
}

export async function waitForUI(milliseconds = 1200): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function typeText(text: string): Promise<void> {
  const safeText = quoteAppleScript(text);

  const script = `
tell application "System Events"
  keystroke ${safeText}
end tell
`;

  await runAppleScript(script);
}

export async function pressKey(key: string): Promise<void> {
  const code = keyCodeFor(key);

  if (code === null) {
    throw new Error(
      `Unsupported key "${key}". Supported keys: Enter, Escape, Tab, Space, Delete, Arrow keys.`
    );
  }

  const script = `
tell application "System Events"
  key code ${code}
end tell
`;

  await runAppleScript(script);
}

export async function executeUIInteraction(
  interaction: UIInteraction
): Promise<Record<string, unknown>> {
  if (interaction.action === "click") {
    if (!interaction.target.trim()) {
      throw new Error("Click target is required.");
    }

    await clickUIElement(interaction.target);

    return {
      success: true,
      action: "click",
      target: interaction.target,
      imageCaptured: false,
    };
  }

  if (interaction.action === "type") {
    if (!interaction.text) {
      throw new Error("Text to type is required.");
    }

    await typeText(interaction.text);

    return {
      success: true,
      action: "type",
      textLength: interaction.text.length,
      imageCaptured: false,
    };
  }

  await pressKey(interaction.key);

  return {
    success: true,
    action: "press_key",
    key: interaction.key,
    imageCaptured: false,
  };
}

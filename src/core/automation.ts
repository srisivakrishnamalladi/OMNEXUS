import fs from "fs";
import path from "path";
import { app } from "electron";

export type AutomationSchedule =
  | {
      type: "once";
      runAt: string;
    }
  | {
      type: "interval";
      intervalMinutes: number;
      startAt?: string;
    }
  | {
      type: "daily";
      time: string; // HH:mm
    };

export type Automation = {
  id: string;
  name: string;
  prompt: string;
  schedule: AutomationSchedule;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
  nextRunAt?: string;
};

type AutomationStore = {
  automations: Automation[];
};

type AutomationExecutor = (
  automation: Automation
) => Promise<{ success: boolean; message?: string }>;

const TICK_MS = 30_000;

let timer: NodeJS.Timeout | null = null;
let executor: AutomationExecutor | null = null;

function storePath(): string {
  return path.join(app.getPath("userData"), "automations.json");
}

function loadStore(): AutomationStore {
  try {
    const raw = fs.readFileSync(storePath(), "utf8");
    const parsed = JSON.parse(raw) as AutomationStore;

    if (!parsed || !Array.isArray(parsed.automations)) {
      return { automations: [] };
    }

    return parsed;
  } catch {
    return { automations: [] };
  }
}

function saveStore(store: AutomationStore): void {
  fs.mkdirSync(path.dirname(storePath()), { recursive: true });
  fs.writeFileSync(storePath(), JSON.stringify(store, null, 2), "utf8");
}

function parseTime(time: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);

  if (!match) {
    throw new Error("Daily automation time must use HH:mm.");
  }

  return {
    hour: Number(match[1]),
    minute: Number(match[2]),
  };
}

function calculateNextRun(
  schedule: AutomationSchedule,
  from = new Date()
): string | undefined {
  if (schedule.type === "once") {
    const date = new Date(schedule.runAt);

    if (Number.isNaN(date.getTime()) || date.getTime() <= from.getTime()) {
      return undefined;
    }

    return date.toISOString();
  }

  if (schedule.type === "interval") {
    if (
      !Number.isFinite(schedule.intervalMinutes) ||
      schedule.intervalMinutes < 1
    ) {
      throw new Error("Interval must be at least 1 minute.");
    }

    const start = schedule.startAt
      ? new Date(schedule.startAt)
      : new Date(from.getTime() + schedule.intervalMinutes * 60_000);

    if (Number.isNaN(start.getTime())) {
      throw new Error("Invalid automation start time.");
    }

    if (start.getTime() > from.getTime()) {
      return start.toISOString();
    }

    const intervalMs = schedule.intervalMinutes * 60_000;
    const elapsed = from.getTime() - start.getTime();
    const next = start.getTime() + (Math.floor(elapsed / intervalMs) + 1) * intervalMs;

    return new Date(next).toISOString();
  }

  const { hour, minute } = parseTime(schedule.time);
  const next = new Date(from);
  next.setHours(hour, minute, 0, 0);

  if (next.getTime() <= from.getTime()) {
    next.setDate(next.getDate() + 1);
  }

  return next.toISOString();
}

async function tick(): Promise<void> {
  if (!executor) return;

  const store = loadStore();
  const now = new Date();

  for (const automation of store.automations) {
    if (!automation.enabled || !automation.nextRunAt) continue;

    const due = new Date(automation.nextRunAt);

    if (Number.isNaN(due.getTime()) || due.getTime() > now.getTime()) {
      continue;
    }

    try {
      const result = await executor(automation);

      automation.lastRunAt = now.toISOString();

      if (automation.schedule.type === "once") {
        automation.enabled = false;
        automation.nextRunAt = undefined;
      } else {
        automation.nextRunAt = calculateNextRun(automation.schedule, now);
      }

      if (!result.success) {
        console.error(
          `[Omnexus Automation] "${automation.name}" did not complete:`,
          result.message ?? "Unknown error"
        );
      }
    } catch (error) {
      automation.lastRunAt = now.toISOString();

      if (automation.schedule.type === "once") {
        automation.enabled = false;
        automation.nextRunAt = undefined;
      } else {
        automation.nextRunAt = calculateNextRun(automation.schedule, now);
      }

      console.error(
        `[Omnexus Automation] "${automation.name}" failed:`,
        error
      );
    }
  }

  saveStore(store);
}

export function initializeAutomationEngine(
  automationExecutor: AutomationExecutor
): void {
  executor = automationExecutor;

  if (timer) {
    clearInterval(timer);
  }

  // Recover persisted automations after app restart.
  const store = loadStore();

  for (const automation of store.automations) {
    if (!automation.enabled) continue;

    if (!automation.nextRunAt) {
      automation.nextRunAt = calculateNextRun(automation.schedule);
    }
  }

  saveStore(store);

  timer = setInterval(() => {
    void tick();
  }, TICK_MS);

  void tick();
}

export function listAutomations(): Automation[] {
  return loadStore().automations;
}

export function createAutomation(input: {
  name: string;
  prompt: string;
  schedule: AutomationSchedule;
}): Automation {
  if (!input.name.trim()) {
    throw new Error("Automation name is required.");
  }

  if (!input.prompt.trim()) {
    throw new Error("Automation prompt is required.");
  }

  // Validate and calculate the first run before persisting.
  const now = new Date();
  const nextRunAt = calculateNextRun(input.schedule, now);

  if (!nextRunAt) {
    throw new Error("The automation schedule does not have a future run time.");
  }

  const timestamp = now.toISOString();

  const automation: Automation = {
    id: `automation_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: input.name.trim(),
    prompt: input.prompt.trim(),
    schedule: input.schedule,
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
    nextRunAt,
  };

  const store = loadStore();
  store.automations.push(automation);
  saveStore(store);

  return automation;
}

export function setAutomationEnabled(
  id: string,
  enabled: boolean
): Automation {
  const store = loadStore();
  const automation = store.automations.find((item) => item.id === id);

  if (!automation) {
    throw new Error("Automation not found.");
  }

  automation.enabled = enabled;
  automation.updatedAt = new Date().toISOString();

  if (enabled) {
    automation.nextRunAt = calculateNextRun(automation.schedule);
  } else {
    automation.nextRunAt = undefined;
  }

  saveStore(store);
  return automation;
}

export function deleteAutomation(id: string): void {
  const store = loadStore();
  const next = store.automations.filter((item) => item.id !== id);

  if (next.length === store.automations.length) {
    throw new Error("Automation not found.");
  }

  store.automations = next;
  saveStore(store);
}

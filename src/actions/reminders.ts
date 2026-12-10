import { localizeDefaultText } from "../i18n/messages";
import { uiLanguage } from "../i18n/language";
import type { App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import type { SmartNotificationAction } from "../data/notification-toast";
import { loadDecisions } from "../data/decisions";
import { loadDueTodoReminders } from "../data/diary";
import { formatDate } from "../utils/date";
import { loadProjects } from "../data/projects";
import { dueProjectReviews } from "../data/project-review";
import { legacyDailyTodoFenceEnabled } from "../data/daily-todo-fence";
import { BackgroundTasks } from "../utils/background-tasks";
import type { WriteOutcome } from "../utils/write-lifecycle";

export interface ReminderState {
  lastFlashnoteAt: number;
  lastFlashnoteReminderAt: number;
  lastReviewDate: string;
  lastReviewMinute: string;
  todoReminderSent: Record<string, number>;
  todoReminderChannelSent: Record<string, Partial<Record<"system" | "email", number>>>;
  todoReminderEmailAttemptedAt: Record<string, number>;
  reportPhraseIndex: Partial<Record<ReportKind, number>>;
}

export const DEFAULT_REMINDER_STATE: ReminderState = {
  lastFlashnoteAt: 0,
  lastFlashnoteReminderAt: 0,
  lastReviewDate: "",
  lastReviewMinute: "",
  todoReminderSent: {},
  todoReminderChannelSent: {},
  todoReminderEmailAttemptedAt: {},
  reportPhraseIndex: {}
};

export type ReportKind = "flashnote" | "review" | "todo";

/** Runtime boundary used by the reminder scheduler; it does not own plugin UI. */
export interface ReminderHost {
  app: App;
  settings: SmartHomepageSettings;
  reminderState: ReminderState;
  registerInterval(id: number): number;
  saveReminderState(): Promise<void>;
  notify(title: string, body: string, action?: SmartNotificationAction): Promise<void>;
  sendTodoReminderEmail(todoText: string, reminderAt: string, description?: string): Promise<void>;
  reportMailReminderFailure(error: unknown): void;
}

function minuteKey(date: Date): string {
  return `${date.getHours()}:${date.getMinutes()}`;
}

function isAtOrAfterTime(now: Date, hhmm: string): boolean {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return false;
  const target = Number(match[1]) * 60 + Number(match[2]);
  const current = now.getHours() * 60 + now.getMinutes();
  return current >= target;
}

const loops = new WeakMap<ReminderHost, { tasks: BackgroundTasks; interval?: number }>();
function reminderLoop(plugin: ReminderHost) {
  let loop = loops.get(plugin);
  if (!loop) { loop = { tasks: new BackgroundTasks() }; loops.set(plugin, loop); }
  return loop;
}
export function registerReminderLoop(plugin: ReminderHost): void {
  const loop = reminderLoop(plugin);
  if (!loop.tasks.active || loop.interval !== undefined) return;
  const check = () => { void runReminderCheck(plugin).catch(error => console.error("[Smart WorkSpace] reminder check failed", error)); };
  loop.interval = plugin.registerInterval(window.setInterval(check, 60_000));
  check();
}

/** Stop future ticks; an issued delivery still records its acknowledgement. */
export function stopReminderLoop(plugin: ReminderHost): Promise<WriteOutcome[]> {
  const loop = reminderLoop(plugin);
  loop.tasks.stop();
  if (loop.interval !== undefined) window.clearInterval(loop.interval);
  loop.interval = undefined;
  return loop.tasks.drain();
}

export function runReminderCheck(plugin: ReminderHost, now = new Date()): Promise<void> {
  return reminderLoop(plugin).tasks.run(plugin.app.vault.adapter, "reminder-check", async active => {
    await maybeFlashnoteReminder(plugin, now, active);
    if (!active()) return;
    await maybeReviewReminder(plugin, now, active);
    if (!active()) return;
    await maybeTodoReminder(plugin, now, active);
  });
}

async function maybeFlashnoteReminder(plugin: ReminderHost, now: Date, active: () => boolean): Promise<void> {
  const settings = plugin.settings;
  if (!settings.flashnoteReminderEnabled) return;

  const interval = Math.max(1, settings.flashnoteReminderMinutes) * 60_000;
  if (now.getTime() - plugin.reminderState.lastFlashnoteReminderAt < interval) return;

  plugin.reminderState.lastFlashnoteReminderAt = now.getTime();
  const body = composeReport(plugin, "flashnote", settings.flashnoteReminderText);
  await plugin.saveReminderState();
  if (!active()) return;
  await plugin.notify("", body, "flashnote");
}

async function maybeReviewReminder(plugin: ReminderHost, now: Date, active: () => boolean): Promise<void> {
  const settings = plugin.settings;
  if (!settings.reviewReminderEnabled) return;
  if (!isAtOrAfterTime(now, settings.reviewReminderTime)) return;

  const today = formatDate(now);
  const minute = minuteKey(now);
  if (settings.reviewReminderOncePerDay && plugin.reminderState.lastReviewDate === today) return;
  if (plugin.reminderState.lastReviewMinute === `${today} ${minute}`) return;

  const [decisions, projects] = await Promise.all([
    loadDecisions(plugin.app, settings),
    loadProjects(plugin.app, settings)
  ]);
  const dueDecisions = decisions.filter((decision) => decision.due);
  if (!active()) return;
  const dueProjects = dueProjectReviews(projects, today);
  if (dueDecisions.length === 0 && dueProjects.length === 0) return;

  plugin.reminderState.lastReviewDate = today;
  plugin.reminderState.lastReviewMinute = `${today} ${minute}`;
  const detail = [`项目 ${dueProjects.length}`, `决议 ${dueDecisions.length}`].join(" · ");
  const body = composeReport(plugin, "review", `${settings.reviewReminderText}（${detail}）`);
  await plugin.saveReminderState();
  if (!active()) return;
  await plugin.notify("Smart WorkSpace 提醒", body, "review");
}

async function maybeTodoReminder(plugin: ReminderHost, now: Date, active: () => boolean): Promise<void> {
  const settings = plugin.settings;
  if (!settings.todoReminderEnabled || legacyDailyTodoFenceEnabled(plugin.app.vault.adapter)) return;

  const due = await loadDueTodoReminders(plugin.app, settings, now);
  // A pending scan may have started before cutover. Preserve all old delivery evidence.
  if (!active() || legacyDailyTodoFenceEnabled(plugin.app.vault.adapter)) return;
  const sent = plugin.reminderState.todoReminderSent;
  const channelSent = plugin.reminderState.todoReminderChannelSent;
  const emailAttemptedAt = plugin.reminderState.todoReminderEmailAttemptedAt;
  const cutoff = now.getTime() - 14 * 86400000;
  Object.entries(sent).forEach(([key, timestamp]) => {
    if (timestamp < cutoff) delete sent[key];
  });
  Object.entries(channelSent).forEach(([key, channels]) => {
    const latest = Math.max(channels.system ?? 0, channels.email ?? 0);
    if (latest < cutoff) delete channelSent[key];
  });
  Object.entries(emailAttemptedAt).forEach(([key, timestamp]) => {
    if (timestamp < cutoff) delete emailAttemptedAt[key];
  });

  const desiredChannels: Array<"system" | "email"> = settings.todoReminderChannel === "both"
    ? ["system", "email"]
    : [settings.todoReminderChannel];
  const fresh = due.filter((item) => {
    // Old releases only had one sent marker. Never resurrect an already-fired
    // historical reminder after upgrading to per-channel delivery tracking.
    if (sent[item.key] && !channelSent[item.key]) return false;
    const state = channelSent[item.key] ?? {};
    return desiredChannels.some((channel) => !state[channel]);
  });
  if (fresh.length === 0) return;

  try {
    for (const item of fresh.slice(0, 5)) {
      if (!active() || legacyDailyTodoFenceEnabled(plugin.app.vault.adapter)) break;
      const body = composeReport(plugin, "todo", `${item.text}（${item.reminderAt}）`);
      const state = channelSent[item.key] ?? {};
      try {
        if (desiredChannels.includes("system") && !state.system) {
          await plugin.notify("Smart WorkSpace 提醒", body, "homepage");
          state.system = now.getTime();
        }
        if (active() && !legacyDailyTodoFenceEnabled(plugin.app.vault.adapter) && desiredChannels.includes("email") && !state.email) {
          const lastAttempt = emailAttemptedAt[item.key] ?? 0;
          if (now.getTime() - lastAttempt >= 5 * 60_000) {
            emailAttemptedAt[item.key] = now.getTime();
            try {
              await plugin.sendTodoReminderEmail(item.text, item.reminderAt, item.description);
              state.email = now.getTime();
            } catch (error) {
              plugin.reportMailReminderFailure(error);
            }
          }
        }
      } finally {
        // Preserve an already-delivered channel even when a later channel fails.
        if (state.system || state.email) channelSent[item.key] = state;
        if (desiredChannels.every((channel) => Boolean(state[channel]))) sent[item.key] = now.getTime();
      }
    }
  } finally {
    // A stopped tick still persists its last legal external delivery.
    await plugin.saveReminderState();
  }
}

export function composeReport(plugin: ReminderHost, kind: ReportKind, detail: string): string {
  const address = (plugin.settings.reportAddress || "你好").trim();
  const cleanAddress = kind === "flashnote" ? localizeDefaultText("flashnote.reminderGreeting", address) : address;
  const phrases = getPhraseBank(plugin, kind);
  const index = plugin.reminderState.reportPhraseIndex[kind] ?? 0;
  const source = phrases[index % phrases.length];
  const phrase = kind === "flashnote" ? localizeDefaultText("flashnote.reminderPhrase", source) : source;
  plugin.reminderState.reportPhraseIndex[kind] = index + 1;
  const cleanDetail = kind === "flashnote" ? localizeDefaultText("flashnote.reminderDefault", detail.trim()) : detail.trim();
  const separator = kind === "flashnote" && uiLanguage() === "en" ? ", " : "，";
  const message = cleanAddress + separator + phrase;
  return cleanDetail ? `${message}\n${cleanDetail}` : message;
}

function getPhraseBank(plugin: ReminderHost, kind: ReportKind): string[] {
  const source = kind === "flashnote"
    ? plugin.settings.flashnoteReportPhrases
    : kind === "review"
      ? plugin.settings.reviewReportPhrases
      : plugin.settings.todoReportPhrases;
  const phrases = source.map((item) => item.trim()).filter(Boolean);
  return phrases.length > 0 ? phrases : ["请过目。"];
}

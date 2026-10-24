import type { App } from "obsidian";
import type { SmartHomepageSettings } from "../settings";
import type { SmartNotificationAction } from "../data/notification-toast";
import { loadDecisions } from "../data/decisions";
import { loadDueTodoReminders } from "../data/diary";
import { formatDate } from "../utils/date";
import { loadProjects } from "../data/projects";
import { dueProjectReviews } from "../data/project-review";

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

export function registerReminderLoop(plugin: ReminderHost): void {
  plugin.registerInterval(window.setInterval(() => {
    void runReminderCheck(plugin);
  }, 60_000));

  void runReminderCheck(plugin);
}

async function runReminderCheck(plugin: ReminderHost): Promise<void> {
  const now = new Date();
  await maybeFlashnoteReminder(plugin, now);
  await maybeReviewReminder(plugin, now);
  await maybeTodoReminder(plugin, now);
}

async function maybeFlashnoteReminder(plugin: ReminderHost, now: Date): Promise<void> {
  const settings = plugin.settings;
  if (!settings.flashnoteReminderEnabled) return;

  const interval = Math.max(1, settings.flashnoteReminderMinutes) * 60_000;
  if (now.getTime() - plugin.reminderState.lastFlashnoteReminderAt < interval) return;

  plugin.reminderState.lastFlashnoteReminderAt = now.getTime();
  const body = composeReport(plugin, "flashnote", settings.flashnoteReminderText);
  await plugin.saveReminderState();
  await plugin.notify("", body, "flashnote");
}

async function maybeReviewReminder(plugin: ReminderHost, now: Date): Promise<void> {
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
  const dueProjects = dueProjectReviews(projects, today);
  if (dueDecisions.length === 0 && dueProjects.length === 0) return;

  plugin.reminderState.lastReviewDate = today;
  plugin.reminderState.lastReviewMinute = `${today} ${minute}`;
  const detail = [`项目 ${dueProjects.length}`, `决议 ${dueDecisions.length}`].join(" · ");
  const body = composeReport(plugin, "review", `${settings.reviewReminderText}（${detail}）`);
  await plugin.saveReminderState();
  await plugin.notify("有奏报来呈奏", body, "review");
}

async function maybeTodoReminder(plugin: ReminderHost, now: Date): Promise<void> {
  const settings = plugin.settings;
  if (!settings.todoReminderEnabled) return;

  const due = await loadDueTodoReminders(plugin.app, settings, now);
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

  for (const item of fresh.slice(0, 5)) {
    const body = composeReport(plugin, "todo", `${item.text}（${item.reminderAt}）`);
    const state = channelSent[item.key] ?? {};
    if (desiredChannels.includes("system") && !state.system) {
      await plugin.notify("有奏报来呈奏", body, "homepage");
      state.system = now.getTime();
    }
    if (desiredChannels.includes("email") && !state.email) {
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
    if (state.system || state.email) channelSent[item.key] = state;
    if (desiredChannels.every((channel) => Boolean(state[channel]))) sent[item.key] = now.getTime();
  }

  await plugin.saveReminderState();
}

export function composeReport(plugin: ReminderHost, kind: ReportKind, detail: string): string {
  const cleanAddress = (plugin.settings.reportAddress || "济之吾皇").trim();
  const phrases = getPhraseBank(plugin, kind);
  const index = plugin.reminderState.reportPhraseIndex[kind] ?? 0;
  const phrase = phrases[index % phrases.length];
  plugin.reminderState.reportPhraseIndex[kind] = index + 1;
  const cleanDetail = detail.trim();
  return cleanDetail ? `${cleanAddress}，${phrase}\n${cleanDetail}` : `${cleanAddress}，${phrase}`;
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

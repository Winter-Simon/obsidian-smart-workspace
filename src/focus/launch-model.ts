import { normalizeFocusPlan, type FocusMode, type FocusPlan, type FocusSource } from "./types";
import type { UiLanguage } from '../i18n/language';

export interface FocusLaunchDraft { subject: string; source: FocusSource; plan: FocusPlan; }
export interface FocusTargetChoice {
  id: string;
  title: string;
  meta?: string;
  source: FocusSource;
  subject: string;
}

export interface FocusTargetGroups {
  todos: FocusTargetChoice[];
  projects: FocusTargetChoice[];
  /** Recent *archived* selections, resolved against current available targets. */
  recentIds?: string[];
}

/** Keep the original Todo/Weekly execution identity when choosing a time
 * metric from that project's alternatives. A metric isn't a new Todo. */
export function focusSourceWithMetricChoice(current: FocusSource, selected: FocusSource): FocusSource {
  if (current.projectId && selected.projectId === current.projectId && selected.metricId
    && selected.kind === "project" && (current.kind === "todo" || current.kind === "weekly-focus")) {
    return { ...current, metricId: selected.metricId };
  }
  return structuredClone(selected);
}

/** Changing a project's metric must not erase a hand-written subject; changing
 * the selected Todo or Project itself should update the subject as usual. */
export function focusChoiceKeepsSubject(current: FocusSource, selected: FocusSource): boolean {
  if (!current.projectId || !selected.metricId || current.projectId !== selected.projectId) return false;
  if (selected.kind === "project") return true;
  return current.kind === "todo" && selected.kind === "todo" && Boolean(current.todoId && current.todoId === selected.todoId);
}


/** All explicit time-metric candidates of one project, even if they appear in
 * the picker twice (once as a Todo option and once as a Project option). */
export function focusProjectMetricOptions(groups: FocusTargetGroups, projectId: string): FocusTargetChoice[] {
  const seen = new Set<string>();
  const options: FocusTargetChoice[] = [];
  for (const choice of [...groups.projects, ...groups.todos]) {
    if (choice.source.projectId !== projectId || !choice.source.metricId || seen.has(choice.source.metricId)) continue;
    seen.add(choice.source.metricId);
    options.push(choice);
  }
  return options;
}

/** Picker groups are display-only and never replace a FocusSource identity. */
export interface FocusPickerProject {
  projectId: string;
  title: string;
  choices: FocusTargetChoice[];
}
export function focusPickerProjects(choices: readonly FocusTargetChoice[]): FocusPickerProject[] {
  const projects = new Map<string, FocusPickerProject>();
  for (const choice of choices) {
    const projectId = choice.source.projectId;
    if (!projectId) continue;
    let group = projects.get(projectId);
    if (!group) {
      group = { projectId, title: choice.source.projectNameSnapshot || choice.subject || choice.title, choices: [] };
      projects.set(projectId, group);
    }
    group.choices.push(choice);
  }
  return [...projects.values()];
}
export function focusPickerRecent(groups: FocusTargetGroups): FocusTargetChoice[] {
  const choices = [...groups.todos, ...groups.projects];
  return (groups.recentIds ?? []).map(id => choices.find(item => item.id === id)).filter((item): item is FocusTargetChoice => Boolean(item)).slice(0, 6);
}
export function focusPickerMatches(query: string, ...parts: Array<string | undefined>): boolean {
  const text = query.trim().toLocaleLowerCase();
  return !text || parts.some(part => (part ?? "").toLocaleLowerCase().includes(text));
}


export const FOCUS_MODES: Array<{ value: FocusMode; label: string; icon: string }> = [
  { value: "classic", label: "倒计时", icon: "timer" },
  { value: "pomodoro", label: "番茄循环", icon: "repeat-2" },
  { value: "stopwatch", label: "正计时", icon: "chart-no-axes-column-increasing" }
];
export const FOCUS_LAUNCH_FIELDS: Array<{ key: Exclude<keyof FocusPlan, "mode">; label: string; mode: FocusMode; type: "number" | "checkbox"; unit?: string; max?: number }> = [
  { key: "classicMinutes", label: "专注时长", mode: "classic", type: "number", unit: "min", max: 360 },
  { key: "focusMinutes", label: "每轮专注", mode: "pomodoro", type: "number", unit: "min", max: 360 },
  { key: "shortBreakMinutes", label: "短休息", mode: "pomodoro", type: "number", unit: "min", max: 360 },
  { key: "longBreakMinutes", label: "长休息", mode: "pomodoro", type: "number", unit: "min", max: 360 },
  { key: "longBreakEvery", label: "周期", mode: "pomodoro", type: "number", unit: "轮", max: 12 },
  { key: "autoStartBreak", label: "自动休息", mode: "pomodoro", type: "checkbox" },
  { key: "autoStartNextFocus", label: "自动下一轮", mode: "pomodoro", type: "checkbox" }
];
export function createFocusLaunchDraft(source: FocusSource, subject: string, plan: FocusPlan): FocusLaunchDraft {
  return { source: structuredClone(source), subject: subject.slice(0, 500), plan: normalizeFocusPlan(plan) };
}

/** Preset is the existing remembered plan, never another timing owner. */
export function focusPlanSummary(plan: FocusPlan): string {
  if (plan.mode === "stopwatch") return "正计时 · 从 0 开始，自由结束";
  if (plan.mode === "classic") return `倒计时 · ${plan.classicMinutes} min`;
  return `番茄循环 · ${plan.focusMinutes} / ${plan.shortBreakMinutes} min · 每 ${plan.longBreakEvery} 轮长休 ${plan.longBreakMinutes} min`;
}

export function localizedFocusLaunchOptions(language: UiLanguage) {
  const en = language === "en";
  const fieldLabels: Partial<Record<(typeof FOCUS_LAUNCH_FIELDS)[number]["key"], string>> = {
    classicMinutes: "Focus duration",
    focusMinutes: "Focus per round",
    shortBreakMinutes: "Short break",
    longBreakMinutes: "Long break",
    longBreakEvery: "Interval",
    autoStartBreak: "Start breaks automatically",
    autoStartNextFocus: "Start the next round automatically",
  };
  const modeLabels = { classic: "Countdown", pomodoro: "Pomodoro", stopwatch: "Stopwatch" };
  const launchFields = en ? FOCUS_LAUNCH_FIELDS.map(field => ({
    ...field, label: fieldLabels[field.key] ?? field.label, unit: field.key === "longBreakEvery" ? "rounds" : field.unit,
  })) : FOCUS_LAUNCH_FIELDS;
  const launchModes = en ? FOCUS_MODES.map(mode => ({ ...mode, label: modeLabels[mode.value] })) : FOCUS_MODES;

  return { fields: launchFields, modes: launchModes };
}

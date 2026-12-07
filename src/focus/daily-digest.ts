import { focusEffectiveSecondsForDate, focusSourceIdentity, type FocusSourceIdentity } from "./statistics";
import type { FocusSession } from "./types";

export interface DailyFocusDigestNote {
  sessionId: string;
  time: string;
  subject: string;
  note: string;
}

export interface DailyFocusDigestGroup extends FocusSourceIdentity {
  effectiveSeconds: number;
  sessionCount: number;
  isMainline: boolean;
  notes: DailyFocusDigestNote[];
}

export interface DailyFocusDigest {
  effectiveSeconds: number;
  sessionCount: number;
  groups: DailyFocusDigestGroup[];
}

export interface DailyFocusMainlineIdentity {
  projectId?: string;
  todoId?: string;
}

export function buildDailyFocusDigest(
  sessions: readonly FocusSession[],
  date: string,
  mainline: DailyFocusMainlineIdentity | null = null
): DailyFocusDigest {
  const groups = new Map<string, DailyFocusDigestGroup>();
  let effectiveSeconds = 0;
  let sessionCount = 0;

  sessions
    .filter((session) => session.status === "completed")
    .sort((left, right) => left.startedAt - right.startedAt)
    .forEach((session) => {
      const seconds = focusEffectiveSecondsForDate(session, date);
      if (seconds <= 0) return;
      effectiveSeconds += seconds;
      sessionCount += 1;
      const source = focusSourceIdentity(session);
      const current = groups.get(source.key) ?? {
        ...source,
        effectiveSeconds: 0,
        sessionCount: 0,
        isMainline: false,
        notes: []
      };
      current.effectiveSeconds += seconds;
      current.sessionCount += 1;
      current.isMainline = current.isMainline || focusSessionMatchesMainline(session, mainline);
      const note = session.note.trim();
      if (note) {
        current.notes.push({
          sessionId: session.id,
          time: focusTimeLabel(session.endedAt ?? session.startedAt),
          subject: session.subject.trim(),
          note
        });
      }
      groups.set(source.key, current);
    });

  return {
    effectiveSeconds,
    sessionCount,
    groups: [...groups.values()].sort((left, right) =>
      Number(right.isMainline) - Number(left.isMainline)
      || right.effectiveSeconds - left.effectiveSeconds
      || left.label.localeCompare(right.label)
    )
  };
}

function focusSessionMatchesMainline(session: FocusSession, mainline: DailyFocusMainlineIdentity | null): boolean {
  if (!mainline) return false;
  if (mainline.projectId && session.source.projectId === mainline.projectId) return true;
  return Boolean(mainline.todoId && session.source.todoId === mainline.todoId);
}

function focusTimeLabel(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

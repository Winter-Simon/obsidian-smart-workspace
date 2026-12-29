import type { FocusSegment, FocusSession } from './types';

type TimeSegment = Pick<FocusSegment, 'kind' | 'startedAt' | 'endedAt' | 'pauses'>;

/**
 * Some imported sessions contain only a total. An uninterrupted interval is
 * unambiguous only if the entire elapsed time was effective focus. Keep this
 * projection out of the archive, journal and pomodoro round counts.
 */
export function focusTimeSegments(session: FocusSession): readonly TimeSegment[] {
  const { segments, startedAt, endedAt, effectiveFocusSeconds } = session;
  if (segments.length || session.status !== 'completed' || endedAt === null) return segments;
  if (!validTimestamp(startedAt) || !validTimestamp(endedAt) || endedAt <= startedAt) return segments;
  if ((endedAt - startedAt) / 1000 !== effectiveFocusSeconds) return segments;
  if ((session.breakSeconds ?? 0) !== 0 || (session.pausedSeconds ?? 0) !== 0
    || (session.pauseCount ?? 0) !== 0 || session.interruptions?.length) return segments;
  return [{ kind: 'focus', startedAt, endedAt, pauses: [] }];
}

function validTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
}

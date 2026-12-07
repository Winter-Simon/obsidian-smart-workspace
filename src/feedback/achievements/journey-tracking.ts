import type { AchievementConditionType } from './types';

export const journeyTrackingConditions = {
  'focus-session-count': '累计专注次数',
  'focus-session-minutes': '单次有效专注分钟',
  'focus-streak-days': '连续专注天数',
  'focus-week-minutes': '一周有效专注分钟',
  'focus-total-minutes': '累计有效专注分钟',
} as const satisfies Partial<Record<AchievementConditionType, string>>;
export function supportsJourneyTracking(type: string): type is keyof typeof journeyTrackingConditions {
  return Object.hasOwn(journeyTrackingConditions, type);
}

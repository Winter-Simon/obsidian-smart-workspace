import { statisticComparator, type ProjectStatistic } from '../data/project-statistics';
import { t } from '../i18n/messages';

export const methodKeys = {
  sum: 'projects.dataDesk.sum',
  'daily-average': 'projects.dataDesk.dailyAverage',
  'weekly-average': 'projects.dataDesk.weeklyAverage',
  latest: 'projects.dataDesk.latest',
  max: 'projects.dataDesk.max',
  min: 'projects.dataDesk.min',
} as const;

export const projectStatisticMethodName = (method: ProjectStatistic['method']) => t(methodKeys[method]);

const glyph = { '>': '>', '>=': '≥', '=': '=', '<=': '≤', '<': '<' } as const;

export function ruleSentence(rule: ProjectStatistic, scale: number, unit: string): string {
  const method = projectStatisticMethodName(rule.method);
  const scope = rule.windowDays
    ? t('projects.dataDesk.ruleDays', { days: rule.windowDays, method })
    : t('projects.dataDesk.ruleAll', { method });
  if (rule.target === null) return scope;
  const value = Number((rule.target / scale).toFixed(3));
  const period = rule.method === 'daily-average' ? t('projects.dataDesk.perDay')
    : rule.method === 'weekly-average' ? t('projects.dataDesk.perWeek') : '';
  return `${scope} ${glyph[statisticComparator(rule)]} ${value} ${unit}${period}`;
}

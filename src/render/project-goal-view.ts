import { t } from '../i18n/messages';
import { addDateOnlyDays } from '../utils/date';
import type { MetricDefinition, MetricEvaluation, MetricPeriodValue } from '../todo/metric-evaluator';
import type { ProjectProgressPlanEvaluation } from '../todo/project-progress-plan';
import { projectRailProgress, projectRailProgressLabel } from '../data/project-rail-progress';
import { projectStatisticSeries, statisticComparator, type ProjectStatistic } from '../data/project-statistics';
import { numberText } from './statistics-format';
import { formatProjectReadingNumber as number } from './project-reading-format';
import { projectStatisticMethodName, ruleSentence } from './project-rule-composer';

export type TrendSpan = 7 | 14 | 28;

export interface GoalReading {
  name: string;
  calculation: string;
  value: string;
  target: string;
  unit: string;
  summary: string;
  detail: string;
  badge: string;
  met: boolean;
  percent: number | null;
  condition: string;
  reference: number | null;
  curve(span: TrendSpan): MetricPeriodValue[];
}

export function goalMembership(plan: ProjectProgressPlanEvaluation | null, id: string, legacy: boolean) {
  const member = plan?.members.find(row => row.member.kind === 'metric' && row.member.metricId === id)?.member;
  const share = member && (legacy || member.includeInProgress) && member.weight > 0 && plan?.totalWeight
    ? member.weight / plan.totalWeight : null;
  return { required: !!member?.requiredForCompletion, share };
}

export function goalReading(d: MetricDefinition, rule: ProjectStatistic | undefined,
  series: readonly MetricPeriodValue[], date: string, legacyAt: (date: string) => MetricEvaluation | null,
  legacyMethod: string): GoalReading {
  const scale = d.measurement === 'duration' ? 60 : 1;
  const rawUnit = scale === 60 ? t('projects.dataDesk.minutes') : (d.unitCode ?? '');
  const method = rule?.method ?? (d.windowAggregate === 'average'
    ? (d.projectPolicy?.bucket === 'week' ? 'weekly-average' : 'daily-average') : '');
  const unit = rawUnit + (method === 'weekly-average' ? t('projects.dataDesk.perWeek')
    : method === 'daily-average' ? t('projects.dataDesk.perDay') : '');
  const within = (day: string) => day >= d.validFrom && (!d.validUntil || day <= d.validUntil);
  const days = Array.from({ length: 28 }, (_, i) => addDateOnlyDays(date, i - 27)!).filter(within);
  // Include unobserved calendar dates as evaluation endpoints, never as observations.
  const asOf = d.validUntil && date > d.validUntil ? d.validUntil : date;
  const points = rule ? projectStatisticSeries(rule, series, asOf !== date ? [...days, asOf] : days) : [];
  const point = points.find(p => p.periodKey === asOf);
  const legacy = rule ? null : legacyAt(date);
  const target = rule ? rule.target : d.target;
  const compare = rule ? statisticComparator(rule) : d.progressDirection === 'higher' ? '>='
    : d.progressDirection === 'lower' ? '<=' : d.comparator;
  const value = rule ? point?.value : legacy?.value;
  const goal = compare === 'none' ? null : target;
  const hasTarget = goal !== null;
  const reached = rule ? point?.achieved : legacy?.satisfied;
  const inactive = d.projectPolicy?.state === 'archived';
  const missing = inactive || value == null || (hasTarget && reached == null);
  const met = !missing && reached === true;
  const fraction = rule ? point?.progress : legacy?.progressPercent;
  const progress = missing || !hasTarget ? null : projectRailProgress(value, goal, compare, fraction ?? null, scale);
  // A numeric threshold alone cannot satisfy a sampling or streak requirement.
  const percent = met ? 100 : progress !== null && progress < 100 ? progress : null;
  const quantity = (n: number | boolean | null | undefined) => typeof n === 'number' ? number(n / scale)
    : typeof n === 'boolean' ? (n ? '✓' : '×') : '—';
  const average = method === 'daily-average' || method === 'weekly-average';
  const shown = average && typeof value === 'number' && Math.abs(value / scale) >= .1
    ? numberText(value / scale, 1) : quantity(value);
  const limit = hasTarget ? quantity(goal) : '';
  const summary = [shown + (limit ? ' / ' + limit : ''), unit].filter(Boolean).join(' ');
  const gap = typeof goal === 'number' && typeof value === 'number' ? goal - value : null;
  const delta = gap === null ? '' : [quantity(Math.abs(gap)), unit].filter(Boolean).join(' ');
  const status = inactive ? t('projectGoals.inactive') : !hasTarget ? t('projectGoals.noTarget') : met ? t('projects.dataDesk.achieved')
    : missing ? t('projectGoals.missing') : t('projectGoals.strict');
  const detail = inactive ? status : point?.provisional ? t('projects.dataDesk.provisional', { observed: point.observedDays, expected: rule!.windowDays! })
    : met || missing || !hasTarget || !gap ? status : gap < 0 ? t('projectGoals.excess', { value: delta })
    : t('projectGoals.shortfall', { value: delta });
  const badge = met || percent === null ? status : projectRailProgressLabel(percent);
  const reference = typeof goal === 'number' ? goal / scale : null;
  const w = d.window;
  const scope = w.kind === 'rolling-days' ? t('projects.dataDesk.ruleDays', { days: w.days, method: legacyMethod })
    : w.kind === 'calendar-weeks' ? t(w.excludeCurrent ? 'projectGoals.fullWeeks' : 'projectGoals.weeks', { n: w.weeks, method: legacyMethod })
    : w.kind === 'schedule-periods' ? t('projectGoals.samples', { n: w.count, method: legacyMethod })
    : t('projects.dataDesk.ruleAll', { method: legacyMethod });
  const calculationMethod = rule ? projectStatisticMethodName(rule.method) : legacyMethod;
  const windowDays = rule ? rule.windowDays : w.kind === 'rolling-days' ? w.days : null;
  const calculation = windowDays ? t('projectGoals.calculationDays', { days: windowDays, method: calculationMethod })
    : rule || w.kind === 'all-history' ? t('projectGoals.calculationAll', { method: calculationMethod }) : scope;
  const symbol = compare === '>=' ? '≥' : compare === '<=' ? '≤' : compare;
  const condition = rule ? ruleSentence(rule, scale, rawUnit) : [
    scope + (hasTarget ? ` ${symbol} ${limit} ${unit}` : ''),
    d.projectPolicy?.missing === 'require-complete' ? t('projectGoals.complete') : '',
    d.consecutivePeriods > 1 ? t('projectGoals.streak', { n: d.consecutivePeriods }) : '',
  ].filter(Boolean).join(' · ');
  const calendar = new Set(days);
  const trend = points.filter(p => calendar.has(p.periodKey)).map(p => ({ ...p, value: p.value === null ? null : p.value / scale }));
  return {
    name: rule?.name ?? d.projectPolicy?.originalStatisticName ?? d.name,
    calculation, value: shown, target: limit, unit, summary, detail, badge, met, percent, condition, reference,
    curve(span) {
      if (rule) return trend.filter(p => p.periodKey >= addDateOnlyDays(date, 1 - span)!);
      return days.filter(day => day >= addDateOnlyDays(date, 1 - span)!).map(day => {
        const n = legacyAt(day)?.value;
        return { periodKey: day, value: typeof n === 'number' ? n / scale : null, observationCount: 0 };
      });
    },
  };
}

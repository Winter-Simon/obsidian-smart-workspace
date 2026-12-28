import { isRendererRecord } from "../utils/desktop-runtime";
import type { MetricDefinition, MetricPeriodValue } from '../todo/metric-evaluator';

/** A rule refers to its source's observations; it owns no observations itself. */
export interface ProjectStatistic {
  id: string;
  name: string;
  method: 'sum' | 'daily-average' | 'weekly-average' | 'latest' | 'max' | 'min';
  target: number | null;
  baseline: number | null;
  direction: 'higher' | 'lower';
  /** Absent on old rules: whole history, with the original observed-day denominator. */
  windowDays?: number;
  allowAbsence?: boolean;
  comparator?: '>' | '>=' | '=' | '<=' | '<';
}

// The separator is outside the source metric ID alphabet. Rule IDs are opaque,
// including Unicode, percent signs and delimiters from older definitions.
export function projectStatisticMemberId(sourceId: string, ruleId: string): string {
  return 'stat:' + encodeURIComponent(sourceId) + ':' + encodeURIComponent(ruleId);
}

export function parseProjectStatisticMemberId(id: string): { sourceId: string; ruleId: string } | null {
  if (!id.startsWith('stat:')) return null;
  const parts = id.split(':');
  if (parts.length !== 3) return null;
  try {
    const sourceId = decodeURIComponent(parts[1]), ruleId = decodeURIComponent(parts[2]);
    if (sourceId && ruleId.trim() && projectStatisticMemberId(sourceId, ruleId) === id) return { sourceId, ruleId };
  } catch { /* A malformed reference must still fail ordinary member validation. */ }
  return null;
}

/** Definitions predating split creation still project their original statistic. */
export function projectHasOriginalStatistic(definition: MetricDefinition): boolean {
  const policy = definition.projectPolicy;
  return !policy || definition.comparator !== 'none' || Boolean(definition.progressDirection) ||
    policy.statistics === undefined || policy.retainOriginalStatistic === true;
}

export interface StatisticPoint extends MetricPeriodValue {
  value: number | null;
  observedDays: number;
  provisional: boolean;
  achieved: boolean | null;
  progress: number | null;
}
export function validProjectStatistics(value: unknown): value is ProjectStatistic[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every(item => {
    if (!isRendererRecord(item) || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 ||
      typeof item.method !== 'string' || !['sum','daily-average','weekly-average','latest','max','min'].includes(item.method) ||
      typeof item.direction !== 'string' || !['higher','lower'].includes(item.direction) ||
      (item.windowDays !== undefined && (typeof item.windowDays !== 'number' || !Number.isSafeInteger(item.windowDays) || item.windowDays < 1)) ||
      (item.allowAbsence !== undefined && typeof item.allowAbsence !== 'boolean') ||
      (item.comparator !== undefined && (typeof item.comparator !== 'string' || !['>','>=','=','<=','<'].includes(item.comparator))) ||
      (item.target !== null && (typeof item.target !== 'number' || !Number.isFinite(item.target))) ||
      (item.baseline !== null && (typeof item.baseline !== 'number' || !Number.isFinite(item.baseline) || item.target === null ||
        (item.direction === 'higher' ? item.baseline > item.target : item.baseline < item.target)))) return false;
    ids.add(item.id); return true;
  });
}
export function statisticProgress(rule: ProjectStatistic, value: number | null): number | null {
  if (value === null || rule.target === null || rule.baseline === null || rule.target === rule.baseline) return null;
  return Math.max(0, Math.min(100, 100 * ((value - rule.baseline) / (rule.target - rule.baseline))));
}
export function statisticComparator(rule: ProjectStatistic): NonNullable<ProjectStatistic['comparator']> {
  return rule.comparator ?? (rule.direction === 'higher' ? '>=' : '<=');
}
function reached(rule: ProjectStatistic, value: number): boolean | null {
  const target = rule.target;
  if (target === null) return null;
  switch (statisticComparator(rule)) {
    case '>': return value > target;
    case '>=': return value >= target;
    case '=': return value === target;
    case '<=': return value <= target;
    case '<': return value < target;
  }
}
/** Slide over calendar dates, not the last N observations. Evaluation dates never create facts. */
export function projectStatisticSeries(rule: ProjectStatistic, days: readonly MetricPeriodValue[], evaluationDates: readonly string[] = []): StatisticPoint[] {
  const byDate = new Map(days.map(day => [day.periodKey, day]));
  for (const periodKey of evaluationDates) if (!byDate.has(periodKey)) byDate.set(periodKey,{periodKey,value:null,observationCount:0});
  const observed: {ordinal:number; value:number; week:number}[] = [], weeks = new Map<number,number>();
  // A monotone deque makes rolling min/max linear even for long windows.
  const extreme: number[] = []; let front=0, start=0, sum=0;
  return [...byDate.values()].sort((a,b)=>a.periodKey.localeCompare(b.periodKey)).map(day=>{
    const ordinal = Date.parse(day.periodKey+'T00:00:00Z') / 86400000;
    if (rule.windowDays !== undefined) while (start<observed.length && observed[start].ordinal <= ordinal-rule.windowDays) {
      const old=observed[start++]; sum-=old.value;
      const count=weeks.get(old.week)!-1; if(count) weeks.set(old.week,count); else weeks.delete(old.week);
      if(extreme[front]===start-1) front++;
    }
    if(start===observed.length) sum=0;
    if(typeof day.value==='number' && day.observationCount>0){
      const week=Math.floor((ordinal+3)/7); // 1970-01-01 is Thursday; weeks start Monday.
      weeks.set(week,(weeks.get(week)??0)+1); sum+=day.value;
      if(rule.method==='min'||rule.method==='max'){
        while(extreme.length>front && (rule.method==='min' ? observed[extreme.at(-1)!].value>=day.value : observed[extreme.at(-1)!].value<=day.value)) extreme.pop();
        extreme.push(observed.length);
      }
      observed.push({ordinal,value:day.value,week});
    }
    const count=observed.length-start;
    const value = !count ? null : rule.method==='sum' ? sum : rule.method==='daily-average' ? sum/count : rule.method==='weekly-average' ? sum/weeks.size : rule.method==='latest' ? observed.at(-1)!.value : observed[extreme[front]].value;
    const provisional = count>0 && rule.windowDays!==undefined && count<rule.windowDays && !rule.allowAbsence;
    return {periodKey:day.periodKey,observationCount:day.observationCount,value,observedDays:count,provisional,achieved:value===null||provisional?null:reached(rule,value),progress:statisticProgress(rule,value)};
  });
}

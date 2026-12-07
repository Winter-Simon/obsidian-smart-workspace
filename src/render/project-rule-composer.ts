import { statisticComparator, type ProjectStatistic } from '../data/project-statistics';

export const methodNames = {sum:'累计','daily-average':'日均','weekly-average':'周均',latest:'最近值',max:'最大值',min:'最小值'} as const;
const glyph = {'>':'>','>=':'≥','=':'=','<=':'≤','<':'<'} as const;
export const ruleSentence = (r: ProjectStatistic, scale: number, unit: string) =>
  `${r.windowDays ? '近 ' + r.windowDays + ' 天' : '全部记录'}的${methodNames[r.method]}${r.target === null ? '' : ' ' + glyph[statisticComparator(r)] + ' ' + Number((r.target / scale).toFixed(3)) + ' ' + unit + (r.method === 'daily-average' ? '/日' : r.method === 'weekly-average' ? '/周' : '')}`;

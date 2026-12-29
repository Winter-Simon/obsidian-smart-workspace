import type { RecoveryHistory } from './recovery-history';
import { uiLanguage } from '../i18n/language';
import { PortableError } from '../portable/format';
import { habitRevisionOn } from '../habits/model';

const label = (zh: string, en: string) => uiLanguage() === 'en' ? en : zh;

export function describeProblem(error: unknown) {
  return error instanceof PortableError ? error.describe(uiLanguage() === 'en') :
    label('工作台暂时只读，请保留原件并检查备份。', 'Workspace is read-only. Keep the files and check your backup.');
}

// Shown only in the affected view after a persistent error. No sync controls,
// identifiers or confirmation steps. History remains usable without a writer.
export function renderReadOnlyHistory(
  el: HTMLElement, reason: unknown, read: () => Promise<RecoveryHistory>, copy?: () => string
) {
  el.createEl('p', { text: describeProblem(reason), cls: 'mod-warning' });
  if (copy) {
    const button = el.createEl('button', {text: label('另存本机副本','Save a local copy')});
    button.onclick = () => {
      try {
        const path = copy();
        el.createEl('p', {text: label('已保存到 ', 'Saved to ') + path});
        button.disabled = true;
      } catch (error) {
        el.createEl('p', {text: describeProblem(error), cls: 'mod-warning'});
      }
    };
  }
  const details = el.createEl('details');
  details.createEl('summary', {text: label('查看本机历史','View local history')});
  details.addEventListener('toggle', () => {
    if (!details.open || details.dataset.loaded) return;
    details.dataset.loaded = '1';
    void read().then(({habits,focus}) => {
      if (!details.isConnected) return;
      if (habits.status === 'fulfilled' && habits.value) {
        for (const item of habits.value.definitions) {
          const rows = habits.value.records.filter(r=>r.habitId === item.habitId);
          const section = details.createEl('details');
          section.createEl('summary', {text: item.name + ' · ' + rows.length});
          for (const row of rows) {
            const goal = habitRevisionOn(item,row.date)?.goal;
            const value = goal?.kind === 'quantity' ? row.value + ' ' + goal.unit :
              row.value ? label('完成','Done') : label('未完成','Incomplete');
            section.createDiv({text: row.date + ' · ' + value});
          }
        }
      } else if (habits.status === 'rejected') {
        details.createDiv({text: label('习惯记录暂不可用','Habit history unavailable')});
      }
      if (focus.status === 'fulfilled') {
        for (const row of focus.value.slice().sort((a,b)=>b.startedAt-a.startedAt))
          details.createDiv({text: [new Date(row.startedAt).toLocaleString(uiLanguage()), row.subject,
            Math.round(row.effectiveFocusSeconds) + label(' 秒',' s')].filter(Boolean).join(' · ')});
      } else details.createDiv({text: label('专注历史暂不可用','Focus history unavailable')});
    }).catch(error=>details.createDiv({text:describeProblem(error)}));
  });
}

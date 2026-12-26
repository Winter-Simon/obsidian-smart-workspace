export const minInspectorWidth = 300;
export const maxInspectorWidth = 530;
const inspectorRailWidth = 24;
const compactListWidth = 300;
const regularListWidth = 404; // 356px of card space plus two 24px gutters.
const minSplitWidth = compactListWidth + inspectorRailWidth + minInspectorWidth;
const calendarInspectorBreakpoint = 820;

export function todoInspectorLayout(width: number, calendar: boolean) {
  if (calendar) return { narrow: width < calendarInspectorBreakpoint, maxWidth: maxInspectorWidth };
  if (width < minSplitWidth) return { narrow: true, maxWidth: maxInspectorWidth };

  // Recover the full list before letting a saved wide inspector grow again.
  const room = Math.floor(width - regularListWidth - inspectorRailWidth);
  return { narrow: false, maxWidth: Math.max(minInspectorWidth, Math.min(maxInspectorWidth, room)) };
}

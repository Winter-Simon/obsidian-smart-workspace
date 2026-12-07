/** Shared controls: matching 2.25-unit stroke, rounded caps and joins. */
const control = (shape: string) => '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">' + shape + '</svg>';
export const FOCUS_COMPACT_PLAY_SVG = control('<path d="M4.3 3.5Q4.3 2.6 5.2 3.1L12.2 7.1Q13.6 8 12.2 8.9L5.2 12.9Q4.3 13.4 4.3 12.5Z"/>');
export const FOCUS_COMPACT_PAUSE_SVG = control('<path d="M5 3.5v9M11 3.5v9"/>');
export const FOCUS_COMPACT_STOP_SVG = control('<rect x="4" y="4" width="8" height="8" rx="1.3"/>');
export const FOCUS_BUDGET_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h8M4 13.5h8M5 2.5v2.1c0 1.5 1.6 2.5 3 3.4-1.4.9-3 1.9-3 3.4v2.1M11 2.5v2.1c0 1.5-1.6 2.5-3 3.4 1.4.9 3 1.9 3 3.4v2.1"/><path d="m6.3 11.8 1.7-1.2 1.7 1.2" fill="currentColor" stroke="none"/></svg>';
export const FOCUS_TITLE_WEIGHT=670;
export const FOCUS_TITLE_SIZE=14;
export const FOCUS_TITLE_SMALL_SIZE=12;

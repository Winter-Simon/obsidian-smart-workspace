# Achievements

## v0.18.6 compatibility note

Achievement rendering is unchanged in this emergency release; source
resolution and timeline behavior remain as released in 0.18.3/0.18.4.

## Purpose
Preserve meaningful results and milestones without becoming a parallel points economy.

## v0.18.3 timeline

An unresolved source renders no source button while preserving the event. Wide screens use independent odd-month left and even-month right flows around a central spine; narrow screens collapse to one chronological track.

## Source action
Resolve source before rendering the action.
- resolved => show source-file action;
- unresolved/moved/missing => show no source button.

Never render a disabled `source missing` button.

## Timeline
Wide screens use a dual-track timeline:
- year heading spans both tracks;
- central vertical spine;
- odd months flow independently on the left;
- even months flow independently on the right;
- do not pair month rows to equal heights;
- chronology is preserved inside each month;
- years are clearly separated.

Narrow screens collapse to one chronological column.

Keep timeline semantics; do not turn it into generic two-column cards.

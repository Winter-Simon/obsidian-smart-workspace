# Testing and Verification

## 1. Required automated gate
Before a release:
- focused tests for edited owner;
- full test suite;
- TypeScript typecheck;
- production build;
- package whitelist/version validation;
- available Windows Quick Capture helper self-tests when Quick Capture changes.

## 2. Evidence levels
Do not conflate:
1. static code audit;
2. unit/regression test;
3. browser/geometry fixture;
4. real Obsidian runtime;
5. real Windows WPF/IME/multi-screen behavior.

A lower level cannot prove a higher level.

## 3. Visual QA policy for 0.18.5
User explicitly owns post-release visual QA.

If automated gates pass and only visual/manual checks remain:
- mark `USER_VISUAL_QA_PENDING`;
- do not block release;
- release 0.18.5 through the normal gate.

## 4. v0.18.5 hotfix checks

- Today Todo typography keeps Section > top-level > child > metadata weights;
- Streak distinguishes qualified, pending and failed, including today pending, finalized failure and midnight rollover;
- historical and optional journal facts remain derived from the existing raw truth.

## 5. Regression priorities
### Quick Capture
- helper starts/ready handshake;
- Alt+Q path;
- target cycle;
- placeholder singleton;
- submit to each canonical writer;
- pending/recovery;
- reminder mode preserved.

### Calendar
- selectedDate persistence;
- Month presentation state;
- legacy `overview` migration;
- Month hide-past state separated from Week past mode;
- Week 7/14 geometry;
- Week `schedule/record/future` behavior;
- no hidden past empty shells in `future` mode.

## 6. Performance checks
Tests should guard architecture where practical:
- pure UI toggles do not call full homepage refresh;
- selectedDate does not repatch all month cells;
- no read-path file migration writes;
- no artificial click delay;
- animation state does not gate business state.

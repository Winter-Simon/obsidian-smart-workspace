# Project

## Purpose
Represent a long-term objective with readable narrative, completion checklist and measurable progress.

## Storage
A Project uses separate owners by purpose:
- body Markdown — human narrative;
- todo Markdown — long-term checklist completion truth;
- JSON sidecar — machine metadata/config and durable project-structure events;
- metric records — measurement history.

Focus history remains owned by FocusStore; Project pages only project attributed Focus facts.

## Workspace
Project cards support responsive column density. Card is a summary, not the full evaluation model.

Card principles:
- cover is direct-edit entry;
- project identity opens dossier;
- show remaining time and overall progress; when an exact previous-day snapshot exists, show only the numeric day-over-day change beside the overall percentage (`+N%` green / `−N%` red; zero hidden);
- low density may show 2 featured metrics; high density 1;
- raw metric preview is allowed; complex coverage/evaluation details belong in dossier/Data;
- Focus 投入只做辅助事实，可轻量显示“本周投入 / 最近专注”，不得替代成果进度。
- Project card 不再承担“下一行动”展示；优先级与下一步执行入口由 Today / Week / Focus 等执行上下文负责。

Day-over-day overall progress uses `.smart-workspace/project-progress-snapshots.json`, a disposable presentation snapshot store. It records the latest observed overall progress once per project/day (same-day changes overwrite that day's value), retains a short history, and only compares against an exact yesterday point. It is not a Project fact owner and never participates in completion/lifecycle decisions.

## Dossier
Core tabs:
- Overview
- Data
- History

Data owns charts, metric detail and raw-record access/sidebar.

Overview 可吸收 Focus projection，但不承担“下一行动”职能：
- Header：本周投入、最近专注；
- 近 7 日投入 mini chart；
- 最近 Focus list；
- 项目轨迹 / 实录摘要。

Project Overview 保持长期事实、进度、项目待办、指标与历史投影；具体“下一步做什么”由执行上下文决定。

这些都只读取 canonical Focus history + source attribution，不写第二套 project-focus state。

History is a read-time projection, not another owner. It merges:
- Daily close snapshots — what was actually advanced that day;
- Weekly Focus — the week's commitment and settlement state;
- admitted Project sidecar structural events — durable lifecycle/planning changes;
- metric milestones — read-only first-achievement projections from canonical metric evaluation.

Structural-history admission is intentionally narrow: created, establishment completed, deadline changed, completed, abolished and restored are visible. Derived completion eligibility, metric-target changes and maintenance notes do not enter the project-development timeline.

Metric milestone admission is equally narrow. Only record metrics that are required or explicitly featured are considered. Their historical record dates are replayed through the existing canonical metric evaluator; only the first date whose evaluation is `strictSatisfied` becomes a milestone. Raw samples, new highs/lows, percentage-progress thresholds, notes, coverage completion and later re-achievement do not become History items.

Metric milestones are analytical projections under the current metric definition. Project storage does not version historical metric rules, so changing a metric target/window later can change the reconstructed milestone date. Do not introduce rule-version history or persist milestone facts for this UI work.

## Metric rules
- record-based;
- missing != zero;
- baseline/current/target are distinct;
- sum/rolling/ordinary semantics remain distinct;
- overall progress may combine metric and todo progress but does not itself equal completion truth;
- **Focus duration never directly advances overall progress unless a user-defined canonical metric explicitly records time as that metric.**

## Completion
Project close must respect canonical checklist/required metric rules and existing close workflow.

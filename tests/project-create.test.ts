import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildProjectCreateFrontmatter, buildProjectUpdateFrontmatter, projectEditInitialDates, validateProjectDateRange } from "../src/data/project-create.ts";

test("快捷项目创建只写核心字段，不写旧指标或结项策略", () => {
  const frontmatter = buildProjectCreateFrontmatter({
    name: "新项目",
    folder: "研习部",
    type: "阅读",
    nature: "主项目",
    parent: "",
    startDate: "2026-08-20",
    dueDate: "2026-08-31",
    description: "阅读项目",
    coverKind: "preset",
    coverIcon: "book-open",
    coverTone: "sky",
    coverPath: ""
  });

  assert.equal(frontmatter["当前输入"], undefined);
  assert.equal(frontmatter["目标输入"], undefined);
  assert.equal(frontmatter["输入单位"], undefined);
  assert.equal(frontmatter["输入类型"], undefined);
  assert.equal(frontmatter["当前输出"], undefined);
  assert.equal(frontmatter["目标输出"], undefined);
  assert.equal(frontmatter["输出单位"], undefined);
  assert.equal(frontmatter["输出类型"], undefined);
  assert.equal(frontmatter["结项策略"], undefined);
  assert.equal(frontmatter["状态"], "立项中");
});

test("项目起始日期可修改，计划日期独立保存", () => {
  assert.deepEqual(projectEditInitialDates(null, "2026-08-31", "2026-08-21"), {
    startDate: "2026-08-21",
    dueDate: "2026-08-31"
  });
  const patch = buildProjectUpdateFrontmatter({
    name: "项目", folder: "研习部", type: "阅读", nature: "主项目", parent: "",
    startDate: "2026-08-22", dueDate: "2026-09-01",
    description: "", coverKind: "preset", coverIcon: "folder-kanban", coverTone: "slate", coverPath: ""
  });
  assert.equal(patch["起始日期"], "2026-08-22");
  assert.equal(patch["计划日期"], "2026-09-01");
  assert.equal(patch["结项策略"], undefined);
});

test("计划日期早于起始日期时阻止保存", () => {
  assert.equal(validateProjectDateRange("2026-08-22", "2026-08-21"), "计划日期不得早于起始日期。");
  assert.equal(validateProjectDateRange("2026-08-22", "2026-08-22"), null);
});

test("创建项目后立即进入独立立项审议，而不是日常项目审议", () => {
  const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const create = source.slice(source.indexOf("private async createProject"), source.indexOf("openSubTodoModal"));
  assert.match(create, /await this\.refreshHomepage\(\)/);
  assert.match(create, /lastProjectWorkspaceData\?\.projects\.find/);
  assert.match(create, /this\.openProjectEstablishment\(project\)/);
  assert.doesNotMatch(create, /new ProjectEditModal/);
});

test("完成立项审议使用同一天初始化审议锚点并写结构事件", () => {
  const source = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const establish = source.slice(source.indexOf("openProjectEstablishment(project"), source.indexOf("openProjectReview(project"));
  assert.match(establish, /const establishedAt = todayDateOnly\(\)/);
  assert.match(establish, /updateProjectReviewPolicy\([^)]*lastReviewedDate:\s*establishedAt/s);
  assert.match(establish, /projectEstablishedEvent\(project\.stableId, establishedAt\)/);
  assert.match(establish, /upsertProjectMachineEvent/);
});

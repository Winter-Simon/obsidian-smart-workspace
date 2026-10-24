import test from "node:test";
import assert from "node:assert/strict";
import { runWorkspaceHealthCheck } from "../src/data/health-check";

test("健康检查报告重复身份、歧义引用、非法状态和孤立审议", async () => {
  const files: any[] = [
    { path: "项目/甲/同名.md", basename: "同名" },
    { path: "项目/乙/同名.md", basename: "同名" },
    { path: "项目/引用者.md", basename: "引用者" },
    { path: "日记/2026-08-22.md", basename: "2026-08-22" },
    { path: "日记/2026-08-23.md", basename: "2026-08-23" },
    { path: "决议/坏草案.md", basename: "坏草案" },
    { path: "审议/孤立.md", basename: "孤立" }
    ,{ path: "Smart WorkSpace/成就.md", basename: "成就" }
  ];
  const contents = new Map<string, string>([
    [files[0].path, "---\n项目类型: 阅读\n项目ID: SAME\n状态: 进行中\n起始日期: 2026-08-20\n---"],
    [files[1].path, "---\n项目类型: 阅读\n项目ID: SAME\n状态: 进行中\n起始日期: 2026-99-99\n---"],
    [files[2].path, "---\n项目类型: 阅读\n状态: 进行中\n项目联系: '[[同名]]'\n---"],
    [files[3].path, "# 待办\n- [ ] 甲 <!-- sws-todo:DUP -->"],
    [files[4].path, "# 待办\n- [ ] 乙 <!-- sws-todo:DUP -->"],
    [files[5].path, "---\n类型: 决议草案\n状态: 未来状态\n---"],
    [files[6].path, "---\n类型: 审议\n对应决议: '[[不存在]]'\n---"],
    [files[7].path, "# 成就\n\n<!-- sws:achievement:A-IMG -->\n## 图片测试\n- 名称：图片测试\n- 说明：缺图诊断\n- 条件：guard-days\n- 目标：1\n- 来源ID：\n- 来源路径：\n- 级别：minor\n- 图片：附件/不存在.png\n<!-- /sws:achievement -->\n"]
  ]);
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      cachedRead: async (file: any) => contents.get(file.path) ?? "",
      getAbstractFileByPath: (path: string) => files.find((file) => file.path === path) ?? null
    },
    metadataCache: {
      getFileCache: (file: any) => {
        if (file.path === "决议/坏草案.md") return { frontmatter: { 类型: "决议草案", 状态: "未来状态" } };
        if (file.path === "审议/孤立.md") return { frontmatter: { 类型: "审议", 对应决议: "[[不存在]]" } };
        return { frontmatter: {} };
      }
    }
  } as any;
  const settings = { projectFolder: "项目", diaryFolder: "日记", decisionFolder: "决议", reviewFolder: "审议", todoHeading: "# 待办", dailyTaskTemplatePath: "模板/每日待办.md", journeyFilePath: "Smart WorkSpace/历程.md", achievementDefinitionPath: "Smart WorkSpace/成就.md" } as any;

  const report = await runWorkspaceHealthCheck(app, settings);
  const messages = report.findings.map((item) => item.message);
  assert.ok(messages.some((message) => message.includes("重复项目 stable ID")));
  const duplicate = report.findings.find((finding) => finding.code === "duplicate-project-id");
  assert.deepEqual(duplicate?.relatedPaths, ["项目/乙/同名.md", "项目/甲/同名.md"].sort());
  assert.ok(messages.some((message) => message.includes("项目引用有歧义")));
  assert.ok(messages.some((message) => message.includes("非法起始日期")));
  assert.ok(messages.some((message) => message.includes("重复 Todo ID")));
  assert.ok(messages.some((message) => message.includes("孤立审议记录")));
  assert.ok(messages.some((message) => message.includes("成就图片不存在或格式不支持")));
  assert.ok(report.findings.some((finding) => finding.code === "missing-daily-task-template"));
  assert.ok(!messages.some((message) => message.includes("未知草案状态")));
});

test("健康检查识别 unique stable ID 的 stale-path 历史结项待同步", async () => {
  const project = { path: "项目/毛泽东传（卷1、2）.md", basename: "毛泽东传（卷1、2）" };
  const journey = { path: "Smart WorkSpace/历程.md", basename: "历程" };
  const template = { path: "模板/每日待办.md", basename: "每日待办" };
  const files: any[] = [project, journey, template];
  const contents = new Map<string, string>([
    [project.path, "---\n项目类型: 阅读\n项目性质: 子项目\n项目ID: project-md\n完成情况: false\n状态: 进行中\n---\n"],
    [journey.path, "# 历程\n\n## 2026\n\n### 2026-09\n\n- **09-02｜项目｜毛泽东传 项目结项**\n  - 来源：[[项目/毛泽东传]]\n  - 来源ID：project-md\n  <!-- sws:journey:event:project:project-md:completed -->\n"],
    [template.path, "- [ ] 阅读 <!-- sws-daily-task:TASK-READ -->\n"]
  ]);
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      cachedRead: async (file: any) => contents.get(file.path) ?? "",
      getAbstractFileByPath: (path: string) => files.find((file) => file.path === path) ?? null
    },
    metadataCache: { getFileCache: () => ({ frontmatter: {} }) }
  } as any;
  const settings = {
    projectFolder: "项目", diaryFolder: "日记", decisionFolder: "决议", reviewFolder: "审议", todoHeading: "# 待办",
    dailyTaskTemplatePath: template.path, journeyFilePath: journey.path, achievementDefinitionPath: "Smart WorkSpace/成就.md"
  } as any;
  const report = await runWorkspaceHealthCheck(app, settings);
  const finding = report.findings.find((item) => item.code === "historical-project-completion");
  assert.equal(finding?.path, project.path);
  assert.match(finding?.message ?? "", /2026-09-02/);
});

test("健康检查定位损坏的 Daily/Project recurrence 与 occurrence metadata", async () => {
  const template = { path: "模板/每日待办.md", basename: "每日待办", extension: "md" };
  const project = { path: "项目/坏数据.md", basename: "坏数据", extension: "md" };
  const files: any[] = [template, project];
  const contents = new Map<string, string>([
    [template.path, "- [ ] 阅读 <!-- sws-daily-task:TASK-READ --> <!-- sws:recurrence:broken -->"],
    [project.path, [
      "---",
      "项目ID: BAD",
      "状态: 进行中",
      "---",
      "## 项目任务",
      "- [ ] 周期任务 <!-- sws:project-task:PT-BAD --> <!-- sws:recurrence:broken -->",
      "",
      "## 周期执行记录",
      "- <!-- sws:project-occurrence:broken -->"
    ].join("\n")]
  ]);
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      cachedRead: async (file: any) => contents.get(file.path) ?? "",
      getAbstractFileByPath: (path: string) => files.find((file) => file.path === path) ?? null
    },
    metadataCache: { getFileCache: () => ({ frontmatter: {} }) }
  } as any;
  const settings = {
    projectFolder: "项目", diaryFolder: "日记", decisionFolder: "决议", reviewFolder: "审议", todoHeading: "# 待办",
    dailyTaskTemplatePath: template.path, journeyFilePath: "Smart WorkSpace/历程.md", achievementDefinitionPath: "Smart WorkSpace/成就.md"
  } as any;
  const report = await runWorkspaceHealthCheck(app, settings);
  assert.ok(report.findings.some((finding) => finding.code === "invalid-recurrence-metadata" && finding.path === template.path));
  assert.ok(report.findings.some((finding) => finding.code === "invalid-recurrence-metadata" && finding.path === project.path));
  assert.ok(report.findings.some((finding) => finding.code === "invalid-occurrence-metadata" && finding.path === project.path));
});

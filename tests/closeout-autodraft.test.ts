import test from "node:test";
import assert from "node:assert/strict";
import { buildCloseoutAutodraft, closeoutSentence, closeoutEventTitle, closeoutExampleMaterials, removeManagedCloseoutParagraph } from "../src/data/closeout-autodraft.ts";
import type { CloseoutMaterialGroup } from "../src/data/closeout-materials.ts";

const groups: CloseoutMaterialGroup[] = [
  {kind:"todo", label:"待办", items:[
    {id:"todo:done",kind:"todo",title:"记录每日睡眠时长",status:"已完成"},
    {id:"todo:planned",kind:"todo",title:"完成量子力学作业",status:"今日要事"}
  ]},
  {kind:"project",label:"项目",items:[{id:"project:p",kind:"project",title:"整理本征值推导",status:"示例项目Ⅱ"}]},
  {kind:"focus",label:"专注",items:[{id:"focus:f",kind:"focus",title:"角动量",status:"2 次专注"}]},
  {kind:"thought",label:"思论",items:[{id:"thought:t",kind:"thought",title:"表象变换的理解"}]},
  {kind:"flashnote",label:"浮记",items:[{id:"flashnote:n",kind:"flashnote",title:"今天的记录"}]}
];

test("auto manuscript uses proved completed facts, not unfinished intentions",()=>{
  const result=buildCloseoutAutodraft(groups);
  assert.deepEqual(result.materialIds,["project:p","todo:done","focus:f","thought:t","flashnote:n"]);
  assert.match(result.text,/今天推进了「示例项目Ⅱ」项目中的「整理本征值推导」。/);
  assert.match(result.text,/今天完成了「记录每日睡眠时长」。/);
  assert.match(result.text,/今天围绕「角动量」进行了2 次专注。/);
  assert.doesNotMatch(result.text,/完成量子力学作业/);
});
test("missing sources produce an actually blank editable manuscript",()=>{
  assert.deepEqual(buildCloseoutAutodraft([]),{text:"",materialIds:[]});
  assert.equal(closeoutSentence({id:"p",kind:"todo",title:"仍待办",status:"今日要事"}),null);
});
test("source titles are bounded, event titles need no rewrite, and auto manuscript is capped",()=>{
  assert.equal(closeoutEventTitle(groups[0].items[0]),"完成：记录每日睡眠时长");
  assert.equal(buildCloseoutAutodraft(groups,2).materialIds.length,2);
  assert.ok((closeoutSentence({id:"n",kind:"flashnote",title:"A".repeat(500)})??"").length<160);
});
test("test vault supplies all five closeout kinds with completed, pending, short, long and focus examples", () => {
  const samples = closeoutExampleMaterials();
  assert.equal(samples.length, 20);
  assert.deepEqual([...new Set(samples.map((item) => item.kind))], ["flashnote", "thought", "todo", "project", "focus"]);
  for (const kind of ["flashnote", "thought", "todo", "project", "focus"]) {
    assert.equal(samples.filter((item) => item.kind === kind).length, 4, kind + " has complete demo coverage");
  }
  assert.ok(samples.every((item) => item.id.startsWith("example:") && item.title.trim()));
  assert.equal(new Set(samples.map((item) => item.id)).size, samples.length);
  assert.ok(samples.every((item) => !item.source), "in-memory examples must not impersonate real Diary links");

  const flashnotes = samples.filter((item) => item.kind === "flashnote");
  assert.ok(flashnotes.some((item) => !item.time), "flashnotes include an untimed note");
  assert.ok(flashnotes.some((item) => item.time && item.title.startsWith(item.time + " ")));
  assert.ok(flashnotes.every((item) => !item.title.includes("专注 ·")), "机器自动专注记录不得归入浮记");
  assert.ok(samples.filter((item) => item.kind === "focus").every((item) => item.status?.includes("次专注")));

  const thoughts = samples.filter((item) => item.kind === "thought");
  assert.ok(thoughts.every((item) => item.body?.trim()), "every thought can display its original text");
  assert.ok(thoughts.some((item) => item.body?.includes("\n\n")), "multi-paragraph notes");
  assert.ok(thoughts.some((item) => item.subtitles?.length), "thought subsection metadata");

  const todos = samples.filter((item) => item.kind === "todo");
  assert.equal(todos.filter((item) => item.status === "已完成").length, 2);
  assert.equal(todos.filter((item) => item.status === "今日要事").length, 2);
  assert.ok(todos.filter((item) => item.status === "今日要事").every((item) => closeoutSentence(item) === null));

  const projects = samples.filter((item) => item.kind === "project");
  assert.ok(projects.every((item) => item.status?.trim()));

  const focuses = samples.filter((item) => item.kind === "focus");
  assert.ok(focuses.some((item) => item.body?.includes("番茄钟")));
  assert.ok(focuses.some((item) => item.status === "3 次专注"));
  assert.ok(focuses.some((item) => !item.body), "focus records may have no note");
  assert.ok(focuses.filter((item) => item.body).every((item) => item.body?.includes("分钟")));

  assert.ok(samples.filter((item) => !(item.kind === "todo" && item.status === "今日要事"))
    .every((item) => closeoutSentence(item) && closeoutEventTitle(item)));
  assert.notStrictEqual(closeoutExampleMaterials(), samples, "each call gets its own transient examples");
});

test("撤销仅删除唯一、未改动的完整自动段落，不破坏用户改写", () => {
  const source = "今天完成了「整理数据」。";
  assert.equal(removeManagedCloseoutParagraph(source, source), "");
  assert.equal(removeManagedCloseoutParagraph(source + "\n\n我自己补写的内容。", source), "我自己补写的内容。");
  assert.equal(removeManagedCloseoutParagraph("前文\n\n" + source + "\n\n后文", source), "前文\n\n后文");
  assert.equal(removeManagedCloseoutParagraph("我已经更正：" + source + "还有发现", source), "我已经更正：" + source + "还有发现");
  assert.equal(removeManagedCloseoutParagraph(source + "\n\n" + source, source), source + "\n\n" + source);
  assert.equal(removeManagedCloseoutParagraph("用户自己的其他文章", source), "用户自己的其他文章");
});

test("same action repeated across sources is only summarized once",()=>{
  const duplicates: CloseoutMaterialGroup[]=[{kind:"todo",label:"",items:[{id:"a",kind:"todo",title:"检查数据",status:"已完成"},{id:"b",kind:"todo",title:"检查 数据",status:"已完成"}]}];
  assert.deepEqual(buildCloseoutAutodraft(duplicates).materialIds,["a"]);
});

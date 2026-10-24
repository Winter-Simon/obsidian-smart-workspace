import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeCaptureText,
  encodeCaptureText,
  FOCUSED_FLASHNOTE_CAPTURE_SCRIPT,
  FlashnoteCaptureWindowController,
  parseFocusedFlashnoteMessage,
  type FocusedFlashnoteSubmitEvent
} from "../src/actions/focused-flashnote-capture.ts";

class FakeReadable {
  private listeners: Array<(chunk: unknown) => void> = [];
  on(_event: "data", listener: (chunk: unknown) => void): void { this.listeners.push(listener); }
  emit(chunk: string): void { this.listeners.forEach((listener) => listener(chunk)); }
}

class FakeWritable {
  chunks: string[] = [];
  write(chunk: string): boolean { this.chunks.push(chunk); return true; }
}

class FakeChild {
  stdin = new FakeWritable();
  stdout = new FakeReadable();
  stderr = new FakeReadable();
  killed = false;
  private listeners: Record<string, Array<(value?: unknown) => void>> = {};
  on(event: "error" | "exit", listener: (value?: unknown) => void): void {
    (this.listeners[event] ??= []).push(listener);
  }
  emit(event: "error" | "exit", value?: unknown): void {
    this.listeners[event]?.forEach((listener) => listener(value));
  }
  kill(): void { this.killed = true; }
}

test("capture bridge round-trips Unicode, multiline and quotes", () => {
  const value = "中文\nShift+Enter 的第二行 \"引号\" & <符号>";
  assert.equal(decodeCaptureText(encodeCaptureText(value)), value);
  const parsed = parseFocusedFlashnoteMessage(JSON.stringify({
    kind: "submit",
    token: "token-1",
    valueBase64: encodeCaptureText(value)
  }));
  assert.deepEqual(parsed, { kind: "submit", token: "token-1", value });
});

test("WPF helper implements centered manual/reminder focus and same-window feedback contracts", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /ShowInTaskbar=\$false/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Topmost=\$true/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /ShowActivated=\$true/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /GetWindowThreadProcessId/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /AttachThreadInput/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /BringWindowToTop/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /focus-acquired/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /IsKeyboardFocusWithin/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.Activate\(\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Keyboard\]::Focus\(\$box\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /ModifierKeys\]::Shift/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /targetButtons/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /refreshTargetSelection/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Primitives\.Popup/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Key\]::Escape/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /closeButton\.Add_Click\(\{&\$cancel\}\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /window\.Add_Closing/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /GetForegroundWindow/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Screen\]::FromHandle/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Screen\]::FromPoint/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SetForegroundWindow/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /PendingFlashnotes/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Add_TextChanged/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.Width=456/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /MinHeight=40/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /MaxLines=5/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Smart WorkSpace/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /heading\.Text='有奏报来呈奏'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /successTimer\.Interval=\[TimeSpan\]::FromMilliseconds\(160\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /'failure'/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Enter 记下|Esc 取消|Shift\+Enter 换行/);
});

test("WPF helper fixes first-visible position, motion and pending IO hot paths", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Visibility='Hidden'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.UpdateLayout\(\);&\$anchorWindow;\$window\.Visibility='Visible'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /ScaleTransform]::new\(\.97,\.97\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /TranslateTransform]::new\(0,7\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /DoubleAnimation\]::new\(0,1,\[TimeSpan\]::FromMilliseconds\(200\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /captureStage/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /inputLayer/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /successLayer/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /inputMove=.*new\(0,-4,\[TimeSpan\]::FromMilliseconds\(170\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /successMove=.*new\(5,0,\[TimeSpan\]::FromMilliseconds\(170\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /beginSuccessExit/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /moveOutX=.*new\(0,16,\[TimeSpan\]::FromMilliseconds\(200\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /moveOutY=.*new\(0,1,\[TimeSpan\]::FromMilliseconds\(200\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /beginCancelExit/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /moveOut=.*new\(\$translate\.X,9,\[TimeSpan\]::FromMilliseconds\(150\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /SizeToContent='Manual';\$window\.Height=\$script:frozenHeight/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /fadeOut\.Add_Completed\(\{&\$finishExit\}\)/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.BeginAnimation\(\[Windows\.Window\]::(?:Left|Top|Width|Height)Property/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /scaleIn=.*new\(\.97,1,\[TimeSpan\]::FromMilliseconds\(200\)/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /BounceEase|ElasticEase/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Add_ContentRendered\(\{&\$startEntrance\}\)/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Add_ContentRendered\(\{\$work=[^}]*\$window\.Left=/s);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /kind='draft'/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /System\.Threading\.Timer/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /QueueUserWorkItem/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Add_TextChanged\(\{[^}]*WriteAllText/s);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Add_TextChanged\(\{[^}]*Move-Item/s);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /Topmost=\$false/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$beginExit=/);
});

test("controller preserves dynamic and empty capture titles without a hardcoded fallback", async () => {
  const children: FakeChild[] = [];
  const runtime = { env: {}, spawn: () => { const child = new FakeChild(); children.push(child); return child; } };
  const controller = new FlashnoteCaptureWindowController(runtime, () => "title-token");
  const opening = controller.show({ mode: "manual", title: "浮笔随记", hint: "即时提示" });
  children[0].stdout.emit('{"kind":"ready"}\n');
  await opening;
  assert.ok(children[0].stdin.chunks[0].includes(encodeCaptureText("浮笔随记")));
  assert.ok(children[0].stdin.chunks[0].includes(encodeCaptureText("即时提示")));
  await controller.show({ mode: "manual", title: "", hint: "" });
  const latest = JSON.parse(children[0].stdin.chunks.at(-1) ?? "{}") as { titleBase64?: string; hintBase64?: string };
  assert.equal(decodeCaptureText(latest.titleBase64 ?? ""), "");
  assert.equal(decodeCaptureText(latest.hintBase64 ?? ""), "");
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /有奏报来呈奏/);
  controller.dispose();
});

test("one controller reuses the helper, promotes reminder to manual, and sends verified feedback over stdin", async () => {
  const children: FakeChild[] = [];
  const calls: Array<{ file: string; args: string[]; options: Record<string, unknown> }> = [];
  const submissions: FocusedFlashnoteSubmitEvent[] = [];
  const cancellations: string[] = [];
  const runtime = {
    env: { LOCALAPPDATA: "C:\\Temp" },
    spawn: (file: string, args: string[], options: Record<string, unknown>) => {
      calls.push({ file, args, options });
      const child = new FakeChild();
      children.push(child);
      return child;
    }
  };
  const controller = new FlashnoteCaptureWindowController(runtime, () => "fixed-token", {
    onSubmit: (event) => { submissions.push(event); },
    onCancel: (token) => { cancellations.push(token); }
  });

  const opening = controller.show({ mode: "reminder", source: "notification" });
  assert.equal(controller.isActive, true);
  assert.equal(controller.activeMode, "reminder");
  children[0].stdout.emit('{"kind":"ready"}\n');
  assert.deepEqual(await opening, { kind: "opened", token: "fixed-token" });

  assert.deepEqual(await controller.show({ mode: "reminder" }), {
    kind: "reused", token: "fixed-token", promoted: false
  });
  assert.equal(children.length, 1);
  assert.deepEqual(await controller.show({ mode: "manual", source: "global-shortcut", target: "record" }), {
    kind: "reused", token: "fixed-token", promoted: true
  });
  assert.equal(controller.activeMode, "manual");
  assert.match(children[0].stdin.chunks[0], /"kind":"show"/);
  const promotion = children[0].stdin.chunks.find((chunk) => chunk.includes('"mode":"manual"')) ?? "";
  assert.match(promotion, /"mode":"manual"/);
  assert.match(promotion, /"target":"flashnote"/);

  children[0].stdout.emit(JSON.stringify({
    kind: "submit",
    token: "fixed-token",
    valueBase64: encodeCaptureText("无需鼠标")
  }) + "\n");
  await Promise.resolve();
  assert.deepEqual(submissions, [{
    kind: "submit",
    token: "fixed-token",
    value: "无需鼠标",
    mode: "manual",
    source: "global-shortcut"
  }]);
  assert.equal(controller.showFailure("fixed-token", "⚠ 原文已保留"), true);
  assert.equal(controller.showSuccess("fixed-token", "✓ 已写入 · 11:13"), true);
  assert.match(children[0].stdin.chunks.find((chunk) => chunk.includes('"kind":"failure"')) ?? "", /"kind":"failure"/);
  assert.match(children[0].stdin.chunks.find((chunk) => chunk.includes('"kind":"success"')) ?? "", /"kind":"success"/);
  assert.equal(controller.isActive, true, "verified feedback stays in the same live window");
  children[0].emit("exit");
  assert.equal(controller.isActive, false);

  const next = controller.show({ mode: "manual" });
  controller.dispose();
  assert.equal(children[1].killed, true);
  children[1].emit("exit");
  assert.equal((await next).kind, "unavailable");
  assert.deepEqual(cancellations, []);
  assert.equal(calls[0].file, "powershell.exe");
  assert.ok(calls[0].args.includes("-STA"));
  assert.equal(calls[0].options.windowsHide, true);
  assert.deepEqual(calls[0].options.stdio, ["pipe", "pipe", "pipe"]);
});

test("draft IPC is retained and a crashed host is restarted with the original text", async () => {
  const children: FakeChild[] = [];
  const drafts: string[] = [];
  const runtime = { env: { LOCALAPPDATA: "C:\\Temp" }, spawn: () => { const child = new FakeChild(); children.push(child); return child; } };
  const controller = new FlashnoteCaptureWindowController(runtime, () => "crash-token", { onDraft: (draft) => { drafts.push(draft.value); } });
  const opening = controller.show({ mode: "manual" });
  children[0].stdout.emit('{"kind":"ready"}\n');
  await opening;
  children[0].stdout.emit(JSON.stringify({ kind: "draft", token: "crash-token", valueBase64: encodeCaptureText("暂停后仍要保留") }) + "\n");
  assert.deepEqual(drafts, ["暂停后仍要保留"]);
  children[0].emit("exit");
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(children.length, 2);
  children[1].stdout.emit('{"kind":"ready"}\n');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(children[1].stdin.chunks[0].includes(encodeCaptureText("暂停后仍要保留")));
  controller.dispose();
});

test("Todo title requests defaults without submitting; schedule IPC survives refocus and a host crash", async () => {
  const children: FakeChild[] = [];
  const submissions: FocusedFlashnoteSubmitEvent[] = [];
  const drafts: any[] = [];
  const runtime = { env: {}, spawn: () => { const child = new FakeChild(); children.push(child); return child; } };
  const controller = new FlashnoteCaptureWindowController(runtime, () => "schedule-token", {
    onSubmit: (event) => { submissions.push(event); },
    onDraft: (draft) => { drafts.push(draft); }
  });
  const opening = controller.show({ mode: "manual", target: "todo", initialValue: "整理实验笔记" });
  children[0].stdout.emit('{"kind":"ready"}\n');
  await opening;
  children[0].stdout.emit('{"kind":"todo-schedule","token":"schedule-token"}\n');
  assert.deepEqual(submissions, [], "title Enter cannot reach the write handler");
  const schedule = JSON.parse(children[0].stdin.chunks.at(-1)!);
  assert.equal(schedule.kind, "todo-schedule");
  assert.match(schedule.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(schedule.time, /^\d{2}:\d{2}$/);
  const todoReminder = { date: "2026-10-08", time: "09:00" };
  children[0].stdout.emit(JSON.stringify({ kind: "draft", token: "schedule-token", target: "todo", valueBase64: encodeCaptureText("整理实验笔记"), todoReminder }) + "\n");
  assert.deepEqual(drafts[0].todoReminder, todoReminder);
  await controller.show({ mode: "manual" });
  assert.deepEqual(JSON.parse(children[0].stdin.chunks.at(-1)!).todoReminder, todoReminder);
  children[0].emit("exit");
  await new Promise((resolve) => setTimeout(resolve, 150));
  children[1].stdout.emit('{"kind":"ready"}\n');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(JSON.parse(children[1].stdin.chunks.at(-1)!).todoReminder, todoReminder);
  children[1].stdout.emit(JSON.stringify({ kind: "submit", token: "schedule-token", target: "todo", valueBase64: encodeCaptureText("整理实验笔记"), date: todoReminder.date, reminderAt: `${todoReminder.date} ${todoReminder.time}` }) + "\n");
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].date, "2026-10-08");
  assert.equal(submissions[0].reminderAt, "2026-10-08 09:00");
  controller.dispose();
});

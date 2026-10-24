import assert from "node:assert/strict";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { access, mkdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFocusedFlashnoteHelperStore, FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, encodeCaptureText, type FlashnoteCaptureMode, type FocusedFlashnoteHelperFileSystem } from "../src/actions/focused-flashnote-capture.ts";

const smokeHelperRoot = join(tmpdir(), "smart-workspace-capture-smoke");
let smokeHelperPath: string | undefined;

test("reminder capture is centered, takes text focus, moves the pointer into the input, and restores it on exit", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$anchorWindow=\{[^}]*\$window\.Left=.*\(\(\$work\.Width\/\$scale\)-\$window\.ActualWidth\)\/2/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.ShowActivated=\$true/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /if\(-not \$script:sessionOpen\)\{return\}/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$script:mode -eq 'reminder' -and -not \$script:cursorMoved/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /PointToScreen/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\[Windows\.Forms\.Cursor\]::Position=\[Drawing\.Point\]::new\(\[int\]\$script:restoreCursorX,\[int\]\$script:restoreCursorY\)/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.Left=\(\$work\.Right\/\$scale\)-\$window\.ActualWidth-\$margin/);
});

async function ensureSmokeHelper(): Promise<string> {
  if (smokeHelperPath) return smokeHelperPath;
  const fileSystem: FocusedFlashnoteHelperFileSystem = { mkdir, access, writeFile, rename, unlink };
  const store = createFocusedFlashnoteHelperStore({ tempRoot: smokeHelperRoot, fileSystem, joinPath: join, createHash, processId: process.pid });
  smokeHelperPath = (await store.ensure(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT)).path;
  return smokeHelperPath;
}

async function runWindowProbe(mode: FlashnoteCaptureMode, title = "有奏报来呈奏", body = "济之吾皇，案头暂歇，不妨记下当下。"): Promise<Record<string, unknown>> {
  const helperPath = await ensureSmokeHelper();
  const child = spawnSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", helperPath
  ], {
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
    env: {
      ...process.env,
      SMART_CAPTURE_SELF_TEST: "1",
      SMART_CAPTURE_TOKEN: `windows-self-test-${mode}`,
      SMART_CAPTURE_MODE: mode,
      SMART_CAPTURE_SOURCE: mode === "manual" ? "global-shortcut" : "notification",
      SMART_CAPTURE_TITLE_BASE64: encodeCaptureText(title),
      SMART_CAPTURE_BODY_BASE64: encodeCaptureText(body),
      SMART_CAPTURE_HINT_BASE64: encodeCaptureText("此刻所行所思……"),
      SMART_CAPTURE_IMAGE_BASE64: encodeCaptureText(""),
      SMART_CAPTURE_INITIAL_BASE64: encodeCaptureText(""),
      SMART_CAPTURE_ERROR_BASE64: encodeCaptureText("")
    }
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const preShowLine = child.stdout.split(/\r?\n/).find((item) => item.includes('"kind":"pre-show"'));
  const focusLine = child.stdout.split(/\r?\n/).find((item) => item.includes('"kind":"focus-acquired"') || item.includes('"kind":"focus-failed"'));
  const line = child.stdout.split(/\r?\n/).find((item) => item.includes('"kind":"selftest"'));
  assert.ok(line, child.stdout);
  const result = JSON.parse(line) as Record<string, unknown>;
  assert.ok(preShowLine, child.stdout);
  result.preShow = JSON.parse(preShowLine);
  if (focusLine) result.focusProbe = JSON.parse(focusLine);
  return result;
}

test("real Windows WPF helper gives manual and reminder captures input focus in one compact TopMost window", {
  skip: process.platform !== "win32" || process.env.SWS_WINDOWS_UI_SELF_TEST !== "1"
}, async () => {
  const manual = await runWindowProbe("manual");
  assert.equal(manual.mode, "manual");
  assert.equal(manual.focused, true);
  assert.equal(manual.active, true);
  assert.equal(manual.topmost, true);
  assert.equal(manual.showInTaskbar, false);
  assert.equal(manual.insideMonitor, true);
  assert.ok(Number(manual.width) >= 520 && Number(manual.width) <= 600, String(manual.width));
  assert.ok(Number(manual.height) >= 130 && Number(manual.height) <= 300, String(manual.height));
  const focus = manual.focusProbe as Record<string, unknown>;
  assert.equal(focus.kind, "focus-acquired");
  // In the CI/desktop harness powershell is launched with windowsHide=true;
  // Windows may report no global foreground HWND (0) even though WPF reports
  // an active window and the TextBox owns keyboard focus.
  assert.ok(focus.foreground === 0 || focus.hwnd === focus.foreground);
  assert.equal(focus.active, true);
  assert.equal(focus.keyboardFocus, true);

  const reminder = await runWindowProbe("reminder");
  assert.equal(reminder.mode, "reminder");
  assert.equal(reminder.focused, true);
  assert.equal(reminder.active, true);
  const reminderFocus = reminder.focusProbe as Record<string, unknown>;
  assert.equal(reminderFocus.kind, "focus-acquired");
  assert.equal(reminderFocus.keyboardFocus, true);
  assert.equal(reminder.topmost, true);
  assert.equal(reminder.showInTaskbar, false);
  assert.equal(reminder.insideMonitor, true);
  assert.ok(Number(reminder.width) >= 520 && Number(reminder.width) <= 600, String(reminder.width));
  assert.ok(Number(reminder.height) >= 130 && Number(reminder.height) <= 300, String(reminder.height));

  const emptyTitle = await runWindowProbe("reminder", "", "");
  assert.equal(emptyTitle.headingVisible, false);
  assert.equal(emptyTitle.messageVisible, false);
  assert.ok(Number(emptyTitle.height) < Number(reminder.height), `${emptyTitle.height} !< ${reminder.height}`);
});

test("real Windows WPF helper keeps the window alive for failure and accepts verified success over stdin", {
  skip: process.platform !== "win32" || process.env.SWS_WINDOWS_UI_SELF_TEST !== "1"
}, async () => {
  const localAppData = join(tmpdir(), "sws-capture-ipc-self-test");
  await mkdir(localAppData, { recursive: true });
  const helperPath = await ensureSmokeHelper();
  const token = "windows-ipc-self-test";
  const states: string[] = [];
  const geometry: Array<{ state: string; height: number; left: number; top: number }> = [];
  const child = spawn("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", helperPath
  ], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      LOCALAPPDATA: localAppData,
      SMART_CAPTURE_IPC_SELF_TEST: "1",
      SMART_CAPTURE_TOKEN: token,
      SMART_CAPTURE_MODE: "manual",
      SMART_CAPTURE_SOURCE: "global-shortcut",
      SMART_CAPTURE_TITLE_BASE64: encodeCaptureText("有奏报来呈奏"),
      SMART_CAPTURE_BODY_BASE64: encodeCaptureText("验证双向写入反馈。"),
      SMART_CAPTURE_HINT_BASE64: encodeCaptureText("此刻所行所思……"),
      SMART_CAPTURE_IMAGE_BASE64: encodeCaptureText(""),
      SMART_CAPTURE_INITIAL_BASE64: encodeCaptureText("原文必须保留"),
      SMART_CAPTURE_ERROR_BASE64: encodeCaptureText("")
    }
  });
  let stdout = "";
  let transcript = "";
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const result = new Promise<number | null>((resolvePromise, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`WPF IPC self-test timed out: ${stderr}\n${transcript}\n${stdout}`));
    }, 15_000);
    child.stdout.on("data", (chunk) => {
      transcript += String(chunk);
      stdout += String(chunk);
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const payload = JSON.parse(line) as { kind?: string; state?: string };
        if (payload.kind === "submit") {
          child.stdin.write(`${JSON.stringify({
            kind: "failure", token, messageBase64: encodeCaptureText("⚠ 未能写入 · 原文已保留，可重新提交")
          })}\n`);
        } else if (payload.kind === "state" && payload.state === "failure") {
          states.push("failure");
          child.stdin.write(`${JSON.stringify({
            kind: "success", token, messageBase64: encodeCaptureText("✓ 已写入 · 11:13")
          })}\n`);
        } else if (payload.kind === "state" && payload.state) {
          states.push(payload.state);
          if (["success", "success-hold"].includes(payload.state)) {
            const sized = payload as { state: string; height: number; left: number; top: number };
            geometry.push({ state: sized.state, height: sized.height, left: sized.left, top: sized.top });
          }
        }
      }
    });
    child.on("error", reject);
    child.on("exit", (code) => { clearTimeout(timeout); resolvePromise(code); });
  });
  try {
    assert.equal(await result, 0, stderr);
    assert.deepEqual(states, ["failure", "success", "success-hold", "success-exit", "hidden"]);
    assert.equal(geometry.length, 2);
    assert.deepEqual(geometry[1], { ...geometry[0], state: "success-hold" });
  } finally {
    await rm(localAppData, { recursive: true, force: true });
  }
});

test("real Windows WPF motion probe reports anchored first frame and fixed HWND lifecycle", {
  skip: process.platform !== "win32" || process.env.SWS_WINDOWS_UI_SELF_TEST !== "1"
}, async () => {
  const probe = await runWindowProbe("manual");
  assert.equal(probe.insideMonitor, true);
  const preShow = probe.preShow as Record<string, unknown>;
  assert.equal(preShow.kind, "pre-show");
  assert.ok(Number(preShow.left) >= 0 && Number(preShow.top) >= 0);
  assert.ok(Number(probe.width) >= 520 && Number(probe.width) <= 600, String(probe.width));
  assert.ok(Number(probe.height) >= 130 && Number(probe.height) <= 300);
});

test("real WPF Todo wizard keeps watermark out of Text, guards IME Enter, and retries failures with Enter and button", {
  skip: process.platform !== "win32" || process.env.SWS_WINDOWS_UI_SELF_TEST !== "1"
}, async () => {
  const probeScript = String.raw`
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class CaptureProbeNative{[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr hwnd,uint message,IntPtr wParam,IntPtr lParam);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr hwnd);}'
function Assert-CaptureProbe{param($ok,$label)if(-not $ok){throw $label}}
function Invoke-CaptureProbeKey{param($key,$up=$false,$ime=$false)$args=[Windows.Input.KeyEventArgs]::new([Windows.Input.Keyboard]::PrimaryDevice,[Windows.PresentationSource]::FromVisual($window),0,$key);if($ime){$markIme=[Windows.Input.KeyEventArgs].GetMethod('MarkImeProcessed',[Reflection.BindingFlags]'Instance,NonPublic');$markIme.Invoke($args,@())|Out-Null};$args.RoutedEvent=if($up){[Windows.Input.Keyboard]::PreviewKeyUpEvent}else{[Windows.Input.Keyboard]::PreviewKeyDownEvent};$script:captureBox.RaiseEvent($args)}
function Send-CaptureProbeEnter{[CaptureProbeNative]::PostMessage($script:captureHwnd,0x100,[IntPtr]13,[IntPtr]0x001C0001)|Out-Null;[CaptureProbeNative]::PostMessage($script:captureHwnd,0x101,[IntPtr]13,[IntPtr]::new(3223060481))|Out-Null}
&$applyCommand ([pscustomobject]@{kind='show';token='todo-wizard-probe';mode='manual';source='global-shortcut';target='flashnote';initialValueBase64='';hintBase64=$env:SMART_CAPTURE_HINT_BASE64})
$script:probePhase=0;$script:probeFailures=0;$script:probeTicks=0
$probeHost=[Windows.Window]::new();$probeHost.Title='Hidden host probe';$probeHost.ShowInTaskbar=$false;$probeHostHwnd=([Windows.Interop.WindowInteropHelper]::new($probeHost)).EnsureHandle()
$probeTimer=[Windows.Threading.DispatcherTimer]::new();$probeTimer.Interval=[TimeSpan]::FromMilliseconds(200)
$probeTimer.Add_Tick({try{
  $script:probeTicks++;if($script:probeTicks -gt 60){throw 'probe phase timed out'}
  switch($script:probePhase){
    0 {
      Assert-CaptureProbe ($targetButtons.Count -eq 2) 'manual choices'
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Tab)
      Assert-CaptureProbe ($script:target -eq 'todo' -and $box.Text -eq '' -and $hint.Visibility -eq 'Visible') 'todo watermark'
      Assert-CaptureProbe (-not $box.AcceptsReturn) 'Todo title never accepts a newline'
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Tab)
      Assert-CaptureProbe ($script:target -eq 'flashnote') 'two item loop'
      Assert-CaptureProbe ($box.AcceptsReturn) 'flashnote keeps multiline input'
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Tab)
      $box.Text='整理实验笔记'
      Assert-CaptureProbe ($hint.Visibility -eq 'Collapsed') 'watermark after typing'
      Invoke-CaptureProbeKey ([Windows.Input.Key]::N) $false $true
      Invoke-CaptureProbeKey ([Windows.Input.Key]::N) $true
      Assert-CaptureProbe (-not $script:imeEnterHeld) 'IME letter keyup must not leave Enter blocked'
      $composition=[Windows.Input.TextComposition]::new([Windows.Input.InputManager]::Current,$box,'中文')
      $compositionEvent=[Windows.Input.TextCompositionEventArgs]::new([Windows.Input.Keyboard]::PrimaryDevice,$composition)
      $compositionEvent.RoutedEvent=[Windows.Input.TextCompositionManager]::PreviewTextInputStartEvent;$window.RaiseEvent($compositionEvent)
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return)
      Assert-CaptureProbe ($script:todoStage -eq 'title' -and -not $script:scheduleRequested -and -not $script:submitted) 'IME title Enter'
      $compositionEvent.RoutedEvent=[Windows.Input.TextCompositionManager]::PreviewTextInputEvent;$window.RaiseEvent($compositionEvent)
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return)
      Assert-CaptureProbe ($script:todoStage -eq 'title' -and -not $script:scheduleRequested) 'IME completion Enter'
      $script:probePhase=1
    }
    1 {
      Send-CaptureProbeEnter
      Assert-CaptureProbe (-not $script:submitted) 'title Enter is not submit'
      &$emit @{kind='probe';state='title-enter';title=$box.Text;todoStage=$script:todoStage}
      $script:probePhase=2
    }
    2 {
      if($script:todoStage -ne 'schedule'){return}
      Assert-CaptureProbe ($box.Text -eq '整理实验笔记') 'native Enter advances without newline'
      Assert-CaptureProbe ($dateBox.Text -eq '2026-10-08' -and $timeBox.Text -eq '00:15') 'received local defaults'
      if($env:SWS_CAPTURE_QA_DIR){$window.UpdateLayout();$bitmap=[Windows.Media.Imaging.RenderTargetBitmap]::new([int]$window.ActualWidth,[int]$window.ActualHeight,96,96,[Windows.Media.PixelFormats]::Pbgra32);$bitmap.Render($window);$encoder=[Windows.Media.Imaging.PngBitmapEncoder]::new();$encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap));$stream=[IO.File]::Create((Join-Path $env:SWS_CAPTURE_QA_DIR 'quick-capture-todo-schedule.png'));try{$encoder.Save($stream)}finally{$stream.Dispose()}}
      $script:imeComposing=$true;Invoke-CaptureProbeKey ([Windows.Input.Key]::Return)
      Assert-CaptureProbe (-not $script:submitted) 'IME schedule Enter'
      $script:imeComposing=$false
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return) $false $true
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return)
      Assert-CaptureProbe (-not $script:submitted) 'IME processed Enter'
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return) $true
      Assert-CaptureProbe (-not $script:imeEnterHeld) 'IME Return keyup releases submission guard'
      $dateBox.Text='2026-10-09';$timeBox.Text='09:00';$script:captureBox=$dateBox;Start-SmartWorkspaceManualFocus
      $script:restoreTarget=$probeHostHwnd
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return)
      Assert-CaptureProbe ($script:submitted -and -not $dateBox.IsEnabled) 'final Enter submits'
      $script:probePhase=3
    }
    3 {
      if(-not $script:failed){return}
      Assert-CaptureProbe ($script:todoStage -eq 'schedule' -and $box.Text -eq '整理实验笔记' -and $dateBox.Text -eq '2026-10-09' -and $timeBox.Text -eq '09:00') 'failure preserves all fields'
      Assert-CaptureProbe ($box.IsEnabled -and $dateBox.IsEnabled -and $timeBox.IsEnabled -and $submitButton.IsEnabled -and $inputLayer.Opacity -eq 1 -and $window.IsVisible -and (Test-SmartWorkspaceFocus)) 'failure editable visible focused'
      Invoke-CaptureProbeKey ([Windows.Input.Key]::Return)
      Assert-CaptureProbe ($script:submitted) 'Enter retries without clicking input'
      $script:probePhase=4
    }
    4 {
      if(-not $script:failed){return}
      $submitButton.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Primitives.ButtonBase]::ClickEvent))
      Assert-CaptureProbe ($script:submitted) 'button retries same submit'
      $script:probePhase=5
    }
    5 {
      if($script:sessionOpen){return}
      Assert-CaptureProbe (-not [CaptureProbeNative]::IsWindowVisible($probeHostHwnd)) 'manual create must not open hidden host'
      $probeHost.Close()
      $script:probeCursorBefore=[Windows.Forms.Cursor]::Position
      &$applyCommand ([pscustomobject]@{kind='show';token='reminder-after-todo';mode='reminder';source='notification';target='flashnote';initialValueBase64='';hintBase64=$env:SMART_CAPTURE_HINT_BASE64})
      $script:probePhase=6
    }
    6 {
      Assert-CaptureProbe ($script:mode -eq 'reminder' -and $script:target -eq 'flashnote' -and $scheduleRow.Visibility -eq 'Collapsed' -and $selectorButton.Visibility -eq 'Collapsed') 'reminder after Todo shell reuse'
      Assert-CaptureProbe ($script:cursorMoved -and (Test-SmartWorkspaceFocus)) 'reminder takes text focus and pointer'
      &$applyCommand ([pscustomobject]@{kind='success';token='reminder-after-todo';messageBase64=''})
      $script:probePhase=7
    }
    7 {
      if($script:sessionOpen){return}
      $restoredCursor=[Windows.Forms.Cursor]::Position
      Assert-CaptureProbe ($restoredCursor.X -eq $script:probeCursorBefore.X -and $restoredCursor.Y -eq $script:probeCursorBefore.Y) 'reminder restores pointer on exit'
      &$emit @{kind='probe';state='complete'};$probeTimer.Stop();$window.Dispatcher.BeginInvokeShutdown([Windows.Threading.DispatcherPriority]::Background)
    }
  }
}catch{&$emit @{kind='probe-error';message=[string]$_};$probeTimer.Stop();$window.Dispatcher.BeginInvokeShutdown([Windows.Threading.DispatcherPriority]::Background)}})
$probeTimer.Start()
`;
  const helper = FOCUSED_FLASHNOTE_CAPTURE_SCRIPT.replace("[Windows.Threading.Dispatcher]::Run()", `${probeScript}\n[Windows.Threading.Dispatcher]::Run()`);
  const store = createFocusedFlashnoteHelperStore({ tempRoot: smokeHelperRoot, fileSystem: { mkdir, access, writeFile, rename, unlink }, joinPath: join, createHash, processId: process.pid });
  const helperPath = (await store.ensure(helper)).path;
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", helperPath], {
    windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, SMART_CAPTURE_HINT_BASE64: encodeCaptureText("此刻所行所思……") }
  });
  let buffer = "", stderr = "", transcript = "";
  const submissions: any[] = [], failures: any[] = [], probes: any[] = [], drafts: any[] = [];
  child.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const result = new Promise<number | null>((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill(); reject(new Error(`Todo WPF probe timed out: ${stderr}\n${transcript}`)); }, 20_000);
    child.on("error", reject);
    child.on("exit", (code) => { clearTimeout(timeout); resolve(code); });
    child.stdout.on("data", (chunk) => {
      buffer += String(chunk); transcript += String(chunk);
      const lines = buffer.split(/\r?\n/); buffer = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const message = JSON.parse(line);
        if (message.kind === "todo-schedule") {
          child.stdin.write(JSON.stringify({ kind: "todo-schedule", token: message.token, date: "2026-10-08", time: "00:15" }) + "\n");
        } else if (message.kind === "submit") {
          submissions.push(message);
          child.stdin.write(JSON.stringify({ kind: submissions.length < 3 ? "failure" : "success", token: message.token, messageBase64: encodeCaptureText(submissions.length < 3 ? "模拟写入失败，原文已保留" : "已创建待办") }) + "\n");
        } else if (message.kind === "state" && message.state === "failure") failures.push(message);
        else if (message.kind === "probe" || message.kind === "probe-error") probes.push(message);
        else if (message.kind === "draft") drafts.push(message);
      }
    });
  });
  try {
    assert.equal(await result, 0, transcript + stderr);
    assert.deepEqual(probes.map((message) => message.state ?? message.message), ["title-enter", "complete"], transcript + stderr);
    assert.equal(submissions.length, 3, transcript);
    for (const submit of submissions) {
      assert.equal(submit.date, "2026-10-09");
      assert.equal(submit.reminderAt, "2026-10-09 09:00");
      assert.equal(submit.valueBase64, encodeCaptureText("整理实验笔记"));
    }
    assert.equal(failures.length, 2);
    for (const failure of failures) {
      assert.equal(failure.focused, true);
      assert.equal(failure.enabled, true);
      assert.equal(failure.inputOpacity, 1);
      assert.equal(failure.todoStage, "schedule");
    }
    assert.ok(drafts.every((draft) => draft.valueBase64 !== encodeCaptureText("接下来要做什么？")));
    assert.ok(drafts.some((draft) => draft.valueBase64 === encodeCaptureText("")), "switching empty mode keeps real Text empty");
  } finally { child.kill(); }
});

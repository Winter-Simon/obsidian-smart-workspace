import assert from "node:assert/strict";
import test from "node:test";
import { FOCUSED_FLASHNOTE_CAPTURE_SCRIPT } from "../src/actions/focused-flashnote-capture.ts";

test("0.17 Quick Capture static shell is compact, custom-templated and hides manual heading", () => {
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$window\.Width=580;\$window\.MinHeight=170/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$card\.CornerRadius='16'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$boxBorder\.CornerRadius='12'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$box\.Padding='16,10,10,10'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$hint\.Margin='20,10,10,10'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$submitButton\.Width=68;\$submitButton\.Height=35/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$buttonTemplate=\[Windows\.Controls\.ControlTemplate\]::new/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$primaryTemplate=\[Windows\.Controls\.ControlTemplate\]::new/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$selectorButton\.Template=\$buttonTemplate/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$targetButtons\.Values\|ForEach-Object\{\$_.Template=\$buttonTemplate\}/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$closeButton\.FocusVisualStyle=\$null/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$selectorButton\.FocusVisualStyle=\$null/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$heading\.Visibility=if\(\$script:mode -eq 'manual'/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /targetPlaceholders=@\{flashnote='此刻所行所思……';todo='接下来要做什么？';record='刚刚发生了什么？'\}/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /placeholderActive|updatingPlaceholder|setPlaceholder|clearPlaceholder/);
  assert.doesNotMatch(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /@\('flashnote','todo','record'\)/);
  assert.match(FOCUSED_FLASHNOTE_CAPTURE_SCRIPT, /\$inputOverlay\.Children\.Add\(\$hint\)/);
});

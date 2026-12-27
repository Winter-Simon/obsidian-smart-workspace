import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { projectLink } = await runtime(['render/project-context-links']);
test('Project links retain relative paths, Chinese headings and block IDs', () => {
  for (const [raw, ref] of [['./现场%20记录.md#周末', './现场 记录.md#周末'],
    ['#当前小节', '#当前小节'], ['材料#^abc', '材料#^abc'], ['../%E6%89%8B%E8%AE%B0.md', '../手记.md'],
    ['100% 报告', '100% 报告']]) {
    assert.deepEqual(projectLink(raw), { kind: 'note', ref });
  }
});
test('Web links preserve parentheses, queries, escapes and fragments', () => {
  for (const url of ['https://example.invalid/portal_(new)?from=week&lang=zh#login',
    'http://example.invalid/100%25?q=one%20two#destination']) {
    assert.deepEqual(projectLink(url), { kind: 'web', href: url });
  }
});
test('A project link cannot launch arbitrary protocols or network shares', () => {
  for (const raw of ['', '   ', 'https://', 'file:///C:/test', 'javascript:alert(1)', 'data:,bad',
    'obsidian://open', '//example.invalid/x', '\\\\host\\path', '%2F%2Fhost/x', '%00note', 'file%3Awrong',
    'https://example.invalid/\nnext', 'cmd:something']) assert.equal(projectLink(raw), null, raw);
});

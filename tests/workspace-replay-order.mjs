import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './support/runtime.mjs';

const { replayOrder, TodoConflictError } = await runtime(['todo/replay-order', 'todo/transactions']);
const command = (eventId, ...parents) => Object.freeze({ eventId, parents: Object.freeze(parents) });
const ids = commands => commands.map(command => command.eventId);

test('a newly ready earlier ID wins immediately without turning legacy Project order into a parent', () => {
  const source = Object.freeze([
    command('a', 'c'), command('b', 'old'), command('c', 'b'),
    command('d'), command('e', 'a', 'b'), command('f'),
  ]);
  const prior = new Set(['old']);
  const constraints = new Map([['b', new Set(['old', 'd'])], ['c', new Set(['b'])]]);
  const ordered = replayOrder(source, prior, constraints);
  assert.deepEqual(ids(ordered), ['d', 'b', 'c', 'a', 'e', 'f']);
  assert.equal(ordered[1], source[1]);
  assert.deepEqual(ordered[1].parents, ['old']);
  assert.deepEqual([...prior], ['old']);
  assert.deepEqual([...constraints.get('b')], ['old', 'd']);
});

test('missing dependencies and cycles reject the entire batch, including a cycle through a legacy constraint', () => {
  for (const [rows, extra] of [
    [[command('a', 'gone')], []],
    [[command('a'), command('b', 'c'), command('c', 'b')], []],
    [[command('a'), command('b', 'a')], [['a', new Set(['b'])]]],
    [[command('a')], [['a', new Set(['gone'])]]],
  ]) {
    const prior = new Set(['prior']);
    assert.throws(() => replayOrder(rows, prior, new Map(extra)), TodoConflictError);
    assert.deepEqual([...prior], ['prior']);
  }
});

test('random command IDs and mixed prerequisites preserve the original first-ready order', () => {
  let seed = 20261230;
  const pick = n => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n);
  for (let run = 0; run < 100; run++) {
    const order = Array.from({ length: 4 + pick(100) }, (_, i) => 'task-' + i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const extra = new Map();
    const byId = order.map((id, i) => {
      const previous = () => { const j = pick(i + 1); return j < i ? order[j] : 'old'; };
      const links = () => new Set(Array.from({ length: pick(4) }, previous));
      if (i && pick(3) === 0) extra.set(id, links());
      return command(id, ...links());
    }).sort((a, b) => a.eventId < b.eventId ? -1 : 1);
    const known = new Set(['old']), pending = byId.slice(), reference = [];
    while (pending.length) {
      const next = pending.findIndex(row =>
        [...row.parents, ...(extra.get(row.eventId) ?? [])].every(id => known.has(id)));
      assert.notEqual(next, -1);
      const [row] = pending.splice(next, 1);
      known.add(row.eventId);
      reference.push(row.eventId);
    }
    assert.deepEqual(ids(replayOrder(byId, new Set(['old']), extra)), reference);
  }
});

test('a long reverse-ID history is ordered without repeatedly scanning all blocked commands', () => {
  const length = 2000;
  let reads = 0;
  const id = i => String(i).padStart(5, '0');
  const input = Array.from({ length }, (_, i) => {
    const dependencies = i ? [id(length - i)] : [];
    return Object.freeze({
      eventId: id(length - 1 - i),
      get parents() { reads++; return dependencies; },
    });
  });
  const actual = replayOrder(input.slice().reverse(), new Set(), new Map());
  assert.deepEqual(ids(actual), ids(input));
  assert.ok(reads <= 4 * length, 'excessive dependency reads for a single chain: ' + reads);
});

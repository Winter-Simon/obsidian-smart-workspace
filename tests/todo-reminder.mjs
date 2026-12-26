import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtime } from './support/runtime.mjs';

const { initialTodoReminder, isFutureTodoReminder, defaultQuickCaptureTodoReminder } =
  await runtime(['data/todo-reminder']);

test('New reminders take the local event day, including across months and years', () => {
  const now = new Date(2026, 11, 26, 16, 24);
  for (const date of ['2026-12-26', '2026-12-27', '2027-01-01', '2028-02-29']) {
    assert.deepEqual(initialTodoReminder(now, date), { date, time: '17:00' });
  }
});

test('An explicit future reminder survives reopening even when it precedes the event', () => {
  const now = new Date(2026, 11, 26, 16, 24);
  assert.deepEqual(initialTodoReminder(now, '2027-01-01', '2026-12-30 08:15'),
    { date: '2026-12-30', time: '08:15' });
  assert.deepEqual(initialTodoReminder(now, null, '2027-01-02 10:35'),
    { date: '2027-01-02', time: '10:35' });
  for (const stale of ['2026-12-26 16:24', '2026-12-24 15:00', '2027-02-29 09:30']) {
    assert.deepEqual(initialTodoReminder(now, '2027-01-01', stale), { date: '2027-01-01', time: '17:00' });
  }
});

test('A past or missing event date never produces an expired reminder', () => {
  const now = new Date(2026, 11, 26, 16, 0);
  for (const date of [null, '2026-12-23', '2027-02-29']) {
    assert.deepEqual(initialTodoReminder(now, date), { date: '2026-12-26', time: '17:00' });
  }
  assert.equal(isFutureTodoReminder('2026-12-26 16:00', now), false);
  assert.equal(isFutureTodoReminder('2026-12-26 16:01', now), true);
});

test('Midnight rollover keeps later event days and the independent quick capture delay', () => {
  const now = new Date(2026, 11, 31, 23, 40);
  for (const date of [null, '2026-12-31', '2027-01-01']) {
    assert.deepEqual(initialTodoReminder(now, date), { date: '2027-01-01', time: '00:00' });
  }
  assert.deepEqual(initialTodoReminder(now, '2027-01-05'), { date: '2027-01-05', time: '00:00' });
  assert.deepEqual(defaultQuickCaptureTodoReminder(now), { date: '2027-01-01', time: '00:10' });
});

test('Editing only a sender name enables the sender Save button and leaves connection drafts alone', async () => {
  const { bindReminderDraft } = await runtime(['render/reminder-settings-draft']);
  const sender = new EventTarget(), other = new EventTarget(), recipient = new EventTarget();
  const host = new EventTarget();
  const saveDelivery = {}, saveSmtp = {};
  const delivery = bindReminderDraft(saveDelivery, [recipient, sender, other]);
  const smtp = bindReminderDraft(saveSmtp, [host]);
  assert.equal(saveDelivery.disabled, true);
  assert.equal(saveSmtp.disabled, true);
  for (const field of [sender, other, recipient]) {
    field.dispatchEvent(new Event('input'));
    assert.equal(saveDelivery.disabled, false);
    assert.equal(saveSmtp.disabled, true);
    await delivery.save(async () => {});
    assert.equal(saveDelivery.disabled, true);
  }
  host.dispatchEvent(new Event('change'));
  sender.dispatchEvent(new Event('input'));
  await delivery.save(async () => {});
  assert.equal(saveDelivery.disabled, true);
  assert.equal(saveSmtp.disabled, false);
  assert.equal(smtp.dirty, true);
});

test('A later edit or failed save keeps the draft available for retry without duplicate writes', async () => {
  const { bindReminderDraft } = await runtime(['render/reminder-settings-draft']);
  const field = new EventTarget(), button = {};
  const draft = bindReminderDraft(button, [field]);
  field.dispatchEvent(new Event('input'));
  await draft.save(async () => {
    assert.equal(button.disabled, true);
    field.dispatchEvent(new Event('input'));
    assert.equal(button.disabled, true);
    await draft.save(assert.fail);
  });
  assert.equal(button.disabled, false);
  assert.equal(draft.dirty, true);
  await assert.rejects(draft.save(async () => { throw Error('failed'); }));
  assert.equal(button.disabled, false);
  await draft.save(async () => {});
  assert.equal(button.disabled, true);
  assert.equal(draft.dirty, false);
});

test('Re-verification keeps a pending sender edit reachable without enabling other mail settings', async () => {
  const { reminderFormAccess } = await runtime(['render/reminder-settings-draft']);
  const access = (state, flags = {}, enabled = true) => reminderFormAccess(enabled, state, {
    smtpDirty: false, deliveryDirty: false, testing: false, ...flags,
  });
  assert.deepEqual(access('connected'), { sender: true, extras: true, test: true });
  assert.deepEqual(access('needs-test'), { sender: false, extras: false, test: true });
  for (const state of ['needs-test', 'needs-credential', 'not-configured']) {
    assert.deepEqual(access(state, { deliveryDirty: true }), { sender: true, extras: false, test: false });
    assert.equal(access(state).sender, false);
  }
  for (const flags of [{ smtpDirty: true }, { deliveryDirty: true }, { testing: true }]) {
    assert.equal(access('connected', flags).test, false);
  }
  assert.deepEqual(access('connected', { deliveryDirty: true }, false), { sender: false, extras: false, test: false });
});

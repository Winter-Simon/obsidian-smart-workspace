import type { ReminderConnectionStatus } from '../todo/reminder-service';

export function reminderFormAccess(enabled: boolean, state: ReminderConnectionStatus['state'],
  { smtpDirty, deliveryDirty, testing }: { smtpDirty: boolean; deliveryDirty: boolean; testing: boolean }) {
  const connected = state === 'connected';
  return {
    // Saving a new SMTP server can invalidate verification mid-edit. Finish
    // the sender draft before allowing a test to the saved recipient.
    sender: enabled && (connected || deliveryDirty),
    extras: enabled && connected,
    test: enabled && (connected || state === 'needs-test') && !testing && !smtpDirty && !deliveryDirty,
  };
}

/** Keep the SMTP and sender forms independent. An async save only acknowledges
 * the revision it actually read, even if the user keeps typing. */
export function bindReminderDraft(button: HTMLButtonElement, fields: EventTarget[], onEdit?: () => void) {
  let revision = 0, saved = 0, saving = false;
  const sync = () => { button.disabled = saving || saved === revision; };
  const edit = () => {
    revision++;
    sync();
    onEdit?.();
  };
  for (const field of fields) {
    field.addEventListener('input', edit);
    field.addEventListener('change', edit);
  }
  sync();
  return {
    get dirty() { return saved !== revision; },
    get saving() { return saving; },
    async save(commit: () => Promise<void>) {
      if (saving || saved === revision) return;
      const snapshot = revision;
      saving = true;
      sync();
      try {
        await commit();
        saved = snapshot;
      } finally {
        saving = false;
        sync();
      }
    },
  };
}

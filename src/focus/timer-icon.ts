import { t } from '../i18n/messages';

export function normalizeTimerImage(value: unknown): string {
  return typeof value === 'string' && value.length <= 40000 &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value) ? value : '';
}

export async function importTimerImage(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error(t('settings.iconFormats'));
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error(t('settings.iconReadFailed')); });
  try {
    const size = 64;
    const canvas = createFragment().createEl('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('settings.iconReadFailed'));
    const scale = Math.min(size / bitmap.width, size / bitmap.height);
    const width = bitmap.width * scale, height = bitmap.height * scale;
    ctx.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
    const result = normalizeTimerImage(canvas.toDataURL('image/png'));
    if (!result) throw new Error(t('settings.iconReadFailed'));
    return result;
  } finally { bitmap.close(); }
}

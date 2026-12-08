export function normalizeTimerImage(value: unknown): string {
  return typeof value === 'string' && value.length <= 40000 &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value) ? value : '';
}

export async function importTimerImage(file: File, doc: Document): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error('请选择 5 MB 以内的 PNG、JPEG 或 WebP 图片。');
  const bitmap = await createImageBitmap(file);
  try {
    const size = 64;
    const canvas = doc.createDocumentFragment().createEl('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法处理图片，请重试。');
    const scale = Math.min(size / bitmap.width, size / bitmap.height);
    const width = bitmap.width * scale, height = bitmap.height * scale;
    ctx.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
    const result = normalizeTimerImage(canvas.toDataURL('image/png'));
    if (!result) throw new Error('无法生成番茄钟图标。');
    return result;
  } finally { bitmap.close(); }
}

// Use the same display precision in the editor, record calendar and chart labels.
export const formatProjectReadingNumber = (n: number) => Number(n.toFixed(2)).toLocaleString('zh-CN', { maximumFractionDigits: 2 });

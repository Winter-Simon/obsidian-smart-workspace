import { createHash } from 'node:crypto';

export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const DAILY = '.smart-workspace/daily';

export const JOURNAL = '.smart-workspace/sync/state';
export const SESSIONS = '.smart-workspace/focus/sessions';
export const PROJECTIONS = '.smart-workspace/focus/journal';
export const PROJECTS = '.smart-workspace/projects';

export const reasons = {
  waiting: ['还没有工作台数据。', 'No workspace data yet.'],
  missing: ['本机已有确认记录，工作台目录尚未到达。', 'This device has a confirmed workspace. Its folder is missing.'],
  incomplete: [
    '文件还未收齐，收齐后会自动更新。',
    'The folder is incomplete or contains mixed versions. Wait until transfer finishes.',
  ],
  invalid: [
    '数据或校验记录损坏。请保留原件，核对完整备份。',
    'Invalid data or verification record. Keep both copies and check a complete backup.',
  ],
  locations: [
    '发现多套工作台数据，已保留原件。请分别备份并核对。',
    'Multiple workspaces found. Keep and back up both copies before resolving the issue.',
  ],
  conflict: [
    '目录中有冲突副本或额外文件。请先分开保存各个版本。',
    'Extra files or conflict copies detected. Preserve the versions separately.',
  ],
  foreign: [
    '此路径对应另一个工作台。请分开存放两个工作台。',
    'Another workspace belongs at this path. Keep the workspaces separate.',
  ],
  rollback: [
    '收到的版本早于本机已确认的版本。请等待较新的完整副本。',
    'This copy is older than the local verified version. Wait for the newer copy.',
  ],
  fork: [
    '无法验证两个版本的先后关系。请分别备份后核对，工作台已停止写入。',
    'The versions may have diverged or their shared history is too old to verify. Writes have stopped. Back up both copies for review.',
  ],
  changed: [
    '工作台数据正在更新。请保留草稿，收齐后会自动检查。',
    'Workspace files changed. Keep your drafts while the files are checked automatically.',
  ],
  local: [
    '本机确认记录缺失或损坏。请保留目录，核对本机备份。',
    'Local verification data is missing or damaged. Preserve the folder and check the local backup.',
  ],
  legacy: [
    '未能验证旧工作台。请在原电脑、原库核验并升级，再传输完整的 .smart-workspace。',
    'The older workspace cannot be verified. Upgrade at the original location, then transfer .smart-workspace.',
  ],
  busy: [
    '另一个本机写入尚未完成。请保留文件并在写入结束后重试。',
    'A local write is still pending. Keep the files and retry when it finishes.',
  ],
} as const;
export type PortableCode = keyof typeof reasons;
export class PortableError extends Error {
  constructor(
    readonly code: PortableCode,
    cause?: unknown
  ) {
    super(reasons[code][0], { cause });
  }
  describe(english: boolean): string {
    return reasons[this.code][english ? 1 : 0];
  }
}

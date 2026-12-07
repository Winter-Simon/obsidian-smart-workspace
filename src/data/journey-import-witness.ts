import type { DataAdapter } from 'obsidian';
import { readLegacyImportWitness, publishLegacyImportWitness } from './legacy-import-witness';
import { JOURNEY_BACKUP_FOLDER, JOURNEY_LEDGER_PATH } from './journey-ledger';
const scope = { backupFolder: JOURNEY_BACKUP_FOLDER, storePath: JOURNEY_LEDGER_PATH, label: 'Journey' };
export function readJourneyImportWitness(adapter: DataAdapter, source: string): Promise<string | null> {
  return readLegacyImportWitness(adapter, source, scope);
}
export function publishJourneyImportWitness(adapter: DataAdapter, source: string, sourceRaw: string, backupPath: string): Promise<void> {
  return publishLegacyImportWitness(adapter, source, sourceRaw, backupPath, scope);
}

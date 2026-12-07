import type { JourneyEvent } from "../feedback/types";
import { canonicalJourneyEvents, journeyEventSemanticKey } from "../feedback/journey-key";

export const JOURNEY_LEDGER_PATH = ".smart-workspace/events/journey.jsonl";
export const JOURNEY_BACKUP_FOLDER = ".smart-workspace/backups/journey";
export const JOURNEY_LEDGER_SCHEMA_VERSION = 1;

interface JourneyLedgerLine {
  schemaVersion: 1;
  semanticKey: string;
  event: JourneyEvent;
}

export function parseJourneyLedger(source: string): JourneyEvent[] {
  if (!source.trim()) return [];
  const events = source.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
    let parsed: unknown;
    try { parsed = JSON.parse(line); }
    catch { throw new Error(`Journey ledger 第 ${index + 1} 行不是有效 JSON。`); }
    if (!parsed || typeof parsed !== "object") throw new Error(`Journey ledger 第 ${index + 1} 行格式无效。`);
    const entry = parsed as Partial<JourneyLedgerLine>;
    if (entry.schemaVersion !== JOURNEY_LEDGER_SCHEMA_VERSION || !entry.event) {
      throw new Error(`Journey ledger 第 ${index + 1} 行 schema 无效。`);
    }
    validateJourneyEvent(entry.event, index + 1);
    return entry.event;
  });
  return canonicalJourneyEvents(events);
}

export function serializeJourneyLedger(events: JourneyEvent[]): string {
  return canonicalJourneyEvents(events)
    .map((event) => JSON.stringify({
      schemaVersion: JOURNEY_LEDGER_SCHEMA_VERSION,
      semanticKey: journeyEventSemanticKey(event),
      event
    } satisfies JourneyLedgerLine))
    .join("\n") + (events.length ? "\n" : "");
}

export function mergeJourneyEvent(events: JourneyEvent[], incoming: JourneyEvent, mode: "append" | "upsert"): JourneyEvent[] {
  const semanticKey = journeyEventSemanticKey(incoming);
  const exactIndex = events.findIndex((event) => event.id === incoming.id);
  if (exactIndex >= 0) {
    if (mode === "append") return canonicalJourneyEvents(events);
    const next = [...events];
    next[exactIndex] = incoming;
    return canonicalJourneyEvents(next);
  }
  const semantic = events.filter((event) => journeyEventSemanticKey(event) === semanticKey);
  if (semantic.length) {
    const earliest = [...semantic].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0];
    if (mode === "append") {
      if (incoming.date >= earliest.date) return canonicalJourneyEvents(events);
      return canonicalJourneyEvents([...events.filter((event) => journeyEventSemanticKey(event) !== semanticKey), incoming]);
    }
    const merged: JourneyEvent = {
      ...incoming,
      id: earliest.id,
      date: incoming.date < earliest.date ? incoming.date : earliest.date
    };
    return canonicalJourneyEvents([...events.filter((event) => journeyEventSemanticKey(event) !== semanticKey), merged]);
  }
  return canonicalJourneyEvents([...events, incoming]);
}

export function deleteJourneyLedgerEvent(events: JourneyEvent[], eventId: string): JourneyEvent[] {
  return canonicalJourneyEvents(events.filter((event) => event.id !== eventId));
}

function validateJourneyEvent(event: JourneyEvent, line: number): void {
  if (!event.id || !/^\d{4}-\d{2}-\d{2}$/.test(event.date) || !event.type || !event.title) {
    throw new Error(`Journey ledger 第 ${line} 行事件字段不完整。`);
  }
}

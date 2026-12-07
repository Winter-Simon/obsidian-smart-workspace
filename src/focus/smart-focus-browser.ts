import { isRendererRecord } from "../utils/desktop-runtime";
import * as timers from "node:timers";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { normalizeWebsiteHost, validBrowserKey } from "./smart-focus-rules";

export const SMART_FOCUS_BROWSER_PORT = 47831;
// MV3 workers may be evicted between the 30-second minimum periodic alarms.
// Keep one report fresh across that wake interval; tab events still refresh immediately.
export const SMART_FOCUS_BROWSER_FRESH_MS = 35_000;
export type SmartBrowserApp = "msedge" | "chrome";
export type SmartBrowserEvidence = { app: SmartBrowserApp; host: string | null; fresh: boolean };
export type BrowserBridgeStatus = "off" | "waiting" | "connected" | "unavailable";
const isBrowser = (app: unknown): app is SmartBrowserApp => app === "msedge" || app === "chrome";
const isNonce = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const sign = (key: string, message: string): string => createHmac("sha256", Buffer.from(key, "hex")).update(message).digest("hex");
function verified(key: string, message: string, proof: unknown): boolean {
  return typeof proof === "string" && /^[a-f0-9]{64}$/.test(proof)
    && timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(sign(key, message), "hex"));
}

/** Single-use, phase-scoped grants. Never trust client clock or retain URL/history. */
export class BrowserEvidenceProtocol {
  private readonly grants = new Map<SmartBrowserApp, { nonce: string; at: number }>();
  private readonly reports = new Map<SmartBrowserApp, { host: string | null; at: number }>();
  constructor(private readonly key: string, private readonly now = () => performance.now()) {
    if (!validBrowserKey(key)) throw new Error("Invalid Smart Focus browser pairing key");
  }
  probe(data: Record<string, unknown>): { grant: string; proof: string } | null {
    const { app, nonce, proof } = data;
    if (!isBrowser(app) || !isNonce(nonce) || !verified(this.key, `probe:${app}:${nonce}`, proof)) return null;
    const grant = randomBytes(16).toString("hex");
    this.grants.set(app, { nonce: grant, at: this.now() });
    return { grant, proof: sign(this.key, `grant:${app}:${nonce}:${grant}`) };
  }
  report(data: Record<string, unknown>): boolean {
    const { app, grant, host, proof } = data;
    if (!isBrowser(app) || !isNonce(grant) || (host !== null && (typeof host !== "string" || normalizeWebsiteHost(host) !== host))) return false;
    const issued = this.grants.get(app);
    if (!issued || issued.nonce !== grant || this.now() - issued.at > 2000 ||
        !verified(this.key, `report:${app}:${grant}:${host ?? ""}`, proof)) return false;
    this.grants.delete(app);
    this.reports.set(app, { host, at: this.now() });
    return true;
  }
  evidence(app: string | null): SmartBrowserEvidence | undefined {
    if (!isBrowser(app)) return undefined;
    const report = this.reports.get(app);
    return report && this.now() - report.at < SMART_FOCUS_BROWSER_FRESH_MS
      ? { app, host: report.host, fresh: true } : undefined;
  }
  invalidate(app: string | null): void { if (isBrowser(app)) { this.grants.delete(app); this.reports.delete(app); } }
  connected(): boolean { return !!(this.evidence("chrome") || this.evidence("msedge")); }
}

export interface SmartBrowserBridge {
  evidence(app: string | null): SmartBrowserEvidence | undefined;
  invalidate(app: string | null): void;
  status(): BrowserBridgeStatus;
  stop(): void;
}

/** Only loopback, only authenticated phase traffic. No host control endpoints. */
export function openSmartBrowserBridge(key: string, changed: () => void, port = SMART_FOCUS_BROWSER_PORT, foreground?:()=>string|null): SmartBrowserBridge {
  const protocol = new BrowserEvidenceProtocol(key);
  let closed = false, listening = false, failed = false;
  const expiries = new Map<SmartBrowserApp, ReturnType<typeof timers.setTimeout>>();
  let retry: ReturnType<typeof timers.setTimeout> | undefined;
  const notify = () => { if (!closed) changed(); };
  const server = createServer((req, res) => {
    const finish = (status: number, payload?: object) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(payload ? JSON.stringify(payload) : undefined);
    };
    const actualPort = (server.address() as { port?: number } | null)?.port;
    const origin = req.headers.origin;
    if (closed || req.headers.host !== `127.0.0.1:${actualPort}` ||
        (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))) { finish(403); return; }
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS" && origin) {
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      finish(204); return;
    }
    if (req.method !== "POST" || !["/probe", "/report"].includes(req.url ?? "") ||
        req.headers["content-type"] !== "application/json") { finish(404); return; }
    readSmallJson(req, res, data => {
      if (closed) { finish(403); return; }
      if(foreground&&data.app!==foreground()){finish(409);return}
      if (req.url === "/probe") {
        const grant = protocol.probe(data);
        finish(grant ? 200 : 403, grant ?? undefined);
      } else {
        const ok = protocol.report(data);
        finish(ok ? 200 : 403);
        if (ok) {
          notify();
          if (isBrowser(data.app)) {
            const app=data.app, previous=expiries.get(app);
            if(previous!==undefined)timers.clearTimeout(previous);
            expiries.set(app,timers.setTimeout(()=>{expiries.delete(app);notify()},SMART_FOCUS_BROWSER_FRESH_MS));
          }
        }
      }
    });
  });
  server.maxConnections = 8;
  server.requestTimeout = 3000;
  server.headersTimeout = 3000;
  server.keepAliveTimeout = 1000;
  const listen=()=>{if(!closed)server.listen(port,"127.0.0.1")};
  server.on("listening",()=>{if(closed){server.close();return}failed=false;listening=true;notify()});
  server.on("error", error => {
    failed = true; listening = false; notify();
    // Another vault or an old phase may still be releasing the fixed port.
    // Never rotate the pairing secret; retry only while this phase owns the bridge.
    if(!closed&&(error as NodeJS.ErrnoException).code==="EADDRINUSE"&&retry===undefined)
      retry=timers.setTimeout(()=>{retry=undefined;listen()},1500);
  });
  listen();
  return {
    evidence: app => !closed && listening ? protocol.evidence(app) : undefined,
    invalidate: app => protocol.invalidate(app),
    status: () => closed ? "off" : failed ? "unavailable" : listening && protocol.connected() ? "connected" : "waiting",
    stop: () => {
      if (closed) return;
      closed = true;
      for(const expiry of expiries.values())timers.clearTimeout(expiry);
      expiries.clear();
      if(retry!==undefined)timers.clearTimeout(retry);
      server.close();
      server.closeAllConnections();
    }
  };
}

function readSmallJson(req: IncomingMessage, res: ServerResponse, consume: (value: Record<string, unknown>) => void): void {
  let size = 0;
  const chunks: Buffer[] = [];
  req.on("error", () => { res.destroy(); });
  req.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > 2048) { req.destroy(); return; }
    chunks.push(chunk);
  });
  req.on("end", () => {
    if (size > 2048 || res.destroyed) return;
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!isRendererRecord(value)) throw new Error("Invalid payload");
      consume(value);
    } catch { res.writeHead(400); res.end(); }
  });
}

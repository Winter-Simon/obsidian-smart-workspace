import { createHash } from "node:crypto";
import { createServer } from "node:http";
import * as timers from "node:timers";
import { SMART_FOCUS_ICON_PORT } from "./smart-focus-browser-icon";
import { validBrowserKey } from "./smart-focus-rules";
import type { SmartBrowserApp } from "./smart-focus-browser";

export function startBrowserSetup(key: string, onCandidate: (browser: SmartBrowserApp, code: string) => void, port = SMART_FOCUS_ICON_PORT) {
  if (!validBrowserKey(key)) throw new Error("Invalid pairing key");
  let candidate: { token: string; app: SmartBrowserApp; origin: string } | undefined;
  let approved = false;
  let ended = false;
  let settle!: (outcome: "paired" | "expired" | "cancelled" | "busy") => void;
  const result = new Promise<"paired" | "expired" | "cancelled" | "busy">(resolve => { settle = resolve; });
  const server = createServer((req, res) => {
    const respond = (status: number, body?: object) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(body ? JSON.stringify(body) : undefined);
    };
    if (ended || req.headers.host !== "127.0.0.1:" + port) { respond(403); return; }
    if (req.method === "GET" && req.url === "/smart-focus/connect") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" });
      res.end("<!doctype html><html lang=zh-CN><meta charset=utf-8><title>连接 Smart Focus</title><h1>连接浏览器</h1><p>已安装 Smart Focus 时会自动打开连接页面。也可以点击浏览器工具栏的扩展图标。</p><p>首次安装请返回工作台，在「番茄钟 → 浏览器配对」点击「安装浏览器扩展」，选择「从本机导出」，然后在浏览器扩展管理页加载打开的 smart-focus 文件夹。安装后回到工作台重新发起连接。</p></html>");
      return;
    }
    const origin = req.headers.origin;
    if (!origin || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) { respond(403); return; }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", "Authorization");
      respond(204); return;
    }
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const app = req.url === "/pair/msedge" ? "msedge" : req.url === "/pair/chrome" ? "chrome" : undefined;
    if (!app || !token || req.method !== "POST") { respond(404); return; }
    if (!candidate) {
      candidate = { app, token, origin };
      const code = createHash("sha256").update(token).digest("hex").slice(0, 8).toUpperCase();
      onCandidate(app, code);
    }
    if (candidate.token !== token || candidate.origin !== origin || candidate.app !== app) { respond(409); return; }
    if (!approved) { respond(202); return; }
    approved = false;
    res.once("finish", () => finish("paired"));
    respond(200, { key });
  });
  function finish(outcome: "paired" | "expired" | "cancelled" | "busy") {
    if (ended) return;
    ended = true;
    timers.clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    settle(outcome);
  }
  const timer = timers.setTimeout(() => finish("expired"), 90_000);
  server.maxConnections = 8;
  server.headersTimeout = 3000;
  server.requestTimeout = 3000;
  const ready = new Promise<boolean>(resolve => {
    server.once("error", () => { resolve(false); finish("busy"); });
    server.listen(port, "127.0.0.1", () => { if (ended) server.close(); resolve(!ended); });
  });
  return { ready, result, approve: () => { if (candidate && !ended) approved = true; }, cancel: () => finish("cancelled") };
}

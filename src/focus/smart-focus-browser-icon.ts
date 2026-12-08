import { isRendererRecord } from "../utils/desktop-runtime";
import * as timers from "node:timers";
import { normalizeWebsiteHost, validBrowserKey } from "./smart-focus-rules";
import { normalizeFocusResourceIcon } from "./smart-focus-catalog";

export const SMART_FOCUS_ICON_PORT=47832;
/** Use module require in the desktop plugin; browser-only settings fixtures
 * must not load native modules before a user initiates a request. */
interface IconModuleLoader {
  (id: "node:http"): typeof import("node:http");
  (id: "node:crypto"): typeof import("node:crypto");
}
function desktopRequire():IconModuleLoader|undefined{
  return typeof require==="function"?require:typeof window!=="undefined"?(window as unknown as {require?:IconModuleLoader}).require:undefined;
}


/** Explicit, short-lived, mutually authenticated lookup of one requested host. */
// A sleeping MV3 worker can take a 30-second alarm period to wake.
export const SMART_FOCUS_ICON_WAIT_MS=35_000;
export function requestBrowserFavicon(key:unknown,raw:unknown,port=SMART_FOCUS_ICON_PORT,timeout=SMART_FOCUS_ICON_WAIT_MS,
  req=desktopRequire(),signal?:AbortSignal):Promise<string|undefined>{
  const host=normalizeWebsiteHost(raw);
  if(!validBrowserKey(key)||!host||!host.includes("."))return Promise.resolve(undefined);
  if(signal?.aborted||!req)return Promise.resolve(undefined);
  let nativeHttp:typeof import("node:http"),nativeCrypto:typeof import("node:crypto");
  try{nativeHttp=req("node:http");nativeCrypto=req("node:crypto")}catch{return Promise.resolve(undefined)}
  const {createServer}=nativeHttp;
  const {createHmac,randomBytes,timingSafeEqual}=nativeCrypto;
  const sign=(key:string,message:string)=>createHmac("sha256",Buffer.from(key,"hex")).update(message).digest("hex");
  const verified=(key:string,message:string,proof:unknown)=>typeof proof==="string"&&/^[a-f0-9]{64}$/.test(proof)&&timingSafeEqual(Buffer.from(proof,"hex"),Buffer.from(sign(key,message),"hex"));
  return new Promise(resolve=>{
    const id=randomBytes(16).toString("hex");
    let done=false;
    const issued=new Set<string>();
    const server=createServer((req,res)=>{
      const finish=(status:number,body?:object)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(body?JSON.stringify(body):undefined)};
      const origin=req.headers.origin;
      if(done||req.headers.host!=="127.0.0.1:"+port||origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(origin)){finish(403);return}
      if(origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin")}
      if(req.method==="OPTIONS"&&origin){res.setHeader("Access-Control-Allow-Methods","POST");res.setHeader("Access-Control-Allow-Headers","Content-Type");finish(204);return}
      if(req.method!=="POST"||!["/icon-probe","/icon-report"].includes(req.url??"")||req.headers["content-type"]!=="application/json"){finish(404);return}
      let size=0;const chunks:Buffer[]=[];
      req.on("error",()=>res.destroy());
      req.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>20000)req.destroy();else chunks.push(chunk)});
      req.on("end",()=>{
        if(done||res.destroyed||size>20000)return;
        try{
          const d: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (!isRendererRecord(d)) { finish(400); return; }
          const app=d.app;
          if(app!=="chrome"&&app!=="msedge"){finish(403);return}
          if(req.url==="/icon-probe"){
            if(typeof d.nonce!=="string"||!/^[a-f0-9]{32}$/.test(d.nonce)||!verified(key,`icon-probe:${app}:${d.nonce}`,d.proof)){finish(403);return}
            issued.add(app);finish(200,{id,host,proof:sign(key,`icon-grant:${app}:${d.nonce}:${id}:${host}`)});
          }else{
            if(!issued.has(app)||d.id!==id||typeof d.png!=="string"||d.png.length>16400||!verified(key,`icon-report:${app}:${id}:${d.png}`,d.proof)){finish(403);return}
            const png=normalizeFocusResourceIcon(d.png);if(!png){finish(422);return}
            res.once("finish",()=>complete(png));finish(200);
          }
        }catch{finish(400)}
      });
    });
    const timer=timers.setTimeout(()=>complete(undefined),timeout);
    function complete(png:string|undefined){
      if(done)return;done=true;timers.clearTimeout(timer);signal?.removeEventListener("abort",cancel);server.close();server.closeAllConnections();resolve(png);
    }
    const cancel=()=>complete(undefined);
    signal?.addEventListener("abort",cancel,{once:true});
    server.maxConnections=4;server.requestTimeout=3000;server.headersTimeout=3000;
    server.on("error",()=>complete(undefined));server.on("listening",()=>{if(done)server.close()});
    server.listen(port,"127.0.0.1");
  });
}

export type BrowserPairingCheck="connected"|"key-mismatch"|"timeout"|"port-unavailable"|"unpaired";
/** Explicit pairing probe, independent of focus, no tab or URL access. */
type WebsiteSample = { app: "chrome" | "msedge"; host: string };
export function checkBrowserPairing(key:unknown,port=SMART_FOCUS_ICON_PORT,timeout=SMART_FOCUS_ICON_WAIT_MS,req=desktopRequire(), onWebsite?: (sample: WebsiteSample) => void,expectedApp?: WebsiteSample["app"], onVerified?: (app: WebsiteSample["app"], version?: string) => void):Promise<BrowserPairingCheck>{
  if(!validBrowserKey(key))return Promise.resolve("unpaired");
  if(!req)return Promise.resolve("port-unavailable");
  let nativeHttp:typeof import("node:http"),nativeCrypto:typeof import("node:crypto");
  try{nativeHttp=req("node:http");nativeCrypto=req("node:crypto")}catch{return Promise.resolve("port-unavailable")}
  return new Promise(resolve=>{
    let done=false,wrongKey=false;
    const testId=nativeCrypto.randomBytes(16).toString("hex");
    const issued=new Set<string>();
    const finishCheck=(result:BrowserPairingCheck)=>{if(done)return;done=true;timers.clearTimeout(timer);server.close();server.closeAllConnections();resolve(result)};
    const timer=timers.setTimeout(()=>finishCheck(wrongKey?"key-mismatch":"timeout"),timeout);
    const sign=(message:string)=>nativeCrypto.createHmac("sha256",Buffer.from(key,"hex")).update(message).digest("hex");
    const server=nativeHttp.createServer((req,res)=>{
      const origin=req.headers.origin;
      const finish=(status:number,body?:object)=>{res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(body?JSON.stringify(body):undefined)};
      if(done||req.headers.host!=="127.0.0.1:"+port||origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(origin)){finish(403);return}
      if(origin){res.setHeader("Access-Control-Allow-Origin",origin);res.setHeader("Vary","Origin")}
      if(req.method==="OPTIONS"&&origin){res.setHeader("Access-Control-Allow-Methods","POST");res.setHeader("Access-Control-Allow-Headers","Content-Type");finish(204);return}
      if(req.method!=="POST"||(req.url!=="/icon-probe" && !(onWebsite && req.url==="/site-test-result"))||req.headers["content-type"]!=="application/json"){finish(404);return}
      let size=0;const chunks:Buffer[]=[];
      req.on("error",()=>res.destroy());
      req.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>2048)req.destroy();else chunks.push(chunk)});
      req.on("end",()=>{
        if(done||res.destroyed||size>2048)return;
        try{
          const d: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (!isRendererRecord(d)) { finish(400); return; }
          if (expectedApp && d.app !== expectedApp) { finish(403); return; }
          if (onWebsite && req.url === "/site-test-result") {
            const host=normalizeWebsiteHost(d.host);
            if (!host || host!==d.host || (d.app!=="chrome" && d.app!=="msedge") || !issued.has(d.app)
                || d.id!==testId || d.proof!==sign(`site-result:${d.app}:${testId}:${host}`)) { finish(403); return; }
            onWebsite({app:d.app,host});
            res.once("finish",()=>finishCheck("connected"));finish(200);return;
          }
          if((d.app !== "chrome" && d.app !== "msedge")||typeof d.nonce!=="string"||!/^[a-f0-9]{32}$/.test(d.nonce)||typeof d.proof!=="string"||!/^[a-f0-9]{64}$/.test(d.proof)){finish(403);return}
          if(!nativeCrypto.timingSafeEqual(Buffer.from(d.proof,"hex"),Buffer.from(sign(`icon-probe:${d.app}:${d.nonce}`),"hex"))){wrongKey=true;finish(403);return}
          if(onWebsite){
            issued.add(d.app);
            finish(200,{kind:"site-test",id:testId,proof:sign(`site-test:${d.app}:${d.nonce}:${testId}`)});
            return;
          }
          const version = typeof d.version === "string" && /^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(d.version) ? d.version : undefined;
          onVerified?.(d.app, version);
          const proof=sign(`pair-grant:${d.app}:${d.nonce}`);
          res.once("finish",()=>finishCheck("connected"));finish(200,{kind:"pairing",proof});
        }catch{finish(400)}
      });
    });
    server.maxConnections=4;server.requestTimeout=3000;server.headersTimeout=3000;
    server.on("error",()=>finishCheck("port-unavailable"));server.on("listening",()=>{if(done)server.close()});
    server.listen(port,"127.0.0.1");
  });
}

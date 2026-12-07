import { createDetachedEl } from "../ui/create-detached-el";
import { normalizeWebsiteHost } from "../focus/smart-focus-rules";
import { normalizeFocusResourceIcon } from "../focus/smart-focus-catalog";
import type { IncomingMessage } from "node:http";

/** Only public DNS hostnames are eligible for icon requests. */
function publicIconHostname(value: string): boolean {
  const host = value.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".") || host.length > 253 ||
    /(?:^|\.)(localhost|local|internal|lan|test|invalid|example|onion|home|arpa)$/.test(host) ||
    /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host) || host.includes(":")) return false;
  return host.split(".").every(label => label.length > 0 && label.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label));
}

/** Direct HTTPS only; no third-party favicon provider or automatic requests.
 * Native transport pins public IPv4 and follows at most three public HTTPS redirects. */
export function siteIconUrl(raw:unknown):string|null{
  const host=normalizeWebsiteHost(raw);
  if(!host||!publicIconHostname(host)||!/^[a-z]{2,63}$/.test(host.split(".").at(-1)??""))return null;
  return "https://"+host+"/favicon.ico";
}
const ICON_TYPES=["image/png","image/jpeg","image/x-icon","image/vnd.microsoft.icon","image/webp","image/svg+xml","image/gif"];
/** Native transport is deliberately limited to public IPv4 HTTPS endpoints.
 * The validated IP is pinned to the request; TLS still verifies the hostname. */
export function publicIconIPv4(value:string):boolean{
  if(!/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(value))return false;
  const p=value.split(".").map(Number);if(p.length!==4||p.some(n=>!Number.isInteger(n)||n<0||n>255))return false;
  const [a,b,c]=p;
  return !(a===0||a===10||a===127||a>=224||
    a===169&&b===254||a===172&&b>=16&&b<=31||
    a===192&&(b===0&&(c===0||c===2)||b===88&&c===99||b===168)||
    a===100&&b>=64&&b<=127||
    a===198&&(b===18||b===19||b===51&&c===100)||
    a===203&&b===0&&c===113);
}
export function safeSiteIconRedirectTarget(from:string,location:string):string|null{
  try{
    const current=new URL(from),next=new URL(location,current),host=next.hostname.toLowerCase();
    if(current.protocol!=="https:"||next.protocol!=="https:"||
      current.username||current.password||current.port&&current.port!=="443"||
      !publicIconHostname(host)||next.username||next.password||
      next.port&&next.port!=="443"||next.hash)return null;
    return next.href;
  }catch{return null}
}
interface IconModuleLoader {
  (id: "node:https"): typeof import("node:https");
  (id: "node:dns"): typeof import("node:dns");
}
async function nativeRead(url:string,signal:AbortSignal,limit:number,redirects=0,visited:ReadonlySet<string>=new Set()):Promise<Blob|undefined>{
  const req: IconModuleLoader | undefined = typeof require==="function"?require:typeof window!=="undefined"?(window as Window & { require?: IconModuleLoader }).require:undefined;
  if(!req||signal.aborted||redirects>3)return;
  let target:URL;try{target=new URL(url)}catch{return}
  const host=target.hostname.toLowerCase().replace(/\.$/,"");
  if(target.protocol!=="https:"||!publicIconHostname(host)||target.username||target.password||
    target.port&&target.port!=="443"||target.hash||visited.has(target.href))return;
  const dns=req("node:dns").promises;
  const https=req("node:https");
  const addresses=await dns.lookup(host,{family:4,all:true,order:"verbatim"});
  if(signal.aborted||!addresses.length||addresses.some((item: {address:string})=>!publicIconIPv4(item.address)))return;
  const address=addresses[0].address;
  return new Promise((resolve,reject)=>{
    const request=https.get({hostname:address,servername:host,port:443,path:target.pathname+target.search,headers:{Host:host,Accept:"image/*,text/html;q=0.5","User-Agent":"Smart-WorkSpace/1.0"},signal,agent:false,rejectUnauthorized:true},(res:IncomingMessage)=>{
      res.on("error",reject);
      const status=res.statusCode??0;
      if([301,302,303,307,308].includes(status)){
        const next=safeSiteIconRedirectTarget(target.href,String(res.headers.location??""));
        res.resume();
        if(next&&redirects<3){
          const nextVisited=new Set(visited);nextVisited.add(target.href);
          void nativeRead(next,signal,limit,redirects+1,nextVisited).then(resolve,reject);
        }else resolve(undefined);
        return;
      }
      const type=String(res.headers["content-type"]??"").split(";")[0].toLowerCase();
      if(status!==200||Number(res.headers["content-length"]??0)>limit){res.destroy();resolve(undefined);return}
      let size=0;const parts:Uint8Array<ArrayBuffer>[]=[];
      res.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>limit){res.destroy();resolve(undefined)}else parts.push(new Uint8Array(chunk))});
      res.on("end",()=>resolve(new Blob(parts,{type})));
    });
    request.on("error",reject);
  });
}
async function readBlob(url:string,signal:AbortSignal,limit:number):Promise<Blob|undefined>{
  // Use the pinned native transport for every request. Renderer fetch would
  // resolve DNS independently and could reach private addresses before CORS fails.
  try{return await nativeRead(url,signal,limit)}catch{return undefined}
}
export async function decodeSiteIcon(blob:Blob,doc:Document):Promise<string|undefined>{
  if(blob.size>131072||!ICON_TYPES.includes(blob.type))return;
  try{
    const bitmap=await createImageBitmap(blob,{resizeWidth:32,resizeHeight:32});
    try{const canvas=createDetachedEl(doc, "canvas");canvas.width=canvas.height=32;const ctx=canvas.getContext("2d");if(!ctx)return;ctx.drawImage(bitmap,0,0,32,32);return normalizeFocusResourceIcon(canvas.toDataURL("image/png"))}
    finally{bitmap.close()}
  }catch{
    const url=URL.createObjectURL(blob);
    try{
      const img=createDetachedEl(doc, "img");img.src=url;await img.decode();
      const canvas=createDetachedEl(doc, "canvas");canvas.width=canvas.height=32;const ctx=canvas.getContext("2d");if(!ctx)return;ctx.drawImage(img,0,0,32,32);return normalizeFocusResourceIcon(canvas.toDataURL("image/png"));
    }catch{return undefined}finally{URL.revokeObjectURL(url)}
  }
}
/** Extract HTTPS icon references, including public CDN hosts; never execute page markup. */
export function declaredIconUrls(html:string,base:string):string[]{
  const origin=new URL(base).origin,urls:string[]=[];
  for(const tag of html.match(/<link\s[^>]{1,2048}>/gi)??[]){
    const attr=(key:string)=>new RegExp("\\b"+key+"\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))","i").exec(tag)?.slice(1).find(v=>v!==undefined);
    if(!/\bicon\b/i.test(attr("rel")??""))continue;
    try{const u=new URL(attr("href")??"",origin);if(u.protocol==="https:"&&publicIconHostname(u.hostname)&&!u.username&&!u.password&&(!u.port||u.port==="443")&&!u.hash&&u.pathname!=="/"&&!urls.includes(u.href))urls.push(u.href)}catch{ continue; }
    if(urls.length>=4)break;
  }
  return urls;
}
export function standardSiteIconUrls(base:string):string[]{
  try{
    const origin=new URL(base).origin;
    return ["/favicon.ico","/favicon.png","/favicon.svg","/apple-touch-icon.png","/apple-touch-icon-precomposed.png"]
      .map(path=>new URL(path,origin).href);
  }catch{return []}
}
/** Accept HTML MIME parameters and conservatively sniff servers that mislabel their homepage. */
export function isHtmlIconDiscoveryResponse(type:string,body:string):boolean{
  const mime=type.split(";",1)[0].trim().toLowerCase();
  if(mime==="text/html"||mime==="application/xhtml+xml")return true;
  return (!mime||mime==="text/plain")&&/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(body.slice(0,2048));
}
export async function readSiteIcon(raw:unknown,doc:Document):Promise<string|undefined>{
  const url=siteIconUrl(raw);if(!url)return;
  const abort=new AbortController();let timer:number|undefined;
  const deadline=new Promise<undefined>(resolve=>{timer=window.setTimeout(()=>{abort.abort();resolve(undefined)},8000)});
  const work=async(candidateUrl:string)=>{
    for(const candidate of standardSiteIconUrls(candidateUrl)){
      if(abort.signal.aborted)return;
      const blob=await readBlob(candidate,abort.signal,131072);
      if(blob){const icon=await decodeSiteIcon(blob,doc);if(icon)return icon}
    }
    const home=await readBlob(new URL(candidateUrl).origin+"/",abort.signal,262144);
    if(!home)return;
    const html=await home.text();
    if(!isHtmlIconDiscoveryResponse(home.type,html))return;
    for(const candidate of declaredIconUrls(html,candidateUrl)){
      if(abort.signal.aborted)return;
      if(candidate===candidateUrl)continue;
      const blob=await readBlob(candidate,abort.signal,131072);
      if(blob){const icon=await decodeSiteIcon(blob,doc);if(icon)return icon}
    }
  };
  // Try the www/apex sibling as another validated HTTPS origin, not an arbitrary redirect.
  const host=new URL(url).hostname;
  const sibling=siteIconUrl(host.startsWith("www.")?host.slice(4):"www."+host);
  const candidates=[...new Set([url,sibling].filter((value):value is string=>Boolean(value)))];
  const firstIcon=new Promise<string|undefined>(resolve=>{
    let remaining=candidates.length;
    for(const candidate of candidates)void work(candidate).catch(()=>undefined).then(icon=>{if(icon)resolve(icon);else if(--remaining===0)resolve(undefined)});
  });
  try{return await Promise.race([firstIcon,deadline])}catch{return undefined}finally{if(timer!==undefined)window.clearTimeout(timer);abort.abort()}
}

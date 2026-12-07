import { isC0 } from "../utils/ascii-controls";
import { isRendererRecord } from "../utils/desktop-runtime";
import { normalizeForegroundApp } from "./smart-focus-rules";
import { normalizeFocusResourceIcon } from "./smart-focus-catalog";

export type AppDiscoverySource = "running" | "installed";
export interface DiscoveredFocusApp { name: string; identity: string }
export type AppDiscoveryResult = { status:"ok"; apps:DiscoveredFocusApp[] } | { status:"unavailable"|"failed"; apps:[] };
type DiscoveryRuntime = (script:string)=>Promise<string>;

const PREAMBLE = String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$items=New-Object 'System.Collections.Generic.List[object]'
`;
const RUNNING = String.raw`
foreach($p in @(Get-Process -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0} | Select-Object -First 256)){
  try {
    $identity=$p.ProcessName
    if(!$identity){continue}
    $name=$identity
    try {if($p.Description){$name=$p.Description}} catch {}
    $items.Add([pscustomobject]@{name=$name;identity=$identity})
  } catch {}
}
`;
const INSTALLED = String.raw`
$shell=New-Object -ComObject WScript.Shell
$roots=@([Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'))
foreach($root in $roots){
  if(!$root){continue}
  foreach($link in @(Get-ChildItem -LiteralPath $root -Recurse -File -Filter '*.lnk' -ErrorAction SilentlyContinue | Select-Object -First 256)){
    try {
      $target=$shell.CreateShortcut($link.FullName).TargetPath
      if($target -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetExtension($target) -ine '.exe'){continue}
      $identity=[IO.Path]::GetFileNameWithoutExtension($target)
      $items.Add([pscustomobject]@{name=$link.BaseName;identity=$identity})
    } catch {}
  }
}
`;
export function appDiscoveryScript(source:AppDiscoverySource):string{
  return PREAMBLE+(source==="running"?RUNNING:INSTALLED)+"\nConvertTo-Json -Compress -InputObject @($items.ToArray())";
}
export function parseDiscoveredFocusApps(raw:string):DiscoveredFocusApp[]{
  const data:unknown=JSON.parse(raw.replace(/^\uFEFF/,"").trim());
  if(!Array.isArray(data))throw Error("invalid discovery result");
  const seen=new Map<string,DiscoveredFocusApp>();
  for(const item of data.slice(0,512)){
    if (!isRendererRecord(item)) continue;
    const identity=normalizeForegroundApp(item.identity);
    if(!identity||seen.has(identity))continue;
    const name=typeof item.name==="string"?Array.from(item.name, character => isC0(character) ? " " : character).join("").trim().slice(0,100):"";
    seen.set(identity,{name:name||identity,identity});
  }
  return [...seen.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
interface DiscoveryModuleLoader {
  (id: "node:child_process"): typeof import("node:child_process");
  (id: "node:buffer"): typeof import("node:buffer");
  (id: "electron"): Pick<typeof import("electron"), "webUtils">;
}
function nativeRuntime():DiscoveryRuntime|null{
  if(typeof window==="undefined"||typeof process==="undefined"||process.platform!=="win32")return null;
  try{
    const req=(window as unknown as {require?:DiscoveryModuleLoader}).require;
    if(!req)return null;
    const cp=req("node:child_process"),Buffer=req("node:buffer").Buffer;
    return script=>new Promise((resolve,reject)=>{
      cp.execFile("powershell.exe",["-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],
        {windowsHide:true,timeout:8000,maxBuffer:512*1024,encoding:"utf8"},(error:Error|null,stdout:string)=>error?reject(error):resolve(stdout));
    });
  }catch{return null}
}
/** Only invoked by the explicit registration picker. No process path or title is
 * returned, no shortcut is executed, and no discovered identity is authorized. */
export async function discoverWindowsFocusApps(source:AppDiscoverySource,runtime:DiscoveryRuntime|null=nativeRuntime()):Promise<AppDiscoveryResult>{
  if(!runtime)return {status:"unavailable",apps:[]};
  try{return {status:"ok",apps:parseDiscoveredFocusApps(await runtime(appDiscoveryScript(source)))}}
  catch{return {status:"failed",apps:[]}}
}
export function focusAppFromExeFilename(filename:string):DiscoveredFocusApp|null{
  if(!/\.exe$/i.test(filename))return null;
  const identity=normalizeForegroundApp(filename);
  return identity?{name:filename.slice(0,-4),identity}:null;
}

const ICON_SCRIPT=String.raw`
Add-Type -AssemblyName System.Drawing
function Read-LocalIcon($path) {
  if($path -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetExtension($path) -ine '.exe'){return}
  if(!(Test-Path -LiteralPath $path -PathType Leaf)){return}
  $icon=$null;$bitmap=$null;$small=$null;$stream=$null
  try {
    $icon=[Drawing.Icon]::ExtractAssociatedIcon($path)
    if(!$icon){return}
    $bitmap=$icon.ToBitmap()
    $small=New-Object Drawing.Bitmap($bitmap,32,32)
    $stream=New-Object IO.MemoryStream
    $small.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
    'data:image/png;base64,'+[Convert]::ToBase64String($stream.ToArray())
  } finally {
    foreach($obj in @($stream,$small,$bitmap,$icon)){if($obj){$obj.Dispose()}}
  }
}
`;
const quotePs=(s:string)=>"'"+s.replace(/'/g,"''")+"'";
export function focusAppIconScript(identity:string,source:AppDiscoverySource):string|null{
  const key=normalizeForegroundApp(identity);if(!key)return null;
  const match="$identity="+quotePs(key)+"\n";
  const lookup=source==="running"?String.raw`
foreach($p in @(Get-Process -ErrorAction SilentlyContinue | Where-Object {$_.ProcessName -ieq $identity} | Select-Object -First 8)){
  try{$result=Read-LocalIcon $p.Path;if($result){$result;break}}catch{}
}
`:String.raw`
$shell=New-Object -ComObject WScript.Shell
$roots=@([Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'))
foreach($root in $roots){
  if(!$root){continue}
  foreach($link in @(Get-ChildItem -LiteralPath $root -Recurse -File -Filter '*.lnk' -ErrorAction SilentlyContinue | Select-Object -First 256)){
    try{
      $target=$shell.CreateShortcut($link.FullName).TargetPath
      if([IO.Path]::GetFileNameWithoutExtension($target) -ine $identity){continue}
      $result=Read-LocalIcon $target;if($result){$result;return}
    }catch{}
  }
}
`;
  return PREAMBLE+ICON_SCRIPT+match+lookup;
}
export async function readWindowsFocusAppIcon(identity:string,source:AppDiscoverySource,runtime:DiscoveryRuntime|null=nativeRuntime()):Promise<string|undefined>{
  const script=focusAppIconScript(identity,source);
  if(!script||!runtime)return;
  try{return normalizeFocusResourceIcon((await runtime(script)).trim())}catch{return undefined}
}
/** EXE selected by the user: only its icon is read; the path is never stored. */
export async function readWindowsFocusExeIcon(file:File,runtime:DiscoveryRuntime|null=nativeRuntime()):Promise<string|undefined>{
  if(!runtime||!focusAppFromExeFilename(file.name))return;
  try{
    const req=(window as unknown as {require?:DiscoveryModuleLoader}).require;
    const path=String(req?.("electron")?.webUtils?.getPathForFile?.(file)??(file as File&{path?:string}).path??"");
    if(!/^[A-Za-z]:\\[^\r\n]+\.exe$/i.test(path))return;
    if(normalizeForegroundApp(path.split(/[\\/]/).pop())!==normalizeForegroundApp(file.name))return;
    return normalizeFocusResourceIcon((await runtime(PREAMBLE+ICON_SCRIPT+"\nRead-LocalIcon "+quotePs(path))).trim());
  }catch{return undefined}
}

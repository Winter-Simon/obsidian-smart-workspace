import moment from 'moment';
import { runtime } from './runtime.mjs';
export class TFile { constructor(path){this.path=path;this.extension='md';} }
export const diary=await runtime(['notes/diary-write','notes/diary-prompt','focus/journal','i18n/language','focus/journal-rule','notes/diary-paths'],{TFile,moment,normalizePath:p=>p});
export function diaryVault(initial={}){
  const files=new Map(Object.entries(initial));
  const writes=[];
  const adapter={
    exists:async p=>files.has(p), read:async p=>files.get(p),
    mkdir:async p=>{files.set(p,null);writes.push(p)},
    write:async(p,value)=>{files.set(p,value);writes.push(p)},
  };
  const vault={ adapter,configDir:'.obsidian',
    getAbstractFileByPath:p=>typeof files.get(p)==='string'?new TFile(p):null,
    read:async f=>files.get(f.path),createFolder:adapter.mkdir,
    create:async(p,text)=>{if(files.has(p))throw Error('already exists');await adapter.write(p,text);return new TFile(p)},
    process:async(f,fn)=>{const value=fn(files.get(f.path));await adapter.write(f.path,value);return value},
  };
  return {app:{vault},vault,files,writes};
}
export const at=new Date(2026,11,26,23,59,10);
export const base={todoHeading:'# 2 待办',diaryFolder:'',flashnoteFilename:'{date}.md',flashnoteHeadings:['# 闪念'],diaryTemplatePath:''};
export const config='.obsidian/daily-notes.json';

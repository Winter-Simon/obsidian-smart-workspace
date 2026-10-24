// Browser geometry regression for Project 思论; live Obsidian host CSS.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2]);
const archive = readFileSync(process.argv[3]);
const header = JSON.parse(archive.subarray(16,16+archive.readUInt32LE(12)).toString());
const offset = 8+archive.readUInt32LE(4);
function find(files){return Object.entries(files).flatMap(([name,item])=>item.files?find(item.files):name==='app.css'?[item]:[]);}
const entry = find(header.files)[0];assert.ok(entry);
const hostCss=archive.subarray(offset+Number(entry.offset),offset+Number(entry.offset)+entry.size).toString();
const pluginCss=readFileSync('styles.css','utf8');
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
try{
 for(const theme of ['light','dark'])for(const width of [1440,900,610]){
  const page=await browser.newPage({viewport:{width,height:940}});
  await page.setContent(`<body class="theme-${theme}"><div class="workspace-leaf-content" data-type="smart-workspace-view" style="min-height:850px"><div class="view-content smart-homepage-root"><div class="smart-workspace-content" style="padding:24px;width:100%;max-width:100%"><div class="sws-project-v4-grid sws-project-v4-thoughts"><section class="sws-project-v4-primary"><div class="sws-project-v4-group-head sws-project-v4-thought-header"><h3>项目思论</h3><span class="sws-project-v4-count">1</span></div><input type="search" class="sws-project-v4-thought-search" placeholder="搜索本项目的思论"><div class="sws-project-v4-filters"><button class="is-active">全部</button><button>最近</button><button>已收卷</button></div><div class="sws-project-v4-thought-list"><button class="sws-project-v4-thought-item is-selected"><span class="sws-project-v4-thought-glyph">✎</span><span class="sws-project-v4-thought-copy"><strong>关于坐标基下角动量本征函数问题</strong><span class="sws-project-v4-muted">2026/10/18</span></span><span class="sws-project-v4-thought-arrow">›</span></button></div></section></div></div></div></div></body>`);
  await page.addStyleTag({content:hostCss});await page.addStyleTag({content:pluginCss});
  const pos=await page.evaluate(()=>{
   const r=s=>document.querySelector(s).getBoundingClientRect();
   const filters=r('.sws-project-v4-filters'),item=r('.sws-project-v4-thought-item'),title=r('.sws-project-v4-thought-item strong'),date=r('.sws-project-v4-thought-item .sws-project-v4-muted');
   return {filterBottom:filters.bottom, itemTop:item.top,itemBottom:item.bottom,itemHeight:item.height,titleTop:title.top,titleBottom:title.bottom,dateTop:date.top,dateBottom:date.bottom,computedHeight:getComputedStyle(document.querySelector('.sws-project-v4-thought-item')).height};
  });
  console.log(theme,width,JSON.stringify(pos));
  assert.ok(pos.titleTop>=pos.filterBottom+1,`Thought title overlaps filters at ${theme} ${width}`);
  assert.ok(pos.dateTop>=pos.titleBottom+1,`Thought date overlaps title at ${theme} ${width}`);
  assert.ok(pos.dateBottom<=pos.itemBottom-5,`Thought date extends below button at ${theme} ${width}`);
  await page.close();
 }
} finally {await browser.close();}

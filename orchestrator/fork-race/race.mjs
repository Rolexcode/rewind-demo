#!/usr/bin/env node
// Fork-race: checkpoint rewind, fork x3, each tries a fix hypothesis in isolation,
// run tests, collect verdicts, destroy losers (and winner fork after evidence capture).
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
const SPRITE = process.env.SPRITE_BIN || `${process.env.HOME}/.local/bin/sprite`;
const ORG="olabode-olabode", SRC="rewind";
const run=(args,opts={})=>{try{return{ok:true,out:execFileSync(SPRITE,args,{encoding:"utf8",timeout:180000,...opts})}}catch(e){return{ok:false,out:(e.stdout||"")+(e.stderr||""),code:e.status}}};
const log=[]; const say=s=>{console.log(s);log.push(s)};
const strategies=[
 {id:"clamp",hypothesis:"negative result is the bug: clamp at zero",code:"export function sum(a,b){return Math.max(0,a-b)}\n"},
 {id:"abs",hypothesis:"sign error: absolute difference",code:"export function sum(a,b){return Math.abs(a-b)}\n"},
 {id:"add",hypothesis:"operator error: subtraction should be addition",code:"export function sum(a,b){return a+b}\n"}];
const stamp=new Date().toISOString().replace(/[:.]/g,"-").slice(0,19);
say(`[${stamp}] checkpoint ${SRC}`);
let r=run(["checkpoint","create","-o",ORG,"-s",SRC,"--comment",`fork-race ${stamp}`]);
say(r.out.trim()); if(!r.ok)process.exit(1);
const cp=(r.out.match(/\bv\d+\b/)||[])[0];
say(`checkpoint=${cp||"latest"}`);
const results=[];
for(const s of strategies){
 const name=`rewind-race-${s.id}-${stamp.slice(11,19).replace(/-/g,"")}`;
 say(`fork ${name} (${s.hypothesis})`);
 const body=JSON.stringify({name,...(cp?{id:cp}:{})});
 r=run(["api",`/v1/sprites/${SRC}/fork`,"--","-s","-X","POST","-H","Content-Type: application/json","-H","Sprites-Api-Version: 2026-12-01","-d",body]);
 say(r.out.slice(-600).trim()); const actual=(r.out.match(/"sprite_name":"([^"]+)"/)||[])[1]; if(actual){say(`actual fork=${actual}`)} const forkName=actual||name;
 // exec in fork: write fix, run tests
 const script=`mkdir -p /home/sprite/race && cd /home/sprite/race && cat > sum.js <<'EOF'\n${s.code}EOF\ncat > sum.test.js <<'EOF'\nimport assert from "node:assert/strict"; import test from "node:test"; import {sum} from "./sum.js";\ntest("adds",()=>{assert.equal(sum(2,3),5);assert.equal(sum(-1,1),0)});\nEOF\nnode --test sum.test.js 2>&1; echo EXIT:$?`;
 const e=run(["exec","--no-stdin","-o",ORG,"-s",forkName,"--","sh","-c",script]);
 const pass=/EXIT:0/.test(e.out);
 say(`${name}: ${pass?"PASS":"FAIL"}`);
 const rec={fork:forkName,strategy:s.id,hypothesis:s.hypothesis,pass,output:e.out.slice(-1500)}; results.push(rec); const d=run(["destroy","--force","-o",ORG,"-s",forkName]); rec.destroyed=d.ok; say(`destroy ${forkName}: ${d.ok?"ok":d.out.trim().slice(-200)}`);
}
const winner=results.find(x=>x.pass);
say(`winner=${winner?winner.fork:"none"}`);

mkdirSync(new URL(".",import.meta.url),{recursive:true});
const out={stamp,checkpoint:cp,results,winner:winner?.fork||null,log};
writeFileSync(new URL("results.json",import.meta.url),JSON.stringify(out,null,2));
const cards=results.map(x=>`<div class="card ${x.pass?"pass":"fail"}"><h2>${x.pass?"🟢":"🔴"} ${x.strategy}</h2><p>${x.hypothesis}</p><code>${x.fork}</code><pre>${x.output.replace(/</g,"&lt;").slice(-700)}</pre><p>fork destroyed: ${x.destroyed}</p></div>`).join("");
writeFileSync(new URL("dashboard.html",import.meta.url),`<!doctype html><meta charset=utf8><title>Rewind Fork Race</title><style>body{font-family:system-ui;background:#0b1020;color:#eef;margin:40px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px}.card{background:#161d33;padding:20px;border-radius:16px}.pass{outline:3px solid #2ecc71}.fail{opacity:.75}pre{white-space:pre-wrap;font-size:11px}</style><h1>🔴 CI red → checkpoint ${cp} → 3 Sprite forks race</h1><p>Winner: <b>${winner?.fork||"none"}</b> — PR approval-gated, token never in Sprite.</p><div class=grid>${cards}</div>`);
say("wrote results.json + dashboard.html");

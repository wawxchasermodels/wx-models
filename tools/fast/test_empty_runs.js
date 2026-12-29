
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const site=process.argv[2];
const src=fs.readFileSync(path.join(site,'viewer.js'),'utf8');
function between(a,b){const i=src.indexOf(a);if(i<0)throw Error('missing '+a);const j=src.indexOf(b,i+a.length);if(j<0)throw Error('missing '+b);return src.slice(i,j);}
const loaders=src.slice(src.indexOf('async function loadRun(r) {'),src.indexOf('window.loadListed = loadListed;'));
const helpers=src.includes('function runUsable(')?between('function runUsable(','async function loadRun(r) {'):'';
const refresh=between('function refreshKeepsRun(','window.refreshKeepsRun =');
const start=between('  // runs: "model/cycle"','  $("run").onchange =');
const change=between('  $("run").onchange =','  memUI();\n');
const lists=between('function setLists() {','function fill(');
const update=between('async function refreshPartial()','// Side-by-side viewer');
const A='hrrr/2026122806'; 
const C=['2026122806','2026122812','2026122818','2026122900'];
function good(){return {fields:['t2m'],steps:[1,2,3,4,5,6].map(f=>({f,valid:new Date(Date.UTC(2026,11,28,18+f)).toISOString()})),complete:true};}
function empty(){return {fields:[],steps:[],complete:false};}
async function boot(query,setup){
 const data={}; for(const c of C)data['hrrr/'+c]=good(); data['gfs/2026122818']=good(); data['oisst/2026121400']=good();
 const man={models:{},runs:{hrrr:[...C],gfs:['2026122818'],oisst:['2026121400']},progress:{}};
 for(const m of Object.keys(man.runs))man.models[m]={site:m};
 if(setup)setup(data,man);
 const els={}; const el=id=>els[id]||(els[id]={id,value:'',options:[],innerHTML:'',addEventListener(){}});
 const Q=new URLSearchParams(query),errors=[],intervals=[];
 const ctx={console,URLSearchParams,Set,Map,Date,JSON,Math,Error,Promise,Q,S:{man,runs:{},prod:Q.get('prod')||'t2m',run:null,i:0,view:'wa',lastTab:{}},
 document:{hidden:false,getElementById:id=>id==='err'?null:el(id)},$:el,DATA:'data/',runFile:()=> 'run.json',prepRun:x=>x,
 readJSON:async u=>{if(u==='data/manifest.json')return JSON.parse(JSON.stringify(man));const k=u.slice('data/runs/'.length).split('/').slice(0,2).join('/');if(!data[k])throw Error('404 '+k);return JSON.parse(JSON.stringify(data[k]));},
 allProds:()=>({t2m:{title:'Temperature',fields:['t2m']}}),rrfsMenuViews:()=>({wa:{label:'Washington'}}),
 PRODS:()=>({t2m:{title:'Temperature',fields:['t2m']}}),
 alignRrfsViewToRun:()=>false,ensureRrfsGrid:async()=>false,
 performance,
 TABS:[['temp','Temperature',['t2m']]],tabOf:p=>p==='t2m'?'temp':'other',OCEAN:['oisst'],WAVE_PIDS:/^waves$/,
 DAILY_M:['oisst'],runInTab:()=>true,stableSelectHTML:(e,h)=>{e.innerHTML=h;e.options=[...h.matchAll(/value="([^"]+)"/g)].map(x=>({value:x[1]}));const sel=/<option value="([^"]+)" selected/.exec(h);e.value=sel?sel[1]:e.options[0]?e.options[0].value:'';},
 fill:(e,o,c)=>{e.options=o;e.value=c;},prodTitle:(k,t)=>t,pickPersistentView:(w,v,y,c)=>c,
 setInterval:fn=>{intervals.push(fn);return intervals.length;},clearTimeout(){},wantRates:()=>{},drawSeq:0,
 memUI(){},productFields:async()=>{},draw(){},loadNote(){},showErr:e=>errors.push(String(e.message||e)),jumpNote(){},
 reconcileRrfsSelectedView:async()=>false,window:{},mergeRunsX:x=>x,pvMerge:x=>x};
 vm.createContext(ctx);
 try { await vm.runInContext(helpers+loaders+'\n'+refresh+'\n'+lists+'\n'+update+'\n(async()=>{'+start+change+'\n})()',ctx,{timeout:2000}); }
 catch(e){errors.push(String(e));}
 await new Promise(r=>setImmediate(r));
 return {ctx,S:ctx.S,el,errors,data,man,intervals,api:name=>vm.runInContext(name,ctx)};
}
function ok(x,msg){assert.deepStrictEqual(x.errors,[],msg+': '+x.errors.join('; '));}
function menu(x){return x.el('run').options.map(o=>o.value);}
let n=0;
async function test(name,fn){try{await fn();}catch(e){throw Error((name||"default")+": "+e.message);}n++;}
(async()=>{
 for(const q of ['', 'view=zoomable','model=hrrr','run=hrrr/2026122818','run=hrrr/2026122900','run=hrrr/2026122900&prod=t2m&f=3','studio=1','embed=compare&id=L&run=hrrr/2026122900']){
  await test(q,async()=>{const x=await boot(q,d=>{d['hrrr/2026122900']=empty();});ok(x,q);assert.equal(x.S.run,'hrrr/2026122818');assert(!menu(x).includes('hrrr/2026122900'));assert.equal(typeof x.el('run').onchange,'function');assert.equal(x.el('prod').value,'t2m');});
 }
 await test('normal partial',async()=>{const x=await boot('',(d,m)=>{d['hrrr/2026122900'].steps=d['hrrr/2026122900'].steps.slice(0,1);d['hrrr/2026122900'].complete=false;m.progress={hrrr:{'2026122900':[0,48]}};});ok(x,'partial');assert.equal(x.S.run,'hrrr/2026122900');assert(menu(x).includes('hrrr/2026122900'));});
 await test('refresh keeps older run',async()=>{const x=await boot('run=hrrr/2026122818&prod=t2m&f=6',d=>{d['hrrr/2026122900'].steps=d['hrrr/2026122900'].steps.slice(0,1);d['hrrr/2026122900'].steps[0].valid='2026-12-29T10:00:00Z';});ok(x,'refresh');assert.equal(x.S.run,'hrrr/2026122818');});
 await test('no matching products',async()=>{const x=await boot('',d=>{d['hrrr/2026122900'].fields=['unknown'];});ok(x,'unknown fields');assert.equal(x.S.run,'hrrr/2026122818');});
 await test('whole model empty',async()=>{const x=await boot('model=hrrr',d=>{for(const c of C)d['hrrr/'+c]=empty();});ok(x,'model');assert.equal(x.S.run,'gfs/2026122818');});
 await test('all empty',async()=>{const x=await boot('',d=>{for(const k of Object.keys(d))d[k]=empty();});ok(x,'all');assert.equal(typeof x.el('run').onchange,'function');
   x.data['gfs/2026122818']=good();await x.el('run').onchange({target:{value:'gfs/2026122818'}});ok(x,'recover');assert.equal(x.S.run,'gfs/2026122818');});
 await test('switch and refill',async()=>{const x=await boot('run=gfs/2026122818',(d,m)=>{d['hrrr/2026122900']=empty();m.progress={hrrr:{'2026122900':[null,48]}};});ok(x,'other model');assert(!menu(x).includes('hrrr/2026122900'));
   await x.el('run').onchange({target:{value:'hrrr/2026122900'}});ok(x,'switch');assert.equal(x.S.run,'hrrr/2026122818');
   x.data['hrrr/2026122900']=good();delete x.man.progress.hrrr;
   await x.intervals[0]();await new Promise(r=>setImmediate(r));
   assert(menu(x).includes('hrrr/2026122900'),'filled run returns');
   await x.el('run').onchange({target:{value:'hrrr/2026122900'}});ok(x,'switch filled');assert.equal(x.S.run,'hrrr/2026122900');});
 await test('partial refresh',async()=>{const x=await boot('',d=>{d['hrrr/2026122900'].steps=d['hrrr/2026122900'].steps.slice(0,1);d['hrrr/2026122900'].complete=false;});
   x.data['hrrr/2026122900']=good();await x.api('refreshPartial')();ok(x,'partial refresh');assert.equal(x.S.runs[x.S.run].steps.length,6);assert.equal(x.el('step').max,5);});
 await test('daily',async()=>{const x=await boot('model=oisst');ok(x,'daily');assert.equal(x.S.run,'oisst/2026121400');});
 console.log('empty-run guard PASS: '+n+' cases');
})().catch(e=>{console.error('empty-run guard FAIL:',e.message);process.exit(1);});

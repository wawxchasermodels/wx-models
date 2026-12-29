// Lightweight regression test for Zoomable pressure centres; no browser required.
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('assert');
const root=path.resolve(__dirname,'site/slayers/zoom');
const src=fs.readFileSync(process.argv[2]||path.join(root,'embed.js'),'utf8');
function extract(name){
 const i=src.indexOf('function '+name+'(');assert(i>=0,name);
 let p=src.indexOf('(',i),n=0;
 for(;p<src.length;p++){if(src[p]==='(')n++;else if(src[p]===')'&&!--n)break;}
 const start=src.indexOf('{',p);let depth=0;
 for(let k=start;k<src.length;k++){if(src[k]==='{')depth++;else if(src[k]==='}'&&!--depth)return src.slice(i,k+1);}
 throw Error(name);
}
const c=vm.createContext({console});
vm.runInContext('const D2R=Math.PI/180;\n'+['gridOf','gridInv','hlSet','hlCentres','blurNaN','hlCompute','wxZoomBundle'].map(extract).join('\n')+'\n'+src.split('\n').find(l=>l.startsWith('const LCC =')),c);
c.wxZoomInit=()=>{};
const w=100,h=80,md={m:'ifs',grid:'ll',res:'0.25°',crop:[168,248,920,1020]};
const G=c.gridOf(md,w,h);
function field(lows){
 const v=new Float32Array(w*h);
 for(let i=0;i<h;i++)for(let j=0;j<w;j++){
  let p=1012;
  for(const [ci,cj,d,sig=6] of lows)p-=d*Math.exp(-((i-ci)**2+((j-cj)*0.67)**2)/(2*sig*sig));
  v[i*w+j]=p;
 }
 return v;
}
function run(v,z=4,only=false){return Array.from(c.hlCentres(G,{raw:{mslp:{v}}},md,c.hlSet(z),only));}
function lows(v,z=4,only=false){return run(v,z,only).filter(q=>!q[3]);}
let n=0;
function test(name,fn){try{fn();n++;console.log('ok - '+name);}catch(e){console.error('FAIL - '+name);throw e;}}
test('distinct secondary low gets its own central pressure at every zoom',()=>{
 const v=field([[30,32,40,10],[48,57,40,5]]);
 for(const z of [4,6,7]){
  const L=lows(v,z);
  assert.equal(L.length,2,JSON.stringify({z,L}));
  const inv=c.gridInv(G),[lo,la]=inv(48,57);
  const secondary=L.find(q=>Math.abs(q[0]-lo)<1&&Math.abs(q[1]-la)<1);
  assert(secondary,JSON.stringify({z,L}));
  assert(Math.abs(secondary[2]-v[48*w+57])<0.5);
 }
});
test('single broad low and tiny wobbles do not create extra markers',()=>{
 assert.equal(lows(field([[40,50,35,10]])).length,1);
 assert.equal(lows(field([[30,32,40,10],[48,57,0.8,5]])).length,1);
 assert.equal(lows(field([[30,32,40,10],[48,57,4,0.5]])).length,1);
});
test('open trough and flat field have no low markers',()=>{
 const v=new Float32Array(w*h);
 for(let i=0;i<h;i++)for(let j=0;j<w;j++)v[i*w+j]=980+j*0.15;
 assert.equal(lows(v).length,0);
 assert.equal(lows(new Float32Array(w*h).fill(1005)).length,0);
});
test('secondary centre touching missing data is not added',()=>{
 const v=field([[30,32,40,10],[48,57,40,5]]);
 v[49*w+57]=NaN;
 const [lo,la]=c.gridInv(G)(48,57);
 for(const z of [4,6,7])assert(!lows(v,z).some(q=>Math.abs(q[0]-lo)<1&&Math.abs(q[1]-la)<1));
});
test('flat-bottomed low is marked once',()=>{
 const v=field([[30,32,40,10],[48,57,40,5]]);
 const p=Math.min(...[v[48*w+57],v[48*w+58]]);
 v[48*w+57]=p;v[48*w+58]=p;
 const [lo,la]=c.gridInv(G)(48,57);
 assert.equal(lows(v,4).filter(q=>Math.abs(q[0]-lo)<2&&Math.abs(q[1]-la)<2).length,1);
});
test('special ensemble low detection is unchanged',()=>{
 const v=field([[30,32,40,10],[48,57,40,5]]);
 const L=lows(v,4,true);
 assert.equal(L.length,1);
 assert(!L.some(q=>q[4]));
});
test('worker and main thread produce the same centres',()=>{
 const v=field([[30,32,40,10],[48,57,40,5]]);
 c.API={model:()=>md};
 for(const z of [4,6,7]){
  const par=c.hlSet(z);
  const a=c.hlCompute({G,D:{raw:{mslp:{v}}},md},par);
  const b=c.wxZoomBundle({md,w,h,P:{},iso:v,mslp:v,needHL:true,par}).hl;
  assert.equal(JSON.stringify(a),JSON.stringify(b));
 }
});
test('combined grids do not duplicate a new secondary low',()=>{
 const v=field([[30,32,40,10],[48,57,40,5]]);
 // The mate covers the same field; shift the primary only for membership so mate markers lie outside it.
 const shifted={...G,ij:()=>[-100,-100]};
 c.API={model:()=>md};
 const par=c.hlSet(4),D={raw:{mslp:{v}}};
 const a=c.hlCompute({G:shifted,G1:G,D,D1:D,md,mate:{run:'ifs/test'}},par);
 const [lo,la]=c.gridInv(G)(48,57);
 assert.equal(a.filter(q=>!q[3]&&Math.abs(q[0]-lo)<2&&Math.abs(q[1]-la)<2).length,1);
 assert(a.some(q=>q[4]));
});
test('Benjamin example: ECMWF 18Z F+48 secondary low west of Washington',()=>{
 const zlib=require('zlib');
 const f=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/zoom_ecmwf_2026122818_f048_mslp.json'),'utf8'));
 const b=zlib.inflateSync(Buffer.from(f.data,'base64')),v=Float32Array.from(b,x=>f.lo+x*(f.hi-f.lo)/255);
 const m={...md,crop:f.crop},g=c.gridOf(m,f.width,f.height);
 for(const z of [4,6,7]){
  const L=Array.from(c.hlCentres(g,{raw:{mslp:{v}}},m,c.hlSet(z))).filter(q=>!q[3]);
  const main=L.filter(q=>Math.abs(q[1]-55.7)<1.5&&Math.abs(q[0]+141.8)<2);
  const secondary=L.filter(q=>Math.abs(q[1]-47.75)<1&&Math.abs(q[0]+129)<2);
  assert.equal(main.length,1,JSON.stringify(L));
  if (z === 4) assert.equal(Math.round(main[0][2]),959);
  else assert(main[0][2] >= 958 && main[0][2] < 960);
  assert.equal(secondary.length,1,JSON.stringify({z,L}));
  assert.equal(Math.round(secondary[0][2]),977);
 }
});
console.log('Zoomable all-lows test PASS: '+n+' cases');

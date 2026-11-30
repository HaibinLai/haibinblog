const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const file = process.argv[2] || require('node:path').join(__dirname, '../public/interactive/gemm-io-explorer/index.html');
const html = fs.readFileSync(file,'utf8');
class Element {
  constructor(tag='div'){this.tag=tag;this.value='';this.options=[];this.children=[];this.dataset={};this.classList={toggle(){}};this.events={};}
  set value(x){this._value=String(x);}
  get value(){return this._value||'';}
  set innerHTML(x){this.html=x;if(this.tag==='select'){this.options=[];this.value='';}}
  get innerHTML(){return this.html||'';}
  appendChild(x){this.children.push(x);if(this.tag==='select'){this.options.push(x);if(this.options.length===1)this.value=String(x.value);}return x;}
  setAttribute(k,v){this[k]=v;} addEventListener(k,v){this.events[k]=v;} click(){if(this.events.click)this.events.click();}
}
const nodes={};
for(const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)){
 const e=nodes[m[2]]=new Element(m[1]);const v=m[0].match(/\bvalue="([^"]*)"/);if(v)e.value=v[1];
}
nodes.mode.value='parallel';nodes.preset.value='custom';
const ctx=vm.createContext({document:{getElementById:id=>{assert.ok(nodes[id],id);return nodes[id];},createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),querySelectorAll:()=>[]},console,Blob,URL,setTimeout,clearTimeout,setInterval,clearInterval});
for(const s of html.matchAll(/<script>([\s\S]*?)<\/script>/g))vm.runInContext(s[1],ctx,{timeout:3000});
function run(s){return vm.runInContext(s,ctx,{timeout:3000});}
let cases=0;
for(const family of ['parallel','local']){
 nodes.mode.value=family;
 const data=run(family);
 for(const d of data){nodes.n.value=String(d.n);nodes.owners.value=String(d.owners);nodes.block.value=String(d.block);run('sync()');assert.equal(Number(nodes.bound.textContent.replaceAll(',','')),d.bound);assert.equal(d.rep+d.J+d.L-d.nu,d.bound);assert.equal(d.Qtotal-d.bound,d.gap);cases++;}
}
// A large local block selection must normalize when switching to parallel mode.
nodes.mode.value='local';nodes.n.value='24';nodes.block.value='8';run('sync()');nodes.mode.value='parallel';run('sync()');assert.equal(run('selected() !== undefined'),true);
for(const preset of ['1024','4096','rect']){nodes.preset.value=preset;run('applyPreset()');assert.equal(run('lastResearch !== null'),true);assert.equal(nodes.export.disabled,false);}
nodes.rm.value='0';run('analyzeResearch()');assert.equal(run('lastResearch'),null);assert.equal(nodes.export.disabled,true);
nodes.preset.value='1024';run('applyPreset()');nodes.g1.value='1.5,2,2';run('analyzeResearch()');assert.equal(run('lastResearch'),null);
nodes.preset.value='rect';run('applyPreset()');assert.equal(run('JSON.parse(JSON.stringify(lastResearch)).schemaVersion'),1);
// Independently compare the tile expression with the explicit loop for ragged tiles.
for(const [m,k,n,b] of [[5,7,3,2],[2,3,4,8],[8,8,8,1]]){
 let q=0;for(let i=0;i<m;i+=b)for(let x=0;x<k;x+=b)for(let j=0;j<n;j+=b)q+=Math.min(b,m-i)*Math.min(b,k-x)+Math.min(b,k-x)*Math.min(b,n-j)+2*Math.min(b,m-i)*Math.min(b,n-j);
 assert.equal(run(`tileTraffic(${m},${k},${n},${b})`),q);
}
assert.ok(!html.includes("fetch('../work/"));
assert.equal(run('archivedSweep.length'),36);
console.log(`Explorer verified: ${cases} archived traces; 3 presets; invalid configurations blocked; tile traffic agrees with explicit loops; no local CSV dependency.`);

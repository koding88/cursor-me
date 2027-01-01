// Nạp agent-harness.cjs đúng kiểu host (vm.compileFunction), native được thay bằng stub.
const fs=require('fs'),path=require('path'),vm=require('vm'),{createRequire,isBuiltin}=require('module');
const H=path.resolve(__dirname,'../../agent-harness/versions/8ae3876a39cc16415becb1d391ce95821b1fdcf2fcd1be53154b4c1ff2d6dee5');
const used=new Set();
function stub(id){ const h={get:(t,k)=>typeof k==='symbol'||k==='then'?undefined:k==='__esModule'?false:stub(id+'.'+k),apply:()=>{used.add(id);return undefined},construct:()=>stub(id+'()')}; return new Proxy(function(){},h); }
exports.used=used;
exports.load=function(extra=''){
  const f=path.join(H,'agent-harness.cjs'); const req=createRequire(f); const native=[];
  const m={exports:{}}; const r=id=>isBuiltin(id)?req(id):(native.push(id),stub(id));
  const box={};
  const src=fs.readFileSync(f,'utf8')+(extra?`\n;(${extra})(__box);`:'');
  vm.compileFunction(src,['exports','require','module','__filename','__dirname','__box'],{filename:f})(m.exports,r,m,f,H,box);
  return {mod:m.exports,native,box,manifest:JSON.parse(fs.readFileSync(path.join(H,'manifest.json'),'utf8'))};
};

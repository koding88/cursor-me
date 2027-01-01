const fs=require('fs'),path=require('path'),c=require('crypto');
const H='agent-harness/versions/8ae3876a39cc16415becb1d391ce95821b1fdcf2fcd1be53154b4c1ff2d6dee5';
const m=fs.readFileSync(H+'/manifest.json'),sig=JSON.parse(fs.readFileSync(H+'/manifest.sig'));
const d=fs.readFileSync('app/extensions/cursor-agent-host/dist/agent-host-daemon/dist/bin/daemon.cjs','utf8');
const t=sig.payloadType, pae=b=>Buffer.concat([Buffer.from(`DSSEv1 ${Buffer.byteLength(t)} ${t} ${b.length} `),b]);
const key=id=>d.match(new RegExp(`keyId:"${id}",spki:"([^"]+)"`))[1];
for(const [name,b] of [['nguyên bản',m],['sửa 1 byte',Buffer.concat([m,Buffer.from(' ')])]])
 for(const s of sig.signatures) console.log(name,s.keyId,c.verify(s.algorithm.includes('384')?'sha384':'sha256',pae(b),{key:Buffer.from(key(s.keyId),'base64'),format:'der',type:'spki'},Buffer.from(s.signature,'base64')));

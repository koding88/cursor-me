// Một lượt agent đầy đủ trong harness thật, "model" là hàm giả chạy trong tiến trình. Không mạng.
const fs=require('fs'); const {load,used}=require('./load.cjs');
const d=fs.readFileSync(__dirname+'/../../app/extensions/cursor-agent-host/dist/agent-host-daemon/dist/bin/daemon.cjs','utf8');
let i=d.indexOf('pinned_run_ready_metadata_default={models')+'pinned_run_ready_metadata_default='.length,j=i,n=0,q=false;
for(;;j++){const c=d[j]; if(q){if(c==='\\')j++; else if(c==='"')q=false;} else if(c==='"')q=true; else if(c==='{')n++; else if(c==='}'&&--n===0){j++;break}}
const pinned=(0,eval)('('+d.slice(i,j)+')');
const meta={...pinned.unclassified,vendor:'anthropic',promptVersion:'latest',selfIdentityName:'BYOK Smoke'};
const T0=performance.now(); const ev=(k,x='')=>console.log(String(Math.round(performance.now()-T0)).padStart(5)+'ms',k,x);
const {mod,box,manifest,native}=load('b=>{b.zet=zet;b.Ket=Ket}');
const CM=box.zet.methods.run.I, SM=box.zet.methods.run.O;
let inv=0; const rpcs=new Set();
const backendTransport={
  async unary(s,m){rpcs.add(s.typeName+'/'+m.name); ev('BACKEND unary',s.typeName+'/'+m.name); return {stream:false,service:s,method:m,header:new Headers(),trailer:new Headers(),message:new m.O()};},
  async stream(s,m,sig,to,hdr,input){
    rpcs.add(s.typeName+'/'+m.name); ev('BACKEND stream',s.typeName+'/'+m.name);
    const R=o=>m.O.fromJson(o,{ignoreUnknownFields:true});
    return {stream:true,service:s,method:m,header:new Headers(),trailer:new Headers(),message:(async function*(){
      for await(const c of input){ const k=c.message.case,v=c.message.value; 
        if(k==='runRequest'){ ev('  -> runRequest','model='+v.requestedModel?.modelId+' mode='+v.agentMode);
          yield R({runReady:{resolvedModel:v.requestedModel.toJson(),...(process.env.NOMETA?{}:{promptModelMetadata:process.env.BADVER?{...meta,promptVersion:'my-own'}:meta}),...(process.env.ZIP?{requestCompression:{encodings:['RUN_INFERENCE_REQUEST_ENCODING_ZSTD','RUN_INFERENCE_REQUEST_ENCODING_GZIP'],maxDecodedBytes:10000000,treatmentPercent:100}}:{}),acceptsClientHeartbeat:true}}); ev('  <- runReady'); }
        else if(k==='invokeModel'){ inv++; if(v.compressedRequest){const z=require('zlib');const c=v.compressedRequest;v.request=new (v.constructor.fields.find(2).T)().fromBinary(c.encoding===1?z.zstdDecompressSync(c.data):z.gunzipSync(c.data));ev('     giải nén','encoding='+c.encoding+' '+c.data.length+' -> '+c.decodedSize);} const r=v.request; const id=v.invocationId;
          ev('  -> invokeModel #'+inv,`messages=${r.messages.length} tools=${r.tools.length} compressed=${!!v.compressedRequest} bytes=${v.toBinary().length}`);
          if(inv===1){ console.log('      tools:',r.tools.map(t=>t.name).join(',')); console.log('      roles:',r.messages.map(x=>x.toJson().role).join(','));
            fs.writeFileSync(__dirname+'/invoke1.json',JSON.stringify(v.toJson(),null,1)); }
          const p=x=>R({invocationResponse:{invocationId:id,response:x}});
          if(inv===1){ yield p({invocationId:{invocationId:id}}); yield p({thinkingPart:{text:'Cần đọc file.'}}); yield p({thinkingPart:{text:'',signature:'c2ln',isFinal:true}});
            yield p({toolCallPart:{toolCallId:'call_1',toolName:process.env.TOOL||'Read'}}); yield p({toolCallPart:{toolCallId:'call_1',args:'{"path":'}}); yield p({toolCallPart:{toolCallId:'call_1',args:process.env.TOOL?'"x","search_term":"cursor byok","url":"https://example.com","explanation":"x","description":"mèo","filename":"a.png"}':'"/ws/hello.txt"}'}});
            yield p({toolCallPart:{toolCallId:'call_1',toolName:process.env.TOOL||'Read',args:process.env.TOOL?JSON.stringify({search_term:'cursor byok',explanation:'x',url:'https://example.com',description:'mèo',filename:'a.png'}):JSON.stringify({path:'/ws/hello.txt'}),isComplete:true}}); }
          else { const last=r.messages.at(-1).toJson(); console.log('      last msg:',JSON.stringify(last).slice(0,300)); yield p({invocationId:{invocationId:id}}); for(const t of ['Nội dung ','file là: ','xin chào.']) yield p({textPart:{text:t}}); yield p({textPart:{text:'',isFinal:true}}); }
          yield p({usage:{promptTokens:100,completionTokens:10,totalTokens:110}}); yield p({extendedUsage:{inputTokens:100,outputTokens:10,maxTokens:200000}}); yield p({responseInfo:{id:'resp_'+inv,model:'claude-byok',createdAt:String(Date.now()),messages:[]}}); 
          yield R({invocationEnd:{invocationId:id}}); ev('  <- invocationEnd #'+inv); }
        else if(k==='finishRun'){ ev('  -> finishRun','turnCompleted='+v.turnCompleted); return; }
        else ev('  -> '+k);
      }})()};
  }};
const {transport}=mod.activate({module:{...manifest,source:'installed'},backendTransport,privacyMode:1,checkFeatureGate:async()=>false,telemetry:{tags:{},log:l=>{ if(l.level!=='info'&&l.level!=='debug') console.log('  LOG',l.level,l.message.slice(0,220),(l.metadata||'').slice(0,250),(l.error||'').slice(0,300)); },increment(){},distribution(){},gauge(){}}});
const env=b=>{const h=Buffer.alloc(5);h.writeUInt32BE(b.length,1);return Buffer.concat([h,b])};
const q1=[];let wake;const send=o=>{q1.push(env(Buffer.from(CM.fromJson(o).toBinary())));wake?.()}; let closed=false;
async function* body(){for(;;){while(q1.length)yield q1.shift(); if(closed)return; await new Promise(r=>wake=r)}}
send({runRequest:{conversationState:{},conversationId:'conv-1',requestedModel:{modelId:'claude-byok'},action:{userMessageAction:{userMessage:{text:'đọc hello.txt giúp tôi',messageId:'m1',mode:'AGENT_MODE_AGENT'},requestContext:{env:{osVersion:'darwin 25',workspacePaths:['/ws'],shell:'zsh'}}}}}});
const blobs=new Map(); let text='',ckpt=0,kv=0,execs=[];
(async()=>{
  const kill=setTimeout(()=>{ev('TIMEOUT');process.exit(2)},20000);
  const res=await transport.call({httpVersion:'2',url:'https://agent-harness.local/agent.v1.AgentService/Run',method:'POST',header:new Headers({'content-type':'application/connect+proto','connect-protocol-version':'1','x-request-id':'req-1','x-original-request-id':'req-1'}),body:body(),signal:new AbortController().signal});
  ev('HTTP',res.status); let buf=Buffer.alloc(0);
  for await(const ch of res.body){ buf=Buffer.concat([buf,ch]); while(buf.length>=5){const f=buf[0],l=buf.readUInt32BE(1); if(buf.length<5+l)break; const p=buf.subarray(5,5+l);buf=buf.subarray(5+l);
    if(f&2){ev('END',p.toString().slice(0,600));continue}
    const m=SM.fromBinary(p).message,v=m.value;
    if(m.case==='kvServerMessage'){kv++; const a=v.message; if(a.case==='setBlobArgs'){blobs.set(Buffer.from(a.value.blobId).toString('hex'),a.value.blobData);send({kvClientMessage:{id:v.id,setBlobResult:{}}})} else {const b=blobs.get(Buffer.from(a.value.blobId).toString('hex'));send({kvClientMessage:{id:v.id,getBlobResult:b?{blobData:Buffer.from(b).toString('base64')}:{}}})}}
    else if(m.case==='execServerMessage'){const c=v.message.case;execs.push(c);ev('HOST exec',c+' '+JSON.stringify(v.message.value.toJson()).slice(0,160)); let r={};
      if(c==='readArgs')r={readResult:{success:{path:v.message.value.path,content:'xin chào',totalLines:1,fileSize:'9'}}};
      else if(c==='requestContextArgs')r={requestContextResult:{success:{requestContext:{env:{osVersion:'darwin 25',workspacePaths:['/ws'],shell:'zsh'}}}}};
      else if(c==='redactedReadArgs')r={redactedReadResult:{success:{path:v.message.value.path,content:'xin chào',totalLines:1,fileSize:'9'}}};
      send({execClientMessage:{id:v.id,execId:v.execId,...r}}); send({execClientControlMessage:{streamClose:{id:v.id}}});}
    else if(m.case==='conversationCheckpointUpdate')ckpt++;
    else if(m.case==='interactionUpdate'){const u=v.message; if(u.case==='textDelta')text+=u.value.text; if(u.case!=='heartbeat'&&u.case!=='tokenDelta')ev('UI',u.case)}
    else {ev('HOST',m.case+' '+(v.query?.case||'')); if(v.query?.case==='webSearchRequestQuery')send({interactionResponse:{id:v.id,webSearchRequestResponse:{approved:{}}}}); if(v.query?.case==='webFetchRequestQuery')send({interactionResponse:{id:v.id,webFetchRequestResponse:{approved:{}}}});}
  }}
  closed=true;wake?.();clearTimeout(kill);
  console.log('\nKẾT QUẢ text=',JSON.stringify(text),'invocations=',inv,'exec=',execs,'checkpoints=',ckpt,'kv=',kv,'blobs=',blobs.size,'\nRPC tới backend:',[...rpcs],'\nnative stub bị gọi:',[...used]); transport.dispose(); process.exit(0);
})().catch(e=>{console.log('ERR',e);process.exit(1)});

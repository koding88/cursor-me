/**
 * Settings → Models enhancer:
 *   1. Inserts a collapsible header (icon tile, name, live count) before each provider group, and a
 *      foot after it that says why an open group shows no rows. Any provider gets both: an unknown
 *      one has its initials as the icon. Open/closed state is saved in localStorage.
 *   2. Adds a refresh icon button and an "all models enabled" switch to the toolbar and to each
 *      provider header. The toolbar ones replace the host's own refresh button, which is hidden.
 *      The switch copies its look from the host's own model switches.
 *   3. Expands the host's collapsed list ("Show N more") so that every provider has its rows, and
 *      replaces that control with our own, which hides and shows only the disabled models.
 *   4. Temporarily hides the "Add Custom Model" button and the "API Keys" section.
 *
 * Cursor's Models settings list renders every available model as a flat row with
 * `data-settings-model-item`. This renderer-side enhancer reads the provider → model mapping
 * from the local BYOK server and leaves React's own nodes untouched (only inserts/hides nodes).
 */
import { QUOTA_BRAND_PATHS } from './quota-brand-paths.js';

const SCRIPT_TEMPLATE = `(function(){
  if(globalThis.__ccursorModelGroups) return;
  globalThis.__ccursorModelGroups=true;
  var BYOK_URL="http://127.0.0.1:39831";
  var BRANDS=__MODEL_GROUP_BRANDS__;
  var SVGNS="http://www.w3.org/2000/svg";
  var STORAGE_KEY="ccursor.modelGroups.expanded.v1";
  var CACHE_KEY="ccursor.modelGroups.groups.v1";
  var lookup=null;
  var baseLookup={};
  var providerList=[];
  var expanded={};
  var scheduled=false;
  var applying=false;
  var bulkBusy=null;
  var refreshing={};
  var listParent=null;
  var disabledOpen={};
  var nativeMore={};
  var failed={};
  var pendingToggle={};
  var CLOUD_TYPES=["claude-agent","chatgpt","ollama-cloud","google-ai-plan","github-copilot"];
  // API formats of custom providers: they say how to talk to a server, not whose brand it is.
  var PROTOCOL_TYPES=["anthropic","openai-chat","openai-responses","gemini"];
  var NATIVE_REFRESH='button[aria-label="Refresh model list"],button[aria-label="Refreshing model list"],button[title="Refresh model list"],button[title="Refreshing model list"]';
  var REFRESH_ICON="M13 8a5 5 0 1 1-1.5-3.6L13 5.5M13 2.5v3h-3";
  var CSS=[
    "html.ccgs-booting [data-settings-model-item]{visibility:hidden!important}",
    "[data-ccursor-model-group],[data-ccursor-model-foot],[data-ccursor-model-bulk],[data-ccursor-show-more]{",
    "--ccm-text:var(--cursor-text-primary,var(--vscode-foreground,currentColor));",
    "--ccm-muted:var(--cursor-text-secondary,var(--vscode-descriptionForeground,currentColor));",
    "--ccm-line:var(--cursor-stroke-secondary,rgba(128,128,128,0.24));",
    "--ccm-fill:var(--cursor-bg-quaternary,rgba(128,128,128,0.12));",
    "--ccm-tile:var(--cursor-bg-secondary,rgba(128,128,128,0.18));",
    "--ccm-focus:var(--vscode-focusBorder,var(--cursor-bg-blue-primary,currentColor));",
    "font-family:inherit;letter-spacing:0;box-sizing:border-box}",

    "[data-ccursor-model-group]{position:relative;isolation:isolate;display:flex;align-items:center;gap:10px;flex:none;width:100%;max-width:100%;min-width:0;min-height:52px;margin:0;padding:8px 12px;border-top:1px solid var(--ccm-line);color:var(--ccm-text);text-align:left;cursor:pointer;user-select:none}",
    // Inset, so that the fill never pokes out of the rounded corners of the host card.
    "[data-ccursor-model-group]::before{content:'';position:absolute;inset:4px;z-index:-1;border-radius:6px;background:var(--ccm-fill);opacity:0;pointer-events:none}",
    "[data-ccursor-model-group][aria-expanded='true']::before{opacity:0.6}",
    "[data-ccursor-caret]{display:block;flex:none;color:var(--ccm-muted);transition:transform 0.15s ease}",
    "[aria-expanded='true']>[data-ccursor-caret]{transform:rotate(90deg)}",
    "[data-ccursor-model-tile]{display:flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;border-radius:6px;overflow:hidden;background:var(--ccm-tile);font-size:11px;font-weight:600;line-height:1;white-space:nowrap}",
    "[data-ccursor-model-text]{display:flex;flex-direction:column;flex:1;min-width:0;gap:2px}",
    "[data-ccursor-model-name],[data-ccursor-model-meta]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    "[data-ccursor-model-name]{font-size:13px;font-weight:500;line-height:18px}",
    "[data-ccursor-model-meta]{font-size:12px;line-height:16px;color:var(--ccm-muted);font-variant-numeric:tabular-nums}",
    "[data-ccursor-model-meta][data-tone='error']{color:var(--vscode-errorForeground,var(--ccm-text))}",

    "[data-ccursor-model-bulk]{display:inline-flex;align-items:center;gap:8px;flex:none}",
    "[data-ccursor-model-slot]{display:inline-flex;align-items:center;gap:8px;flex:none;min-height:28px;font-size:12px;line-height:16px;white-space:nowrap;color:var(--ccm-muted)}",
    "[data-ccursor-bulk-action='refresh']{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;margin:0;padding:0;border:none;border-radius:6px;background:transparent;color:var(--ccm-muted);cursor:pointer}",
    "[data-ccursor-bulk-action='refresh'][data-failed]{color:var(--vscode-errorForeground,var(--ccm-text))}",
    "[data-ccursor-bulk-action='refresh']:disabled{cursor:progress}",
    "[data-ccursor-bulk-action='refresh'][aria-busy='true']>svg{animation:ccursor-model-spin 1s linear infinite}",
    "@keyframes ccursor-model-spin{to{transform:rotate(360deg)}}",

    "[data-ccursor-model-foot]{display:none;flex:none;width:100%;color:var(--ccm-muted);font-size:12px;line-height:16px}",
    "[data-ccursor-model-foot][data-note]{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:4px 12px 12px 72px}",
    // Rows without a provider can follow a group: this line ends the group above them.
    "[data-ccursor-model-foot]:has(+ [data-settings-model-item]){display:flex;border-bottom:1px solid var(--ccm-line)}",

    "[data-ccursor-note-action]{display:inline-flex;align-items:center;justify-content:center;flex:none;height:24px;padding:0 8px;border:1px solid var(--ccm-line);border-radius:6px;background:transparent;color:var(--ccm-muted);font-family:inherit;font-size:12px;line-height:16px;white-space:nowrap;cursor:pointer}",

    "[data-ccursor-model-group]:focus-visible{outline:1px solid var(--ccm-focus);outline-offset:-4px;border-radius:8px}",
    "[data-ccursor-bulk-action]:focus-visible,[data-ccursor-note-action]:focus-visible{outline:1px solid var(--ccm-focus)!important;outline-offset:2px!important}",
    "@media (hover:hover){",
    "[data-ccursor-model-group]:hover::before{opacity:1}",
    "[data-ccursor-bulk-action='refresh']:not(:disabled):hover{background:rgba(128,128,128,0.2);color:var(--ccm-text)}",
    "[data-ccursor-note-action]:hover{background:rgba(128,128,128,0.24)}",
    "}",
    "@media (prefers-reduced-motion:reduce){[data-ccursor-caret]{transition:none}[data-ccursor-bulk-action='refresh'][aria-busy='true']>svg{animation:none;opacity:0.5}}"
  ].join("");
  try{
    var saved=localStorage.getItem(STORAGE_KEY);
    if(saved){var parsed=JSON.parse(saved);if(parsed&&typeof parsed==="object")expanded=parsed;}
  }catch(e){}
  function norm(v){return String(v||"").replace(/\\s+/g," ").trim().toLowerCase();}
  // "gpt-oss:20b" -> "gpt-oss"
  function baseName(key){return key.replace(/:[^:\\s]+$/,"");}
  // "Claude Agent (Claude Code)" -> "Claude Agent". For display only: matching uses the full name.
  function shortProvider(name){
    var full=String(name||"").replace(/\\s+/g," ").trim();
    return full.replace(/\\s*\\([^()]*\\)$/,"")||full;
  }
  // "OpenAI (Work)" and "OpenAI (Home)" would both read "OpenAI", so those keep the full name.
  function setLabels(list){
    list.forEach(function(info){
      var label=shortProvider(info.name);
      var clash=list.some(function(o){return o!==info&&norm(shortProvider(o.name))===norm(label);});
      info.label=(clash?info.name.trim():label)||"Unnamed provider";
    });
  }
  function isExpanded(id){return expanded[id]===true;}
  function persistExpanded(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(expanded));}catch(e){}}
  function toggleGroup(id){
    if(isExpanded(id))delete expanded[id];
    else expanded[id]=true;
    persistExpanded();
    schedule();
  }
  function searchInput(){return document.querySelector('input[aria-label="Add or search model"]');}
  function modelRows(){return Array.prototype.slice.call(document.querySelectorAll("[data-settings-model-item]"));}
  function searchQuery(){
    var input=searchInput();
    return input&&input.value?String(input.value).trim():"";
  }
  function applyGroups(groups){
    if(!Array.isArray(groups))return false;
    var next={};
    var nextBases={};
    var nextList=[];
    for(var i=0;i<groups.length;i++){
      var g=groups[i];
      var models=Array.isArray(g.models)?g.models:[];
      var allEnabled=models.length>0&&models.every(function(m){return m&&m.enabled===true;});
      var providerInfo={id:String(g.id||g.name||""),name:String(g.name||g.id||""),type:String(g.type||""),count:models.length,allEnabled:allEnabled};
      nextList.push(providerInfo);
      for(var k=0;k<models.length;k++){
        var m=models[k];
        var keys=[m.displayName,m.apiModel,m.id];
        for(var t=0;t<keys.length;t++){
          var key=norm(keys[t]);
          if(!key)continue;
          if(!next[key])next[key]=providerInfo;
          var base=baseName(key);
          if(nextBases[base]===undefined)nextBases[base]=providerInfo;
          else if(nextBases[base]!==providerInfo)nextBases[base]=null;
        }
      }
    }
    setLabels(nextList);
    lookup=next;
    baseLookup=nextBases;
    providerList=nextList;
    return true;
  }
  function loadCachedGroups(){
    try{
      var raw=localStorage.getItem(CACHE_KEY);
      if(!raw)return;
      var cached=JSON.parse(raw);
      if(applyGroups(cached))schedule();
    }catch(e){}
  }
  function loadGroups(){
    return fetch(BYOK_URL+"/ccursor/model-groups",{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).then(function(j){
      if(!j||!Array.isArray(j.groups))return;
      applyGroups(j.groups);
      try{localStorage.setItem(CACHE_KEY,JSON.stringify(j.groups));}catch(e){}
      schedule();
    }).catch(function(){if(!lookup)setTimeout(loadGroups,500);});
  }
  function rowTitle(row){
    var labeled=row.querySelector('[aria-label$=" enabled"]');
    if(labeled){
      var label=labeled.getAttribute("aria-label")||"";
      return label.replace(/\\s+enabled$/,"");
    }
    var text=(row.textContent||"").replace(/\\s+/g," ").trim();
    return text.replace(/\\s*MAX Only\\s*$/,"").replace(/\\s*\\(Blocked by admin\\)\\s*$/,"");
  }
  function modelOwner(key){return lookup[key]||baseLookup[baseName(key)]||null;}
  // The provider that a title names next to the model. The longest name wins: "OpenAI (Work)" over "Work".
  function namedOwner(key){
    var best=null;
    var bestLength=0;
    for(var i=0;i<providerList.length;i++){
      var info=providerList[i];
      var name=norm(info.name);
      if(!name||name.length<bestLength)continue;
      var named=key.endsWith(" · "+name)||key.endsWith(" - "+name)||key.endsWith(" ("+name+")")||key.startsWith(name+" · ")||key.startsWith(name+" - ");
      // Without a separator the rest must be a known model: "Claude Opus" can be the host's own model.
      if(!named&&key.startsWith(name+" "))named=modelOwner(key.slice(name.length+1))===info;
      if(!named&&key.endsWith(" "+name))named=modelOwner(key.slice(0,-name.length-1))===info;
      if(named){best=info;bestLength=name.length;}
    }
    return best;
  }
  function lookupTitle(title){
    var key=norm(title);
    var sep=key.indexOf(" · ");
    return lookup[key]||namedOwner(key)||modelOwner(key)||(sep>0?modelOwner(key.slice(0,sep)):null);
  }
  // The only row -> provider mapping: grouping, visibility and the switches all use it.
  function rowOwner(row){return lookup?lookupTitle(rowTitle(row)):null;}
  function brandIn(text){
    var t=String(text||"").toLowerCase();
    if(t.indexOf("claude")!==-1||t.indexOf("anthropic")!==-1)return "claude";
    if(t.indexOf("ollama")!==-1)return "ollama";
    if(t.indexOf("openai")!==-1||t.indexOf("chatgpt")!==-1||t.indexOf("codex")!==-1)return "openai";
    return "";
  }
  function brandFor(info){
    return (PROTOCOL_TYPES.indexOf(info.type)===-1&&brandIn(info.type))||brandIn(info.name);
  }
  // "My Provider" -> "MP", "Groq" -> "GR", "" when the name has no letters or digits.
  function monogram(name){
    var words=String(name||"").normalize("NFC").match(/[\\p{L}\\p{N}]+/gu)||[];
    var chars=words.length>1?[Array.from(words[0])[0],Array.from(words[1])[0]]:Array.from(words[0]||"").slice(0,2);
    return Array.from(chars.join("").toUpperCase()).slice(0,2).join("");
  }
  function svg(tag,attrs){var e=document.createElementNS(SVGNS,tag);for(var k in attrs)e.setAttribute(k,attrs[k]);return e;}
  function caretNode(){
    var s=svg("svg",{width:"12",height:"12",viewBox:"0 0 12 12","aria-hidden":"true","data-ccursor-caret":"1",fill:"none",stroke:"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round"});
    s.appendChild(svg("path",{d:"M4 2.5 8 6l-4 3.5"}));
    return s;
  }
  function part(tag,name){var e=document.createElement(tag);e.setAttribute("data-ccursor-"+name,"1");return e;}
  function setText(el,text){if(el.textContent!==text)el.textContent=text;}
  function tileNode(info){
    var tile=part("span","model-tile");
    tile.setAttribute("aria-hidden","true");
    var path=BRANDS[brandFor(info)];
    var initials=path?"":monogram(info.label);
    if(initials){
      tile.textContent=initials;
      return tile;
    }
    var s=svg("svg",{width:"16",height:"16",viewBox:"0 0 24 24"});
    if(path)s.setAttribute("fill","currentColor");
    else{
      path="M12 3.5 19.5 7.5v9L12 20.5 4.5 16.5v-9zM4.8 7.7 12 11.8l7.2-4.1M12 11.8v8.7";
      s.setAttribute("fill","none");
      s.setAttribute("stroke","currentColor");
      s.setAttribute("stroke-width","1.8");
      s.setAttribute("stroke-linejoin","round");
    }
    s.appendChild(svg("path",{d:path}));
    tile.appendChild(s);
    return tile;
  }
  function isOurNode(node){
    return node&&node.nodeType===1&&node.getAttribute&&(node.getAttribute("data-ccursor-model-group")!==null||node.getAttribute("data-ccursor-model-foot")!==null||node.getAttribute("data-ccursor-model-bulk")!==null||node.getAttribute("data-ccursor-bulk-action")!==null);
  }
  function hideRemovedEntries(){
    if(!document.querySelector('[data-settings-model-item]')&&!searchInput())return;
    var buttons=document.querySelectorAll("button");
    for(var i=0;i<buttons.length;i++){
      var b=buttons[i];
      var label=(b.textContent||"").replace(/\\s+/g," ").trim();
      if(label==="Add Custom Model"){
        if(b.style.display!=="none")b.style.display="none";
      }else if(label==="API Keys"){
        if(b.style.display!=="none")b.style.display="none";
        var next=b.nextElementSibling;
        if(next&&/personal API keys/i.test(next.textContent||"")){
          if(next.style.display!=="none")next.style.display="none";
        }
      }
    }
  }
  function applyGroupState(){
    var forceOpen=searchQuery().length>0;
    var rows=modelRows();
    var stats={};
    for(var r=0;r<rows.length;r++){
      var row=rows[r];
      var info=rowOwner(row);
      var orig=row.getAttribute("data-ccursor-orig-display");
      if(orig===null){orig=row.style.display||"";row.setAttribute("data-ccursor-orig-display",orig);}
      var off=isDisabledRow(row);
      var visible=forceOpen||!info||isExpanded(info.id);
      if(visible&&!forceOpen&&off) visible=info?disabledOpen[info.id]===true:false;
      var target=visible?orig:"none";
      if(row.style.display!==target)row.style.display=target;
      if(info){
        var stat=stats[info.id]=stats[info.id]||{rows:0,on:0,off:0};
        stat.rows++;
        if(off)stat.off++;else stat.on++;
      }
    }
    var headers=document.querySelectorAll("[data-ccursor-model-group]");
    for(var i=0;i<headers.length;i++){
      var h=headers[i];
      var open=forceOpen||isExpanded(h.ccursorInfo.id);
      h.setAttribute("aria-expanded",open?"true":"false");
      syncHeaderText(h,stats[h.ccursorInfo.id]||{rows:0,on:0},open&&!forceOpen);
    }
    var stale=document.querySelectorAll('[data-ccursor-show-more]');
    for(var q=0;q<stale.length;q++) if(stale[q].parentNode) stale[q].parentNode.removeChild(stale[q]);
  }
  function syncHeaderText(h,stat,open){
    var info=h.ccursorInfo;
    var total=Math.max(stat.rows,info.count);
    var models=total===1?" model":" models";
    // How many are on is known only when the host has rendered every row of the provider.
    var known=total>0&&stat.rows===total;
    var count=!total?"No models":known?stat.on+" of "+total+" on":total+models;
    var spoken=!total?"no models":known?stat.on+" of "+total+models+" on":total+models;
    var state=refreshing[info.id]?"Refreshing":failed[info.id]?"Refresh failed":"";
    var meta=h.querySelector("[data-ccursor-model-meta]");
    setText(meta,state||count);
    meta.setAttribute("data-tone",state==="Refresh failed"?"error":"");
    h.setAttribute("aria-label",info.label+", "+spoken+(state?", "+state.toLowerCase():""));
    var offCount=stat.off||0;
    var allHidden=stat.rows>0&&!stat.on&&offCount>0&&disabledOpen[info.id]!==true;
    var note=!open?"":!total?"This provider has no models. Refresh to check again.":!stat.rows?"These models are not in the list yet.":allHidden?"Every model here is off.":"";
    var showToggle=open&&stat.rows>0&&offCount>0;
    var foot=h.ccursorFoot;
    setText(foot.querySelector("[data-ccursor-note-text]"),note);
    if(note)foot.setAttribute("data-note","1");
    else foot.removeAttribute("data-note");
    var action=h.ccursorToggle;
    if(action){
      var label=disabledOpen[info.id]?"Hide disabled":"Show "+offCount+" disabled";
      setText(action,label);
      action.style.display=showToggle?"":"none";
      action.title=label+" models ("+info.label+")";
      action.setAttribute("aria-label",label+" models ("+info.label+")");
    }
  }
  function isDisabledRow(row){
    var el=row.querySelector('[role="switch"]');
    return !!el&&!switchState(el);
  }
  // The host's own control with this text. Only looks inside the Models page: other lists have one too.
  function findNative(pattern){
    var input=searchInput();
    var root=listParent;
    if(root&&root.closest){
      var tab=root.closest('[data-component="glass-settings-tab"]');
      if(tab)root=tab;
    }
    if(root&&(!root.closest||!root.closest('[data-component="glass-settings-tab"]'))){
      while(input&&root&&!root.contains(input))root=root.parentNode;
      if(!input||!root)root=listParent.parentNode||listParent;
    }
    var selectors=['button,[role="button"]',"span"];
    for(var s=0;s<selectors.length;s++){
      var nodes=root.querySelectorAll(selectors[s]);
      for(var i=nodes.length-1;i>=0;i--){
        if(!isOurNode(nodes[i])&&pattern.test((nodes[i].textContent||"").replace(/\\s+/g," ").trim()))return nodes[i];
      }
    }
    return null;
  }
  // Makes the host render all rows. React may take several frames to expand after the click, so a
  // second enhance pass keeps waiting instead of restoring the button; a dead button becomes
  // usable again after a short timeout and is never auto-clicked again in the same state.
  function clickNativeMore(node){
    if(!node)return;
    var target=node;
    if(target.closest){
      var btn=target.closest('button,[role="button"]');
      if(btn)target=btn;
    }
    if(target===node&&node.querySelector){
      var inner=node.querySelector('button,[role="button"],[tabindex]');
      if(inner)target=inner;
    }
    if(target===node){
      // Cursor wraps the text button in spans; click the deepest element that still holds the whole label.
      var el=node;
      for(var depth=0;depth<6;depth++){
        var same=null;
        for(var i=0;i<el.children.length;i++){
          if(String(el.children[i].textContent||"").replace(/\\s+/g," ").trim()===String(el.textContent||"").replace(/\\s+/g," ").trim()){same=el.children[i];break;}
        }
        if(!same)break;
        el=same;
      }
      target=el;
    }
    var types=["pointerdown","mousedown","pointerup","mouseup"];
    for(var t=0;t<types.length;t++){
      try{target.dispatchEvent(new MouseEvent(types[t],{bubbles:true,cancelable:true,view:window}));}catch(e){}
    }
    if(typeof target.click==="function"){
      try{target.click();return;}catch(e){}
    }
    try{target.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,view:window}));}catch(e){}
  }
  function expandNativeList(){
    var more=findNative(/^Show [\\d.,]+ more$/i);
    if(more){
      var attempt=more.textContent+"|"+modelRows().length;
      if(attempt!==nativeMore.attempt)nativeMore={attempt:attempt,node:null,tries:0,waiting:false};
      if(nativeMore.node&&more===nativeMore.node){
        if(nativeMore.waiting){
          if(more.style.display!=="none")more.style.display="none";
          return;
        }
        if(more.style.display==="none")more.style.display="";
        return;
      }
      if(nativeMore.tries>=6){
        if(more.style.display==="none")more.style.display="";
        return;
      }
      nativeMore.node=more;
      nativeMore.tries++;
      nativeMore.waiting=true;
      clickNativeMore(more);
      if(more.style.display!=="none")more.style.display="none";
      setTimeout(function(){
        if(!nativeMore.waiting||nativeMore.node!==more)return;
        nativeMore.waiting=false;
        if(more.parentNode&&more.style.display==="none"&&/^Show [\d.,]+ more$/i.test((more.textContent||"").replace(/\s+/g," ").trim()))more.style.display="";
        schedule();
      },500);
      return;
    }
    nativeMore={};
    var less=findNative(/^Show (less|fewer)$/i);
    if(less&&less.style.display!=="none")less.style.display="none";
  }
  function switchState(el){
    var aria=el.getAttribute("aria-checked");
    if(aria==="true")return true;
    if(aria==="false")return false;
    var state=el.getAttribute("data-state");
    if(state==="checked")return true;
    if(state==="unchecked")return false;
    if(typeof el.checked==="boolean")return el.checked;
    var input=el.querySelector('input[type="checkbox"]');
    return !!(input&&input.checked);
  }
  function canToggle(el){return !el.disabled&&el.getAttribute("aria-disabled")!=="true";}
  // Host switches by provider id, locked ones included; "" holds all of them.
  function switchesByScope(){
    var rows=document.querySelectorAll("[data-settings-model-item]");
    var out={"":[]};
    for(var i=0;i<rows.length;i++){
      var el=rows[i].querySelector('[role="switch"]');
      if(!el)continue;
      out[""].push(el);
      var info=rowOwner(rows[i]);
      if(info)(out[info.id]=out[info.id]||[]).push(el);
    }
    return out;
  }
  // Locked switches count only if there are no others: one that is stuck off would block "turn all off".
  function allOn(switches){
    var free=switches.filter(canToggle);
    if(free.length)switches=free;
    return switches.length>0&&switches.every(switchState);
  }
  function hasModels(scope,switches){
    if(!scope)return switches.some(canToggle);
    return switches.length>0||providerList.some(function(p){return p.id===scope&&p.count>0;});
  }
  function providerScopeAllOn(scope){
    for(var i=0;i<providerList.length;i++) if(providerList[i].id===scope)return providerList[i].allEnabled===true;
    return false;
  }
  function syncActionButtons(){
    var i;
    var buttons=document.querySelectorAll('[data-ccursor-bulk-action="refresh"]');
    for(i=0;i<buttons.length;i++){
      var btn=buttons[i];
      var active=refreshing[btn.getAttribute("data-ccursor-bulk-scope")]===true;
      btn.disabled=active;
      btn.setAttribute("aria-busy",active?"true":"false");
      var broken=!active&&failed[btn.getAttribute("data-ccursor-bulk-scope")]===true;
      var label=btn.ccursorLabel+(broken?". Last refresh failed":"");
      btn.title=label;
      btn.setAttribute("aria-label",label);
      if(broken)btn.setAttribute("data-failed","1");
      else btn.removeAttribute("data-failed");
    }
    var toggles=document.querySelectorAll('[data-ccursor-bulk-action="toggle"]');
    if(!toggles.length)return;
    var byScope=switchesByScope();
    var samples={};
    byScope[""].filter(canToggle).forEach(function(el){var on=switchState(el);if(!samples[on])samples[on]=el;});
    for(i=0;i<toggles.length;i++){
      var sw=toggles[i];
      var scope=sw.getAttribute("data-ccursor-bulk-scope");
      var switches=byScope[scope]||[];
      // When the host has not rendered this provider's rows yet, fall back to the provider's
      // default-on state instead of showing a fake "off" switch next to an all-on toolbar.
      var checked=switches.length?allOn(switches):(scope?providerScopeAllOn(scope):false);
      if(scope&&pendingToggle[scope]!==undefined&&switches.length){
        var want=pendingToggle[scope];delete pendingToggle[scope];
        if(!bulkBusy){(function(sc,w){setTimeout(function(){if(!bulkBusy)setModels(w,sc);},0);})(scope,want);}
      }
      var sample=samples[checked]||null;
      if(sample&&sample.tagName!==sw.tagName){
        var next=bulkSwitch(scope,sw.title,sample.tagName);
        sw.parentNode.insertBefore(next,sw);
        sw.parentNode.removeChild(sw);
        sw=next;
      }
      dressSwitch(sw,sample,checked);
      var busy=!!bulkBusy&&bulkBusy.scope===scope;
      var disabled=!!bulkBusy||!hasModels(scope,switches);
      sw.setAttribute("aria-checked",checked?"true":"false");
      sw.setAttribute("aria-busy",busy?"true":"false");
      // Not the disabled property: that would drop keyboard focus on every toggle.
      sw.setAttribute("aria-disabled",disabled?"true":"false");
      sw.style.opacity=disabled?"0.5":"1";
      sw.style.cursor=busy?"progress":disabled?"default":"pointer";
    }
  }
  // Copies the look of a host switch that is in the same state; draws a plain pill if there is none.
  function dressSwitch(el,sample,checked){
    if(el.ccursorSample===sample&&el.ccursorChecked===checked)return;
    el.ccursorSample=sample;
    el.ccursorChecked=checked;
    Array.prototype.slice.call(el.attributes).forEach(function(a){
      if(a.name==="class"||(a.name.indexOf("data-")===0&&a.name.indexOf("data-ccursor-")!==0))el.removeAttribute(a.name);
    });
    while(el.firstChild)el.removeChild(el.firstChild);
    if(sample){
      Array.prototype.slice.call(sample.attributes).forEach(function(a){
        if(a.name==="class"||a.name.indexOf("data-")===0)el.setAttribute(a.name,a.value);
      });
      el.style.cssText=(sample.style.cssText||"")+";flex:none;margin:0;";
      Array.prototype.slice.call(sample.childNodes).forEach(function(c){el.appendChild(c.cloneNode(true));});
    }else{
      el.style.cssText="display:inline-flex;align-items:center;flex:none;width:28px;height:16px;margin:0;padding:2px;border:none;border-radius:8px;box-sizing:border-box;background:"+(checked?"var(--cursor-bg-blue-primary,var(--vscode-button-background,rgba(128,128,128,0.9)))":"rgba(128,128,128,0.4)")+";";
      var thumb=document.createElement("span");
      thumb.style.cssText="display:block;width:12px;height:12px;border-radius:50%;background:rgba(255,255,255,0.96);pointer-events:none;transform:translateX("+(checked?"12px":"0")+")";
      el.appendChild(thumb);
    }
  }
  function setModels(enable,scope){
    if(bulkBusy)return;
    var passes=0;
    bulkBusy={scope:scope};
    function pass(){
      var pending=(switchesByScope()[scope]||[]).filter(function(el){return canToggle(el)&&switchState(el)!==enable;});
      if(pending.length===0||passes>=3){
        bulkBusy=null;
        syncActionButtons();
        schedule();
        return;
      }
      passes++;
      for(var i=0;i<pending.length;i++)pending[i].click();
      syncActionButtons();
      // Give the host time to render: re-clicking a switch that is still updating would revert it.
      setTimeout(pass,400);
    }
    pass();
  }
  function refreshModels(info){
    var scope=info?info.id:"";
    if(refreshing[scope])return;
    refreshing[scope]=true;
    delete failed[scope];
    syncActionButtons();
    schedule();
    var path="/ccursor/cloud/refresh-models";
    var body={};
    if(info){
      if(CLOUD_TYPES.indexOf(info.type)!==-1)body={provider:info.type};
      else{path="/ccursor/providers/refresh-models";body={providerId:info.id};}
    }
    fetch(BYOK_URL+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})
      .then(function(r){if(!r.ok)failed[scope]=true;})
      .catch(function(){failed[scope]=true;})
      .then(function(){
        var native=info?null:document.querySelector(NATIVE_REFRESH);
        if(native)native.click();
        return loadGroups();
      })
      .then(function(){
        delete refreshing[scope];
        syncActionButtons();
        schedule();
      });
  }
  function labelControl(el,action,scope,label){
    el.title=label;
    el.setAttribute("aria-label",label);
    el.setAttribute("data-ccursor-bulk-action",action);
    el.setAttribute("data-ccursor-bulk-scope",scope);
  }
  function refreshButton(info,suffix){
    var btn=document.createElement("button");
    btn.type="button";
    labelControl(btn,"refresh",info?info.id:"","Refresh models"+suffix);
    btn.ccursorLabel=btn.title;
    var icon=svg("svg",{width:"14",height:"14",viewBox:"0 0 16 16",fill:"none",stroke:"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"});
    icon.style.cssText="display:block;flex:none;pointer-events:none";
    icon.appendChild(svg("path",{d:REFRESH_ICON}));
    btn.appendChild(icon);
    btn.addEventListener("click",function(e){
      e.preventDefault();
      e.stopPropagation();
      refreshModels(info);
    });
    return btn;
  }
  function bulkSwitch(scope,label,tag){
    var sw=document.createElement(tag);
    if(tag.toLowerCase()==="button")sw.type="button";
    sw.setAttribute("role","switch");
    sw.setAttribute("tabindex","0");
    sw.setAttribute("aria-checked","false");
    labelControl(sw,"toggle",scope,label);
    function toggle(e){
      e.preventDefault();
      e.stopPropagation();
      if(e.repeat||bulkBusy)return;
      var switches=switchesByScope()[scope]||[];
      if(switches.length){setModels(!allOn(switches),scope);return;}
      // Rows for this provider are not rendered yet (native Show more failed): remember the
      // intent and force the native list open; it is applied as soon as rows appear.
      pendingToggle[scope]=!(providerScopeAllOn(scope));
      expandNativeList();
      syncActionButtons();
      schedule();
    }
    sw.addEventListener("click",toggle);
    // The host switch may not be a button, so handle the keys here; preventDefault stops a second click.
    sw.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" ")toggle(e);});
    return sw;
  }
  function bulkControls(info){
    var suffix=info?" ("+info.label+")":"";
    var wrap=document.createElement("div");
    wrap.setAttribute("data-ccursor-model-bulk",info?"provider":"all");
    // Also covers clicks on the gaps and on disabled controls.
    wrap.addEventListener("click",function(e){e.stopPropagation();});
    wrap.appendChild(refreshButton(info,suffix));
    // The switch is small, so a click anywhere in its slot counts. Its own clicks never get here.
    var slot=part("span","model-slot");
    slot.addEventListener("click",function(){slot.querySelector('[role="switch"]').click();});
    if(!info){
      var text=document.createElement("span");
      text.setAttribute("aria-hidden","true");
      text.textContent="All models";
      slot.appendChild(text);
    }
    slot.appendChild(bulkSwitch(info?info.id:"","Enable all models"+suffix,"button"));
    wrap.appendChild(slot);
    return wrap;
  }
  // Our controls are wider than the host refresh button: let their containers grow and the search box shrink.
  function fitToolbar(wrap){
    var input=searchInput();
    var row=wrap.parentNode;
    if(!input)return;
    while(row&&!row.contains(input))row=row.parentNode;
    if(!row||row===document.body||!row.style)return;
    row.style.maxWidth="100%";
    row.style.boxSizing="border-box";
    row.style.paddingRight="12px";
    row.style.columnGap="8px";
    for(var n=wrap.parentNode;n!==row;n=n.parentNode){n.style.width="auto";n.style.flex="none";}
    for(n=input;n!==row;n=n.parentNode){n.style.minWidth="0";n.style.flexShrink="1";}
  }
  function ensureBulkToolbar(){
    if(!document.querySelector('[data-settings-model-item]')&&!searchInput())return;
    var refresh=document.querySelector(NATIVE_REFRESH);
    if(!refresh||!refresh.parentNode)return;
    var wrap=document.querySelector('[data-ccursor-model-bulk="all"]');
    if(!wrap)wrap=refresh.parentNode.insertBefore(bulkControls(null),refresh);
    fitToolbar(wrap);
    if(refresh.style.display!=="none")refresh.style.display="none";
  }
  function schedule(){
    if(scheduled)return;
    scheduled=true;
    setTimeout(function(){scheduled=false;enhance();},16);
  }
  function signature(info){return [info.id,info.name,info.label,info.count,info.type].join("|");}
  function buildHeader(info){
    var header=document.createElement("div");
    header.setAttribute("role","button");
    header.setAttribute("tabindex","0");
    header.setAttribute("data-ccursor-model-group",info.id);
    header.setAttribute("data-ccursor-model-signature",signature(info));
    header.setAttribute("aria-expanded","false");
    header.ccursorInfo=info;
    header.ccursorFoot=buildFoot(header);
    header.ccursorToggle=part("button","note-action");
    header.ccursorToggle.type="button";
    header.ccursorToggle.setAttribute("data-ccursor-note-action","1");
    header.ccursorToggle.style.display="none";
    header.ccursorToggle.addEventListener("keydown",function(e){e.stopPropagation();});
    header.ccursorToggle.addEventListener("click",function(e){
      e.preventDefault();
      e.stopPropagation();
      var id=header.ccursorInfo.id;
      if(disabledOpen[id])delete disabledOpen[id];
      else disabledOpen[id]=true;
      schedule();
    });
    header.addEventListener("click",function(e){
      if(e.target&&e.target.closest&&e.target.closest("[data-ccursor-note-action]"))return;
      e.preventDefault();
      e.stopPropagation();
      toggleGroup(info.id);
    });
    header.addEventListener("keydown",function(e){
      if(e.target!==header||(e.key!=="Enter"&&e.key!==" "))return;
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat)toggleGroup(info.id);
    });
    header.appendChild(caretNode());
    header.appendChild(tileNode(info));
    var text=part("span","model-text");
    var name=part("span","model-name");
    name.textContent=info.label;
    name.title=info.name;
    text.appendChild(name);
    text.appendChild(part("span","model-meta"));
    header.appendChild(text);
    header.appendChild(header.ccursorToggle);
    header.appendChild(bulkControls(info));
    return header;
  }
  // Sits after the last row of a group. Built once: the observer would take new children for host nodes.
  function buildFoot(header){
    var foot=part("div","model-foot");
    foot.appendChild(part("span","note-text"));
    return foot;
  }
  function removeHeader(h){
    [h,h.ccursorFoot].forEach(function(n){if(n&&n.parentNode)n.parentNode.removeChild(n);});
  }
  function enhance(){
    if(applying)return;
    applying=true;
    try{
      hideRemovedEntries();
      ensureBulkToolbar();
      if(!lookup)return;
      var rows=modelRows();
      if(rows.length)listParent=rows[0].parentNode;
      else if(!searchInput()||!document.contains(listParent))listParent=null;
      if(listParent){
        expandNativeList();
        rows=modelRows();
      }else nativeMore={};
      var groups={};
      var ordered=[];
      for(var p=0;listParent&&p<providerList.length;p++){
        var pid=providerList[p].id;
        if(!groups[pid])ordered.push(groups[pid]={info:providerList[p],rows:[]});
      }
      for(var i=0;i<rows.length;i++){
        var info=rowOwner(rows[i]);
        if(info)groups[info.id].rows.push(rows[i]);
      }
      var existing=Array.prototype.slice.call(document.querySelectorAll("[data-ccursor-model-group]"));
      var headerById={};
      for(var e=0;e<existing.length;e++){
        var h=existing[e];
        var hid=h.getAttribute("data-ccursor-model-group");
        var group=hid?groups[hid]:null;
        if(!group||headerById[hid]){
          removeHeader(h);
          continue;
        }
        if(h.getAttribute("data-ccursor-model-signature")!==signature(group.info)){
          removeHeader(h);
          continue;
        }
        headerById[hid]=h;
      }
      for(var k=0;k<ordered.length;k++){
        var item=ordered[k];
        if(!item.rows.length)continue;
        var parent=item.rows[0].parentNode;
        if(!parent)continue;
        var header=headerById[item.info.id];
        if(!header)header=headerById[item.info.id]=buildHeader(item.info);
        if(header.parentNode!==parent||header.nextElementSibling!==item.rows[0])
          parent.insertBefore(header,item.rows[0]);
        var insertAfter=header;
        for(var r=0;r<item.rows.length;r++){
          var row=item.rows[r];
          if(insertAfter.nextElementSibling!==row)
            parent.insertBefore(row,insertAfter.nextElementSibling);
          insertAfter=row;
        }
        if(insertAfter.nextElementSibling!==header.ccursorFoot)
          parent.insertBefore(header.ccursorFoot,insertAfter.nextElementSibling);
      }
      // A provider without rows goes right before the next provider, or at the end of the list.
      var next=document.querySelector("[data-ccursor-show-more]");
      if(next&&next.parentNode!==listParent)next=null;
      for(k=ordered.length-1;k>=0;k--){
        var id=ordered[k].info.id;
        var head=headerById[id]||buildHeader(ordered[k].info);
        var foot=head.ccursorFoot;
        if(!ordered[k].rows.length&&(!head.parentNode||head.nextElementSibling!==foot||foot.nextElementSibling!==next)){
          var home=next?next.parentNode:listParent;
          home.insertBefore(foot,next);
          home.insertBefore(head,foot);
        }
        next=head;
      }
      applyGroupState();
    } finally {
      applying=false; syncActionButtons();
      var html=document.documentElement;
      if(html&&html.classList){
        var onModels=!!(searchInput()||modelRows().length);
        var hasHeaders=!!document.querySelector("[data-ccursor-model-group]");
        if(onModels&&lookup&&(hasHeaders||!modelRows().length))html.classList.remove("ccgs-booting");
        else html.classList.add("ccgs-booting");
      }
    }
  }
  var obs=new MutationObserver(function(muts){
    for(var i=0;i<muts.length;i++){
      var m=muts[i];
      if(m.target.closest&&m.target.closest("[data-ccursor-bulk-action]"))continue;
      if(m.type==="attributes"){
        if(m.target.closest("[data-settings-model-item]")){schedule();break;}
        continue;
      }
      var relevant=false;
      var lists=[m.addedNodes,m.removedNodes];
      for(var l=0;l<lists.length&&!relevant;l++){
        var nodes=lists[l];
        for(var n=0;n<nodes.length;n++){
          var node=nodes[n];
          if(node===document.body)continue;
          if(node.nodeType===1&&!isOurNode(node)){relevant=true;break;}
        }
      }
      if(relevant){schedule();break;}
    }
  });
  var style=part("style","model-style");
  style.textContent=CSS;
  (document.head||document.documentElement).appendChild(style);
  if(document.body)obs.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["aria-checked","data-state","aria-disabled","disabled"]});
  document.addEventListener("input",function(e){
    var t=e.target;
    if(t&&t.getAttribute&&t.getAttribute("aria-label")==="Add or search model")schedule();
  },true);
  window.addEventListener("focus",function(){if(lookup)schedule();else loadGroups();});
  setInterval(function(){if(document.querySelector("[data-settings-model-item]"))loadGroups();},15000);
  if(document.documentElement&&document.documentElement.classList)document.documentElement.classList.add("ccgs-booting");
  loadCachedGroups();
  loadGroups();
})();`;

export const MODEL_GROUPS_SCRIPT = SCRIPT_TEMPLATE.replace('__MODEL_GROUP_BRANDS__', JSON.stringify(QUOTA_BRAND_PATHS));

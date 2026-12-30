/**
 * Settings → Models enhancer:
 *   1. Inserts collapsible icon + provider section headers before each provider group.
 *      Groups start collapsed on first visit; open/closed state is saved in localStorage.
 *   2. Temporarily hides the "Add Custom Model" button and the "API Keys" section.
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
  var lookup=null;
  var providers={};
  var providerList=[];
  var expanded={};
  var scheduled=false;
  var applying=false;
  var bulkBusy=false;
  try{
    var saved=localStorage.getItem(STORAGE_KEY);
    if(saved){var parsed=JSON.parse(saved);if(parsed&&typeof parsed==="object")expanded=parsed;}
  }catch(e){}
  function norm(v){return String(v||"").trim().toLowerCase();}
  function isExpanded(id){return expanded[id]===true;}
  function persistExpanded(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(expanded));}catch(e){}}
  function toggleGroup(id){
    if(isExpanded(id))delete expanded[id];
    else expanded[id]=true;
    persistExpanded();
    schedule();
  }
  function searchQuery(){
    var input=document.querySelector('input[aria-label="Add or search model"]');
    return input&&input.value?String(input.value).trim():"";
  }
  function loadGroups(){
    return fetch(BYOK_URL+"/ccursor/model-groups",{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).then(function(j){
      if(!j||!Array.isArray(j.groups))return;
      var next={};
      var nextProviders={};
      var nextList=[];
      for(var i=0;i<j.groups.length;i++){
        var g=j.groups[i];
        var models=Array.isArray(g.models)?g.models:[];
        var providerInfo={id:String(g.id||g.name||""),name:String(g.name||g.id||""),type:String(g.type||""),count:models.length};
        nextProviders[norm(g.name)]=providerInfo;
        nextList.push(providerInfo);
        for(var k=0;k<models.length;k++){
          var m=models[k];
          var keys=[m.displayName,m.apiModel,m.id];
          for(var t=0;t<keys.length;t++){
            var key=norm(keys[t]);
            if(key&&!next[key])next[key]=providerInfo;
          }
        }
      }
      lookup=next;
      providers=nextProviders;
      providerList=nextList;
      schedule();
    }).catch(function(){});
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
  function lookupTitle(title){
    var key=norm(title);
    if(lookup[key])return lookup[key];
    var sep=key.indexOf(" · ");
    if(sep>0){
      var suffix=key.slice(sep+3);
      if(providers[suffix])return providers[suffix];
      if(lookup[key.slice(0,sep)])return lookup[key.slice(0,sep)];
    }
    return null;
  }
  function brandFor(type){
    var t=String(type||"").toLowerCase();
    if(t.indexOf("claude")!==-1||t.indexOf("anthropic")!==-1)return "claude";
    if(t.indexOf("ollama")!==-1)return "ollama";
    if(t.indexOf("openai")!==-1||t.indexOf("chatgpt")!==-1||t.indexOf("codex")!==-1)return "openai";
    return "generic";
  }
  function svg(tag,attrs){var e=document.createElementNS(SVGNS,tag);for(var k in attrs)e.setAttribute(k,attrs[k]);return e;}
  function caretNode(){
    var s=svg("svg",{width:"12",height:"12",viewBox:"0 0 12 12","aria-hidden":"true","data-ccursor-caret":"1"});
    s.style.cssText="display:block;flex:none;transition:transform 0.15s ease;opacity:0.7";
    s.setAttribute("fill","none");
    s.setAttribute("stroke","currentColor");
    s.setAttribute("stroke-width","1.8");
    s.setAttribute("stroke-linecap","round");
    s.setAttribute("stroke-linejoin","round");
    s.appendChild(svg("path",{d:"M4 2.5 8 6l-4 3.5"}));
    return s;
  }
  function iconNode(type){
    var brand=brandFor(type);
    var s=svg("svg",{width:"16",height:"16",viewBox:"0 0 24 24","aria-hidden":"true"});
    s.style.cssText="display:block;flex:none;opacity:0.9";
    if(brand!=="generic"&&BRANDS[brand]){
      s.setAttribute("fill","currentColor");
      s.appendChild(svg("path",{d:BRANDS[brand]}));
    }else{
      s.setAttribute("fill","none");
      s.setAttribute("stroke","currentColor");
      s.setAttribute("stroke-width","1.8");
      s.setAttribute("stroke-linecap","round");
      s.setAttribute("stroke-linejoin","round");
      s.appendChild(svg("path",{d:"M12 3.5 19.5 7.5v9L12 20.5 4.5 16.5v-9zM4.8 7.7 12 11.8l7.2-4.1M12 11.8v8.7"}));
    }
    return s;
  }
  function isOurNode(node){
    return node&&node.nodeType===1&&node.getAttribute&&(node.getAttribute("data-ccursor-model-group")!==null||node.getAttribute("data-ccursor-model-bulk")!==null||node.getAttribute("data-ccursor-bulk-action")!==null);
  }
  function hideRemovedEntries(){
    if(!document.querySelector('[data-settings-model-item]')&&!document.querySelector('input[aria-label="Add or search model"]'))return;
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
    var headers=document.querySelectorAll("[data-ccursor-model-group]");
    for(var i=0;i<headers.length;i++){
      var h=headers[i];
      var id=h.getAttribute("data-ccursor-model-group");
      var open=forceOpen||isExpanded(id);
      h.setAttribute("aria-expanded",open?"true":"false");
      var caret=h.querySelector("[data-ccursor-caret]");
      if(caret)caret.style.transform=open?"rotate(90deg)":"rotate(0deg)";
    }
    var rows=document.querySelectorAll("[data-settings-model-item]");
    for(var r=0;r<rows.length;r++){
      var row=rows[r];
      var info=lookupTitle(rowTitle(row));
      if(!info)continue;
      var orig=row.getAttribute("data-ccursor-orig-display");
      if(orig===null){orig=row.style.display||"";row.setAttribute("data-ccursor-orig-display",orig);}
      var visible=forceOpen||isExpanded(info.id);
      var target=visible?orig:"none";
      if(row.style.display!==target)row.style.display=target;
    }
  }
  function switchState(el){
    var aria=el.getAttribute("aria-checked");
    if(aria==="true")return true;
    if(aria==="false")return false;
    var state=el.getAttribute("data-state");
    if(state==="checked")return true;
    if(state==="unchecked")return false;
    var input=el.querySelector('input[type="checkbox"]');
    return !!(input&&input.checked);
  }
  function modelSwitches(){
    return Array.prototype.slice.call(document.querySelectorAll('[data-settings-model-item] [role="switch"]'));
  }
  function setBulkButtonLabels(state, done, total){
    var wrapper=document.querySelector("[data-ccursor-model-bulk]");
    if(!wrapper)return;
    var buttons=wrapper.querySelectorAll("[data-ccursor-bulk-action]");
    for(var i=0;i<buttons.length;i++){
      var btn=buttons[i];
      var action=btn.getAttribute("data-ccursor-bulk-action");
      btn.disabled=state!=="idle";
      if(state==="idle"){
        btn.textContent=action==="enable"?"Enable all":"Disable all";
      }else if(state===action){
        btn.textContent=(action==="enable"?"Enabling":"Disabling")+(total>0?" "+done+"/"+total:"…");
      }else{
        btn.textContent=action==="enable"?"Enable all":"Disable all";
      }
    }
  }
  function setAllModels(enable){
    if(bulkBusy)return;
    var pending=modelSwitches().filter(function(el){return switchState(el)!==enable;});
    if(pending.length===0){
      schedule();
      return;
    }
    bulkBusy=true;
    var action=enable?"enable":"disable";
    var total=pending.length;
    var done=0;
    var attempts=0;
    setBulkButtonLabels(action,0,total);
    function step(){
      attempts++;
      if(attempts>total*6+20){
        bulkBusy=false;
        setBulkButtonLabels("idle");
        schedule();
        return;
      }
      var list=modelSwitches();
      var next=null;
      for(var i=0;i<list.length;i++){
        if(switchState(list[i])!==enable){next=list[i];break;}
      }
      if(!next){
        bulkBusy=false;
        setBulkButtonLabels("idle");
        schedule();
        return;
      }
      next.click();
      done++;
      if(done>total)done=total;
      setBulkButtonLabels(action,done,total);
      setTimeout(step,35);
    }
    setTimeout(step,20);
  }
  function bulkButton(action,label){
    var btn=document.createElement("button");
    btn.type="button";
    btn.setAttribute("data-ccursor-bulk-action",action);
    btn.textContent=label;
    btn.style.cssText="display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 9px;border-radius:6px;border:1px solid rgba(128,128,128,0.35);background:transparent;color:var(--vscode-foreground,#d4d4d4);font-family:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;opacity:0.9;";
    btn.addEventListener("mouseenter",function(){if(!btn.disabled)btn.style.background="rgba(128,128,128,0.16)";});
    btn.addEventListener("mouseleave",function(){btn.style.background="transparent";});
    btn.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();setAllModels(action==="enable");});
    return btn;
  }
  function ensureBulkToolbar(){
    if(!document.querySelector('[data-settings-model-item]')&&!document.querySelector('input[aria-label="Add or search model"]'))return;
    var existing=document.querySelector("[data-ccursor-model-bulk]");
    if(existing&&document.body.contains(existing))return;
    var refresh=document.querySelector('button[aria-label="Refresh model list"],button[aria-label="Refreshing model list"],button[title="Refresh model list"],button[title="Refreshing model list"]');
    if(!refresh||!refresh.parentNode)return;
    var wrap=document.createElement("div");
    wrap.setAttribute("data-ccursor-model-bulk","1");
    wrap.style.cssText="display:inline-flex;align-items:center;gap:4px;flex:none;margin-right:6px;";
    wrap.appendChild(bulkButton("enable","Enable all"));
    wrap.appendChild(bulkButton("disable","Disable all"));
    refresh.parentNode.insertBefore(wrap,refresh);
    if(bulkBusy)setBulkButtonLabels("enable",0,0);
  }
  function schedule(){
    if(scheduled)return;
    scheduled=true;
    setTimeout(function(){scheduled=false;enhance();},16);
  }
  function buildHeader(info){
    var header=document.createElement("button");
    header.type="button";
    header.setAttribute("data-ccursor-model-group",info.id);
    header.setAttribute("data-ccursor-model-signature",info.id+"|"+info.name+"|"+info.count+"|"+info.type);
    header.setAttribute("aria-expanded","false");
    header.style.cssText="display:flex;align-items:center;gap:8px;width:100%;min-height:0;height:auto;margin:14px 0 4px;padding:8px 10px;border-radius:6px;background:rgba(128,128,128,0.12);border:1px solid rgba(128,128,128,0.24);box-sizing:border-box;appearance:none;-webkit-appearance:none;font-family:inherit;font-size:12px;font-weight:600;line-height:1.3;letter-spacing:0;color:var(--vscode-foreground,#d4d4d4);text-align:left;cursor:pointer;user-select:none;";
    header.addEventListener("click",function(e){
      e.preventDefault();
      e.stopPropagation();
      toggleGroup(header.getAttribute("data-ccursor-model-group"));
    });
    header.addEventListener("mouseenter",function(){header.style.background="rgba(128,128,128,0.18)";});
    header.addEventListener("mouseleave",function(){header.style.background="rgba(128,128,128,0.12)";});
    header.addEventListener("focus",function(){header.style.outline="1px solid var(--vscode-focusBorder,#007fd4)";header.style.outlineOffset="1px";});
    header.addEventListener("blur",function(){header.style.outline="none";});
    header.appendChild(caretNode());
    header.appendChild(iconNode(info.type));
    var name=document.createElement("span");
    name.style.cssText="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    name.textContent=info.name;
    header.appendChild(name);
    var count=document.createElement("span");
    count.style.cssText="flex:none;font-size:11px;font-weight:400;opacity:0.62;font-variant-numeric:tabular-nums";
    count.textContent=info.count+(info.count===1?" model":" models");
    header.appendChild(count);
    return header;
  }
  function enhance(){
    if(applying)return;
    applying=true;
    try{
      hideRemovedEntries();
      ensureBulkToolbar();
      if(!lookup)return;
      var rows=Array.prototype.slice.call(document.querySelectorAll("[data-settings-model-item]"));
      var groups={};
      for(var i=0;i<rows.length;i++){
        var info=lookupTitle(rowTitle(rows[i]));
        if(!info)continue;
        if(!groups[info.id])groups[info.id]={info:info,rows:[]};
        groups[info.id].rows.push(rows[i]);
      }
      var ordered=[];
      var seen={};
      for(var p=0;p<providerList.length;p++){
        var pid=providerList[p].id;
        if(groups[pid]&&!seen[pid]){ordered.push(groups[pid]);seen[pid]=true;}
      }
      for(var gid in groups){
        if(!seen[gid]){ordered.push(groups[gid]);seen[gid]=true;}
      }
      var existing=Array.prototype.slice.call(document.querySelectorAll("[data-ccursor-model-group]"));
      var headerById={};
      for(var e=0;e<existing.length;e++){
        var h=existing[e];
        var hid=h.getAttribute("data-ccursor-model-group");
        var group=hid?groups[hid]:null;
        if(!group||headerById[hid]){
          if(h.parentNode)h.parentNode.removeChild(h);
          continue;
        }
        var sig=group.info.id+"|"+group.info.name+"|"+group.info.count+"|"+group.info.type;
        if(h.getAttribute("data-ccursor-model-signature")!==sig){
          if(h.parentNode)h.parentNode.removeChild(h);
          continue;
        }
        headerById[hid]=h;
      }
      for(var k=0;k<ordered.length;k++){
        var item=ordered[k];
        var parent=item.rows[0].parentNode;
        if(!parent)continue;
        var header=headerById[item.info.id];
        if(!header)header=buildHeader(item.info);
        if(header.parentNode!==parent||header.nextElementSibling!==item.rows[0])
          parent.insertBefore(header,item.rows[0]);
        var insertAfter=header;
        for(var r=0;r<item.rows.length;r++){
          var row=item.rows[r];
          if(insertAfter.nextElementSibling!==row)
            parent.insertBefore(row,insertAfter.nextElementSibling);
          insertAfter=row;
        }
      }
      applyGroupState();
    } finally { applying=false; }
  }
  var obs=new MutationObserver(function(muts){
    for(var i=0;i<muts.length;i++){
      var m=muts[i];
      if(m.type!=="childList")continue;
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
  if(document.body)obs.observe(document.body,{childList:true,subtree:true});
  document.addEventListener("input",function(e){
    var t=e.target;
    if(t&&t.getAttribute&&t.getAttribute("aria-label")==="Add or search model")schedule();
  },true);
  window.addEventListener("focus",function(){if(lookup)schedule();else loadGroups();});
  setInterval(function(){if(document.querySelector("[data-settings-model-item]"))loadGroups();},15000);
  loadGroups();
})();`;

export const MODEL_GROUPS_SCRIPT = SCRIPT_TEMPLATE.replace('__MODEL_GROUP_BRANDS__', JSON.stringify(QUOTA_BRAND_PATHS));

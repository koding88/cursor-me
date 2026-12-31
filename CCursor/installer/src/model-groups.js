/**
 * Settings → Models enhancer:
 *   1. Inserts collapsible icon + provider section headers before each provider group.
 *      Groups start collapsed on first visit; open/closed state is saved in localStorage.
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
  var lookup=null;
  var baseLookup={};
  var providerList=[];
  var expanded={};
  var scheduled=false;
  var applying=false;
  var bulkBusy=null;
  var refreshing={};
  var listParent=null;
  var showDisabled=false;
  var nativeMoreTry=null;
  var CLOUD_TYPES=["claude-agent","chatgpt","ollama-cloud","google-ai-plan","github-copilot"];
  var NATIVE_REFRESH='button[aria-label="Refresh model list"],button[aria-label="Refreshing model list"],button[title="Refresh model list"],button[title="Refreshing model list"]';
  var REFRESH_ICON="M13 8a5 5 0 1 1-1.5-3.6L13 5.5M13 2.5v3h-3";
  try{
    var saved=localStorage.getItem(STORAGE_KEY);
    if(saved){var parsed=JSON.parse(saved);if(parsed&&typeof parsed==="object")expanded=parsed;}
  }catch(e){}
  function norm(v){return String(v||"").replace(/\\s+/g," ").trim().toLowerCase();}
  // "gpt-oss:20b" -> "gpt-oss"
  function baseName(key){return key.replace(/:[^:\\s]+$/,"");}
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
  function loadGroups(){
    return fetch(BYOK_URL+"/ccursor/model-groups",{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).then(function(j){
      if(!j||!Array.isArray(j.groups))return;
      var next={};
      var nextBases={};
      var nextList=[];
      for(var i=0;i<j.groups.length;i++){
        var g=j.groups[i];
        var models=Array.isArray(g.models)?g.models:[];
        var providerInfo={id:String(g.id||g.name||""),name:String(g.name||g.id||""),type:String(g.type||""),count:models.length};
        nextList.push(providerInfo);
        for(var k=0;k<models.length;k++){
          var m=models[k];
          var keys=[m.displayName,m.apiModel,m.id];
          for(var t=0;t<keys.length;t++){
            var key=norm(keys[t]);
            if(!key)continue;
            if(!next[key])next[key]=providerInfo;
            var base=baseName(key);
            // null: models of different providers share this base name, so it says nothing.
            if(nextBases[base]===undefined)nextBases[base]=providerInfo;
            else if(nextBases[base]!==providerInfo)nextBases[base]=null;
          }
        }
      }
      lookup=next;
      baseLookup=nextBases;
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
    return node&&node.nodeType===1&&node.getAttribute&&(node.getAttribute("data-ccursor-model-group")!==null||node.getAttribute("data-ccursor-model-bulk")!==null||node.getAttribute("data-ccursor-bulk-action")!==null||node.getAttribute("data-ccursor-show-more")!==null);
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
    var headers=document.querySelectorAll("[data-ccursor-model-group]");
    for(var i=0;i<headers.length;i++){
      var h=headers[i];
      var id=h.getAttribute("data-ccursor-model-group");
      var open=forceOpen||isExpanded(id);
      h.setAttribute("aria-expanded",open?"true":"false");
      var caret=h.querySelector("[data-ccursor-caret]");
      if(caret)caret.style.transform=open?"rotate(90deg)":"rotate(0deg)";
    }
    var rows=modelRows();
    var disabledCount=0;
    for(var r=0;r<rows.length;r++){
      var row=rows[r];
      var info=rowOwner(row);
      var orig=row.getAttribute("data-ccursor-orig-display");
      if(orig===null){orig=row.style.display||"";row.setAttribute("data-ccursor-orig-display",orig);}
      var visible=forceOpen||!info||isExpanded(info.id);
      if(visible&&!forceOpen&&isDisabledRow(row)){
        disabledCount++;
        visible=showDisabled;
      }
      var target=visible?orig:"none";
      if(row.style.display!==target)row.style.display=target;
    }
    syncShowMore(disabledCount);
  }
  function isDisabledRow(row){
    var el=row.querySelector('[role="switch"]');
    return !!el&&!switchState(el);
  }
  // Our own "Show N more": N is the number of disabled models in the expanded groups.
  function syncShowMore(count){
    var btn=document.querySelector("[data-ccursor-show-more]");
    if(!listParent){
      if(btn)btn.parentNode.removeChild(btn);
      return;
    }
    if(!btn)btn=showMoreButton();
    if(btn.parentNode!==listParent||btn.nextElementSibling)listParent.appendChild(btn);
    var label=showDisabled?"Show less":"Show "+count+" more";
    if(btn.textContent!==label)btn.textContent=label;
    btn.setAttribute("aria-expanded",showDisabled?"true":"false");
    btn.style.display=count?"block":"none";
  }
  function showMoreButton(){
    var btn=document.createElement("button");
    btn.type="button";
    btn.setAttribute("data-ccursor-show-more","1");
    btn.style.cssText="display:none;flex:none;align-self:flex-start;margin:8px 0 4px;padding:4px 12px;border:none;border-radius:5px;background:transparent;font-family:inherit;font-size:12px;line-height:1.3;color:var(--vscode-descriptionForeground,#9d9d9d);text-align:left;cursor:pointer;";
    btn.addEventListener("mouseenter",function(){btn.style.color="var(--vscode-foreground,#d4d4d4)";});
    btn.addEventListener("mouseleave",function(){btn.style.color="var(--vscode-descriptionForeground,#9d9d9d)";});
    btn.addEventListener("click",function(e){
      e.preventDefault();
      e.stopPropagation();
      showDisabled=!showDisabled;
      schedule();
    });
    focusRing(btn);
    return btn;
  }
  // The host's own control with this text. Only looks inside the Models page: other lists have one too.
  function findNative(pattern){
    var input=searchInput();
    var root=listParent;
    while(input&&root&&!root.contains(input))root=root.parentNode;
    if(!input||!root)root=listParent.parentNode||listParent;
    var selectors=['button,[role="button"]',"span"];
    for(var s=0;s<selectors.length;s++){
      var nodes=root.querySelectorAll(selectors[s]);
      for(var i=nodes.length-1;i>=0;i--){
        if(!isOurNode(nodes[i])&&pattern.test((nodes[i].textContent||"").replace(/\\s+/g," ").trim()))return nodes[i];
      }
    }
    return null;
  }
  // Makes the host render all rows. Clicks again only if the label or the row count changed, so a
  // control that does not react cannot cause a loop; it stays visible for the user instead.
  function expandNativeList(){
    var more=findNative(/^Show [\\d.,]+ more$/i);
    if(more){
      var attempt=more.textContent+"|"+modelRows().length;
      if(attempt===nativeMoreTry){
        if(more.style.display==="none")more.style.display="";
        return;
      }
      nativeMoreTry=attempt;
      more.style.display="none";
      more.click();
      setTimeout(schedule,400);
      return;
    }
    nativeMoreTry=null;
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
  function syncActionButtons(){
    var i;
    var buttons=document.querySelectorAll('[data-ccursor-bulk-action="refresh"]');
    for(i=0;i<buttons.length;i++){
      var btn=buttons[i];
      var active=refreshing[btn.getAttribute("data-ccursor-bulk-scope")]===true;
      btn.disabled=active;
      btn.setAttribute("aria-busy",active?"true":"false");
      btn.style.opacity=active?"0.4":"0.9";
      btn.style.cursor=active?"progress":"pointer";
      if(active)btn.style.background="transparent";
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
      var checked=allOn(switches);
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
      el.style.cssText="display:inline-flex;align-items:center;flex:none;width:28px;height:16px;margin:0;padding:2px;border:none;border-radius:8px;box-sizing:border-box;background:"+(checked?"var(--vscode-button-background,#007fd4)":"rgba(128,128,128,0.4)")+";";
      var thumb=document.createElement("span");
      thumb.style.cssText="display:block;width:12px;height:12px;border-radius:50%;background:#fff;pointer-events:none;transform:translateX("+(checked?"12px":"0")+")";
      el.appendChild(thumb);
    }
    if(document.activeElement===el)showFocus(el);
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
    syncActionButtons();
    var path="/ccursor/cloud/refresh-models";
    var body={};
    if(info){
      if(CLOUD_TYPES.indexOf(info.type)!==-1)body={provider:info.type};
      else{path="/ccursor/providers/refresh-models";body={providerId:info.id};}
    }
    fetch(BYOK_URL+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})
      .then(function(r){return r.json();})
      .catch(function(){return null;})
      .then(function(){
        var native=info?null:document.querySelector(NATIVE_REFRESH);
        if(native)native.click();
        return loadGroups();
      })
      .then(function(){
        delete refreshing[scope];
        syncActionButtons();
      });
  }
  function showFocus(el){el.style.outline="1px solid var(--vscode-focusBorder,#007fd4)";el.style.outlineOffset="1px";}
  function focusRing(el){
    el.addEventListener("focus",function(){showFocus(el);});
    el.addEventListener("blur",function(){el.style.outline="none";});
  }
  function labelControl(el,action,scope,label){
    el.title=label;
    el.setAttribute("aria-label",label);
    el.setAttribute("data-ccursor-bulk-action",action);
    el.setAttribute("data-ccursor-bulk-scope",scope);
    focusRing(el);
  }
  function refreshButton(info,suffix){
    var btn=document.createElement("button");
    btn.type="button";
    labelControl(btn,"refresh",info?info.id:"","Refresh models"+suffix);
    btn.style.cssText="display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;margin:0;padding:0;border-radius:5px;border:none;background:transparent;color:var(--vscode-foreground,#d4d4d4);cursor:pointer;opacity:0.9;";
    var icon=svg("svg",{width:"14",height:"14",viewBox:"0 0 16 16",fill:"none",stroke:"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"});
    icon.style.cssText="display:block;flex:none;pointer-events:none";
    icon.appendChild(svg("path",{d:REFRESH_ICON}));
    btn.appendChild(icon);
    btn.addEventListener("mouseenter",function(){if(!btn.disabled)btn.style.background="rgba(128,128,128,0.24)";});
    btn.addEventListener("mouseleave",function(){btn.style.background="transparent";});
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
      if(switches.length)setModels(!allOn(switches),scope);
    }
    sw.addEventListener("click",toggle);
    // The host switch may not be a button, so handle the keys here; preventDefault stops a second click.
    sw.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" ")toggle(e);});
    return sw;
  }
  function bulkControls(info){
    var suffix=info?" ("+info.name+")":"";
    var wrap=document.createElement("div");
    wrap.setAttribute("data-ccursor-model-bulk",info?"provider":"all");
    wrap.style.cssText="display:inline-flex;align-items:center;gap:8px;flex:none;";
    // Also covers clicks on the gaps and on disabled controls.
    wrap.addEventListener("click",function(e){e.stopPropagation();});
    wrap.appendChild(refreshButton(info,suffix));
    wrap.appendChild(bulkSwitch(info?info.id:"","Enable all models"+suffix,"button"));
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
  function buildHeader(info){
    var countText=info.count+(info.count===1?" model":" models");
    var header=document.createElement("div");
    header.setAttribute("role","button");
    header.setAttribute("tabindex","0");
    header.setAttribute("aria-label",info.name+", "+countText);
    header.setAttribute("data-ccursor-model-group",info.id);
    header.setAttribute("data-ccursor-model-signature",info.id+"|"+info.name+"|"+info.count+"|"+info.type);
    header.setAttribute("aria-expanded","false");
    header.style.cssText="display:flex;align-items:center;gap:8px;flex:none;width:100%;min-width:0;max-width:100%;height:36px;margin:14px 0 4px;padding:0 12px;border-radius:6px;background:rgba(128,128,128,0.12);border:1px solid rgba(128,128,128,0.24);box-sizing:border-box;font-family:inherit;font-size:12px;font-weight:600;line-height:1.3;letter-spacing:0;color:var(--vscode-foreground,#d4d4d4);text-align:left;cursor:pointer;user-select:none;";
    header.addEventListener("click",function(e){
      e.preventDefault();
      e.stopPropagation();
      toggleGroup(header.getAttribute("data-ccursor-model-group"));
    });
    header.addEventListener("keydown",function(e){
      if(e.target!==header||(e.key!=="Enter"&&e.key!==" "))return;
      e.preventDefault();
      e.stopPropagation();
      if(!e.repeat)toggleGroup(header.getAttribute("data-ccursor-model-group"));
    });
    header.addEventListener("mouseenter",function(){header.style.background="rgba(128,128,128,0.18)";});
    header.addEventListener("mouseleave",function(){header.style.background="rgba(128,128,128,0.12)";});
    focusRing(header);
    header.appendChild(caretNode());
    header.appendChild(iconNode(info.type));
    var name=document.createElement("span");
    name.style.cssText="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    name.textContent=info.name;
    header.appendChild(name);
    var count=document.createElement("span");
    count.style.cssText="flex:none;white-space:nowrap;font-size:11px;font-weight:400;opacity:0.62;font-variant-numeric:tabular-nums";
    count.textContent=countText;
    header.appendChild(count);
    header.appendChild(bulkControls(info));
    return header;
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
      }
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
      }
      // A provider without rows goes right before the next provider, or at the end of the list.
      var next=document.querySelector("[data-ccursor-show-more]");
      if(next&&next.parentNode!==listParent)next=null;
      for(k=ordered.length-1;k>=0;k--){
        var id=ordered[k].info.id;
        var head=headerById[id]||buildHeader(ordered[k].info);
        if(!ordered[k].rows.length&&(!head.parentNode||head.nextElementSibling!==next))
          (next?next.parentNode:listParent).insertBefore(head,next);
        next=head;
      }
      applyGroupState();
    } finally { applying=false; syncActionButtons(); }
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
  if(document.body)obs.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["aria-checked","data-state","aria-disabled","disabled"]});
  document.addEventListener("input",function(e){
    var t=e.target;
    if(t&&t.getAttribute&&t.getAttribute("aria-label")==="Add or search model")schedule();
  },true);
  window.addEventListener("focus",function(){if(lookup)schedule();else loadGroups();});
  setInterval(function(){if(document.querySelector("[data-settings-model-item]"))loadGroups();},15000);
  loadGroups();
})();`;

export const MODEL_GROUPS_SCRIPT = SCRIPT_TEMPLATE.replace('__MODEL_GROUP_BRANDS__', JSON.stringify(QUOTA_BRAND_PATHS));

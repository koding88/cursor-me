/**
 * Settings → Providers & Quota.
 *
 * Replaces Cursor's native Plan & Usage page body with the Cursor++ control
 * center in Cursor's own settings look:
 *   - quota overview + per-provider quota windows (read from /ccursor/quota)
 *   - Cloud Subscriptions (Claude Agent, ChatGPT / Codex, Ollama Cloud)
 *   - custom Providers (add / edit / delete / models / fetch models)
 *
 * Native nodes are only hidden; React's tree is never modified. All nodes are
 * built with createElement / createElementNS (Trusted Types safe).
 */
import { QUOTA_BRAND_PATHS } from './quota-brand-paths.js';

const SCRIPT_TEMPLATE = `(function(){
  if(globalThis.__ccursorQuotaSettingsPage) return;
  globalThis.__ccursorQuotaSettingsPage=true;
  var BYOK_URL="http://127.0.0.1:39831";
  var BRANDS=__QUOTA_PAGE_BRANDS__;
  var SVGNS="http://www.w3.org/2000/svg";
  var PAGE_TITLE="Providers & Quota";
  var OLD_TITLES=["Quota & Usage","Plan & Usage"];
  var DEFAULT_CONTEXT=128000, DEFAULT_OUTPUT=8192;
  var CLOUD=[
    {key:"claude-agent",brand:"claude",name:"Claude Agent",subtitle:"Uses your Claude Code CLI login",action:"Check login"},
    {key:"chatgpt",brand:"openai",name:"ChatGPT / Codex",subtitle:"Sign in with your ChatGPT account",action:"Sign in"},
    {key:"ollama-cloud",brand:"ollama",name:"Ollama Cloud",subtitle:"Uses an API key from ollama.com",action:"Save key"}
  ];
  var CUSTOM_TYPES=["anthropic","openai-chat","openai-responses","gemini"];

  var data=null, state=null, quotaError="", stateError="";
  var uiTick=0, stateVersion=0, quotaVersion=0;
  var quotaLoading=false, stateLoading=false, lastFetch=0, lastStateFetch=0;
  var quotaQueued=false, stateQueued=false, manualRefresh=false;
  var scheduled=false, retryTimer=null, retryDelay=1500, pollTimer=null;
  var drafts={}, expanded={}, headerRaw={}, remoteModels={}, remoteLoading={}, pendingDelete="", disconnectConfirm="";
  var touched={}, submitted={}, saveErrors={}, proxyTests={}, advancedOpen={}, revealed={}, savingId="";
  // gates: providers whose model test was blocked by invalid provider fields.
  var forms={}, modelForms={}, gates={};
  var cloudKeyDraft={}, cloudBusy={}, cloudActionError={};
  var openMenu=null, pointerDown=false, afterPointerQueue=[], wantFocus="", idSeq=0;

  // ── Styles ──
  var CSS=[
    ".ccq,.ccq-toast{--ccq-text:var(--cursor-text-primary,var(--vscode-foreground,#e8e8e8));--ccq-muted:var(--cursor-text-secondary,var(--vscode-descriptionForeground,#a3a3a3));--ccq-card:var(--cursor-bg-quaternary,color-mix(in srgb,var(--ccq-text) 4%,transparent));--ccq-input:var(--cursor-bg-tertiary,var(--vscode-input-background,rgba(255,255,255,0.04)));--ccq-popover:var(--cursor-bg-elevated,var(--vscode-dropdown-background,#252526));--ccq-line:var(--cursor-stroke-tertiary,color-mix(in srgb,var(--ccq-text) 6%,transparent));--ccq-line-strong:var(--cursor-stroke-primary,color-mix(in srgb,var(--ccq-text) 16%,transparent));--ccq-accent:var(--cursor-bg-blue-primary,#2f6fe0);--ccq-focus:var(--vscode-focusBorder,#4c8dff);--ccq-green:var(--cursor-text-green-primary,var(--vscode-testing-iconPassed,#3fb950));--ccq-red:var(--cursor-text-red-primary,var(--vscode-errorForeground,#f97066));--ccq-amber:var(--cursor-text-yellow-primary,var(--vscode-editorWarning-foreground,#d29922));--ccq-shadow:0 4px 16px var(--vscode-widget-shadow,rgba(0,0,0,0.28));--ccq-hover:color-mix(in srgb,var(--ccq-text) 8%,transparent);font-family:inherit;font-size:13px;line-height:1.45;color:var(--ccq-text)}",
    ".ccq{display:flex;flex-direction:column;gap:28px;width:100%;padding-bottom:8px;container-type:inline-size}",
    ".ccq *,.ccq-toast{box-sizing:border-box}",
    ".ccq [hidden]{display:none!important}",
    ".ccq h2,.ccq h3{margin:0;font-family:inherit;font-size:13px;line-height:1.45;letter-spacing:normal;color:var(--ccq-text)}",
    ".ccq h2{font-weight:600}",
    ".ccq h3{font-weight:500}",
    ".ccq .ccq-icon{display:block;flex:none}",
    ".ccq .ccq-card{border:1px solid var(--ccq-line);border-radius:8px;background:var(--ccq-card)}",
    ".ccq .ccq-item+.ccq-item{border-top:1px solid var(--ccq-line)}",
    ".ccq .ccq-pad{display:flex;flex-direction:column;gap:12px;padding:12px 16px}",
    ".ccq .ccq-section{display:flex;flex-direction:column;gap:10px}",
    ".ccq .ccq-section-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px}",
    ".ccq .ccq-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
    ".ccq .ccq-between{display:flex;align-items:center;justify-content:space-between;gap:12px}",
    ".ccq .ccq-grow{flex:1 1 180px;min-width:0}",
    ".ccq .ccq-muted{font-size:12px;color:var(--ccq-muted);overflow-wrap:anywhere}",
    ".ccq .ccq-label{font-size:12px;font-weight:500;color:var(--ccq-muted)}",
    ".ccq .ccq-clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".ccq .ccq-num{font-size:12px;color:var(--ccq-muted);white-space:nowrap;font-variant-numeric:tabular-nums}",
    ".ccq .ccq-ok{font-size:12px;color:var(--ccq-green);white-space:nowrap}",
    ".ccq .ccq-warn{font-size:12px;color:var(--ccq-amber);overflow-wrap:anywhere}",
    ".ccq .ccq-error{font-size:12px;color:var(--ccq-red);overflow-wrap:anywhere}",
    ".ccq .ccq-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;height:28px;margin:0;padding:0 12px;border:1px solid var(--ccq-line-strong);border-radius:6px;background:transparent;color:var(--ccq-text);font-family:inherit;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer}",
    ".ccq .ccq-btn:hover:not(:disabled,[aria-disabled=true]){background:var(--ccq-hover)}",
    ".ccq .ccq-btn:disabled,.ccq .ccq-btn[aria-disabled=true],.ccq .ccq-input:disabled{opacity:0.5;cursor:default}",
    ".ccq .ccq-primary{border-color:transparent;background:var(--ccq-accent);color:#fff}",
    ".ccq .ccq-primary:hover:not(:disabled){background:color-mix(in srgb,var(--ccq-accent) 88%,#000)}",
    ".ccq .ccq-ghost{padding:0 8px;border-color:transparent;color:var(--ccq-muted)}",
    ".ccq .ccq-ghost:hover:not(:disabled){color:var(--ccq-text)}",
    ".ccq .ccq-danger{color:var(--ccq-red)}",
    ".ccq .ccq-input{display:block;width:100%;min-width:0;height:28px;margin:0;padding:0 8px;border:1px solid var(--ccq-line-strong);border-radius:6px;background:var(--ccq-input);color:var(--ccq-text);font-family:inherit;font-size:12px;line-height:1.45}",
    ".ccq .ccq-input::placeholder{color:var(--ccq-muted);opacity:0.75}",
    ".ccq textarea.ccq-input{height:auto;min-height:64px;padding:6px 8px;resize:vertical;font-family:var(--vscode-editor-font-family,ui-monospace,SFMono-Regular,Menlo,monospace)}",
    ".ccq .ccq-input[aria-invalid=true]{border-color:var(--ccq-red)}",
    ".ccq .ccq-input-wrap{position:relative;min-width:0}",
    ".ccq .ccq-input-wrap>.ccq-input{padding-right:58px}",
    ".ccq .ccq-input-actions{position:absolute;top:0;right:3px;bottom:0;display:flex;align-items:center;gap:2px}",
    ".ccq .ccq-icon-btn{width:24px;height:22px;padding:0;border-color:transparent;border-radius:4px;color:var(--ccq-muted)}",
    ".ccq .ccq-icon-btn:hover:not(:disabled){color:var(--ccq-text)}",
    ".ccq .ccq-icon-btn:focus-visible{outline-offset:-1px}",
    ".ccq .ccq-icon-btn .ccq-icon{width:14px;height:14px;stroke-width:1.1}",
    ".ccq .ccq-save-hint{text-align:right}",
    ".ccq .ccq-input[type=number]{appearance:textfield}",
    ".ccq .ccq-input::-webkit-inner-spin-button{appearance:none;margin:0}",
    ".ccq .ccq-check{width:14px;height:14px;margin:0;flex:none;accent-color:var(--ccq-accent);cursor:pointer}",
    ".ccq .ccq-check-label{display:inline-flex;align-items:center;gap:8px;min-height:24px;font-size:12px;cursor:pointer}",
    ".ccq :focus-visible{outline:1px solid var(--ccq-focus);outline-offset:2px}",
    ".ccq .ccq-input:focus,.ccq .ccq-provider-head:focus-visible{outline:1px solid var(--ccq-focus);outline-offset:-1px}",
    ".ccq .ccq-field{display:flex;flex-direction:column;gap:4px;min-width:0}",
    ".ccq .ccq-req{margin-left:2px;color:var(--ccq-red)}",
    ".ccq .ccq-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;align-items:start}",
    "@container (min-width:420px){.ccq .ccq-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ccq .ccq-wide{grid-column:1/-1}}",
    "@container (min-width:600px){.ccq .ccq-model .ccq-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}",
    ".ccq .ccq-track{height:4px;border-radius:2px;overflow:hidden;background:var(--ccq-hover)}",
    ".ccq .ccq-fill{height:100%;border-radius:2px;background:var(--ccq-accent)}",
    ".ccq .ccq-window{display:flex;flex-direction:column;gap:6px}",
    ".ccq .ccq-code{font-family:var(--vscode-editor-font-family,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:16px;font-weight:600;user-select:text}",
    ".ccq .ccq-divided{padding-top:12px;border-top:1px solid var(--ccq-line)}",
    ".ccq .ccq-provider-head{display:flex;align-items:center;gap:8px;width:100%;margin:0;padding:12px 16px;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}",
    ".ccq .ccq-provider-head:hover{background:var(--ccq-card)}",
    ".ccq .ccq-item:first-child>h3>.ccq-provider-head{border-top-left-radius:7px;border-top-right-radius:7px}",
    ".ccq .ccq-item:last-child>h3>.ccq-provider-head[aria-expanded=false]{border-bottom-left-radius:7px;border-bottom-right-radius:7px}",
    ".ccq .ccq-provider-text{display:block;flex:1;min-width:0}",
    ".ccq .ccq-provider-text>span{display:block}",
    ".ccq .ccq-provider-head .ccq-muted,.ccq .ccq-provider-head .ccq-warn{font-weight:400}",
    ".ccq .ccq-models-title{flex:1 1 auto}",
    ".ccq .ccq-provider-body{display:flex;flex-direction:column;gap:12px;padding:8px 16px 16px}",
    ".ccq .ccq-chevron{color:var(--ccq-muted);transition:transform 120ms ease}",
    ".ccq [aria-expanded=true]>.ccq-chevron{transform:rotate(180deg)}",
    ".ccq summary{width:fit-content;padding:4px 0;font-size:12px;color:var(--ccq-muted);cursor:pointer;border-radius:4px}",
    ".ccq summary:hover{color:var(--ccq-text)}",
    ".ccq details[open]>summary{margin-bottom:10px}",
    ".ccq .ccq-remote{display:flex;flex-direction:column;gap:8px;max-height:240px;overflow:auto;padding:12px;border:1px solid var(--ccq-line);border-radius:8px}",
    ".ccq .ccq-panel{display:flex;flex-direction:column;gap:12px;padding:12px;border:1px solid var(--ccq-line);border-radius:8px}",
    ".ccq .ccq-model{display:flex;flex-direction:column;gap:8px}",
    ".ccq .ccq-summary{padding:10px 12px;border:1px solid color-mix(in srgb,var(--ccq-red) 40%,transparent);border-radius:8px;font-size:12px;color:var(--ccq-red)}",
    ".ccq .ccq-summary ul{margin:4px 0 0;padding:0;list-style:none}",
    ".ccq .ccq-link{min-height:24px;margin:0;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;font:inherit;text-align:left;text-decoration:underline;text-underline-offset:2px;cursor:pointer}",
    ".ccq .ccq-dropdown{position:relative;min-width:0}",
    ".ccq .ccq-trigger{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;cursor:pointer}",
    ".ccq .ccq-popover{position:absolute;z-index:20;top:calc(100% + 4px);left:0;min-width:100%;max-height:240px;overflow:auto;padding:4px;border:1px solid var(--ccq-line-strong);border-radius:6px;background:var(--ccq-popover);box-shadow:var(--ccq-shadow)}",
    ".ccq .ccq-popover.ccq-up{top:auto;bottom:calc(100% + 4px)}",
    ".ccq .ccq-option{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:26px;padding:0 8px;border-radius:4px;font-size:12px;white-space:nowrap;cursor:pointer}",
    ".ccq .ccq-option.ccq-active{background:var(--ccq-hover)}",
    ".ccq .ccq-option .ccq-icon{visibility:hidden}",
    ".ccq .ccq-option[aria-selected=true] .ccq-icon{visibility:visible}",
    ".ccq-toast{position:fixed;right:18px;bottom:18px;z-index:2147483646;max-width:420px;padding:10px 14px;border:1px solid var(--ccq-line-strong);border-radius:6px;background:var(--ccq-popover);font-size:12px;box-shadow:var(--ccq-shadow)}",
    ".ccq-toast.ccq-toast-error{color:var(--ccq-red)}",
    "@media (prefers-reduced-motion:reduce){.ccq .ccq-chevron{transition:none}}"
  ].join("");
  // A constructed stylesheet keeps working when the host CSP forbids inline <style>.
  function installStyles(){
    try{
      var sheet=new CSSStyleSheet();
      sheet.replaceSync(CSS);
      document.adoptedStyleSheets=document.adoptedStyleSheets.concat([sheet]);
    }catch(e){
      document.head.appendChild(el("style","",CSS));
    }
  }

  function api(path,method,body){
    var opts={method:method||"GET",headers:{}};
    if(body!==undefined){opts.headers["content-type"]="application/json";opts.body=JSON.stringify(body);}
    return fetch(BYOK_URL+path,opts).then(function(r){
      return r.json().catch(function(){return null;}).then(function(j){
        if(!r.ok) throw new Error(j&&j.error?j.error:"HTTP "+r.status);
        return j;
      });
    });
  }
  function errText(e){return e&&e.message?e.message:String(e);}
  function toast(text,kind){
    var t=el("div","ccq-toast"+(kind==="error"?" ccq-toast-error":""),text);
    t.setAttribute("role",kind==="error"?"alert":"status");
    document.body.appendChild(t);
    setTimeout(function(){if(t.parentNode)t.parentNode.removeChild(t);},kind==="error"?6000:3000);
  }
  function clone(v){return JSON.parse(JSON.stringify(v));}
  function setState(next){
    if(!next) return;
    if(state&&JSON.stringify(state)===JSON.stringify(next)) return;
    // Untouched drafts follow the server copy; edited ones are kept.
    for(var id in drafts) if(baseProvider(id)&&!isDirty(id)) delete drafts[id];
    state=next;stateVersion++;
    scheduleCloudPoll();
  }
  function uid(prefix){return prefix+"-"+Math.random().toString(36).slice(2,8);}
  function isCustomType(type){return CUSTOM_TYPES.indexOf(type)!==-1;}
  function el(tag,cls,text){
    var node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text!==undefined&&text!==null) node.textContent=text;
    return node;
  }
  function svg(tag,attrs){
    var node=document.createElementNS(SVGNS,tag);
    for(var k in attrs) node.setAttribute(k,attrs[k]);
    return node;
  }
  function brandNode(brand,size){
    var sz=size||16;
    var s=svg("svg",{width:sz,height:sz,viewBox:"0 0 24 24",fill:"currentColor","aria-hidden":"true"});
    s.setAttribute("class","ccq-icon");
    if(brand&&BRANDS[brand]) s.appendChild(svg("path",{d:BRANDS[brand]}));
    else{
      s.setAttribute("fill","none");s.setAttribute("stroke","currentColor");
      s.setAttribute("stroke-width","1.8");s.setAttribute("stroke-linecap","round");s.setAttribute("stroke-linejoin","round");
      s.appendChild(svg("path",{d:"M12 3.5 19.5 7.5v9L12 20.5 4.5 16.5v-9zM4.8 7.7 12 11.8l7.2-4.1M12 11.8v8.7"}));
    }
    return s;
  }
  function brandForType(type){
    var t=String(type||"").toLowerCase();
    if(t.indexOf("claude")!==-1||t.indexOf("anthropic")!==-1) return "claude";
    if(t.indexOf("ollama")!==-1) return "ollama";
    if(t.indexOf("openai")!==-1||t.indexOf("chatgpt")!==-1) return "openai";
    return "generic";
  }
  function strokeIcon(path,cls){
    var s=svg("svg",{width:12,height:12,viewBox:"0 0 12 12",fill:"none",stroke:"currentColor","stroke-width":"1.5","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true","class":"ccq-icon"+(cls?" "+cls:"")});
    s.appendChild(svg("path",{d:path}));
    return s;
  }
  function chevron(){return strokeIcon("M3 4.5 6 7.5 9 4.5","ccq-chevron");}
  // Keyed controls get focus back after the view is rebuilt.
  function setKey(node,key){if(key)node.setAttribute("data-ccq-key",key);return node;}
  function makeBtn(label,kind,onClick,key){
    var b=el("button","ccq-btn"+(kind&&kind!=="outline"?" ccq-"+kind:""),label);
    b.type="button";
    b.addEventListener("click",onClick);
    return setKey(b,key);
  }
  function setIcon(btn,path,label){
    btn.textContent="";
    btn.appendChild(strokeIcon(path));
    btn.setAttribute("aria-label",label);
    btn.title=label;
  }
  function inputWithActions(input,buttons){
    var wrap=el("div","ccq-input-wrap"), actions=el("div","ccq-input-actions");
    buttons.forEach(function(b){actions.appendChild(b);});
    wrap.appendChild(input);
    wrap.appendChild(actions);
    return wrap;
  }
  function setText(node,text){if(node.textContent!==text)node.textContent=text;}
  function makeInput(value,placeholder,type){
    var i=el("input","ccq-input");
    i.type=type||"text";
    i.placeholder=placeholder||"";
    i.autocomplete="off";
    i.spellcheck=false;
    i.value=value===undefined||value===null?"":String(value);
    return i;
  }
  function field(labelText,control,opts){
    var o=opts||{};
    var target=o.target||control;
    var wrap=el("div","ccq-field"+(o.wide?" ccq-wide":""));
    var id="ccq-"+(++idSeq);
    target.id=id;
    var lab=el("label","ccq-label",labelText);
    lab.htmlFor=id;
    if(o.required){
      var star=el("span","ccq-req","*");
      star.setAttribute("aria-hidden","true");
      lab.appendChild(star);
      target.setAttribute("aria-required","true");
    }
    wrap.appendChild(lab);
    wrap.appendChild(control);
    var described=[];
    if(o.hint){
      var hint=el("div","ccq-muted",o.hint);
      hint.id=id+"-hint";described.push(hint.id);
      wrap.appendChild(hint);
    }
    var err=el("div","ccq-error");
    err.id=id+"-error";err.hidden=true;described.push(err.id);
    wrap.appendChild(err);
    target.setAttribute("aria-describedby",described.join(" "));
    return {wrap:wrap,control:target,err:err};
  }
  // Focus stays on the trigger; the active option is exposed through aria-activedescendant.
  function makeDropdown(options,value,onChange,ariaLabel,key){
    var wrap=el("div","ccq-dropdown");
    var listId="ccq-list-"+(++idSeq);
    var trigger=setKey(el("button","ccq-input ccq-trigger"),key);
    trigger.type="button";
    trigger.setAttribute("role","combobox");
    trigger.setAttribute("aria-label",ariaLabel);
    trigger.setAttribute("aria-haspopup","listbox");
    trigger.setAttribute("aria-expanded","false");
    trigger.setAttribute("aria-controls",listId);
    var text=el("span","ccq-clip");
    trigger.appendChild(text);
    trigger.appendChild(chevron());
    var list=el("div","ccq-popover");
    list.id=listId;list.hidden=true;
    list.setAttribute("role","listbox");
    list.setAttribute("aria-label",ariaLabel);
    var active=0, nodes=[];
    function selectedIndex(){
      for(var i=0;i<options.length;i++) if(options[i].value===value) return i;
      return -1;
    }
    function sync(){
      var sel=selectedIndex();
      setText(text,sel>=0?options[sel].label:"Select…");
      for(var i=0;i<nodes.length;i++) nodes[i].setAttribute("aria-selected",i===sel?"true":"false");
    }
    function setActive(i){
      active=Math.max(0,Math.min(options.length-1,i));
      for(var n=0;n<nodes.length;n++) nodes[n].classList.toggle("ccq-active",n===active);
      trigger.setAttribute("aria-activedescendant",nodes[active].id);
      nodes[active].scrollIntoView({block:"nearest"});
    }
    function close(){
      if(list.hidden) return;
      list.hidden=true;
      trigger.setAttribute("aria-expanded","false");
      trigger.removeAttribute("aria-activedescendant");
      openMenu=null;
      schedule(false);
    }
    function open(){
      if(openMenu) openMenu.close();
      list.hidden=false;
      list.classList.remove("ccq-up");
      var box=trigger.getBoundingClientRect();
      if(box.bottom+list.offsetHeight+8>window.innerHeight&&box.top>list.offsetHeight+8) list.classList.add("ccq-up");
      trigger.setAttribute("aria-expanded","true");
      openMenu={wrap:wrap,close:close};
      setActive(selectedIndex());
    }
    function choose(i){
      var next=options[i].value;
      var changed=next!==value;
      value=next;sync();close();
      if(changed) onChange(next);
    }
    options.forEach(function(opt,i){
      var node=el("div","ccq-option");
      node.id=listId+"-"+i;
      node.setAttribute("role","option");
      node.appendChild(el("span","",opt.label));
      node.appendChild(strokeIcon("M2.5 6.5 5 9 9.5 3.5"));
      node.addEventListener("pointermove",function(){if(active!==i)setActive(i);});
      node.addEventListener("click",function(){choose(i);});
      nodes.push(node);
      list.appendChild(node);
    });
    list.addEventListener("mousedown",function(e){e.preventDefault();});
    trigger.addEventListener("click",function(){if(list.hidden)open();else close();});
    trigger.addEventListener("blur",close);
    trigger.addEventListener("keydown",function(e){
      var k=e.key;
      if(k==="Tab"){close();return;}
      if(k==="Escape"&&list.hidden) return;
      if(["ArrowDown","ArrowUp","Home","End","Enter"," ","Escape"].indexOf(k)===-1) return;
      e.preventDefault();e.stopPropagation();
      if(k==="Escape") close();
      else if(list.hidden) open();
      else if(k==="ArrowDown") setActive(active+1);
      else if(k==="ArrowUp") setActive(active-1);
      else if(k==="Home") setActive(0);
      else if(k==="End") setActive(options.length-1);
      else choose(active);
    });
    sync();
    wrap.appendChild(trigger);
    wrap.appendChild(list);
    return {wrap:wrap,trigger:trigger};
  }
  function fmtReset(iso){
    if(!iso) return "";
    var d=new Date(iso);
    if(isNaN(d.getTime())) return "";
    var days=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
    var h=d.getHours();
    var ampm=h>=12?"PM":"AM";
    var hh=h%12;if(hh===0)hh=12;
    var mm=d.getMinutes();
    return "Resets "+days[d.getDay()]+" "+hh+":"+(mm<10?"0"+mm:mm)+" "+ampm;
  }
  function fmtTime(ms){
    if(!ms) return "";
    var d=new Date(ms);
    if(isNaN(d.getTime())) return "";
    var h=d.getHours();
    var ampm=h>=12?"PM":"AM";
    var hh=h%12;if(hh===0)hh=12;
    var mm=d.getMinutes();
    return hh+":"+(mm<10?"0"+mm:mm)+" "+ampm;
  }
  function quotaFor(key){return data&&data.providers?data.providers[key]:null;}
  function windowLabel(key,w){
    if(!w) return "";
    if(w.key==="weekly_fable") return "Fable";
    if(key==="claude-agent"&&w.key==="seven_day") return "All models";
    if(w.key==="five_hour") return "Session";
    if(w.key==="seven_day") return "Weekly";
    if(w.key==="monthly") return "Monthly";
    return w.label||w.key||"";
  }
  // Returns null when the server sent no reading, so it is never shown as a real percentage.
  function usedPercent(w){
    if(!w||w.percentRemaining===null||w.percentRemaining===undefined) return null;
    var rem=Number(w.percentRemaining);
    if(!isFinite(rem)) return null;
    return Math.max(0,Math.min(100,Math.round(100-rem)));
  }
  function planLabel(key){
    var snap=quotaFor(key);
    var plan=snap&&typeof snap.plan==="string"?snap.plan.trim():state&&state.cloud&&state.cloud[key]&&state.cloud[key].plan;
    if(!plan) return "";
    return plan.charAt(0).toUpperCase()+plan.slice(1);
  }
  function accountLabel(key){
    var st=state&&state.cloud?state.cloud[key]:null;
    var a=(st&&st.account)||{};
    if(key==="ollama-cloud"){
      var snap=quotaFor(key), q=(snap&&snap.account)||{};
      // The server saves "API key saved" as the account until it knows the real one.
      var real=[a.email,a.login,q.email,q.name,a.name].filter(function(v){return filled(v)&&!/^api key saved$/i.test(String(v).trim());});
      if(real.length) return String(real[0]).trim();
    }
    return a.email||a.login||a.name||"";
  }
  function windowRow(key,w){
    var row=el("div","ccq-window");
    var used=usedPercent(w);
    var head=el("div","ccq-between");
    head.appendChild(el("span","",windowLabel(key,w)));
    head.appendChild(el("span","ccq-num",used===null?"No reading":used+"% used"));
    row.appendChild(head);
    if(used!==null){
      var track=el("div","ccq-track");
      track.setAttribute("role","progressbar");
      track.setAttribute("aria-label",windowLabel(key,w)+" quota used");
      track.setAttribute("aria-valuemin","0");
      track.setAttribute("aria-valuemax","100");
      track.setAttribute("aria-valuenow",String(used));
      var fill=el("div","ccq-fill");
      fill.style.width=used+"%";
      track.appendChild(fill);
      row.appendChild(track);
    }
    var reset=fmtReset(w.resetsAt);
    if(reset) row.appendChild(el("div","ccq-muted",reset));
    return row;
  }

  // ── Data loading ──
  function hasPendingCloud(){
    if(!state||!state.cloudPending) return false;
    for(var k in state.cloudPending) if(state.cloudPending[k]) return true;
    return false;
  }
  function scheduleCloudPoll(){
    if(pollTimer) return;
    if(!hasPendingCloud()) return;
    pollTimer=setTimeout(function(){
      pollTimer=null;
      if(findPageRoots().length>0){fetchState(false);fetchQuota(false);}
      if(hasPendingCloud()) scheduleCloudPoll();
    },1800);
  }
  // force: run again after an in-flight request, whose answer may predate the change.
  function fetchState(force){
    if(stateLoading){if(force)stateQueued=true;return;}
    stateLoading=true;lastStateFetch=Date.now();
    api("/ccursor/state","GET").then(function(j){
      if(j&&j.providers){setState(j);stateError="";}
      else stateError="Unexpected state response.";
    }).catch(function(e){
      stateError=errText(e);
    }).then(function(){
      stateLoading=false;
      if(stateQueued){stateQueued=false;fetchState(false);}
      settleLoad();
    });
  }
  function fetchQuota(force){
    if(quotaLoading){if(force)quotaQueued=true;return;}
    quotaLoading=true;lastFetch=Date.now();
    schedule(false);
    var url=BYOK_URL+"/ccursor/quota"+(force?"?refresh=1":"");
    fetch(url,{cache:"no-store"}).then(function(r){
      if(!r.ok) throw new Error("HTTP "+r.status);
      return r.json();
    }).then(function(j){
      if(j&&j.providers){
        if(!data||JSON.stringify(data)!==JSON.stringify(j)){data=j;quotaVersion++;}
        quotaError="";
      }
      else quotaError="Unexpected quota response.";
    }).catch(function(e){
      quotaError=errText(e);
    }).then(function(){
      quotaLoading=false;
      if(quotaQueued){quotaQueued=false;fetchQuota(true);}
      settleLoad();
    });
  }
  function settleLoad(){
    if(!quotaLoading&&!stateLoading) manualRefresh=false;
    if(stateError||quotaError) scheduleRetry();
    else{
      retryDelay=1500;
      if(retryTimer){clearTimeout(retryTimer);retryTimer=null;}
    }
    schedule(false);
  }
  function scheduleRetry(){
    if(retryTimer) return;
    var wait=retryDelay;
    retryDelay=Math.min(15000,Math.ceil(retryDelay*1.5));
    retryTimer=setTimeout(function(){retryTimer=null;if(findPageRoots().length>0){if(stateError)fetchState();if(quotaError)fetchQuota(false);}},wait);
  }
  function refreshAll(){
    manualRefresh=true;
    fetchQuota(true);fetchState(true);
  }

  // ── Render scheduling ──
  function activeEditable(){
    var a=document.activeElement;
    if(!a||!a.closest||!a.closest('[data-ccursor-quota-view="1"]')) return false;
    if(a.tagName==="TEXTAREA") return true;
    return a.tagName==="INPUT"&&a.type!=="checkbox";
  }
  // A rebuild now would drop typing, close an open menu, or remove the button under a pressed pointer.
  function interacting(){
    return activeEditable()||pointerDown||!!(openMenu&&openMenu.wrap.isConnected);
  }
  function schedule(bump){
    if(bump!==false) uiTick++;
    if(scheduled) return;
    scheduled=true;
    setTimeout(function(){
      scheduled=false;
      if(interacting()) return;
      render();
    },35);
  }
  function renderNow(){uiTick++;render();}
  function afterPointer(fn){if(pointerDown)afterPointerQueue.push(fn);else fn();}
  function releasePointer(){
    if(!pointerDown) return;
    pointerDown=false;
    setTimeout(function(){
      var queue=afterPointerQueue;
      afterPointerQueue=[];
      for(var i=0;i<queue.length;i++) queue[i]();
      schedule(false);
    },0);
  }

  // ── Overview card ──
  function renderOverview(){
    var connected=0;
    for(var i=0;i<CLOUD.length;i++){
      var st=state&&state.cloud?state.cloud[CLOUD[i].key]:null;
      if(st&&st.connected) connected++;
    }
    var wrap=el("section","ccq-section");
    wrap.appendChild(el("h2","","Quota overview"));
    var card=el("div","ccq-card ccq-pad");
    var row=el("div","ccq-between");
    var text=el("div","ccq-grow");
    var headline=!state?(stateError?"Subscriptions unavailable":"Loading subscriptions…"):connected===0?"No subscriptions connected":connected+" of "+CLOUD.length+" subscriptions connected";
    text.appendChild(el("h3","",headline));
    var updated=data&&data.updatedAt?fmtTime(data.updatedAt):"";
    if(state&&connected===0) text.appendChild(el("div","ccq-muted","Connect a subscription below to see its quota."));
    else if(updated) text.appendChild(el("div","ccq-muted","Quota updated at "+updated));
    row.appendChild(text);
    var refresh=makeBtn(manualRefresh?"Refreshing…":"Refresh all","outline",refreshAll,"refresh");
    refresh.disabled=manualRefresh;
    row.appendChild(refresh);
    card.appendChild(row);
    if(stateError) card.appendChild(el("div","ccq-warn","Couldn't load settings from the local Cursor++ server: "+stateError+". Retrying automatically."));
    else if(quotaError) card.appendChild(el("div","ccq-warn","Couldn't refresh quota: "+quotaError+". Retrying automatically."));
    wrap.appendChild(card);
    return wrap;
  }

  // ── Cloud subscriptions ──
  function doCloudConnect(key,apiKey){
    if(cloudBusy[key]) return;
    cloudBusy[key]=true;cloudActionError[key]="";
    schedule();
    api("/ccursor/cloud/connect","POST",{provider:key,...(apiKey?{apiKey:apiKey}:{})}).then(function(res){
      if(res&&res.ok) delete cloudKeyDraft[key];
      else cloudActionError[key]=res&&res.error?res.error:"Sign-in failed";
    }).catch(function(e){
      cloudActionError[key]=errText(e);
    }).then(function(){
      cloudBusy[key]=false;
      fetchState(true);
      fetchQuota(key!=="chatgpt");
      schedule();
    });
  }
  function doCloudDisconnect(key){
    if(cloudBusy[key]) return;
    cloudBusy[key]=true;schedule();
    api("/ccursor/cloud/disconnect","POST",{provider:key}).then(function(res){
      if(res&&res.ok){disconnectConfirm="";cloudActionError[key]="";}
      else cloudActionError[key]=res&&res.error?res.error:"Disconnect failed";
    }).catch(function(e){cloudActionError[key]=errText(e);}).then(function(){
      cloudBusy[key]=false;
      fetchState(true);fetchQuota(false);schedule();
    });
  }
  function cancelCloudLogin(key){
    api("/ccursor/cloud/cancel","POST",{provider:key}).then(function(){
      cloudActionError[key]="";
    }).catch(function(e){
      cloudActionError[key]="Couldn't cancel sign-in: "+errText(e);
    }).then(function(){fetchState(true);schedule();});
  }
  function cloudActions(meta,connected,pending){
    var key=meta.key;
    var right=el("div","ccq-row");
    var status=connected?"Connected":pending?"Waiting for sign-in":state?"Not connected":stateError?"Status unavailable":"Checking…";
    right.appendChild(el("span",connected?"ccq-ok":"ccq-num",status));
    if(pending||!state) return right;
    if(!connected){
      if(key==="ollama-cloud") return right;
      var connectBtn=makeBtn(cloudBusy[key]?"Connecting…":meta.action,"outline",function(){doCloudConnect(key);},"connect:"+key);
      connectBtn.disabled=!!cloudBusy[key];
      right.appendChild(connectBtn);
    }else if(disconnectConfirm===key){
      var confirmBtn=makeBtn(cloudBusy[key]?"Disconnecting…":"Confirm disconnect","danger",function(){doCloudDisconnect(key);},"confirm-disconnect:"+key);
      confirmBtn.disabled=!!cloudBusy[key];
      right.appendChild(confirmBtn);
      // Shares the Disconnect key and position, so a repeated Enter or double-click cancels.
      right.appendChild(makeBtn("Cancel","ghost",function(){disconnectConfirm="";schedule();},"disconnect:"+key));
    }else{
      right.appendChild(makeBtn("Disconnect","ghost",function(){disconnectConfirm=key;schedule();},"disconnect:"+key));
    }
    return right;
  }
  function cloudKeyForm(meta){
    var key=meta.key;
    var row=el("div","ccq-row");
    var input=setKey(makeInput(cloudKeyDraft[key],"Ollama Cloud API key","password"),"cloud-key:"+key);
    input.setAttribute("aria-label","Ollama Cloud API key");
    var holder=el("div","ccq-grow");
    holder.appendChild(input);
    row.appendChild(holder);
    var save=makeBtn(cloudBusy[key]?"Saving…":meta.action,"primary",function(){doCloudConnect(key,(cloudKeyDraft[key]||"").trim());},"connect:"+key);
    function sync(){save.disabled=!!cloudBusy[key]||!(cloudKeyDraft[key]||"").trim();}
    input.addEventListener("input",function(){cloudKeyDraft[key]=input.value;sync();});
    input.addEventListener("keydown",function(e){if(e.key==="Enter"&&!save.disabled){e.preventDefault();save.focus();save.click();}});
    sync();
    row.appendChild(save);
    return row;
  }
  function cloudQuota(key){
    var snap=quotaFor(key);
    var box=el("div","ccq-section");
    var windows=snap&&Array.isArray(snap.windows)?snap.windows:[];
    for(var i=0;i<windows.length;i++) box.appendChild(windowRow(key,windows[i]));
    if(windows.length===0){
      if(snap&&snap.error) box.appendChild(el("div","ccq-warn",snap.error));
      else box.appendChild(el("div","ccq-muted",!data&&quotaLoading?"Checking quota…":"No quota reported yet."));
    }
    if(snap&&snap.stale) box.appendChild(el("div","ccq-muted","Showing the last saved reading. Refreshing is rate limited right now."));
    return box;
  }
  function cloudPending(key,pending){
    var box=el("div","ccq-section ccq-divided");
    box.appendChild(el("div","",pending.instructions||"Complete sign-in in your browser."));
    if(pending.userCode) box.appendChild(el("div","ccq-code",pending.userCode));
    var row=el("div","ccq-row");
    if(pending.url) row.appendChild(makeBtn("Open sign-in page","primary",function(){window.open(pending.url,"_blank","noopener");},"open-login:"+key));
    row.appendChild(makeBtn("Cancel sign-in","ghost",function(){cancelCloudLogin(key);},"cancel-login:"+key));
    box.appendChild(row);
    return box;
  }
  function cloudCard(meta){
    var key=meta.key;
    var st=state&&state.cloud?state.cloud[key]:null;
    var connected=!!(st&&st.connected);
    var pending=state&&state.cloudPending?state.cloudPending[key]:null;
    var err=cloudActionError[key]||(state&&state.cloudErrors?state.cloudErrors[key]:"");
    var card=el("div","ccq-item ccq-pad");
    var head=el("div","ccq-row");
    head.appendChild(brandNode(meta.brand,18));
    var text=el("div","ccq-grow");
    text.appendChild(el("h3","",meta.name));
    var account=connected?[accountLabel(key),planLabel(key)].filter(Boolean).join(" · "):"";
    text.appendChild(el("div","ccq-muted",account||meta.subtitle));
    head.appendChild(text);
    head.appendChild(cloudActions(meta,connected,pending));
    card.appendChild(head);
    if(state&&!pending&&!connected&&key==="ollama-cloud") card.appendChild(cloudKeyForm(meta));
    if(connected) card.appendChild(cloudQuota(key));
    if(pending) card.appendChild(cloudPending(key,pending));
    if(err){
      var errNode=el("div","ccq-error",err);
      errNode.setAttribute("role","alert");
      card.appendChild(errNode);
    }
    return card;
  }
  function renderCloudSection(){
    var wrap=el("section","ccq-section");
    wrap.appendChild(el("h2","","Cloud Subscriptions"));
    var group=el("div","ccq-card");
    for(var i=0;i<CLOUD.length;i++) group.appendChild(cloudCard(CLOUD[i]));
    wrap.appendChild(group);
    return wrap;
  }

  // ── Custom providers: drafts ──
  function baseProvider(pid){
    var list=state&&state.providers?state.providers:[];
    for(var i=0;i<list.length;i++) if(list[i].id===pid) return list[i];
    return null;
  }
  function normalized(base){
    var p=clone(base);
    if(!p.auth) p.auth={kind:"apiKey",value:""};
    if(p.type!=="anthropic") p.auth.kind="apiKey";
    if(!Array.isArray(p.models)) p.models=[];
    for(var i=0;i<p.models.length;i++){
      var m=p.models[i];
      if(m.contextTokenLimit===undefined||m.contextTokenLimit===null) m.contextTokenLimit=DEFAULT_CONTEXT;
      if(m.maxOutputTokens===undefined||m.maxOutputTokens===null) m.maxOutputTokens=DEFAULT_OUTPUT;
    }
    return p;
  }
  function ensureDraft(pid){
    if(!drafts[pid]){
      var base=baseProvider(pid);
      if(base) drafts[pid]=normalized(base);
    }
    return drafts[pid];
  }
  function headersText(p){return p&&p.headers?JSON.stringify(p.headers,null,2):"";}
  function headersRaw(pid){return headerRaw[pid]!==undefined?headerRaw[pid]:headersText(drafts[pid]);}
  // The draft as the server expects it. Headers that do not parse are left as saved.
  function providerSnapshot(pid){
    var p=clone(drafts[pid]), raw=headersRaw(pid);
    p.name=(p.name||"").trim();
    p.baseUrl=(p.baseUrl||"").trim();
    p.auth.value=(p.auth.value||"").trim();
    if(filled(p.proxyUrl)) p.proxyUrl=p.proxyUrl.trim();
    else delete p.proxyUrl;
    if(!filled(raw)) delete p.headers;
    else if(!headersError(raw)) p.headers=JSON.parse(raw);
    return p;
  }
  // Fetched models and test results only hold for the connection they came from.
  function connectionSignature(pid){
    var p=providerSnapshot(pid), raw=headersRaw(pid);
    return JSON.stringify([p.type,p.baseUrl,p.auth,p.proxyUrl||"",headersError(raw)?raw:p.headers||null]);
  }
  function isDirty(pid){
    var d=drafts[pid];
    if(!d) return false;
    var base=baseProvider(pid);
    if(!base) return true;
    if(headerRaw[pid]!==undefined&&headerRaw[pid]!==headersText(base)) return true;
    return JSON.stringify(d)!==JSON.stringify(normalized(base));
  }
  function clearForm(pid){
    [drafts,headerRaw,remoteModels,touched,submitted,saveErrors,revealed,advancedOpen,modelForms,gates].forEach(function(store){delete store[pid];});
    if(pendingDelete===pid) pendingDelete="";
  }
  function newDraftId(){
    for(var id in drafts) if(!baseProvider(id)) return id;
    return "";
  }
  function customProviders(){
    var out=[];
    var list=state&&state.providers?state.providers:[];
    for(var i=0;i<list.length;i++) if(isCustomType(list[i].type)) out.push(drafts[list[i].id]||list[i]);
    var fresh=newDraftId();
    if(fresh) out.push(drafts[fresh]);
    return out;
  }
  function typeOptions(current){
    var opts=[
      {value:"anthropic",label:"Anthropic"},
      {value:"openai-chat",label:"OpenAI Chat Completions"},
      {value:"openai-responses",label:"OpenAI Responses"}
    ];
    if(current==="gemini") opts.push({value:"gemini",label:"Gemini"});
    return opts;
  }
  function typeLabel(type){
    var opts=typeOptions(type);
    for(var i=0;i<opts.length;i++) if(opts[i].value===type) return opts[i].label;
    return type;
  }
  function addProvider(){
    if(!state) return;
    var pid=newDraftId();
    if(pid) toast("Finish or discard the new provider first.","error");
    else{
      pid=uid("provider");
      drafts[pid]={id:pid,name:"",type:"anthropic",baseUrl:"",auth:{kind:"apiKey",value:""},models:[]};
    }
    expanded[pid]=true;
    renderNow();
    focusField(pid,"name");
  }
  function newModel(entry){
    var e=entry||{};
    var apiModel=e.apiModel||e.id||"";
    var m={
      id:uid("model"),
      apiModel:apiModel,
      displayName:e.displayName||apiModel,
      thinking:!!e.thinking,
      defaultOn:true,
      contextTokenLimit:e.contextTokenLimit||DEFAULT_CONTEXT,
      maxOutputTokens:e.maxOutputTokens||DEFAULT_OUTPUT
    };
    if(Array.isArray(e.reasoningLevels)&&e.reasoningLevels.length) m.reasoningLevels=e.reasoningLevels;
    if(typeof e.supportsAgent==="boolean") m.supportsAgent=e.supportsAgent;
    if(typeof e.supportsImages==="boolean") m.supportsImages=e.supportsImages;
    if(e.capabilitySource) m.capabilitySource=e.capabilitySource;
    return m;
  }
  // Shows inline errors and focuses the first one when the provider is not ready for a model test.
  function providerReady(pid){
    var errors=connectionErrors(pid);
    if(errors.length) gates[pid]=true;
    else delete gates[pid];
    syncForm(pid);
    if(errors.length) focusField(pid,errors[0].key);
    return errors.length===0;
  }
  function openModelForm(pid){
    if(!ensureDraft(pid)||modelForms[pid]||modelBlockers(pid).length) return;
    for(var key in touched[pid]) if(key.indexOf("new:")===0) delete touched[pid][key];
    modelForms[pid]={apiModel:"",displayName:"",contextTokenLimit:DEFAULT_CONTEXT,maxOutputTokens:DEFAULT_OUTPUT,submitted:false,test:null};
    renderNow();
    focusField(pid,"new:apiModel");
  }
  // Add model cannot take focus while it is disabled.
  function modelsFocusKey(pid){return (modelBlockers(pid).length?"head:":"add-model:")+pid;}
  function closeModelForm(pid){
    delete modelForms[pid];
    wantFocus=modelsFocusKey(pid);
    schedule();
  }
  function modelFormErrors(m){
    var out=[];
    function add(key,msg){out.push({key:"new:"+key,msg:msg});}
    if(!filled(m.apiModel)) add("apiModel","Enter an API model.");
    if(!filled(m.displayName)) add("displayName","Enter a display name.");
    if(filled(m.contextTokenLimit)&&!isPositiveInt(m.contextTokenLimit)) add("contextTokenLimit","Context tokens must be a positive whole number.");
    if(filled(m.maxOutputTokens)&&!isPositiveInt(m.maxOutputTokens)) add("maxOutputTokens","Max output tokens must be a positive whole number.");
    return out;
  }
  function modelFormReady(pid,m){
    m.submitted=true;
    var errors=modelFormErrors(m);
    syncForm(pid);
    if(errors.length) focusField(pid,errors[0].key);
    return errors.length===0;
  }
  function testSignature(pid,m){return JSON.stringify([connectionSignature(pid),m.apiModel.trim(),m.displayName.trim()]);}
  function testModel(pid){
    var m=modelForms[pid];
    if(!m||!ensureDraft(pid)||(m.test&&m.test.status==="testing")) return;
    if(!providerReady(pid)||!modelFormReady(pid,m)) return;
    var run=m.test={status:"testing",text:"Testing connection…",signature:testSignature(pid,m)};
    syncForm(pid);
    api("/ccursor/providers/test-model","POST",{draft:providerSnapshot(pid),model:{apiModel:m.apiModel.trim(),displayName:m.displayName.trim()}}).then(function(res){
      if(!res||res.ok!==true) throw new Error(res&&res.error?res.error:"Unexpected test response.");
      return {status:"ok",text:"Connection OK"+(typeof res.durationMs==="number"?" · "+Math.round(res.durationMs)+" ms":"")};
    }).catch(function(e){
      return {status:"failed",text:"Test failed: "+errText(e)};
    }).then(function(result){
      afterPointer(function(){
        // An edit or Cancel replaced this run, so its answer no longer applies.
        if(modelForms[pid]!==m||m.test!==run||!ensureDraft(pid)) return;
        run.status=result.status;run.text=result.text;
        syncForm(pid);
      });
    });
  }
  function confirmModel(pid){
    var m=modelForms[pid], d=ensureDraft(pid);
    if(!m||!d) return;
    syncForm(pid);
    if(!m.test||m.test.status!=="ok"||!modelFormReady(pid,m)) return;
    d.models.push(newModel({apiModel:m.apiModel.trim(),displayName:m.displayName.trim(),contextTokenLimit:Number(m.contextTokenLimit),maxOutputTokens:Number(m.maxOutputTokens)}));
    closeModelForm(pid);
  }
  // Not cleared with the form: a passed test still holds after a save or reset to the same values.
  function proxySignature(pid){var p=providerSnapshot(pid);return JSON.stringify([p.proxyUrl||"",p.baseUrl]);}
  function proxyStatus(pid){
    var t=proxyTests[pid];
    if(t&&t.signature!==proxySignature(pid)){delete proxyTests[pid];t=null;}
    return t?t.status:"";
  }
  function testProxy(pid){
    var d=ensureDraft(pid);
    if(!d||!filled(d.proxyUrl)||proxyStatus(pid)==="testing") return;
    var errors=providerErrors(pid).filter(function(e){return e.key==="proxyUrl"||e.key==="baseUrl";});
    if(errors.length){
      errors.forEach(function(e){(touched[pid]=touched[pid]||{})[e.key]=true;});
      syncForm(pid);
      focusField(pid,errors[0].key);
      return;
    }
    var p=providerSnapshot(pid);
    var run=proxyTests[pid]={status:"testing",text:"Testing proxy…",signature:proxySignature(pid)};
    syncForm(pid);
    api("/ccursor/providers/test-proxy","POST",{proxyUrl:p.proxyUrl,baseUrl:p.baseUrl}).then(function(res){
      if(!res||res.ok!==true) throw new Error(res&&res.error?res.error:"Unexpected test response.");
      return {status:"ok",text:"Proxy OK"+(typeof res.latencyMs==="number"?" · "+Math.round(res.latencyMs)+" ms":"")+(res.status?" · HTTP "+res.status:"")};
    }).catch(function(e){
      return {status:"failed",text:"Proxy test failed: "+errText(e)};
    }).then(function(result){
      afterPointer(function(){
        if(proxyTests[pid]!==run) return;
        run.status=result.status;run.text=result.text;
        syncForm(pid);
      });
    });
  }
  function fetchRemoteModelsFor(pid){
    if(!ensureDraft(pid)||remoteLoading[pid]||modelBlockers(pid,true).length) return;
    var signature=connectionSignature(pid);
    remoteLoading[pid]=true;schedule();
    api("/ccursor/providers/fetch-models","POST",{draft:providerSnapshot(pid)}).then(function(res){
      return {models:res&&Array.isArray(res.models)?res.models:[],error:"",signature:signature};
    }).catch(function(e){
      return {models:[],error:"Couldn't fetch models: "+errText(e),signature:signature};
    }).then(function(result){
      remoteLoading[pid]=false;
      if(drafts[pid]||baseProvider(pid)) remoteModels[pid]=result;
      // The rebuild waits while a field has focus; the button must not.
      if(drafts[pid]&&forms[pid]&&forms[pid].models) syncModelActions(pid,forms[pid].models);
      schedule();
    });
  }

  // ── Custom providers: validation ──
  function filled(v){return !!(v&&String(v).trim());}
  function isHttpUrl(v){
    try{var u=new URL(String(v).trim());return u.protocol==="http:"||u.protocol==="https:";}catch(e){return false;}
  }
  function isProxyUrl(v){
    try{var u=new URL(String(v).trim());return !!u.hostname&&/^(https?|socks(4a?|5h?)?):$/.test(u.protocol);}catch(e){return false;}
  }
  function isPositiveInt(v){return v!==""&&v!==null&&v!==undefined&&Number.isInteger(Number(v))&&Number(v)>0;}
  function headersError(raw){
    if(!filled(raw)) return "";
    try{
      var parsed=JSON.parse(raw);
      return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?"":"Custom headers must be a JSON object.";
    }catch(e){return "Custom headers are not valid JSON.";}
  }
  function modelKey(mid,name){return "model:"+mid+":"+name;}
  // Ordered like the form, so the first entry is the first invalid field on screen.
  function draftErrors(d,raw,saved,needBaseUrl){
    var out=[];
    function add(key,msg,where){out.push({key:key,msg:msg,where:where||""});}
    if(!filled(d.name)) add("name","Enter a provider name.");
    else for(var i=0;i<saved.length;i++){
      if(saved[i].id!==d.id&&isCustomType(saved[i].type)&&(saved[i].name||"").trim().toLowerCase()===d.name.trim().toLowerCase()){add("name","Another provider already uses this name.");break;}
    }
    if(!isCustomType(d.type)) add("type","Choose a provider type.");
    if(needBaseUrl&&!filled(d.baseUrl)) add("baseUrl","Enter a Base URL to fetch models.");
    else if(filled(d.baseUrl)&&!isHttpUrl(d.baseUrl)) add("baseUrl","Enter a full URL that starts with http:// or https://.");
    if(d.type==="anthropic"&&d.auth.kind!=="apiKey"&&d.auth.kind!=="token") add("authKind","Choose an auth kind.");
    if(!filled(d.auth.value)) add("authValue","Enter an auth value.");
    if(filled(d.proxyUrl)&&!isProxyUrl(d.proxyUrl)) add("proxyUrl","Enter a full proxy URL, such as http://127.0.0.1:8080.");
    var bad=headersError(raw);
    if(bad) add("headers",bad);
    if(d.models.length===0) add("models","Add at least one model.");
    d.models.forEach(function(m,n){
      var where="Model "+(n+1);
      if(!filled(m.displayName)) add(modelKey(m.id,"displayName"),"Enter a display name.",where);
      if(!filled(m.apiModel)) add(modelKey(m.id,"apiModel"),"Enter an API model.",where);
      if(!isPositiveInt(m.contextTokenLimit)) add(modelKey(m.id,"contextTokenLimit"),"Context tokens must be a positive whole number.",where);
      if(!isPositiveInt(m.maxOutputTokens)) add(modelKey(m.id,"maxOutputTokens"),"Max output tokens must be a positive whole number.",where);
    });
    return out;
  }
  function providerErrors(pid,needBaseUrl){
    return draftErrors(drafts[pid],headersRaw(pid),state&&state.providers?state.providers:[],needBaseUrl);
  }
  function connectionErrors(pid,needBaseUrl){
    return providerErrors(pid,needBaseUrl).filter(function(e){return e.key.indexOf("model")!==0;});
  }
  function blockersFor(pid,errors){
    var labels={name:"Name",type:"Type",baseUrl:"Base URL",authKind:"Auth kind",authValue:"Auth value",proxyUrl:"Proxy URL",headers:"Custom headers"};
    var fields=[], out=[];
    errors.forEach(function(e){
      var name=labels[e.key]||e.where;
      if(name&&fields.indexOf(name)===-1) fields.push(name);
    });
    if(fields.length) out.push("complete or fix "+fields.join(", "));
    if(filled(drafts[pid].proxyUrl)&&isProxyUrl(drafts[pid].proxyUrl)){
      var proxy=proxyStatus(pid);
      if(proxy==="testing") out.push("wait for the proxy test");
      else if(proxy!=="ok") out.push("test the proxy in Advanced options");
    }
    return out;
  }
  // Why models cannot be added yet, or fetched when needBaseUrl is set.
  function modelBlockers(pid,needBaseUrl){return blockersFor(pid,connectionErrors(pid,needBaseUrl));}
  // Why the provider cannot be saved yet; empty when every check passes.
  function saveBlockers(pid){
    var out=blockersFor(pid,providerErrors(pid));
    if(drafts[pid].models.length===0){
      var m=modelForms[pid];
      out.push(!m?"add at least one model":m.test&&m.test.status==="ok"?"click Add model to add the tested model":"test the new model, then add it");
    }
    return out;
  }
  function touch(pid,key){
    // Switching windows, for example to copy a key, is not leaving the field.
    if(!document.hasFocus()) return;
    // Showing an error moves the page; wait so the pressed button stays under the pointer.
    afterPointer(function(){
      if(!drafts[pid]) return;
      (touched[pid]=touched[pid]||{})[key]=true;
      syncForm(pid);
    });
  }
  // Updates messages and header text in place, so typing never rebuilds the form.
  function syncForm(pid){
    var f=forms[pid], d=drafts[pid];
    if(!f||!d) return;
    var errors=providerErrors(pid);
    var seen=touched[pid]||{}, shown={};
    function show(list,all){list.forEach(function(e){if(all||seen[e.key])shown[e.key]=e.msg;});}
    show(errors,submitted[pid]);
    if(gates[pid]){
      var blocking=connectionErrors(pid);
      if(blocking.length) show(blocking,true);
      else delete gates[pid];
    }
    if(modelForms[pid]) show(modelFormErrors(modelForms[pid]),modelForms[pid].submitted);
    for(var key in f.fields){
      var item=f.fields[key];
      setText(item.err,shown[key]||"");
      item.err.hidden=!shown[key];
      if(key==="models") continue;
      if(shown[key]) item.control.setAttribute("aria-invalid","true");
      else item.control.removeAttribute("aria-invalid");
    }
    if(f.remote) f.remote.hidden=remoteModels[pid].signature!==connectionSignature(pid);
    if(f.test) syncModelTest(pid,f.test,modelForms[pid]);
    syncProxyTest(pid,f.proxy);
    syncModelActions(pid,f.models);
    syncSummary(pid,f,errors.filter(function(e){return submitted[pid]||seen[e.key];}));
    syncSave(pid,f);
    syncHead(f,d);
    f.reset.hidden=!(baseProvider(pid)&&isDirty(pid));
  }
  function syncModelTest(pid,view,m){
    if(!m) return;
    if(m.test&&m.test.signature!==testSignature(pid,m)) m.test=null;
    var status=m.test?m.test.status:"";
    view.status.className=status==="ok"?"ccq-ok":status==="failed"?"ccq-error":"ccq-muted";
    setText(view.status,m.test?m.test.text:"Test the model to enable Add model.");
    // Not the disabled property: that would drop keyboard focus during the test.
    view.run.setAttribute("aria-disabled",status==="testing"?"true":"false");
    setText(view.run,status==="testing"?"Testing…":"Test model");
    view.confirm.disabled=status!=="ok";
  }
  function syncProxyTest(pid,view){
    var raw=drafts[pid].proxyUrl, status=proxyStatus(pid);
    view.status.className=status==="ok"?"ccq-ok":status==="failed"?"ccq-error":"ccq-muted";
    setText(view.status,status?proxyTests[pid].text:isProxyUrl(raw)?"Test the proxy before saving.":"");
    view.status.hidden=!view.status.textContent;
    view.run.disabled=!filled(raw);
    view.run.setAttribute("aria-disabled",status==="testing"?"true":"false");
    setText(view.run,status==="testing"?"Testing…":"Test proxy");
  }
  function syncModelActions(pid,view){
    var blockers=modelBlockers(pid), noBaseUrl=!filled(drafts[pid].baseUrl);
    setText(view.fetch,remoteLoading[pid]?"Fetching…":"Fetch models");
    view.fetch.disabled=!!remoteLoading[pid]||modelBlockers(pid,true).length>0;
    view.add.disabled=!!modelForms[pid]||blockers.length>0;
    setText(view.hint,blockers.length?"To fetch or add models: "+blockers.join("; ")+"."+(noBaseUrl?" Fetching also needs a Base URL.":""):noBaseUrl?"To fetch models: enter a Base URL.":"");
    view.hint.hidden=!view.hint.textContent;
  }
  function syncSave(pid,f){
    var blockers=saveBlockers(pid);
    f.save.disabled=!!savingId||blockers.length>0;
    f.saveHint.hidden=!!savingId||blockers.length===0;
    setText(f.saveHint,blockers.length?(baseProvider(pid)?"To save: ":"To add this provider: ")+blockers.join("; ")+".":"");
  }
  function syncSummary(pid,f,errors){
    var failed=saveErrors[pid]||"";
    var signature=failed+JSON.stringify(errors);
    if(f.summaryKey===signature) return;
    f.summaryKey=signature;
    f.summary.hidden=!failed&&errors.length===0;
    f.summary.textContent="";
    if(failed) f.summary.appendChild(el("div","","Couldn't save: "+failed));
    if(errors.length===0) return;
    f.summary.appendChild(el("div","",(errors.length===1?"Fix this problem":"Fix these "+errors.length+" problems")+(baseProvider(pid)?" to save:":" to add this provider:")));
    var list=el("ul");
    errors.forEach(function(e){
      var item=el("li");
      var link=el("button","ccq-link",(e.where?e.where+": ":"")+e.msg);
      link.type="button";
      link.addEventListener("click",function(){focusField(pid,e.key);});
      item.appendChild(link);
      list.appendChild(item);
    });
    f.summary.appendChild(list);
  }
  function syncHead(f,p){
    var models=Array.isArray(p.models)?p.models:[];
    var enabled=models.filter(function(m){return m.defaultOn===true;}).length;
    setText(f.title,filled(p.name)?p.name:"New provider");
    setText(f.meta,typeLabel(p.type)+" · "+(models.length===0?"No models":enabled+" of "+models.length+(models.length===1?" model enabled":" models enabled")));
    f.unsaved.hidden=!isDirty(p.id);
  }
  function focusField(pid,key){
    var f=forms[pid];
    var item=f&&f.fields[key];
    if(!item) return;
    if(key==="headers"||key==="proxyUrl"){advancedOpen[pid]=true;f.details.open=true;}
    item.control.focus({preventScroll:true});
    item.wrap.scrollIntoView({block:"center"});
  }

  // ── Custom providers: save / delete ──
  function saveList(pid,list,done,failed){
    savingId=pid;schedule();
    api("/ccursor/providers/save","POST",{providers:list}).then(function(res){
      if(res&&res.ok===false) throw new Error(res.error||"The server rejected the change.");
      clearForm(pid);
      if(res&&res.state) setState(res.state);
      done();
      fetchState(true);
    }).catch(function(e){failed(errText(e));}).then(function(){
      savingId="";schedule();
    });
  }
  function saveProvider(pid){
    var d=ensureDraft(pid);
    // Saving replaces the whole list, so it must never run before the list is loaded.
    if(!d||!state||savingId) return;
    submitted[pid]=true;delete saveErrors[pid];delete gates[pid];
    var errors=providerErrors(pid);
    syncForm(pid);
    if(errors.length){focusField(pid,errors[0].key);return;}
    if(saveBlockers(pid).length) return;
    var snapshot=providerSnapshot(pid);
    snapshot.models.forEach(function(m){
      if(!m.id) m.id=uid("model");
      m.displayName=m.displayName.trim();
      m.apiModel=m.apiModel.trim();
      m.contextTokenLimit=Number(m.contextTokenLimit);
      m.maxOutputTokens=Number(m.maxOutputTokens);
      if(typeof m.defaultOn!=="boolean") m.defaultOn=true;
    });
    var openForm=modelForms[pid];
    var isNew=!baseProvider(pid);
    var list=state.providers.map(function(p){return p.id===pid?snapshot:p;});
    if(isNew) list.push(snapshot);
    wantFocus="save:"+pid;
    saveList(pid,list,function(){
      if(openForm) modelForms[pid]=openForm;
      toast(isNew?"Provider added.":"Provider saved.","info");
    },function(msg){saveErrors[pid]=msg;wantFocus="save:"+pid;});
  }
  function deleteProvider(pid){
    if(savingId) return;
    pendingDelete="";
    if(!baseProvider(pid)){
      clearForm(pid);delete expanded[pid];
      wantFocus="add-provider";schedule();
      return;
    }
    saveList(pid,state.providers.filter(function(p){return p.id!==pid;}),function(){
      delete expanded[pid];
      wantFocus="add-provider";
      toast("Provider deleted.","info");
    },function(msg){wantFocus="delete:"+pid;toast("Couldn't delete the provider: "+msg,"error");});
  }

  // ── Custom providers: form ──
  function formInput(pid,key,value,placeholder,type,write){
    var i=type==="textarea"?el("textarea","ccq-input"):makeInput(value,placeholder,type);
    if(type==="textarea"){i.placeholder=placeholder;i.value=value;i.spellcheck=false;}
    if(type==="number"){i.min="1";i.step="1";}
    setKey(i,"field:"+pid+":"+key);
    i.addEventListener("input",function(){
      var d=ensureDraft(pid);
      if(!d) return;
      write(d,i.value);
      syncForm(pid);
    });
    i.addEventListener("blur",function(){touch(pid,key);});
    return i;
  }
  function addField(f,parent,key,label,control,opts){
    var item=field(label,control,opts);
    f.fields[key]=item;
    parent.appendChild(item.wrap);
  }
  function secretControl(pid,input){
    var copiedTimer=null;
    var reveal=makeBtn("","icon-btn",function(){revealed[pid]=!revealed[pid];syncReveal();},"reveal:"+pid);
    var copy=makeBtn("","icon-btn",function(){
      if(!input.value) return;
      Promise.resolve().then(function(){return navigator.clipboard.writeText(input.value);}).then(function(){
        setIcon(copy,"M2.5 6.5 5 9 9.5 3.5","Copied");
        clearTimeout(copiedTimer);
        copiedTimer=setTimeout(showCopy,1500);
      }).catch(function(e){toast("Couldn't copy the auth value: "+errText(e),"error");});
    },"copy:"+pid);
    function showCopy(){setIcon(copy,"M4.5 4.5H10V10H4.5zM7.5 4.5V2H2v5.5h2.5","Copy auth value");}
    function syncReveal(){
      var eye="M1 6s1.8-3.5 5-3.5S11 6 11 6 9.2 9.5 6 9.5 1 6 1 6zM6 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z";
      input.type=revealed[pid]?"text":"password";
      setIcon(reveal,revealed[pid]?eye+"M2 10 10 2":eye,revealed[pid]?"Hide auth value":"Show auth value");
    }
    function syncEmpty(){reveal.disabled=copy.disabled=!input.value;}
    input.addEventListener("input",syncEmpty);
    syncReveal();showCopy();syncEmpty();
    return inputWithActions(input,[reveal,copy]);
  }
  function renderConnection(pid,d,f){
    var grid=el("div","ccq-grid");
    addField(f,grid,"name","Name",formInput(pid,"name",d.name,"My provider","text",function(dr,v){dr.name=v;}),{required:true});
    var type=makeDropdown(typeOptions(d.type),d.type,function(v){
      var dr=ensureDraft(pid);
      if(!dr) return;
      dr.type=v;
      if(v!=="anthropic") dr.auth.kind="apiKey";
      syncForm(pid);
      schedule();
    },"Provider type","field:"+pid+":type");
    addField(f,grid,"type","Type",type.wrap,{required:true,target:type.trigger});
    addField(f,grid,"baseUrl","Base URL",formInput(pid,"baseUrl",d.baseUrl,"https://api.example.com","text",function(dr,v){dr.baseUrl=v;}),{wide:true,hint:"Leave empty to use the provider's default. Needed to fetch models."});
    var hasKind=d.type==="anthropic";
    if(hasKind){
      var kind=makeDropdown([{value:"apiKey",label:"API key"},{value:"token",label:"Bearer token"}],d.auth.kind,function(v){
        var dr=ensureDraft(pid);
        if(!dr) return;
        dr.auth.kind=v;
        syncForm(pid);
      },"Auth kind","field:"+pid+":authKind");
      addField(f,grid,"authKind","Auth kind",kind.wrap,{required:true,target:kind.trigger});
    }
    var secret=formInput(pid,"authValue",d.auth.value,"sk-…",revealed[pid]?"text":"password",function(dr,v){dr.auth.value=v;});
    addField(f,grid,"authValue","Auth value",secretControl(pid,secret),{required:true,target:secret,wide:!hasKind});
    return grid;
  }
  function renderAdvanced(pid,d,f){
    var details=el("details");
    details.open=!!advancedOpen[pid];
    details.addEventListener("toggle",function(){advancedOpen[pid]=details.open;});
    details.appendChild(setKey(el("summary","","Advanced options"),"advanced:"+pid));
    var grid=el("div","ccq-grid");
    var proxy=formInput(pid,"proxyUrl",d.proxyUrl,"http://127.0.0.1:8080","text",function(dr,v){
      if(v) dr.proxyUrl=v; else delete dr.proxyUrl;
    });
    var proxyRow=el("div","ccq-between");
    var run=makeBtn("Test proxy","outline",function(){testProxy(pid);},"test-proxy:"+pid);
    proxyRow.appendChild(proxy);
    proxyRow.appendChild(run);
    addField(f,grid,"proxyUrl","Proxy URL",proxyRow,{wide:true,target:proxy});
    var status=setKey(el("div"),"proxy-status:"+pid);
    status.id="ccq-"+(++idSeq);
    status.setAttribute("role","status");
    run.setAttribute("aria-describedby",status.id);
    f.fields.proxyUrl.wrap.appendChild(status);
    f.proxy={run:run,status:status};
    addField(f,grid,"headers","Custom headers",formInput(pid,"headers",headersRaw(pid),'{"X-Header": "value"}',"textarea",function(dr,v){headerRaw[pid]=v;}),{wide:true,hint:"JSON object of header names and values."});
    details.appendChild(grid);
    f.details=details;
    return details;
  }
  function renderRemoteModels(pid,d){
    var rr=remoteModels[pid];
    if(rr.error){
      var err=el("div","ccq-error",rr.error);
      err.setAttribute("role","alert");
      return err;
    }
    if(rr.models.length===0) return el("div","ccq-muted","This endpoint returned no models. Add one manually instead.");
    var box=el("div","ccq-remote");
    box.setAttribute("data-ccq-scroll",pid);
    box.appendChild(el("div","ccq-muted",rr.models.length===1?"1 model available":rr.models.length+" models available"));
    rr.models.forEach(function(rm){
      var name=rm.apiModel||rm.id||"";
      var added=d.models.some(function(m){return m.apiModel===name;});
      var row=el("div","ccq-between");
      var label=el("span","ccq-clip",name);
      label.title=name;
      row.appendChild(label);
      var add=makeBtn(added?"Added":"Add","outline",function(){
        var dr=ensureDraft(pid);
        if(!dr) return;
        dr.models.push(newModel(rm));
        wantFocus=modelsFocusKey(pid);
        schedule();
      },"remote:"+pid+":"+name);
      add.disabled=added;
      add.setAttribute("aria-label",(added?"Added ":"Add ")+name);
      row.appendChild(add);
      box.appendChild(row);
    });
    return box;
  }
  function renderModel(pid,m,index,f){
    var card=el("div","ccq-model ccq-divided");
    card.setAttribute("role","group");
    card.setAttribute("aria-label","Model "+(index+1));
    function update(name,value){
      var d=ensureDraft(pid);
      var target=d&&d.models.filter(function(x){return x.id===m.id;})[0];
      if(target) target[name]=value;
      syncForm(pid);
    }
    var head=el("div","ccq-between");
    var label=el("label","ccq-check-label");
    var check=setKey(el("input","ccq-check"),"enable:"+pid+":"+m.id);
    check.type="checkbox";
    check.checked=m.defaultOn===true;
    check.addEventListener("change",function(){update("defaultOn",check.checked);});
    label.appendChild(check);
    label.appendChild(el("span","","Model "+(index+1)+" enabled"));
    head.appendChild(label);
    var remove=makeBtn("Remove","ghost",function(){
      var d=ensureDraft(pid);
      if(!d) return;
      d.models=d.models.filter(function(x){return x.id!==m.id;});
      wantFocus=modelsFocusKey(pid);
      schedule();
    });
    remove.setAttribute("aria-label","Remove model "+(index+1));
    head.appendChild(remove);
    card.appendChild(head);
    var grid=el("div","ccq-grid");
    [["displayName","Display name","My model","text"],["apiModel","API model","model-id","text"],["contextTokenLimit","Context tokens",String(DEFAULT_CONTEXT),"number"],["maxOutputTokens","Max output tokens",String(DEFAULT_OUTPUT),"number"]].forEach(function(spec){
      var key=modelKey(m.id,spec[0]);
      addField(f,grid,key,spec[1],formInput(pid,key,m[spec[0]],spec[2],spec[3],function(d,v){
        update(spec[0],spec[3]==="number"&&v!==""?Number(v):v);
      }),{required:true});
    });
    card.appendChild(grid);
    return card;
  }
  function renderModelForm(pid,f){
    var m=modelForms[pid];
    var box=el("div","ccq-panel");
    box.setAttribute("role","group");
    box.setAttribute("aria-label","Add model");
    var grid=el("div","ccq-grid");
    [["apiModel","API model","model-id",true],["displayName","Display name","My model",true],["contextTokenLimit","Context tokens",String(DEFAULT_CONTEXT)],["maxOutputTokens","Max output tokens",String(DEFAULT_OUTPUT)]].forEach(function(spec){
      var key="new:"+spec[0];
      addField(f,grid,key,spec[1],formInput(pid,key,m[spec[0]],spec[2],spec[3]?"text":"number",function(d,v){m[spec[0]]=v;}),{required:spec[3]});
    });
    box.appendChild(grid);
    var status=setKey(el("div"),"test-status:"+pid);
    status.id="ccq-"+(++idSeq);
    status.setAttribute("role","status");
    box.appendChild(status);
    var row=el("div","ccq-row");
    var run=makeBtn("Test model","outline",function(){testModel(pid);},"test-model:"+pid);
    var confirm=makeBtn("Add model","primary",function(){confirmModel(pid);},"confirm-model:"+pid);
    confirm.setAttribute("aria-describedby",status.id);
    row.appendChild(run);
    row.appendChild(confirm);
    row.appendChild(makeBtn("Cancel","ghost",function(){closeModelForm(pid);},"cancel-model:"+pid));
    box.appendChild(row);
    f.test={status:status,run:run,confirm:confirm};
    return box;
  }
  function renderModels(pid,d,f){
    var wrap=el("div","ccq-section ccq-divided");
    var head=el("div","ccq-row");
    var title=el("div","ccq-models-title","Models");
    var star=el("span","ccq-req","*");
    star.setAttribute("aria-hidden","true");
    title.appendChild(star);
    head.appendChild(title);
    var fetchBtn=makeBtn("Fetch models","outline",function(){fetchRemoteModelsFor(pid);},"fetch:"+pid);
    head.appendChild(fetchBtn);
    var addBtn=makeBtn("Add model","outline",function(){openModelForm(pid);},"add-model:"+pid);
    head.appendChild(addBtn);
    wrap.appendChild(head);
    var hint=setKey(el("div","ccq-muted"),"models-hint:"+pid);
    hint.id="ccq-"+(++idSeq);
    wrap.appendChild(hint);
    fetchBtn.setAttribute("aria-describedby",hint.id);
    f.models={fetch:fetchBtn,add:addBtn,hint:hint};
    var err=el("div","ccq-error");
    err.id="ccq-"+(++idSeq);err.hidden=true;
    addBtn.setAttribute("aria-describedby",hint.id+" "+err.id);
    f.fields.models={wrap:head,control:addBtn,err:err};
    wrap.appendChild(err);
    if(modelForms[pid]){
      wrap.appendChild(renderModelForm(pid,f));
      f.fields.models.control=f.fields["new:apiModel"].control;
    }
    if(remoteModels[pid]){
      f.remote=renderRemoteModels(pid,d);
      wrap.appendChild(f.remote);
    }
    if(d.models.length===0) wrap.appendChild(el("div","ccq-muted","No models yet. Fetch them from the provider or add one manually."));
    d.models.forEach(function(m,i){
      if(!m.id) m.id=uid("model");
      wrap.appendChild(renderModel(pid,m,i,f));
    });
    return wrap;
  }
  function renderFormActions(pid,f){
    var isNew=!baseProvider(pid);
    var row=el("div","ccq-row ccq-divided");
    var left=el("div","ccq-row ccq-grow");
    if(pendingDelete===pid){
      // Cancel takes the place of the first button, so a double-click never deletes.
      left.appendChild(makeBtn("Cancel","ghost",function(){pendingDelete="";schedule();},"delete:"+pid));
      left.appendChild(makeBtn(isNew?"Confirm discard":"Confirm delete","danger",function(){deleteProvider(pid);},"confirm-delete:"+pid));
    }else{
      left.appendChild(makeBtn(isNew?"Discard":"Delete provider","danger",function(){pendingDelete=pid;schedule();},"delete:"+pid));
    }
    row.appendChild(left);
    f.reset=makeBtn("Reset changes","ghost",function(){clearForm(pid);wantFocus="head:"+pid;schedule();},"reset:"+pid);
    row.appendChild(f.reset);
    f.save=makeBtn(savingId===pid?"Saving…":isNew?"Add provider":"Save provider","primary",function(){saveProvider(pid);},"save:"+pid);
    row.appendChild(f.save);
    f.saveHint=setKey(el("div","ccq-muted ccq-save-hint"),"save-hint:"+pid);
    f.saveHint.id="ccq-"+(++idSeq);
    f.save.setAttribute("aria-describedby",f.saveHint.id);
    var wrap=el("div","ccq-section");
    wrap.appendChild(row);
    wrap.appendChild(f.saveHint);
    return wrap;
  }
  function renderProviderBody(pid,f){
    var d=drafts[pid];
    var body=el("div","ccq-provider-body");
    body.inert=savingId===pid;
    body.appendChild(el("div","ccq-muted","Fields marked * are required."));
    body.appendChild(renderConnection(pid,d,f));
    body.appendChild(renderAdvanced(pid,d,f));
    body.appendChild(renderModels(pid,d,f));
    f.summary=el("div","ccq-summary");
    f.summary.setAttribute("role","status");
    f.summary.hidden=true;
    body.appendChild(f.summary);
    body.appendChild(renderFormActions(pid,f));
    return body;
  }
  function providerCard(p){
    var pid=p.id;
    var isOpen=expanded[pid]===true;
    if(isOpen) p=ensureDraft(pid);
    var f=forms[pid]={fields:{}};
    var card=el("div","ccq-item");
    var heading=el("h3");
    var header=setKey(el("button","ccq-provider-head"),"head:"+pid);
    header.type="button";
    header.setAttribute("aria-expanded",isOpen?"true":"false");
    header.appendChild(brandNode(brandForType(p.type),18));
    var text=el("span","ccq-provider-text");
    f.title=el("span","ccq-clip");
    f.meta=el("span","ccq-muted");
    text.appendChild(f.title);
    text.appendChild(f.meta);
    header.appendChild(text);
    f.unsaved=el("span","ccq-warn","Unsaved");
    header.appendChild(f.unsaved);
    header.appendChild(chevron());
    header.addEventListener("click",function(){expanded[pid]=!isOpen;schedule();});
    heading.appendChild(header);
    card.appendChild(heading);
    syncHead(f,p);
    if(isOpen){
      card.appendChild(renderProviderBody(pid,f));
      syncForm(pid);
    }
    return card;
  }
  function renderProvidersSection(){
    var wrap=el("section","ccq-section");
    var head=el("div","ccq-section-head");
    var text=el("div");
    text.appendChild(el("h2","","Providers"));
    text.appendChild(el("div","ccq-muted","Use your own endpoints and API keys in Cursor."));
    head.appendChild(text);
    var add=makeBtn("Add provider","outline",addProvider,"add-provider");
    add.disabled=!state;
    head.appendChild(add);
    wrap.appendChild(head);
    forms={};
    var list=customProviders();
    var group=el("div","ccq-card");
    if(list.length===0){
      var empty=el("div","ccq-pad");
      empty.appendChild(el("div","ccq-muted",state?"No custom providers yet.":stateError?"Providers unavailable until the local server responds.":"Loading providers…"));
      group.appendChild(empty);
    }
    for(var i=0;i<list.length;i++) group.appendChild(providerCard(list[i]));
    wrap.appendChild(group);
    return wrap;
  }

  // ── Page shell ──
  function buildView(){
    var view=el("div","ccq");
    view.setAttribute("data-ccursor-quota-view","1");
    view.appendChild(renderOverview());
    view.appendChild(renderCloudSection());
    view.appendChild(renderProvidersSection());
    return view;
  }
  function pageTitle(root){
    var h1=root.querySelector("h1");
    return h1?(h1.textContent||"").trim():"";
  }
  function findPageRoots(){
    var out=[];
    var roots=document.querySelectorAll('[data-component="glass-settings-tab"]');
    for(var i=0;i<roots.length;i++){
      var text=pageTitle(roots[i]);
      if(text===PAGE_TITLE||OLD_TITLES.indexOf(text)!==-1) out.push(roots[i]);
    }
    return out;
  }
  function renameSidebar(){
    var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,null,false);
    var node;
    while((node=walker.nextNode())){
      if(OLD_TITLES.indexOf((node.nodeValue||"").trim())===-1) continue;
      var parent=node.parentElement;
      if(parent&&parent.closest('[data-component="glass-settings-tab"]')) continue;
      node.nodeValue=PAGE_TITLE;
    }
  }
  // The host may reuse the same root for another settings tab: give it back untouched.
  function releasePages(roots){
    var pages=document.querySelectorAll('[data-ccursor-quota-page="1"]');
    for(var i=0;i<pages.length;i++){
      if(roots.indexOf(pages[i])!==-1) continue;
      pages[i].removeAttribute("data-ccursor-quota-page");
      var view=pages[i].querySelector('[data-ccursor-quota-view="1"]');
      if(view) view.parentNode.removeChild(view);
      var hidden=pages[i].querySelectorAll('[data-ccursor-quota-native="1"]');
      for(var j=0;j<hidden.length;j++){hidden[j].style.display="";hidden[j].removeAttribute("data-ccursor-quota-native");}
    }
  }
  function findKey(view,key){
    if(!key) return null;
    var nodes=view.querySelectorAll("[data-ccq-key]");
    for(var i=0;i<nodes.length;i++) if(nodes[i].getAttribute("data-ccq-key")===key&&!nodes[i].disabled) return nodes[i];
    return null;
  }
  function replaceView(body,existing,fresh){
    if(!existing){body.appendChild(fresh);return;}
    var a=document.activeElement;
    var inside=existing.contains(a);
    var key=inside?a.getAttribute("data-ccq-key"):"";
    var scrolls={};
    existing.querySelectorAll("[data-ccq-scroll]").forEach(function(n){scrolls[n.getAttribute("data-ccq-scroll")]=n.scrollTop;});
    body.replaceChild(fresh,existing);
    fresh.querySelectorAll("[data-ccq-scroll]").forEach(function(n){n.scrollTop=scrolls[n.getAttribute("data-ccq-scroll")]||0;});
    if(!inside&&!(wantFocus&&a===document.body)) return;
    var target=findKey(fresh,key)||findKey(fresh,wantFocus);
    if(target) target.focus({preventScroll:true});
    if(!savingId) wantFocus="";
  }
  function applyPage(root){
    root.setAttribute("data-ccursor-quota-page","1");
    var h1=root.querySelector("h1");
    if((h1.textContent||"").trim()!==PAGE_TITLE) h1.textContent=PAGE_TITLE;
    var body=null;
    for(var i=0;i<root.children.length;i++){
      var c=root.children[i];
      if(c.tagName==="DIV"){body=c;break;}
    }
    if(!body) return;
    for(var j=0;j<body.children.length;j++){
      var child=body.children[j];
      if(child.getAttribute("data-ccursor-quota-view")==="1") continue;
      if(child.getAttribute("data-ccursor-quota-native")!=="1") child.setAttribute("data-ccursor-quota-native","1");
      if(child.style.display!=="none") child.style.display="none";
    }
    // Everything the view shows is in this key, so unrelated DOM changes never rebuild it.
    var viewKey=[uiTick,stateVersion,quotaVersion,stateError,quotaError,manualRefresh,!data&&quotaLoading].join("|");
    var existing=body.querySelector('[data-ccursor-quota-view="1"]');
    if(existing&&existing.getAttribute("data-ccursor-quota-view-key")===viewKey) return;
    var fresh=buildView();
    fresh.setAttribute("data-ccursor-quota-view-key",viewKey);
    replaceView(body,existing,fresh);
  }
  function render(){
    if(!document.body) return;
    var roots=findPageRoots();
    releasePages(roots);
    if(document.querySelector('[data-component="glass-settings-tab"]')) renameSidebar();
    if(roots.length>0){
      for(var i=0;i<roots.length;i++) applyPage(roots[i]);
      if(!state&&!stateLoading&&Date.now()-lastStateFetch>1000) fetchState();
      if(!data&&!quotaLoading&&Date.now()-lastFetch>1000) fetchQuota(false);
    }
  }

  function start(){
    installStyles();
    render();
    var obs=new MutationObserver(function(){
      // New or re-rendered page roots must hide the native page before the browser paints; a 35ms debounce here flashes the old Plan & Usage UI.
      var roots=findPageRoots();
      if(roots.length>0&&!interacting()){
        for(var i=0;i<roots.length;i++){
          if(!roots[i].querySelector('[data-ccursor-quota-view="1"]')){render();return;}
        }
      }
      schedule(false);
    });
    obs.observe(document.body,{childList:true,subtree:true});
    document.addEventListener("focusout",function(){schedule(false);},true);
    document.addEventListener("pointerdown",function(e){
      if(openMenu&&!openMenu.wrap.contains(e.target)) openMenu.close();
      if(e.button===0) pointerDown=true;
    },true);
    ["pointerup","pointercancel","contextmenu"].forEach(function(type){document.addEventListener(type,releasePointer,true);});
    window.addEventListener("blur",releasePointer);
    setInterval(function(){
      if(findPageRoots().length>0){fetchQuota(false);fetchState();}
    },60000);
    window.addEventListener("focus",function(){if(findPageRoots().length>0){fetchQuota(false);fetchState();}});
  }
  if(document.body) start();else document.addEventListener("DOMContentLoaded",start);
})();`;

export const QUOTA_SETTINGS_PAGE_SCRIPT = SCRIPT_TEMPLATE.replace('__QUOTA_PAGE_BRANDS__', JSON.stringify(QUOTA_BRAND_PATHS));

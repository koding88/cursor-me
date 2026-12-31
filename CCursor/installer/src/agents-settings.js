/**
 * Settings → Agents enhancements.
 *
 * Adds to Cursor's native Agents page, as sibling nodes only:
 *   - search provider setup under the "Web Search Tool" row
 *   - fetch provider setup under the "Web Fetch Tool" row
 *   - a "Utility Model" section before "Third-Party Imports"
 *
 * React's own nodes are read, never changed: their computed styles are copied
 * into CSS variables so that the panels match the native rows. All nodes are built with
 * createElement / createElementNS (Trusted Types safe). Each panel is rebuilt
 * only when its revision number changes, so unrelated page updates cannot drop
 * focus or swallow a click.
 */
const SCRIPT_TEMPLATE = `(function(){
  if(globalThis.__ccursorAgentsSettings) return;
  globalThis.__ccursorAgentsSettings=true;
  var BYOK_URL="http://127.0.0.1:39831";
  var SVGNS="http://www.w3.org/2000/svg";
  var ROOT_SELECTOR='[data-component="glass-settings-tab"]';
  var PAGE_TITLE="Agents";
  var SEARCH_ROW="Web Search Tool", FETCH_ROW="Web Fetch Tool";
  var CONTEXT_SECTION="Context and Tools", IMPORTS_SECTION="Third-Party Imports";
  var SEARCH_PROVIDERS=[
    {type:"duckduckgo",name:"DuckDuckGo",hint:"Free, no API key"},
    {type:"exa",name:"Exa",hint:"API key required",key:true},
    {type:"tavily",name:"Tavily",hint:"API key required",key:true},
    {type:"brave",name:"Brave Search",hint:"API key required",key:true},
    {type:"jina",name:"Jina",hint:"API key required",key:true},
    {type:"firecrawl",name:"Firecrawl",hint:"API key required",key:true,url:"optional"},
    {type:"serper",name:"Serper",hint:"API key required",key:true},
    {type:"bocha",name:"Bocha",hint:"API key required",key:true},
    {type:"searxng",name:"SearXNG",hint:"Self-hosted, base URL required",url:"required"}
  ];
  var FETCH_PROVIDERS=[
    {type:"builtin",name:"Built-in (supermarkdown)",hint:"Converts pages to Markdown locally"},
    {type:"jina",name:"Jina Reader",hint:"Fetches through r.jina.ai",key:true},
    {type:"firecrawl",name:"Firecrawl",hint:"Hosted or self-hosted scrape API",key:true,url:"optional"}
  ];
  var STATUS={idle:"Not tested",queued:"Queued",running:"Running…",passed:"Passed",failed:"Failed"};

  var EYE="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z";
  var ICONS={
    chevron:"M4 6l4 4 4-4",
    eye:EYE,
    eyeOff:EYE+"M2.5 2.5l11 11",
    copy:"M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1ZM3.5 10.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1",
    check:"M3 8.5 6.5 12 13 4.5"
  };

  // measure() overrides many of these variables with values read from the native rows.
  var CSS=[
    ".ccas{--ccas-text:var(--cursor-text-primary,var(--vscode-foreground,#e8e8e8));--ccas-muted:var(--cursor-text-secondary,#a3a3a3);--ccas-faint:var(--cursor-text-tertiary,#8a8a8a);--ccas-line:var(--cursor-stroke-secondary,rgba(128,128,128,0.2));--ccas-edge:var(--cursor-stroke-primary,rgba(128,128,128,0.35));--ccas-field-bg:var(--cursor-bg-tertiary,rgba(128,128,128,0.08));--ccas-pop-bg:var(--cursor-bg-elevated,var(--vscode-dropdown-background,#252526));--ccas-accent:var(--cursor-bg-blue-primary,#2f6fe0);--ccas-ok:var(--cursor-text-green-primary,#3fb950);--ccas-error:var(--cursor-text-red-primary,#f85149);--ccas-row-x:12px;--ccas-row-y:10px;--ccas-switch-w:30px;--ccas-switch-h:18px;box-sizing:border-box;flex-shrink:0;min-width:0;font-family:inherit;font-size:var(--ccas-desc-size,12px);font-weight:var(--ccas-desc-weight,400);line-height:var(--ccas-desc-line,16px);color:var(--ccas-text);}",
    ".ccas *{box-sizing:border-box;}",
    ".ccas .ccas-heading{margin:0 0 var(--ccas-heading-gap,8px);padding:0 0 0 var(--ccas-heading-x,0px);font-size:var(--ccas-heading-size,12px);font-weight:var(--ccas-heading-weight,400);line-height:var(--ccas-heading-line,16px);color:var(--ccas-heading-color,var(--ccas-muted));}",
    ".ccas .ccas-card{border:var(--ccas-card-border,1px solid var(--ccas-line));border-radius:var(--ccas-card-radius,8px);background:var(--ccas-card-bg,var(--cursor-bg-secondary,rgba(128,128,128,0.05)));box-shadow:var(--ccas-card-shadow,none);}",
    ".ccas-rows>*+*{border-top:1px solid var(--ccas-line);}",
    ".ccas .ccas-row{display:flex;align-items:center;gap:12px;min-width:0;padding:var(--ccas-row-y) var(--ccas-row-x);}",
    ".ccas .ccas-row>:first-child{flex:1 1 auto;min-width:0;}",
    ".ccas .ccas-row.ccas-top{align-items:flex-start;}",
    ".ccas .ccas-block{display:flex;flex-direction:column;gap:8px;padding:var(--ccas-row-y) var(--ccas-row-x);}",
    ".ccas.ccas-tool .ccas-row,.ccas.ccas-tool .ccas-block{padding-left:0;padding-right:0;}",
    ".ccas .ccas-text{display:flex;flex-direction:column;gap:2px;min-width:0;}",
    ".ccas .ccas-text>*{flex:none;max-width:100%;}",
    ".ccas .ccas-inline{display:flex;align-items:baseline;gap:2px 8px;flex-wrap:wrap;overflow-wrap:anywhere;}",
    ".ccas .ccas-title{font-size:var(--ccas-title-size,13px);font-weight:var(--ccas-title-weight,400);line-height:var(--ccas-title-line,18px);color:var(--ccas-text);overflow-wrap:anywhere;}",
    ".ccas .ccas-muted{color:var(--ccas-muted);overflow-wrap:anywhere;}",
    ".ccas .ccas-fixed{flex:none;white-space:nowrap;}",
    ".ccas .ccas-ok{color:var(--ccas-ok);}",
    ".ccas .ccas-error{color:var(--ccas-error);overflow-wrap:anywhere;}",
    ".ccas .ccas-output{white-space:pre-wrap;overflow-wrap:anywhere;max-height:96px;overflow:auto;color:var(--ccas-text);}",
    ".ccas .ccas-switch{position:relative;flex:none;width:var(--ccas-switch-w);height:var(--ccas-switch-h);margin:0;padding:0;border:0;border-radius:999px;background:var(--ccas-switch-off,rgba(128,128,128,0.4));cursor:pointer;transition:background-color 120ms;}",
    ".ccas .ccas-switch[aria-checked=true]{background:var(--ccas-switch-on,var(--ccas-accent));}",
    ".ccas .ccas-thumb{position:absolute;top:2px;left:2px;width:calc(var(--ccas-switch-h) - 4px);height:calc(var(--ccas-switch-h) - 4px);border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.25);transition:transform 120ms;}",
    ".ccas .ccas-switch[aria-checked=true] .ccas-thumb{transform:translateX(calc(var(--ccas-switch-w) - var(--ccas-switch-h)));}",
    "@media (prefers-reduced-motion:reduce){.ccas .ccas-switch,.ccas .ccas-thumb{transition:none;}}",
    ".ccas .ccas-choice{gap:10px;cursor:pointer;}",
    ".ccas .ccas-choice>.ccas-radio{appearance:none;flex:none;width:14px;height:14px;margin:0;border:1px solid var(--ccas-muted);border-radius:50%;background:transparent;cursor:pointer;}",
    ".ccas .ccas-choice>.ccas-radio:checked{border:4px solid var(--ccas-accent);background:#fff;}",
    ".ccas .ccas-choice>.ccas-text{flex:1 1 auto;}",
    ".ccas .ccas-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px 12px;padding:0 0 12px;}",
    ".ccas .ccas-fields.ccas-indent{padding-left:24px;}",
    ".ccas .ccas-field{display:flex;flex-direction:column;gap:4px;min-width:0;}",
    ".ccas .ccas-input,.ccas .ccas-trigger{width:100%;min-width:0;height:28px;margin:0;padding:0 8px;border:1px solid var(--ccas-edge);border-radius:6px;background:var(--ccas-field-bg);color:var(--ccas-text);font:inherit;}",
    ".ccas .ccas-input::placeholder{color:var(--ccas-faint);}",
    ".ccas .ccas-query{display:flex;gap:8px;min-width:0;}",
    ".ccas .ccas-secret{position:relative;min-width:0;}",
    ".ccas .ccas-secret>.ccas-input{padding-right:56px;}",
    ".ccas .ccas-icon{position:absolute;top:3px;right:3px;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;margin:0;padding:0;border:0;border-radius:4px;background:transparent;color:var(--ccas-muted);cursor:pointer;}",
    ".ccas .ccas-input+.ccas-icon{right:27px;}",
    ".ccas .ccas-icon[hidden]{display:none;}",
    ".ccas .ccas-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;height:28px;margin:0;padding:0 10px;border:1px solid var(--ccas-edge);border-radius:6px;background:transparent;color:var(--ccas-text);font:inherit;white-space:nowrap;cursor:pointer;}",
    ".ccas .ccas-btn:hover,.ccas .ccas-trigger:hover,.ccas .ccas-icon:hover{background:var(--cursor-bg-quaternary,rgba(128,128,128,0.16));color:var(--ccas-text);}",
    ".ccas .ccas-btn.ccas-primary{border-color:transparent;background:var(--ccas-accent);color:#fff;}",
    ".ccas .ccas-btn.ccas-primary:hover{filter:brightness(1.08);}",
    ".ccas .ccas-btn:disabled,.ccas .ccas-btn[aria-disabled=true],.ccas .ccas-trigger:disabled{opacity:0.5;cursor:default;}",
    ".ccas .ccas-dd{position:relative;flex:none;min-width:0;}",
    ".ccas .ccas-dd-short{width:80px;}",
    ".ccas .ccas-dd-model{width:260px;max-width:55%;}",
    ".ccas .ccas-trigger{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;cursor:pointer;}",
    ".ccas .ccas-trigger span,.ccas .ccas-option{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
    ".ccas .ccas-trigger svg{flex:none;color:var(--ccas-muted);}",
    ".ccas .ccas-pop{position:fixed;inset:auto;z-index:2147483645;margin:0;padding:4px;overflow:auto;border:1px solid var(--ccas-edge);border-radius:6px;background:var(--ccas-pop-bg);color:var(--ccas-text);font:inherit;box-shadow:0 6px 20px rgba(0,0,0,0.28);}",
    ".ccas .ccas-option{padding:4px 8px;border-radius:4px;line-height:20px;cursor:pointer;}",
    ".ccas .ccas-option[aria-selected=true]{font-weight:600;}",
    ".ccas .ccas-option.ccas-active{background:var(--ccas-accent);color:#fff;}",
    ".ccas :focus-visible{outline:2px solid var(--cursor-stroke-focused,var(--vscode-focusBorder,#3b7ff5));outline-offset:1px;}",
    ".ccas.ccas-toast{position:fixed;right:18px;bottom:18px;z-index:2147483646;max-width:420px;padding:10px 14px;border:1px solid var(--ccas-edge);border-radius:8px;background:var(--ccas-pop-bg);box-shadow:0 6px 20px rgba(0,0,0,0.28);}"
  ].join("");

  var state=null, stateError="", stateLoading=false, saveSeq=0;
  var retryTimer=null, retryDelay=1500, scheduled=false, pageOpen=false;
  var pointerDown=false, composing=false, openDropdown=null, nextId=0;
  var panels={}, rev={search:0,fetch:0,utility:0};
  var open={search:false,fetch:false,utility:false};
  var look=null, shown={};
  var web={base:null,draft:null,saving:"",errors:{},query:"",testing:false,result:null,testError:""};
  var util={edit:"",dirty:false,tests:{},running:false,saving:false,error:""};

  // ── Helpers ──
  function api(path,method,body){
    var opts={method:method||"GET",headers:{}};
    if(body!==undefined){opts.headers["content-type"]="application/json";opts.body=JSON.stringify(body);}
    else{opts.cache="no-store";if(globalThis.AbortSignal&&AbortSignal.timeout) opts.signal=AbortSignal.timeout(10000);}
    return fetch(BYOK_URL+path,opts).then(function(r){
      return r.json().catch(function(){return null;}).then(function(j){
        if(!r.ok) throw new Error(j&&j.error?j.error:"HTTP "+r.status);
        return j;
      });
    });
  }
  function message(e){return e&&e.message?e.message:String(e);}
  function clone(v){return JSON.parse(JSON.stringify(v));}
  function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
  function norm(v){return String(v||"").replace(/\\s+/g," ").trim();}
  function byType(list,type){
    for(var i=0;i<list.length;i++) if(list[i].type===type) return list[i];
    return null;
  }
  function el(tag,cls,text){
    var node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text!==undefined&&text!==null) node.textContent=text;
    return node;
  }
  function add(parent){
    for(var i=1;i<arguments.length;i++) if(arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }
  function toast(text){
    var t=el("div","ccas ccas-toast",text);
    t.setAttribute("role","status");
    document.body.appendChild(t);
    setTimeout(function(){if(t.parentNode)t.parentNode.removeChild(t);},3000);
  }
  function errorLine(text){
    var n=el("div","ccas-error",text);
    n.setAttribute("role","alert");
    return n;
  }
  // Busy buttons use aria-disabled so that keyboard focus stays on them.
  function button(label,key,onClick,opts){
    opts=opts||{};
    var b=el("button","ccas-btn"+(opts.primary?" ccas-primary":""),label);
    b.type="button";
    b.disabled=!!opts.disabled;
    if(opts.busy) b.setAttribute("aria-disabled","true");
    b.setAttribute("data-ccas-focus",key);
    b.addEventListener("click",function(){if(!b.disabled&&!opts.busy)onClick();});
    return b;
  }
  function toggle(kind,name){
    var b=button(open[kind]?"Collapse":"Configure",kind+"-toggle",function(){
      open[kind]=!open[kind];
      if(!open[kind]) shown={};
      bump(kind);
    },{disabled:!open[kind]&&!state});
    b.setAttribute("aria-expanded",open[kind]?"true":"false");
    b.setAttribute("aria-label",(open[kind]?"Collapse ":"Configure ")+name);
    return b;
  }
  function rowText(title,hint,tag){
    return add(el(tag||"div","ccas-text"),el("span","ccas-title",title),hint?el("span","ccas-muted",hint):null);
  }
  function switchRow(name,hint,checked,onChange){
    var b=el("button","ccas-switch"), text=rowText(name,hint,"label");
    b.type="button";
    b.id=text.htmlFor="ccas-switch-"+(++nextId);
    b.setAttribute("role","switch");
    b.setAttribute("aria-checked",checked?"true":"false");
    b.setAttribute("aria-label",name);
    b.setAttribute("data-ccas-focus","switch-"+name);
    b.addEventListener("click",function(){
      checked=!checked;
      b.setAttribute("aria-checked",checked?"true":"false");
      onChange(checked);
    });
    return add(el("div","ccas-row"),text,add(b,el("span","ccas-thumb")));
  }
  function radioRow(name,hint,checked,onChange){
    var input=el("input","ccas-radio");
    input.type="radio";
    input.name="ccas-fetch-provider";
    input.checked=checked;
    input.setAttribute("aria-label",name);
    input.setAttribute("data-ccas-focus","radio-"+name);
    input.addEventListener("change",onChange);
    return add(el("label","ccas-row ccas-choice"),input,rowText(name,hint));
  }
  function textInput(label,value,onInput,opts){
    opts=opts||{};
    var i=el("input","ccas-input");
    i.type=opts.secret&&!shown[label]?"password":"text";
    i.value=value||"";
    i.placeholder=opts.placeholder||"";
    i.autocomplete="off";
    i.spellcheck=false;
    i.setAttribute("aria-label",label);
    i.setAttribute("data-ccas-focus","input-"+label);
    i.addEventListener("input",function(){onInput(i.value);});
    return i;
  }
  function iconButton(key,onClick){
    var b=el("button","ccas-icon");
    b.type="button";
    b.setAttribute("data-ccas-focus",key);
    // Keeps the caret in the input when the icon is pressed with a pointer.
    b.addEventListener("mousedown",function(e){e.preventDefault();});
    b.addEventListener("click",onClick);
    return b;
  }
  function setIcon(b,name,label){
    b.textContent="";
    b.appendChild(icon(name));
    b.setAttribute("aria-label",label);
    b.title=label;
  }
  function secretInput(label,value,onInput){
    var input=textInput(label,value,function(v){sync();onInput(v);},{secret:true}), copied=null;
    var eye=iconButton("show-"+label,function(){shown[label]=!shown[label];sync();});
    var copy=iconButton("copy-"+label,function(){
      Promise.resolve().then(function(){return navigator.clipboard.writeText(input.value);}).then(function(){
        clearTimeout(copied);
        setIcon(copy,"check","Copied");
        copied=setTimeout(function(){setIcon(copy,"copy","Copy "+label);},1500);
      }).catch(function(e){toast("Could not copy: "+message(e));});
    });
    function sync(){
      input.type=shown[label]?"text":"password";
      setIcon(eye,shown[label]?"eyeOff":"eye",(shown[label]?"Hide ":"Show ")+label);
      eye.hidden=copy.hidden=!input.value;
    }
    setIcon(copy,"copy","Copy "+label);
    sync();
    return add(el("div","ccas-secret"),input,eye,copy);
  }
  function field(caption,control,input){
    var label=el("label","ccas-muted",caption);
    input.id=label.htmlFor="ccas-input-"+(++nextId);
    return add(el("div","ccas-field"),label,control);
  }
  function credentialFields(meta,read,write,cls){
    var box=el("div","ccas-fields"+(cls?" "+cls:""));
    if(meta.key){
      var secret=secretInput(meta.name+" API key",read("apiKey"),function(v){write("apiKey",v);});
      add(box,field("API key",secret,secret.children[0]));
    }
    if(meta.url){
      var url=textInput(meta.name+" base URL",read("baseUrl"),function(v){write("baseUrl",v);},{placeholder:"https://"});
      add(box,field("Base URL"+(meta.url==="optional"?" (optional)":""),url,url));
    }
    return box;
  }
  function icon(name){
    var s=document.createElementNS(SVGNS,"svg");
    var attrs={width:"14",height:"14",viewBox:"0 0 16 16",fill:"none",stroke:"currentColor","stroke-width":"1.3","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"};
    for(var k in attrs) s.setAttribute(k,attrs[k]);
    s.setAttribute("data-ccas-icon",name);
    var p=document.createElementNS(SVGNS,"path");
    p.setAttribute("d",ICONS[name]);
    s.appendChild(p);
    return s;
  }

  // ── Dropdown: focus stays on the trigger, the list opens in the top layer ──
  function dropdown(o){
    var id="ccas-list-"+(++nextId);
    var options=o.options.slice();
    var selected=-1, active=-1, list=null, typed="", typedAt=0;
    for(var i=0;i<options.length;i++) if(options[i].value===o.value) selected=i;
    if(selected<0&&o.value!==undefined&&o.value!==""){options.push({value:o.value,label:String(o.value)});selected=options.length-1;}
    var wrap=el("div","ccas-dd"+(o.cls?" "+o.cls:""));
    var trigger=el("button","ccas-trigger");
    trigger.type="button";
    trigger.disabled=!!o.disabled;
    trigger.setAttribute("role","combobox");
    trigger.setAttribute("aria-haspopup","listbox");
    trigger.setAttribute("aria-expanded","false");
    trigger.setAttribute("aria-label",o.label);
    trigger.setAttribute("data-ccas-focus","dropdown-"+o.label);
    add(trigger,el("span","",selected<0?"Not set":options[selected].label),icon("chevron"));
    wrap.appendChild(trigger);

    function setActive(index){
      if(!list||!options.length) return;
      if(list.children[active]) list.children[active].className="ccas-option";
      active=Math.max(0,Math.min(options.length-1,index));
      var item=list.children[active];
      item.className="ccas-option ccas-active";
      item.scrollIntoView({block:"nearest"});
      trigger.setAttribute("aria-activedescendant",item.id);
    }
    function close(){
      if(!list) return;
      if(list.parentNode) list.parentNode.removeChild(list);
      list=null;openDropdown=null;
      trigger.setAttribute("aria-expanded","false");
      trigger.removeAttribute("aria-controls");
      trigger.removeAttribute("aria-activedescendant");
      schedule();
    }
    function choose(index){
      close();
      if(index!==selected&&options[index]) o.onChange(options[index].value);
    }
    function show(){
      if(list||trigger.disabled) return;
      if(openDropdown) openDropdown.close();
      list=el("div","ccas-pop");
      list.id=id;
      list.setAttribute("role","listbox");
      list.setAttribute("aria-label",o.label);
      list.setAttribute("popover","manual");
      list.addEventListener("mousedown",function(e){e.preventDefault();});
      options.forEach(function(opt,index){
        var item=el("div","ccas-option",opt.label);
        item.id=id+"-"+index;
        item.title=opt.label;
        item.setAttribute("role","option");
        item.setAttribute("aria-selected",index===selected?"true":"false");
        item.addEventListener("mousemove",function(){if(active!==index)setActive(index);});
        item.addEventListener("click",function(e){e.stopPropagation();choose(index);});
        list.appendChild(item);
      });
      wrap.appendChild(list);
      if(list.showPopover) list.showPopover();
      var top=trigger.getBoundingClientRect().top;
      openDropdown={wrap:wrap,close:close,moved:function(){return trigger.getBoundingClientRect().top!==top;}};
      trigger.setAttribute("aria-expanded","true");
      trigger.setAttribute("aria-controls",id);
      place();
      setActive(selected<0?0:selected);
    }
    function place(){
      var r=trigger.getBoundingClientRect();
      var below=window.innerHeight-r.bottom-12, above=r.top-12;
      list.style.minWidth=r.width+"px";
      list.style.maxWidth=Math.min(480,window.innerWidth-16)+"px";
      list.style.maxHeight="280px";
      var size=list.getBoundingClientRect();
      var up=size.height>below&&above>below;
      list.style.maxHeight=Math.max(80,Math.min(280,up?above:below))+"px";
      list.style.left=Math.max(8,Math.min(r.left,window.innerWidth-size.width-8))+"px";
      if(up) list.style.bottom=(window.innerHeight-r.top+4)+"px";
      else list.style.top=(r.bottom+4)+"px";
    }
    trigger.addEventListener("click",function(){if(list)close();else show();});
    trigger.addEventListener("blur",close);
    trigger.addEventListener("keydown",function(e){
      var k=e.key;
      if(!list){
        if(k==="ArrowDown"||k==="ArrowUp"||k==="Enter"||k===" "){e.preventDefault();e.stopPropagation();show();}
        return;
      }
      if(k==="Tab"){close();return;}
      e.stopPropagation();
      if(k==="ArrowDown") setActive(active+1);
      else if(k==="ArrowUp") setActive(active-1);
      else if(k==="Home") setActive(0);
      else if(k==="End") setActive(options.length-1);
      else if(k==="Enter"||k===" ") choose(active);
      else if(k==="Escape") close();
      else if(k.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
        var now=Date.now();
        typed=(now-typedAt>700?"":typed)+k.toLowerCase();typedAt=now;
        for(var i=0;i<options.length;i++) if(options[i].label.toLowerCase().indexOf(typed)===0){setActive(i);break;}
      }else return;
      e.preventDefault();
    });
    return wrap;
  }

  // ── State ──
  function normalizeWeb(raw){
    var w=clone(raw);
    if(!w.search) w.search={};
    if(!Array.isArray(w.search.providers)) w.search.providers=[];
    SEARCH_PROVIDERS.forEach(function(sp){
      if(!byType(w.search.providers,sp.type)) w.search.providers.push({id:"default-"+sp.type,type:sp.type,enabled:false});
    });
    if(!w.fetch) w.fetch={};
    if(!w.fetch.provider) w.fetch.provider="builtin";
    return w;
  }
  function isDirty(part){return !!web.draft&&!same(web.draft[part],web.base[part]);}
  // Server changes flow into the half the user has not touched; edits stay.
  function applyWeb(raw){
    var next=normalizeWeb(raw), draft=clone(next);
    if(isDirty("search")) draft.search=web.draft.search;
    if(isDirty("fetch")) draft.fetch=web.draft.fetch;
    web.base=next;web.draft=draft;
    bump("search");bump("fetch");
  }
  function applyUtility(previous){
    var u=state.utilityModel||{};
    if(!util.dirty&&!util.running){
      var edit=u.source==="configured"&&u.modelId?u.modelId:"";
      var activeChanged=previous&&previous.modelId!==u.modelId;
      if(edit!==util.edit||(!edit&&activeChanged)) util.tests={};
      util.edit=edit;
    }
    bump("utility");
  }
  function setState(next){
    var prev=state;
    state=next;
    if(!prev){bump("search");bump("fetch");}
    if(next.webTools&&(!prev||!same(prev.webTools,next.webTools))) applyWeb(next.webTools);
    if(!prev||!same(prev.utilityModel,next.utilityModel)||!same(prev.utilityTestCases,next.utilityTestCases)) applyUtility(prev&&prev.utilityModel);
  }
  function fetchState(){
    if(stateLoading) return;
    stateLoading=true;
    var seq=saveSeq, again=false;
    api("/ccursor/state").then(function(j){
      if(!j||(!j.webTools&&!j.utilityModel)) throw new Error("Unexpected response from the local server.");
      if(seq!==saveSeq){again=true;return;}
      stateError="";retryDelay=1500;
      setState(j);
    }).catch(function(e){
      stateError=message(e);
      if(!state){bump("search");bump("fetch");bump("utility");}
      scheduleRetry();
    }).then(function(){
      stateLoading=false;
      if(again) fetchState();
    });
  }
  function scheduleRetry(){
    if(retryTimer) return;
    retryTimer=setTimeout(function(){retryTimer=null;if(findRoot())fetchState();},retryDelay);
    retryDelay=Math.min(15000,Math.ceil(retryDelay*1.5));
  }
  function loadingLine(available,name){
    if(state&&available) return null;
    var failed=!state&&stateError;
    return add(el("div","ccas-row"),el("div",failed?"ccas-error":"ccas-muted",
      state?name+" is not available from the local server.":failed?"Local server unavailable: "+stateError+". Retrying.":"Loading…"));
  }

  // ── Web tools ──
  function searchEntry(type){return byType(web.draft.search.providers,type);}
  function fetchEntry(type){return web.draft.fetch[type]||(web.draft.fetch[type]={apiKey:""});}
  function searchProblem(){
    for(var i=0;i<SEARCH_PROVIDERS.length;i++){
      var sp=SEARCH_PROVIDERS[i], entry=searchEntry(sp.type);
      if(!entry.enabled) continue;
      if(sp.key&&!norm(entry.apiKey)) return sp.name+" needs an API key. Add one or turn it off.";
      if(sp.url==="required"&&!norm(entry.baseUrl)) return sp.name+" needs a base URL. Add one or turn it off.";
    }
    return "";
  }
  function trimmed(config){
    config.search.providers.concat([config.fetch.jina,config.fetch.firecrawl]).forEach(function(entry){
      if(!entry) return;
      if(typeof entry.apiKey==="string") entry.apiKey=entry.apiKey.trim();
      if(typeof entry.baseUrl==="string") entry.baseUrl=entry.baseUrl.trim();
    });
    return config;
  }
  function updateDirty(){
    ["search","fetch"].forEach(function(part){
      var n=panels[part]&&panels[part].node.querySelector("[data-ccas-dirty]");
      if(n) n.textContent=isDirty(part)?"Unsaved changes":"";
    });
  }
  function saveWeb(origin){
    if(web.saving||!web.draft) return;
    var searchDirty=isDirty("search"), fetchDirty=isDirty("fetch");
    var problem=searchDirty?searchProblem():"";
    web.errors={};
    if(problem){web.errors[origin]=problem;bump("search");bump("fetch");return;}
    web.saving=origin;bump("search");bump("fetch");
    var snapshot=JSON.stringify(web.draft), config;
    // Quota & Usage edits the same config, so start from what is stored now.
    api("/ccursor/state").then(function(j){
      if(!j||!j.webTools) throw new Error("Web tools are not available from the local server.");
      var mine=JSON.parse(snapshot);
      config=normalizeWeb(j.webTools);
      if(searchDirty) config.search=mine.search;
      if(fetchDirty) config.fetch=mine.fetch;
      var type=config.fetch.provider;
      if(byType(FETCH_PROVIDERS,type)&&byType(FETCH_PROVIDERS,type).key&&!config.fetch[type]) config.fetch[type]={apiKey:""};
      return api("/ccursor/web-tools","POST",{config:trimmed(config)});
    }).then(function(res){
      if(!res||res.ok===false) throw new Error(res&&res.error?res.error:"The local server did not confirm the save.");
      saveSeq++;
      state.webTools=res.webTools||config;
      var edited=JSON.stringify(web.draft)!==snapshot;
      web.base=normalizeWeb(state.webTools);
      if(!edited) web.draft=clone(web.base);
      toast("Web tools saved.");
    }).catch(function(e){
      web.errors[origin]="Could not save: "+message(e);
    }).then(function(){
      web.saving="";bump("search");bump("fetch");
    });
  }
  function runSearchTest(){
    var query=web.query.trim();
    if(web.testing||!query||!web.draft) return;
    web.testing=true;web.testError="";web.result=null;bump("search");
    api("/ccursor/web-tools/test","POST",{query:query,search:trimmed(clone(web.draft)).search}).then(function(res){
      if(!res||!res.result) throw new Error(res&&res.error?res.error:"The local server returned no result.");
      web.result=res.result;
    }).catch(function(e){
      web.testError="Search test failed: "+message(e);
    }).then(function(){
      web.testing=false;bump("search");
    });
  }
  function toolHeader(kind,name,title,value){
    var dirty=el("span","ccas-muted ccas-fixed",isDirty(kind)?"Unsaved changes":"");
    dirty.setAttribute("data-ccas-dirty","");
    dirty.setAttribute("role","status");
    return add(el("div","ccas-row"),rowText(title,value),dirty,toggle(kind,name));
  }
  function saveRow(kind){
    return add(el("div","ccas-row"),
      web.errors[kind]?errorLine(web.errors[kind]):el("div"),
      button(web.saving===kind?"Saving…":"Save",kind+"-save",function(){saveWeb(kind);},{primary:true,busy:!!web.saving}));
  }
  function testResults(){
    var box=el("div","ccas-text");
    var list=Array.isArray(web.result.diagnostics)?web.result.diagnostics:[];
    list.forEach(function(d){
      var meta=byType(SEARCH_PROVIDERS,d.provider), parts=[];
      if(d.ok&&d.count!==undefined) parts.push(d.count+(d.count===1?" result":" results"));
      if(d.elapsedMs!==undefined) parts.push(d.elapsedMs+" ms");
      if(d.ok&&d.topDomain) parts.push(d.topDomain);
      add(box,add(el("div","ccas-inline"),
        el("span","",meta?meta.name:d.provider||"Unknown provider"),
        el("span",d.ok?"ccas-ok":"ccas-error",d.ok?"OK":"Failed"),
        parts.length?el("span","ccas-muted",parts.join(" · ")):null));
      if(!d.ok&&d.error) add(box,el("div","ccas-error",d.error));
    });
    if(web.result.total!==undefined) add(box,el("div","ccas-muted","Merged results: "+web.result.total));
    return box;
  }
  function buildSearch(){
    var panel=el("div","ccas ccas-tool ccas-rows");
    var wait=loadingLine(web.draft,"Search configuration");
    if(wait) return add(panel,wait);
    var names=SEARCH_PROVIDERS.filter(function(sp){return byType(web.base.search.providers,sp.type).enabled;}).map(function(sp){return sp.name;});
    add(panel,toolHeader("search","web search","Search providers",names.length?names.join(", "):"None enabled"));
    if(!open.search){
      if(web.errors.search) add(panel,add(el("div","ccas-row"),errorLine(web.errors.search)));
      return panel;
    }
    var list=el("div","ccas-rows");
    list.setAttribute("role","group");
    list.setAttribute("aria-label","Search providers");
    SEARCH_PROVIDERS.forEach(function(sp){
      var entry=searchEntry(sp.type);
      var item=add(el("div"),switchRow(sp.name,sp.hint,entry.enabled===true,function(on){searchEntry(sp.type).enabled=on;bump("search");}));
      if(entry.enabled&&(sp.key||sp.url)) add(item,credentialFields(sp,function(k){return entry[k];},function(k,v){searchEntry(sp.type)[k]=v;updateDirty();}));
      list.appendChild(item);
    });
    var max=dropdown({
      label:"Max results",
      cls:"ccas-dd-short",
      value:web.draft.search.maxResults,
      options:[5,10,15,20,25].map(function(n){return {value:n,label:String(n)};}),
      onChange:function(v){web.draft.search.maxResults=v;bump("search");}
    });
    var run=button(web.testing?"Testing…":"Test","search-test",runSearchTest,{busy:web.testing,disabled:!web.query.trim()});
    var query=textInput("Test query",web.query,function(v){web.query=v;run.disabled=!v.trim();},{placeholder:"Test query"});
    query.addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.isComposing){e.preventDefault();runSearchTest();}});
    return add(panel,list,
      switchRow("Parallel search","Query every enabled provider at once",web.draft.search.parallel===true,function(on){web.draft.search.parallel=on;updateDirty();}),
      add(el("div","ccas-row"),rowText("Max results"),max),
      add(el("div","ccas-block"),
        rowText("Test search","Uses the settings above, including unsaved changes"),
        add(el("div","ccas-query"),query,run),
        web.testError?errorLine(web.testError):null,
        web.result?testResults():null),
      saveRow("search"));
  }
  function buildFetch(){
    var panel=el("div","ccas ccas-tool ccas-rows");
    var wait=loadingLine(web.draft,"Fetch configuration");
    if(wait) return add(panel,wait);
    var saved=byType(FETCH_PROVIDERS,web.base.fetch.provider);
    add(panel,toolHeader("fetch","web fetch","Fetch provider",saved?saved.name:web.base.fetch.provider));
    if(!open.fetch){
      if(web.errors.fetch) add(panel,add(el("div","ccas-row"),errorLine(web.errors.fetch)));
      return panel;
    }
    var list=el("div","ccas-rows");
    list.setAttribute("role","radiogroup");
    list.setAttribute("aria-label","Fetch provider");
    FETCH_PROVIDERS.forEach(function(fp){
      var on=web.draft.fetch.provider===fp.type;
      var item=add(el("div"),radioRow(fp.name,fp.hint,on,function(){web.draft.fetch.provider=fp.type;bump("fetch");}));
      if(on&&fp.key) add(item,credentialFields(fp,function(k){return (web.draft.fetch[fp.type]||{})[k];},function(k,v){fetchEntry(fp.type)[k]=v;updateDirty();},"ccas-indent"));
      list.appendChild(item);
    });
    return add(panel,list,saveRow("fetch"));
  }

  // ── Utility model ──
  function modelLabel(m){return (m.displayName||m.modelId)+(m.providerName?" ("+m.providerName+")":"");}
  function cases(){return state&&Array.isArray(state.utilityTestCases)?state.utilityTestCases:[];}
  function caseStatus(id){return util.tests[id]?util.tests[id].status:"idle";}
  function passedCount(){return cases().filter(function(c){return caseStatus(c.id)==="passed";}).length;}
  function runTests(ids){
    if(util.running||util.saving||!ids.length) return;
    var modelId=util.edit, index=0;
    util.running=true;
    ids.forEach(function(id){util.tests[id]={status:"queued"};});
    bump("utility");
    function next(){
      if(index>=ids.length){util.running=false;bump("utility");return;}
      var id=ids[index++], body={caseId:id};
      if(modelId) body.modelId=modelId;
      util.tests[id]={status:"running"};
      bump("utility");
      api("/ccursor/utility-model/test","POST",body).then(function(res){
        util.tests[id]={status:res&&res.ok?"passed":"failed",result:res||{}};
      }).catch(function(e){
        util.tests[id]={status:"failed",result:{error:message(e)}};
      }).then(next);
    }
    next();
  }
  function saveUtility(modelId){
    if(util.saving||util.running) return;
    util.saving=true;util.error="";bump("utility");
    api("/ccursor/utility-model","POST",{modelId:modelId}).then(function(res){
      if(!res||res.ok===false) throw new Error(res&&res.error?res.error:"The local server did not confirm the save.");
      saveSeq++;
      var previous=state.utilityModel;
      state.utilityModel=Object.assign({},previous,res.utilityModel||res);
      util.dirty=false;
      applyUtility(previous);
      toast(modelId?"Utility model saved.":"Utility model set to automatic.");
      fetchState();
    }).catch(function(e){
      util.error="Could not save: "+message(e);
    }).then(function(){
      util.saving=false;bump("utility");
    });
  }
  function caseRow(meta){
    var status=caseStatus(meta.id), res=util.tests[meta.id]&&util.tests[meta.id].result;
    var tone=status==="passed"?"ccas-ok":status==="failed"?"ccas-error":"ccas-muted";
    var text=add(el("div","ccas-text"),
      add(el("div","ccas-inline"),el("span","ccas-title",meta.title),el("span",tone,STATUS[status])),
      el("div","ccas-muted",meta.description));
    if(res){
      var detail=[];
      if(res.durationMs!==undefined) detail.push(res.durationMs+" ms");
      if(res.modelId) detail.push(res.modelId);
      if(res.provider) detail.push(res.provider);
      if(status==="failed") add(text,el("div","ccas-error",res.error||"The local server gave no reason."));
      if(res.output) add(text,el("div","ccas-output",String(res.output).trim()));
      if(detail.length) add(text,el("div","ccas-muted",detail.join(" · ")));
    }
    var run=button("Test","case-"+meta.id,function(){runTests([meta.id]);},{busy:util.running||util.saving});
    run.setAttribute("aria-label","Test "+meta.title);
    return add(el("div","ccas-row ccas-top"),text,run);
  }
  function buildUtility(){
    var section=el("section","ccas");
    var title=el("div","ccas-heading","Utility Model");
    title.setAttribute("role","heading");
    title.setAttribute("aria-level","2");
    var card=el("div","ccas-card ccas-rows");
    add(section,title,card);
    var u=state&&state.utilityModel;
    var wait=loadingLine(u,"Utility model");
    if(wait){card.appendChild(wait);return section;}
    var active=el("div","ccas-inline");
    if(u.modelId) add(active,el("span","",modelLabel(u)),el("span","ccas-muted",u.source==="configured"?"Configured":"Automatic"));
    else add(active,el("span","ccas-muted","No model available"));
    add(card,add(el("div","ccas-row"),
      add(rowText("Active model","Writes commit messages, branch names, tab titles, prompt hooks, and transcript overviews."),active),
      toggle("utility","utility model")));
    if(!open.utility){
      if(util.error) add(card,add(el("div","ccas-row"),errorLine(util.error)));
      return section;
    }
    var all=cases(), passed=passedCount(), ready=all.length>0&&passed===all.length&&!util.running;
    var candidates=Array.isArray(u.candidates)?u.candidates:[];
    var model=dropdown({
      label:"Utility model",
      cls:"ccas-dd-model",
      value:util.edit,
      disabled:util.running||util.saving,
      options:[{value:"",label:"Automatic"}].concat(candidates.map(function(c){return {value:c.modelId,label:modelLabel(c)+(c.enabled===false?" (disabled)":"")};})),
      onChange:function(v){util.edit=v;util.dirty=true;util.tests={};util.error="";bump("utility");}
    });
    var testsText=rowText("Scenario tests",all.length?passed+"/"+all.length+" passed":"The local server returned no scenario tests, so a model cannot be verified or saved.");
    testsText.children[1].setAttribute("role","status");
    var runAll=button(util.running?"Testing…":"Run all","run-all",function(){runTests(all.map(function(c){return c.id;}));},{busy:util.running||util.saving,disabled:!all.length});
    add(card,
      add(el("div","ccas-row"),rowText("Model","Changing the model clears its test results."),model),
      add(el("div","ccas-row"),testsText,runAll));
    all.forEach(function(c){add(card,caseRow(c));});
    add(card,add(el("div","ccas-row"),
      util.error?errorLine(util.error):el("div","ccas-muted",ready||!all.length?"":"Every scenario must pass before you can save."),
      u.source==="configured"?button("Use automatic","utility-auto",function(){saveUtility("");},{busy:util.saving||util.running}):null,
      button(util.saving?"Saving…":"Save","utility-save",function(){saveUtility(util.edit);},{primary:true,disabled:!ready,busy:util.saving})));
    return section;
  }

  // ── Host page ──
  function findRoot(){
    var roots=document.querySelectorAll(ROOT_SELECTOR);
    for(var i=0;i<roots.length;i++){
      var h1=roots[i].querySelector("h1");
      if(h1&&norm(h1.textContent)===PAGE_TITLE) return roots[i];
    }
    return null;
  }
  function findLabels(root){
    var found={}, all=root.querySelectorAll("*");
    for(var i=0;i<all.length;i++){
      var own="";
      for(var j=0;j<all[i].childNodes.length;j++) if(all[i].childNodes[j].nodeType===3) own+=all[i].childNodes[j].nodeValue;
      own=norm(own);
      if((own===SEARCH_ROW||own===FETCH_ROW||own===CONTEXT_SECTION||own===IMPORTS_SECTION)&&!found[own]&&!all[i].closest("[data-ccas-panel]")) found[own]=all[i];
    }
    return found;
  }
  // The ancestor of node that is a direct child of the closest ancestor shared with other.
  function branch(node,other){
    while(node.parentElement&&!node.parentElement.contains(other)) node=node.parentElement;
    return node;
  }
  function findRow(root,label,other){
    if(!label) return null;
    var row=null;
    ['[role="switch"],[role="checkbox"],[role="combobox"],input',"button"].some(function(control){
      for(var n=label.parentElement;n&&n!==root;n=n.parentElement){
        if(other&&n.contains(other)) break;
        if(n.querySelector(control)&&!n.querySelector("[data-ccas-panel]")){row=n;break;}
      }
      return row;
    });
    if(!row) row=other?branch(label,other):label.parentElement;
    while(row.parentElement!==root){
      var cs=getComputedStyle(row.parentElement);
      if(cs.display.indexOf("flex")===-1||cs.flexDirection.indexOf("row")!==0) break;
      row=row.parentElement;
    }
    return row;
  }
  function solid(color){return !!color&&color!=="transparent"&&!/^rgba\\(.*,\\s*0\\)$|\\/\\s*0\\)$/.test(color);}
  // Reads the look of the native rows, card, heading and switches as CSS variables.
  // Anything that cannot be read falls back to the defaults in CSS.
  function measure(root,labels,row){
    var vars={}, label=labels[SEARCH_ROW]||labels[FETCH_ROW], heading=labels[CONTEXT_SECTION];
    function put(name,value){if(value) vars["--ccas-"+name]=value;}
    function putPx(name,value,min,max){if(value>=min&&value<=max) put(name,value+"px");}
    function putText(name,color,node){
      var cs=getComputedStyle(node);
      put(name+"-size",cs.fontSize);put(name+"-weight",cs.fontWeight);put(name+"-line",cs.lineHeight);put(color,cs.color);
    }
    if(label&&row){
      putText("title","text",label);
      var desc=label.nextElementSibling||label.parentElement.nextElementSibling;
      if(desc&&row.contains(desc)&&norm(desc.textContent)&&!desc.matches("button,a")&&!desc.querySelector('button,input,[role="switch"]')){
        while(desc.children.length===1) desc=desc.children[0];
        putText("desc","muted",desc);
      }
      var rs=getComputedStyle(row), card=null;
      putPx("row-y",parseFloat(rs.paddingTop),6,20);
      if(parseFloat(rs.borderTopWidth)>0) put("line",rs.borderTopColor);
      else if(parseFloat(rs.borderBottomWidth)>0) put("line",rs.borderBottomColor);
      for(var n=row.parentElement;n&&n!==root&&!card&&!(heading&&n.contains(heading));n=n.parentElement){
        var cs=getComputedStyle(n), edge=parseFloat(cs.borderTopWidth)>0;
        if(!(parseFloat(cs.borderTopLeftRadius)>0)||!(edge||solid(cs.backgroundColor)||(cs.boxShadow&&cs.boxShadow!=="none"))) continue;
        card=n.getBoundingClientRect();
        put("card-bg",cs.backgroundColor);
        put("card-border",edge?cs.borderTopWidth+" "+cs.borderTopStyle+" "+cs.borderTopColor:"0");
        put("card-radius",cs.borderTopLeftRadius);
        put("card-shadow",cs.boxShadow);
        putPx("row-x",label.getBoundingClientRect().left-card.left,8,24);
      }
      if(heading&&card){
        var hr=heading.getBoundingClientRect(), hs=getComputedStyle(heading);
        putPx("heading-x",hr.left+parseFloat(hs.paddingLeft)-card.left,0,24);
        putPx("heading-gap",card.top-hr.bottom+parseFloat(hs.paddingBottom),4,24);
      }
    }
    if(heading) putText("heading","heading-color",heading);
    var switches=Array.from(root.querySelectorAll('[role="switch"]')).filter(function(s){return !s.closest("[data-ccas-panel]");});
    switches.forEach(function(s){
      var on=s.getAttribute("aria-checked")==="true"||s.getAttribute("data-state")==="checked";
      [s].concat(Array.from(s.querySelectorAll("*"))).some(function(track){
        var r=track.getBoundingClientRect(), bg=getComputedStyle(track).backgroundColor;
        if(!solid(bg)||r.width<20||r.width>48||r.height<12||r.height>28||r.width<r.height*1.3) return false;
        put(on?"switch-on":"switch-off",bg);
        put("switch-w",r.width+"px");put("switch-h",r.height+"px");
        return true;
      });
    });
    if(label&&row&&heading&&switches.length) look=vars;
    return vars;
  }
  function restoreFocus(from,to){
    var a=document.activeElement;
    if(!a||!from.contains(a)) return;
    var key=a.getAttribute("data-ccas-focus"), all=to.querySelectorAll("[data-ccas-focus]");
    for(var i=0;i<all.length;i++) if(all[i].getAttribute("data-ccas-focus")===key){
      all[i].focus({preventScroll:true});
      if(typeof a.selectionStart==="number"&&all[i].setSelectionRange) all[i].setSelectionRange(a.selectionStart,a.selectionEnd);
      return;
    }
  }
  function drop(kind){
    var p=panels[kind];
    if(p&&p.node.parentNode) p.node.parentNode.removeChild(p.node);
  }
  function mountPanel(kind,build,parent,before,style){
    var p=panels[kind];
    if(!p||(p.rev!==rev[kind]&&!pointerDown&&!composing&&!openDropdown)){
      var fresh=build();
      fresh.setAttribute("data-ccas-panel",kind);
      if(p&&p.node.parentNode){
        p.node.parentNode.insertBefore(fresh,p.node);
        restoreFocus(p.node,fresh);
        drop(kind);
      }
      p=panels[kind]={node:fresh,rev:rev[kind]};
    }
    if(!same(p.style,style)){
      for(var k in style) p.node.style.setProperty(k,style[k]);
      p.style=style;
    }
    if(p.node.parentNode!==parent||p.node.nextElementSibling!==before) parent.insertBefore(p.node,before);
  }
  function mountTool(kind,build,row,vars){
    if(!row){drop(kind);return;}
    var before=row.nextElementSibling;
    if(panels[kind]&&before===panels[kind].node) before=before.nextElementSibling;
    var cs=getComputedStyle(row);
    mountPanel(kind,build,row.parentElement,before,Object.assign({
      "padding-left":cs.paddingLeft,"padding-right":cs.paddingRight,
      "border-top":parseFloat(cs.borderTopWidth)>0?"1px solid var(--ccas-line)":"",
      "border-bottom":parseFloat(cs.borderBottomWidth)>0?"1px solid var(--ccas-line)":""
    },vars));
  }
  function mountUtility(root,labels,vars){
    var context=labels[CONTEXT_SECTION], imports=labels[IMPORTS_SECTION], anchor=context||labels[SEARCH_ROW]||labels[FETCH_ROW];
    var parent=null, before=null, section=null, i, c;
    if(imports){
      before=anchor?branch(imports,anchor):imports.parentElement;
      parent=before.parentElement;
    }else{
      for(i=0;i<root.children.length;i++){
        c=root.children[i];
        if(c.tagName==="DIV"&&(anchor?c.contains(anchor):!c.querySelector("h1"))){parent=c;break;}
      }
      if(!parent) parent=root;
    }
    if(anchor) for(i=0;i<parent.children.length;i++) if(parent.children[i].contains(anchor)) section=parent.children[i];
    var cs=section?getComputedStyle(section):null;
    mountPanel("utility",buildUtility,parent,before,Object.assign(cs?{"margin-top":cs.marginTop,"margin-bottom":cs.marginBottom,"padding-left":cs.paddingLeft,"padding-right":cs.paddingRight}:{},vars));
  }
  function render(){
    if(!document.body) return;
    if(openDropdown&&!openDropdown.wrap.isConnected) openDropdown.close();
    var root=findRoot();
    if(!root){
      if(pageOpen){pageOpen=false;look=null;shown={};rev.search++;rev.fetch++;}
      drop("search");drop("fetch");drop("utility");
      return;
    }
    if(!pageOpen){pageOpen=true;fetchState();}
    var labels=findLabels(root);
    var searchRow=findRow(root,labels[SEARCH_ROW],labels[FETCH_ROW]), fetchRow=findRow(root,labels[FETCH_ROW],labels[SEARCH_ROW]);
    var vars=look||measure(root,labels,searchRow||fetchRow);
    mountTool("search",buildSearch,searchRow,vars);
    mountTool("fetch",buildFetch,fetchRow,vars);
    mountUtility(root,labels,vars);
  }
  function schedule(){
    if(scheduled) return;
    scheduled=true;
    setTimeout(function(){scheduled=false;render();},35);
  }
  function bump(kind){rev[kind]++;schedule();}

  function start(){
    var sheet=new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets=Array.from(document.adoptedStyleSheets).concat([sheet]);
    document.addEventListener("pointerdown",function(e){
      pointerDown=true;
      if(openDropdown&&!openDropdown.wrap.contains(e.target)) openDropdown.close();
    },true);
    ["pointerup","pointercancel","dragend"].forEach(function(type){
      document.addEventListener(type,function(){pointerDown=false;schedule();},true);
    });
    document.addEventListener("compositionstart",function(){composing=true;},true);
    document.addEventListener("compositionend",function(){composing=false;schedule();},true);
    document.addEventListener("scroll",function(){if(openDropdown&&openDropdown.moved())openDropdown.close();},true);
    window.addEventListener("resize",function(){if(openDropdown)openDropdown.close();});
    window.addEventListener("blur",function(){pointerDown=false;composing=false;schedule();});
    window.addEventListener("focus",function(){if(findRoot())fetchState();});
    setInterval(function(){if(findRoot())fetchState();},60000);
    new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true,characterData:true});
    // A theme switch only changes attributes here; measure again once its colour transitions end.
    var theme=new MutationObserver(function(){setTimeout(function(){look=null;schedule();},300);});
    [document.documentElement,document.body].forEach(function(n){if(n)theme.observe(n,{attributes:true,attributeFilter:["class","style","data-theme"]});});
    render();
  }
  if(document.body) start();else document.addEventListener("DOMContentLoaded",start);
})();`;

export const AGENTS_SETTINGS_SCRIPT = SCRIPT_TEMPLATE;

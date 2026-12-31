/**
 * Settings → Source Control:
 *   - hide Cursor-cloud-only sections that do not work in BYOK mode
 *     (Pull Requests preferences, Origin settings, Agent Review)
 *   - replace the native Attribution card with one unified BYOK Attribution
 *     section: switches (backed by the native switches, which send the
 *     requestContext attribution flags) plus custom commit/PR text stored via
 *     /ccursor/attribution, with live previews and one Save action.
 * Native nodes are only marked hidden; React's tree is never modified.
 * The hidden state and the custom card are re-applied synchronously on React
 * mutations so nothing flashes back.
 */
const SCRIPT_TEMPLATE = `(function(){
  if(globalThis.__ccursorSourceControlSettings) return;
  globalThis.__ccursorSourceControlSettings=true;
  var PAGE_TITLE="Source Control";
  var BYOK_URL="http://127.0.0.1:39831";
  var ROW_LABELS=[
    "Review Provider",
    "PR Link Destination",
    "Manage Origin Settings",
    "Start Agent Review on Commit",
    "Include Submodules in Agent Review",
    "Include Untracked Files in Agent Review",
    "Default Approach"
  ];
  var SECTIONS=[
    {heading:"Pull Requests",member:"Review Provider",guards:["Attribution","Commit Attribution","Branches","Worktree Cleanup","Agent Review","Start Agent Review on Commit"]},
    {heading:"Agent Review",member:"Start Agent Review on Commit",guards:["Attribution","Commit Attribution","Branches","Worktree Cleanup","Review Provider","PR Link Destination"]},
    {heading:"Attribution",member:"Commit Attribution",guards:["Branches","Worktree Cleanup","Review Provider","PR Link Destination","Agent Review","Start Agent Review on Commit"]}
  ];
  var HIDDEN_ATTR="data-ccas-settings-hidden";
  var PANEL_ATTR="data-ccsb-attribution";
  var CSS="["+HIDDEN_ATTR+"]{display:none!important;}"+
    ".ccsb{margin:0;display:flex;flex-direction:column;gap:10px;font-family:inherit;}"+
    ".ccsb-head{margin:0;padding:0 0 0 2px;font-size:12px;line-height:16px;color:var(--cursor-text-secondary,var(--vscode-descriptionForeground,#a3a3a3));}"+
    ".ccsb-card{border:1px solid var(--cursor-stroke-secondary,color-mix(in srgb,currentColor 8%,transparent));border-radius:8px;background:var(--cursor-bg-quaternary,color-mix(in srgb,currentColor 4%,transparent));overflow:hidden;}"+
    ".ccsb-item{padding:12px 14px;display:flex;flex-direction:column;gap:10px;min-width:0;}"+
    ".ccsb-item+.ccsb-item{border-top:1px solid var(--cursor-stroke-tertiary,color-mix(in srgb,currentColor 6%,transparent));}"+
    ".ccsb-line{display:flex;align-items:center;justify-content:space-between;gap:16px;min-width:0;}"+
    ".ccsb-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;}"+
    ".ccsb-title{font-size:13px;line-height:18px;color:var(--cursor-text-primary,var(--vscode-foreground,#e8e8e8));}"+
    ".ccsb-desc{font-size:12px;line-height:16px;color:var(--cursor-text-secondary,var(--vscode-descriptionForeground,#a3a3a3));}"+
    ".ccsb-switch{position:relative;flex:none;width:30px;height:18px;margin:0;padding:0;border:0;border-radius:999px;background:var(--cursor-stroke-primary,rgba(128,128,128,0.4));cursor:pointer;transition:background-color 120ms;}"+
    ".ccsb-switch[aria-checked=true]{background:var(--cursor-bg-blue-primary,#2f6fe0);}"+
    ".ccsb-thumb{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.25);transition:transform 120ms;}"+
    ".ccsb-switch[aria-checked=true] .ccsb-thumb{transform:translateX(12px);}"+
    "@media (prefers-reduced-motion:reduce){.ccsb-switch,.ccsb-thumb{transition:none;}}"+
    ".ccsb-field{display:flex;flex-direction:column;gap:6px;min-width:0;}"+
    ".ccsb-field[hidden]{display:none!important;}"+
    ".ccsb-input{width:100%;min-width:0;height:28px;margin:0;padding:0 8px;border:1px solid var(--cursor-stroke-primary,color-mix(in srgb,currentColor 16%,transparent));border-radius:6px;background:var(--cursor-bg-tertiary,var(--vscode-input-background,rgba(255,255,255,0.04)));color:var(--cursor-text-primary,var(--vscode-foreground,#e8e8e8));font:inherit;font-size:12px;box-sizing:border-box;}"+
    ".ccsb-input::placeholder{color:var(--cursor-text-tertiary,var(--vscode-descriptionForeground,#8a8a8a));}"+
    ".ccsb-input:focus-visible,.ccsb-btn:focus-visible,.ccsb-switch:focus-visible{outline:2px solid var(--vscode-focusBorder,#3b7ff5);outline-offset:1px;}"+
    ".ccsb-preview{font-size:11px;line-height:15px;color:var(--cursor-text-tertiary,var(--vscode-descriptionForeground,#8a8a8a));overflow-wrap:anywhere;}"+
    ".ccsb-preview code{font-family:inherit;color:var(--cursor-text-secondary,var(--vscode-descriptionForeground,#a3a3a3));}"+
    ".ccsb-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 14px;border-top:1px solid var(--cursor-stroke-tertiary,color-mix(in srgb,currentColor 6%,transparent));}"+
    ".ccsb-status{flex:1 1 auto;min-width:0;font-size:12px;line-height:16px;color:var(--cursor-text-secondary,var(--vscode-descriptionForeground,#a3a3a3));overflow-wrap:anywhere;}"+
    ".ccsb-status.ccsb-err{color:var(--cursor-text-red-primary,var(--vscode-errorForeground,#f97066));}"+
    ".ccsb-btn{flex:none;height:28px;margin:0;padding:0 12px;border:1px solid transparent;border-radius:6px;background:var(--cursor-bg-blue-primary,#2f6fe0);color:#fff;font:inherit;font-size:12px;cursor:pointer;}"+
    "@media (hover:hover){.ccsb-btn:hover{filter:brightness(1.08);}}"+
    ".ccsb-btn:disabled{opacity:0.5;cursor:default;filter:none;}";
  var scheduled=false, observer=null, pageOpen=false, loaded=false, loading=false, lastLoadTry=0, retryTimer=null;
  var attribution=null, dirty=false, statusText="", statusError=false, saving=false;

  function norm(text){return String(text||"").replace(/\\s+/g," ").trim();}
  function ownText(node){
    var out="";
    for(var i=0;i<node.childNodes.length;i++) if(node.childNodes[i].nodeType===3) out+=node.childNodes[i].nodeValue;
    return norm(out);
  }
  function make(tag,cls,text){
    var n=document.createElement(tag);
    if(cls) n.className=cls;
    if(text!==undefined) n.textContent=text;
    return n;
  }
  function findRoot(){
    var roots=document.querySelectorAll('[data-component="glass-settings-tab"]');
    for(var i=0;i<roots.length;i++){
      var h1=roots[i].querySelector("h1");
      if(h1&&norm(h1.textContent)===PAGE_TITLE) return roots[i];
    }
    return null;
  }
  function findAllOwn(root,text){
    var out=[], all=root.querySelectorAll("*");
    for(var i=0;i<all.length;i++) if(ownText(all[i])===text) out.push(all[i]);
    return out;
  }
  function hasOwn(node,text){
    return findAllOwn(node,text).length>0;
  }
  var CONTROL_SELECTOR='[role="switch"],[role="checkbox"],[role="combobox"],button,input,a[role="button"]';
  function hasControl(node){
    if(node.matches&&node.matches(CONTROL_SELECTOR)) return true;
    return !!node.querySelector(CONTROL_SELECTOR);
  }
  function containsOtherLabel(node,self){
    for(var i=0;i<ROW_LABELS.length;i++){
      var other=ROW_LABELS[i];
      if(other===self) continue;
      if(hasOwn(node,other)) return true;
    }
    return false;
  }
  function findRow(root,label){
    if(!label) return null;
    var self=ownText(label);
    var node=label;
    for(var i=0;i<8&&node&&node!==root;i++,node=node.parentElement){
      if(node===root) break;
      if(containsOtherLabel(node,self)) break;
      if(hasControl(node)) return node;
    }
    node=label;
    for(var j=0;j<3&&node.parentElement&&node.parentElement!==root;j++,node=node.parentElement){
      if(node.parentElement&&node.parentElement.contains(root)) break;
    }
    return node&&node!==root?node:null;
  }
  function containsAny(node,labels){
    for(var i=0;i<labels.length;i++) if(hasOwn(node,labels[i])) return true;
    return false;
  }
  function findSections(root,section){
    var out=[];
    var headings=findAllOwn(root,section.heading);
    for(var h=0;h<headings.length;h++){
      var heading=headings[h], node=heading, found=null;
      for(var i=0;i<10&&node&&node!==root;i++,node=node.parentElement){
        if(!hasOwn(node,section.member)) continue;
        if(containsAny(node,section.guards)) break;
        var parent=node.parentElement;
        if(!parent||parent===root||containsAny(parent,section.guards)){found=node;break;}
      }
      if(found&&out.indexOf(found)===-1) out.push(found);
    }
    return out;
  }
  function hide(root){
    var nodes=[];
    function push(n){if(n&&nodes.indexOf(n)===-1) nodes.push(n);}
    for(var i=0;i<ROW_LABELS.length;i++){
      var labels=findAllOwn(root,ROW_LABELS[i]);
      for(var l=0;l<labels.length;l++) push(findRow(root,labels[l]));
    }
    for(var j=0;j<SECTIONS.length;j++){
      var sections=findSections(root,SECTIONS[j]);
      for(var k=0;k<sections.length;k++) push(sections[k]);
    }
    var old=document.querySelectorAll("["+HIDDEN_ATTR+"]");
    for(var m=0;m<old.length;m++) if(nodes.indexOf(old[m])===-1) old[m].removeAttribute(HIDDEN_ATTR);
    for(var n=0;n<nodes.length;n++) nodes[n].setAttribute(HIDDEN_ATTR,"");
  }
  function clear(){
    var old=document.querySelectorAll("["+HIDDEN_ATTR+"]");
    for(var i=0;i<old.length;i++) old[i].removeAttribute(HIDDEN_ATTR);
  }

  // Native Attribution switches stay the source of truth (they send the requestContext flags).
  function nativeSwitch(root,label){
    var labels=findAllOwn(root,label);
    for(var i=0;i<labels.length;i++){
      var node=labels[i];
      for(var j=0;j<8&&node&&node!==root;j++,node=node.parentElement){
        if(node===root) break;
        var sw=node.matches&&node.matches('[role="switch"]')?node:node.querySelector('[role="switch"]');
        if(sw) return sw;
      }
    }
    return null;
  }
  function switchOn(sw){
    return !!sw&&(sw.getAttribute("aria-checked")==="true"||sw.getAttribute("data-state")==="checked");
  }
  function switchDisabled(sw){
    return !!sw&&(sw.disabled===true||sw.getAttribute("aria-disabled")==="true");
  }
  function commitEffective(text){
    var v=String(text||"").trim();
    if(!v) return "Co-Authored-By: <model name> <noreply@provider>";
    return /^co-authored-by\\s*:/i.test(v)?v:"Co-Authored-By: "+v;
  }
  function prEffective(text){
    var v=String(text||"").trim();
    return v||"Made with <model name>";
  }
  function setAttr(node,name,value){
    if(node.getAttribute(name)!==String(value)) node.setAttribute(name,String(value));
  }
  function setText(node,text){
    if(node&&node.textContent!==text) node.textContent=text;
  }
  function setStatusText(text,isError){
    statusText=text;statusError=!!isError;
    syncPanel();
  }
  function syncPanel(){
    var panel=document.querySelector("["+PANEL_ATTR+"]");
    if(!panel) return;
    var root=findRoot();
    var ci=panel.querySelector('[data-ccsb-input="commit"]');
    var pi=panel.querySelector('[data-ccsb-input="pr"]');
    var cf=panel.querySelector('[data-ccsb-field="commit"]');
    var pf=panel.querySelector('[data-ccsb-field="pr"]');
    var csw=panel.querySelector('[data-ccsb-switch="commit"]');
    var psw=panel.querySelector('[data-ccsb-switch="pr"]');
    var cprev=panel.querySelector('[data-ccsb-preview="commit"]');
    var pprev=panel.querySelector('[data-ccsb-preview="pr"]');
    var cNative=root?nativeSwitch(root,"Commit Attribution"):null;
    var pNative=root?nativeSwitch(root,"PR Attribution"):null;
    var cOn=switchOn(cNative), pOn=switchOn(pNative);
    if(csw){setAttr(csw,"aria-checked",cOn?"true":"false");csw.disabled=switchDisabled(cNative);}
    if(psw){setAttr(psw,"aria-checked",pOn?"true":"false");psw.disabled=switchDisabled(pNative);}
    if(cf) cf.hidden=!cOn;
    if(pf) pf.hidden=!pOn;
    if(cprev) setText(cprev,"Appends: "+commitEffective(ci?ci.value:""));
    if(pprev) setText(pprev,"Adds: "+prEffective(pi?pi.value:""));
    var st=panel.querySelector(".ccsb-status");
    if(st){
      var message=statusText;
      if(!message&&dirty) message="Unsaved changes";
      if(!message&&loaded) message="Applies to commits and pull requests created by the agent.";
      setText(st,message);
      var newClass="ccsb-status"+(statusError?" ccsb-err":"");
      if(st.className!==newClass) st.className=newClass;
    }
    var btn=panel.querySelector(".ccsb-btn");
    if(btn){
      btn.disabled=!!saving||!dirty||!loaded;
      setText(btn,saving?"Saving…":"Save");
    }
  }
  function loadAttribution(){
    if(loading||loaded) return;
    var now=Date.now();
    if(now-lastLoadTry<1500) return;
    lastLoadTry=now;
    loading=true;
    fetch(BYOK_URL+"/ccursor/attribution",{cache:"no-store"}).then(function(res){
      if(!res.ok) throw new Error("HTTP "+res.status);
      return res.json();
    }).then(function(data){
      loading=false;
      loaded=true;
      attribution=data||{};
      var panel=document.querySelector("["+PANEL_ATTR+"]");
      if(panel&&!dirty){
        var ci=panel.querySelector('[data-ccsb-input="commit"]');
        var pi=panel.querySelector('[data-ccsb-input="pr"]');
        if(ci) ci.value=attribution.commitText||"";
        if(pi) pi.value=attribution.prText||"";
      }
      if(statusError) statusText="";
      statusError=false;
      syncPanel();
    }).catch(function(e){
      loading=false;
      setStatusText("Could not load attribution settings: "+(e&&e.message?e.message:"local server unavailable"),true);
      if(retryTimer) clearTimeout(retryTimer);
      retryTimer=setTimeout(function(){retryTimer=null;if(findRoot())loadAttribution();},2000);
    });
  }
  function saveAttribution(){
    if(saving||!dirty) return;
    var panel=document.querySelector("["+PANEL_ATTR+"]");
    if(!panel) return;
    var ci=panel.querySelector('[data-ccsb-input="commit"]');
    var pi=panel.querySelector('[data-ccsb-input="pr"]');
    saving=true;statusError=false;statusText="";syncPanel();
    fetch(BYOK_URL+"/ccursor/attribution",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({commitText:ci?ci.value:"",prText:pi?pi.value:""})
    }).then(function(res){
      return res.json().then(function(body){return {ok:res.ok,body:body};});
    }).then(function(out){
      if(!out.ok||out.body.error) throw new Error(out.body.error||"The local server did not confirm the save.");
      attribution=out.body;dirty=false;saving=false;statusError=false;statusText="Saved.";
      syncPanel();
    }).catch(function(e){
      saving=false;statusError=true;statusText="Could not save: "+(e&&e.message?e.message:"error");
      syncPanel();
    });
  }
  function toggleNative(root,label,ours){
    var sw=root?nativeSwitch(root,label):null;
    if(!sw||switchDisabled(sw)) return;
    // Optimistic visual flip; the next sync reads the native switch after React updates it.
    setAttr(ours,"aria-checked",switchOn(sw)?"false":"true");
    sw.click();
    setTimeout(function(){syncPanel();},60);
  }
  function buildPanel(root){
    var wrap=make("div","ccsb");
    wrap.setAttribute(PANEL_ATTR,"1");
    wrap.appendChild(make("div","ccsb-head","Attribution"));
    var card=make("div","ccsb-card");
    function item(key,label,title,desc,placeholder,ariaLabel){
      var box=make("div","ccsb-item");
      var line=make("div","ccsb-line");
      var text=make("div","ccsb-text");
      text.appendChild(make("div","ccsb-title",title));
      text.appendChild(make("div","ccsb-desc",desc));
      var sw=make("button","ccsb-switch");
      sw.setAttribute("type","button");
      sw.setAttribute("role","switch");
      sw.setAttribute("aria-label",title);
      sw.setAttribute("data-ccsb-switch",key);
      sw.setAttribute("aria-checked","false");
      sw.appendChild(make("span","ccsb-thumb"));
      sw.addEventListener("click",function(){toggleNative(findRoot(),label,sw);});
      line.appendChild(text);line.appendChild(sw);
      var field=make("div","ccsb-field");
      field.setAttribute("data-ccsb-field",key);
      var input=make("input","ccsb-input");
      input.setAttribute("type","text");
      input.setAttribute("data-ccsb-input",key);
      input.setAttribute("aria-label",ariaLabel);
      input.setAttribute("placeholder",placeholder);
      input.addEventListener("input",function(){
        dirty=true;statusError=false;statusText="";syncPanel();
      });
      var preview=make("div","ccsb-preview");
      preview.setAttribute("data-ccsb-preview",key);
      field.appendChild(input);field.appendChild(preview);
      box.appendChild(line);box.appendChild(field);
      return box;
    }
    card.appendChild(item("commit","Commit Attribution","Commit attribution","Add a co-author trailer with the model name and a provider no-reply email to commits created by the agent.","Co-Authored-By: <model name> <noreply@provider>","Custom commit attribution trailer"));
    card.appendChild(item("pr","PR Attribution","Pull request attribution","Add a line to pull request and merge request descriptions created by the agent.","Made with <model name>","Custom pull request attribution line"));
    var foot=make("div","ccsb-foot");
    var st=make("div","ccsb-status",statusText);
    if(statusError) st.className="ccsb-status ccsb-err";
    var btn=make("button","ccsb-btn",saving?"Saving…":"Save");
    btn.setAttribute("type","button");
    btn.disabled=true;
    btn.addEventListener("click",saveAttribution);
    foot.appendChild(st);foot.appendChild(btn);
    card.appendChild(foot);
    wrap.appendChild(card);
    return wrap;
  }
  function mountPanel(root){
    var panel=document.querySelector("["+PANEL_ATTR+"]");
    var sections=findSections(root,SECTIONS[2]);
    var anchor=sections.length?sections[sections.length-1]:null;
    if(!panel){
      panel=buildPanel(root);
      if(anchor&&anchor.parentElement){
        anchor.parentElement.insertBefore(panel,anchor.nextSibling);
      }else{
        var body=null;
        for(var i=0;i<root.children.length;i++) if(root.children[i].tagName==="DIV"){body=root.children[i];break;}
        (body||root).appendChild(panel);
      }
      if(attribution&&!dirty){
        var ci=panel.querySelector('[data-ccsb-input="commit"]');
        var pi=panel.querySelector('[data-ccsb-input="pr"]');
        if(ci) ci.value=attribution.commitText||"";
        if(pi) pi.value=attribution.prText||"";
      }
    }else if(anchor&&anchor.parentElement&&panel.previousElementSibling!==anchor){
      anchor.parentElement.insertBefore(panel,anchor.nextSibling);
    }
    syncPanel();
    loadAttribution();
  }
  function run(){
    var root=findRoot();
    if(!root){
      if(pageOpen){pageOpen=false;loaded=false;loading=false;lastLoadTry=0;dirty=false;statusText="";statusError=false;}
      clear();
      var stale=document.querySelectorAll("["+PANEL_ATTR+"]");
      for(var i=0;i<stale.length;i++) if(stale[i].parentElement) stale[i].parentElement.removeChild(stale[i]);
      return;
    }
    pageOpen=true;
    hide(root);
    mountPanel(root);
  }
  function schedule(){
    if(scheduled) return;
    scheduled=true;
    setTimeout(function(){scheduled=false;run();},35);
  }
  function start(){
    var sheet=new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets=Array.from(document.adoptedStyleSheets).concat([sheet]);
    run();
    observer=new MutationObserver(function(records){
      // Our own switch aria-checked updates must not retrigger run() in a loop.
      records=records||[];
      var onlyPanel=records.length>0;
      for(var i=0;i<records.length;i++){
        var rec=records[i], target=rec.target;
        if(target&&target.closest&&target.closest("["+PANEL_ATTR+"]")) continue;
        onlyPanel=false;break;
      }
      if(onlyPanel) return;
      run();schedule();
    });
    observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["aria-checked","data-state"]});
  }
  if(document.body) start();else document.addEventListener("DOMContentLoaded",start);
})();`;

export const SOURCE_CONTROL_SETTINGS_SCRIPT = SCRIPT_TEMPLATE;

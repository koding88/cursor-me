/**
 * Renderer status bar quota widget.
 *
 * Injected with the BYOK hook into Cursor's workbench bundle. It polls the local BYOK server
 * (`GET /ccursor/quota`) and renders one brand logo per connected cloud subscription followed
 * by a circular gauge for each remaining quota window:
 *
 *   [Claude logo] 7d ◯    [OpenAI logo] 5h ◯ | 7d ◯    [Ollama logo] 5h ◯ | 7d ◯
 *
 * Arc color follows remaining quota: green ≥ 50%, amber ≥ 20%, red below 20%.
 *
 * Cursor's renderer enforces Trusted Types (`require-trusted-types-for 'script'`), which blocks
 * `element.innerHTML = string` and only allows an allowlisted set of policy names. The widget
 * therefore builds every node through `createElement` / `createElementNS` instead of HTML strings.
 */
import { QUOTA_BRAND_PATHS } from './quota-brand-paths.js'

const INJECTED_SCRIPT = `(function(){
  if(globalThis.__ccursorQuotaStatus) return;
  globalThis.__ccursorQuotaStatus=true;
  var BYOK_URL="http://127.0.0.1:39831";
  var BRANDS=__BRANDS__;
  var SVGNS="http://www.w3.org/2000/svg";
  var PROVIDERS=[{key:"claude-agent",brand:"claude"},{key:"chatgpt",brand:"openai"},{key:"ollama-cloud",brand:"ollama"}];
  var root=null,tip=null,data=null,lastFetch=0,fetching=false,hideTimer=null,retryTimer=null,retryDelay=1200;
  function scheduleRetry(){if(retryTimer)return;var wait=retryDelay;retryDelay=Math.min(15000,Math.ceil(retryDelay*1.5));retryTimer=setTimeout(function(){retryTimer=null;render();fetchQuota();},wait);}
  function clearHide(){if(hideTimer){clearTimeout(hideTimer);hideTimer=null;}}
  function scheduleHide(){clearHide();hideTimer=setTimeout(function(){hideTimer=null;if(tip)tip.style.display="none";},180);}
  function providerName(k){return k==="claude-agent"?"Claude":k==="chatgpt"?"ChatGPT":k==="ollama-cloud"?"Ollama Cloud":k;}
  function shortName(k){return k==="ollama-cloud"?"Ollama":providerName(k);}
  function colorFor(p){return p>=50?"#3fb950":p>=20?"#d29922":"#f85149";}
  function fmtReset(iso){if(!iso)return"";var d=new Date(iso);if(isNaN(d.getTime()))return"";function p(n){return n<10?"0"+n:""+n;}return p(d.getDate())+"/"+p(d.getMonth()+1)+" "+p(d.getHours())+":"+p(d.getMinutes());}
  function fmtResetLong(iso){if(!iso)return"";var d=new Date(iso);if(isNaN(d.getTime()))return"";var days=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];var h=d.getHours();var ampm=h>=12?"PM":"AM";var hh=h%12;if(hh===0)hh=12;var mm=d.getMinutes();return "Resets "+days[d.getDay()]+" "+hh+":"+(mm<10?"0"+mm:mm)+" "+ampm;}
  function svg(tag,attrs){var e=document.createElementNS(SVGNS,tag);for(var k in attrs)e.setAttribute(k,attrs[k]);return e;}
  function span(css,text){var e=document.createElement("span");if(css)e.style.cssText=css;if(text!=null)e.textContent=text;return e;}
  function brandNode(name,size){var sz=size||14;var s=svg("svg",{width:sz,height:sz,viewBox:"0 0 24 24",fill:"currentColor","aria-hidden":"true"});s.style.cssText="display:block;flex:none";s.appendChild(svg("path",{d:BRANDS[name]||""}));return s;}
  function ringNode(pct){var r=5.2,c=2*Math.PI*r,frac=Math.max(0,Math.min(100,pct))/100,dash=(c*frac).toFixed(2),gap=(c-c*frac).toFixed(2);var s=svg("svg",{width:14,height:14,viewBox:"0 0 16 16"});s.style.cssText="display:block;flex:none";s.appendChild(svg("circle",{cx:8,cy:8,r:r,fill:"none",stroke:"currentColor","stroke-opacity":"0.22","stroke-width":"2"}));s.appendChild(svg("circle",{cx:8,cy:8,r:r,fill:"none",stroke:colorFor(pct),"stroke-width":"2","stroke-linecap":"round","stroke-dasharray":dash+" "+gap,transform:"rotate(-90 8 8)"}));return s;}
  function isLightTheme(){
    var b=document.body;
    if(b&&b.classList){
      if(b.classList.contains("vscode-light")||b.classList.contains("vscode-high-contrast-light"))return true;
      if(b.classList.contains("vscode-dark")||b.classList.contains("vscode-high-contrast"))return false;
    }
    try{
      var m=(getComputedStyle(b).backgroundColor||"").match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
      if(m)return ((+m[1])*299+(+m[2])*587+(+m[3])*114)/1000>150;
    }catch(e){}
    return false;
  }
  function themePalette(){
    var light=isLightTheme();
    var cs=null;
    try{cs=getComputedStyle(document.body);}catch(e){}
    function v(name){var x=cs?cs.getPropertyValue(name).trim():"";return x||"";}
    if(light){
      return {
        bg:v("--vscode-editorHoverWidget-background")||"#ffffff",
        fg:v("--vscode-editorHoverWidget-foreground")||"#1f1f1f",
        border:v("--vscode-editorHoverWidget-border")||"#e5e5e5",
        title:"#1f1f1f",label:"#1a1a1a",sub:"#6b6b6b",pct:"#5f5f5f",
        track:"#e6eefc",trackEmpty:"#f0f0f0",fill:"#3b7ff5",note:"#b45309",
        btnBg:"#f4f7ff",btnBorder:"#bfd1fb",btnText:"#2563eb",btnHoverBg:"#e8f0ff",btnHoverBorder:"#8fb1ff",
        shadow:"0 12px 32px rgba(0,0,0,0.45)"
      };
    }
    return {
      bg:v("--vscode-editorHoverWidget-background")||"#252526",
      fg:v("--vscode-editorHoverWidget-foreground")||"#f2f2f2",
      border:v("--vscode-editorHoverWidget-border")||"rgba(255,255,255,0.16)",
      title:"#f2f2f2",label:"#ececec",sub:"#a3a3a3",pct:"#c4c4c4",
      track:"rgba(122,167,255,0.18)",trackEmpty:"rgba(255,255,255,0.10)",fill:"#4c8dff",note:"#f2cc60",
      btnBg:"rgba(76,141,255,0.14)",btnBorder:"rgba(122,167,255,0.45)",btnText:"#8ab4ff",btnHoverBg:"rgba(76,141,255,0.24)",btnHoverBorder:"#7aa7ff",
      shadow:"0 12px 32px rgba(0,0,0,0.55)"
    };
  }
  function ensureTip(){
    if(tip&&document.contains(tip))return tip;
    tip=document.createElement("div");
    tip.style.cssText="position:fixed;z-index:2147483647;pointer-events:auto;box-sizing:border-box;min-width:500px;max-width:560px;border-radius:8px;padding:18px 22px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','SF Pro Text','Helvetica Neue',Arial,sans-serif;font-size:14px;line-height:1.5;letter-spacing:0.05px;display:none;text-align:left;";
    tip.addEventListener("mouseenter",function(){clearHide();});
    tip.addEventListener("mouseleave",scheduleHide);
    document.body.appendChild(tip);
    return tip;
  }
  function tipModel(key,brand,snap){
    var rows=[];
    var ws=snap.windows||[];
    var isClaude=key==="claude-agent";
    for(var i=0;i<ws.length;i++){
      var w=ws[i];
      var remaining=Math.max(0,Math.min(100,Math.round(w.percentRemaining)));
      var used=100-remaining;
      var label=w.label;
      if(w.key==="weekly_fable")label="Fable";
      else if(isClaude&&w.key==="seven_day")label="All models";
      else if(w.key==="five_hour")label="Session";
      else if(w.key==="seven_day")label="Weekly";
      rows.push({
        label:label,
        remaining:remaining,
        used:used,
        reset:w.resetsAt?fmtResetLong(w.resetsAt):""
      });
    }
    var notes=[];
    if(snap.stale)notes.push("⚠ Dữ liệu lưu tạm — refresh đang bị giới hạn (429)");
    else if(snap.error)notes.push(snap.error);
    return {brand:brand,title:shortName(key)+(snap.plan?"  ·  "+snap.plan:""),rows:rows,notes:notes};
  }
  function tipArrow(below,bg){
    var a=document.createElement("div");
    a.style.cssText=below
      ?"position:absolute;left:50%;top:-8px;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:8px solid "+bg+";transform:translateX(-50%);pointer-events:none;"
      :"position:absolute;left:50%;bottom:-8px;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-top:8px solid "+bg+";transform:translateX(-50%);pointer-events:none;";
    return a;
  }
  function showTip(model,el,key){
    var t=ensureTip();
    var pal=themePalette();
    t.style.cssText="position:fixed;z-index:2147483647;pointer-events:auto;box-sizing:border-box;min-width:500px;max-width:560px;background:"+pal.bg+";color:"+pal.fg+";border:1px solid "+pal.border+";border-radius:8px;padding:18px 22px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','SF Pro Text','Helvetica Neue',Arial,sans-serif;font-size:14px;line-height:1.5;letter-spacing:0.05px;box-shadow:"+pal.shadow+";display:none;text-align:left;";
    while(t.firstChild)t.removeChild(t.firstChild);
    var head=document.createElement("div");
    head.style.cssText="display:flex;align-items:center;gap:8px;font-size:16px;font-weight:600;color:"+pal.title+";margin-bottom:12px;line-height:1.35;";
    head.appendChild(brandNode(model.brand,20));
    var title=document.createElement("span");
    title.textContent=model.title;
    head.appendChild(title);
    t.appendChild(head);
    for(var i=0;i<model.rows.length;i++){
      var r=model.rows[i];
      var row=document.createElement("div");
      row.style.cssText="display:grid;grid-template-columns:210px 1fr 78px;align-items:center;column-gap:18px;padding:12px 0;";
      var left=document.createElement("div");
      left.style.cssText="min-width:0;";
      var labRow=document.createElement("div");
      labRow.style.cssText="display:flex;align-items:center;gap:8px;";
      var lab=document.createElement("span");
      lab.style.cssText="color:"+pal.label+";font-weight:400;font-size:15px;line-height:1.35;white-space:nowrap;";
      lab.textContent=r.label;
      labRow.appendChild(lab);
      left.appendChild(labRow);
      var sub=document.createElement("div");
      sub.style.cssText="color:"+pal.sub+";font-size:12.5px;line-height:1.4;margin-top:4px;white-space:nowrap;font-variant-numeric:tabular-nums;";
      sub.textContent=r.reset;
      if(sub.textContent)left.appendChild(sub);
      var track=document.createElement("div");
      track.style.cssText="height:8px;border-radius:999px;overflow:hidden;background:"+(r.used>0?"linear-gradient(90deg,"+pal.track+" 0%,"+pal.track+" 49.5%,"+pal.bg+" 49.5%,"+pal.bg+" 50.5%,"+pal.track+" 50.5%,"+pal.track+" 100%)":pal.trackEmpty)+";";
      var fill=document.createElement("div");
      fill.style.cssText="height:100%;width:"+r.used+"%;border-radius:999px;background:"+pal.fill+";";
      track.appendChild(fill);
      var pct=document.createElement("div");
      pct.style.cssText="color:"+pal.pct+";font-size:13px;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;";
      pct.textContent=r.used+"% used";
      row.appendChild(left);row.appendChild(track);row.appendChild(pct);
      t.appendChild(row);
    }
    for(var j=0;j<model.notes.length;j++){
      var note=document.createElement("div");
      note.style.cssText="font-size:12.5px;line-height:1.45;color:"+pal.note+";margin-top:9px;";
      note.textContent=model.notes[j];
      t.appendChild(note);
    }
    var foot=document.createElement("button");
    foot.type="button";
    foot.style.cssText="display:inline-flex;align-items:center;gap:6px;margin-top:12px;padding:6px 12px;border:1px solid "+pal.btnBorder+";border-radius:999px;background:"+pal.btnBg+";color:"+pal.btnText+";font-family:inherit;font-size:12.5px;font-weight:600;line-height:1.25;letter-spacing:0.1px;cursor:pointer;box-shadow:0 1px 2px rgba(37,99,235,0.10);transition:background 120ms ease,border-color 120ms ease;outline:none;";
    var ic=svg("svg",{width:13,height:13,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"2.2","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"});
    ic.appendChild(svg("path",{d:"M21 12a9 9 0 1 1-2.64-6.36"}));
    ic.appendChild(svg("path",{d:"M21 3v6h-6"}));
    var ft=document.createElement("span");
    ft.textContent="Click to refresh";
    foot.appendChild(ic);foot.appendChild(ft);
    foot.addEventListener("mouseenter",function(){foot.style.background=pal.btnHoverBg;foot.style.borderColor=pal.btnHoverBorder;});
    foot.addEventListener("mouseleave",function(){foot.style.background=pal.btnBg;foot.style.borderColor=pal.btnBorder;});
    foot.addEventListener("click",function(e){e.stopPropagation();clearHide();fetchQuota(true,key);});
    t.appendChild(foot);
    var arrow=tipArrow(false,pal.bg);
    t.appendChild(arrow);
    t.style.display="block";
    t.style.left="0px";t.style.top="0px";
    var er=el.getBoundingClientRect();var tr=t.getBoundingClientRect();
    var left=Math.min(Math.max(6,er.left+er.width/2-tr.width/2),window.innerWidth-tr.width-6);
    var below=er.top-tr.height-10<6;
    var top=below?er.bottom+10:er.top-tr.height-10;
    t.style.left=left+"px";
    t.style.top=top+"px";
    t.removeChild(arrow);
    t.insertBefore(tipArrow(below,pal.bg),t.firstChild);
    var ax=Math.min(Math.max(14,er.left+er.width/2-left),tr.width-14);
    t.firstChild.style.left=ax+"px";
  }
  function hideTip(){clearHide();if(tip)tip.style.display="none";}
  function ensureRoot(){
    if(root&&document.contains(root))return root;
    var host=document.querySelector(".part.statusbar .right-items.items-container")||document.querySelector(".part.statusbar .left-items.items-container");
    if(!host)return null;
    root=document.createElement("div");
    root.id="ccursor-quota-status";
    root.className="statusbar-item ccursor-quota-status";
    root.style.cssText="display:inline-flex;align-items:center;height:100%;cursor:pointer;max-width:none;";
    var label=document.createElement("div");
    label.className="statusbar-item-label ccursor-quota-label";
    label.style.cssText="display:inline-flex;align-items:center;gap:10px;height:100%;padding:0 6px;font-size:11px;line-height:1;white-space:nowrap;";
    root.appendChild(label);
    host.insertBefore(root,host.firstChild);
    return root;
  }
  function bindTip(group,key,brand,snap){
    var model=tipModel(key,brand,snap);
    group.addEventListener("mouseenter",function(){clearHide();showTip(model,group,key);});
    group.addEventListener("click",function(e){e.stopPropagation();fetchQuota(true,key);});
    group.addEventListener("mouseleave",scheduleHide);
  }
  function render(){
    var el=ensureRoot();
    if(!el){scheduleRetry();return;}retryDelay=1200;
    var label=el.firstChild;
    while(label.firstChild)label.removeChild(label.firstChild);
    var providers=(data&&data.providers)||{};
    var shown=0;
    for(var i=0;i<PROVIDERS.length;i++){
      var p=PROVIDERS[i],snap=providers[p.key];
      if(!snap||!snap.connected)continue;
      var windows=snap.windows||[];
      if(windows.length===0&&!snap.error)continue;
      var group=span("display:inline-flex;align-items:center;gap:5px");
      group.className="ccursor-quota-provider";
      group.setAttribute("data-provider",p.key);
      if(snap.stale)group.style.opacity="0.6";
      group.appendChild(brandNode(p.brand));
      group.appendChild(span("font-weight:600;letter-spacing:0.1px",shortName(p.key)));
      if(windows.length===0){
        group.appendChild(span("color:#f85149;font-weight:700;font-size:12px","!"));
      }else{
        for(var j=0;j<windows.length;j++){
          var w=windows[j];
          if(j>0)group.appendChild(span("opacity:0.3;margin:0 1px","|"));
          group.appendChild(span("opacity:0.72;font-size:10px;min-width:13px;text-align:right",w.label));
          group.appendChild(ringNode(w.percentRemaining));
        }
      }
      bindTip(group,p.key,p.brand,snap);
      label.appendChild(group);
      shown++;
    }
    hideTip();
    el.style.display=shown?"inline-flex":"none";
  }
  function fetchQuota(force,provider){
    if(fetching)return;
    var now=Date.now();
    if(!force&&data&&now-lastFetch<15000)return;
    fetching=true;lastFetch=now;
    var url=BYOK_URL+"/ccursor/quota";
    if(force){url+="?refresh=1";if(provider)url+="&provider="+encodeURIComponent(provider);}
    fetch(url,{cache:"no-store"}).then(function(r){return r.json();}).then(function(j){
      if(j&&j.providers){data=j;render();if(!root)scheduleRetry();else retryDelay=1200;}
      else{scheduleRetry();}
    }).catch(function(){scheduleRetry();}).then(function(){fetching=false;});
  }
  function start(){
    render();
    fetchQuota();
    if(!root)scheduleRetry();
    setInterval(function(){fetchQuota();if(!root||!document.contains(root)){root=null;render();}},60000);
    window.addEventListener("focus",function(){fetchQuota();});
    window.addEventListener("load",function(){fetchQuota();render();});
    if(document.body){
      var obs=new MutationObserver(function(){if(!root||!document.contains(root)){root=null;render();}});
      obs.observe(document.body,{childList:true,subtree:true});
    }
  }
  if(document.body)start();else document.addEventListener("DOMContentLoaded",start);
})();`

export const QUOTA_STATUSBAR_SCRIPT = INJECTED_SCRIPT.replace('__BRANDS__', JSON.stringify(QUOTA_BRAND_PATHS))

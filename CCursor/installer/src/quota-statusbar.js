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
  var root=null,tip=null,data=null,lastFetch=0,fetching=false;
  function providerName(k){return k==="claude-agent"?"Claude":k==="chatgpt"?"ChatGPT":k==="ollama-cloud"?"Ollama Cloud":k;}
  function shortName(k){return k==="ollama-cloud"?"Ollama":providerName(k);}
  function colorFor(p){return p>=50?"#3fb950":p>=20?"#d29922":"#f85149";}
  function fmtReset(iso){if(!iso)return"";var d=new Date(iso);if(isNaN(d.getTime()))return"";function p(n){return n<10?"0"+n:""+n;}return p(d.getDate())+"/"+p(d.getMonth()+1)+" "+p(d.getHours())+":"+p(d.getMinutes());}
  function svg(tag,attrs){var e=document.createElementNS(SVGNS,tag);for(var k in attrs)e.setAttribute(k,attrs[k]);return e;}
  function span(css,text){var e=document.createElement("span");if(css)e.style.cssText=css;if(text!=null)e.textContent=text;return e;}
  function brandNode(name){var s=svg("svg",{width:14,height:14,viewBox:"0 0 24 24",fill:"currentColor","aria-hidden":"true"});s.style.cssText="display:block;flex:none";s.appendChild(svg("path",{d:BRANDS[name]||""}));return s;}
  function ringNode(pct){var r=5.2,c=2*Math.PI*r,frac=Math.max(0,Math.min(100,pct))/100,dash=(c*frac).toFixed(2),gap=(c-c*frac).toFixed(2);var s=svg("svg",{width:14,height:14,viewBox:"0 0 16 16"});s.style.cssText="display:block;flex:none";s.appendChild(svg("circle",{cx:8,cy:8,r:r,fill:"none",stroke:"currentColor","stroke-opacity":"0.22","stroke-width":"2"}));s.appendChild(svg("circle",{cx:8,cy:8,r:r,fill:"none",stroke:colorFor(pct),"stroke-width":"2","stroke-linecap":"round","stroke-dasharray":dash+" "+gap,transform:"rotate(-90 8 8)"}));return s;}
  function ensureTip(){
    if(tip&&document.contains(tip))return tip;
    tip=document.createElement("div");
    tip.style.cssText="position:fixed;z-index:2147483647;pointer-events:none;background:#1e1e1e;color:#e8e8e8;border:1px solid rgba(255,255,255,0.14);border-radius:6px;padding:7px 10px;font-size:11px;line-height:1.55;white-space:nowrap;box-shadow:0 6px 20px rgba(0,0,0,0.45);display:none";
    document.body.appendChild(tip);
    return tip;
  }
  function tipLines(key,snap){
    var lines=[shortName(key)+(snap.plan?"  ·  "+snap.plan:"")];
    var ws=snap.windows||[];
    for(var i=0;i<ws.length;i++){var w=ws[i];var l=w.label+" window · còn "+w.percentRemaining+"%";if(w.resetsAt)l+="  (reset "+fmtReset(w.resetsAt)+")";lines.push(l);}
    if(snap.stale)lines.push("⚠ dữ liệu lưu tạm — refresh đang bị giới hạn (429)");
    if(snap.error&&!snap.stale)lines.push(snap.error);
    lines.push("Bấm để refresh");
    return lines;
  }
  function showTip(lines,el){
    var t=ensureTip();
    while(t.firstChild)t.removeChild(t.firstChild);
    for(var i=0;i<lines.length;i++){
      var row=document.createElement("div");
      if(i===0)row.style.cssText="font-weight:600;margin-bottom:2px";
      else if(i===lines.length-1)row.style.cssText="opacity:0.5;margin-top:3px;font-size:10px";
      row.textContent=lines[i];
      t.appendChild(row);
    }
    t.style.display="block";
    var er=el.getBoundingClientRect();var tr=t.getBoundingClientRect();
    var left=Math.min(Math.max(6,er.left+er.width/2-tr.width/2),window.innerWidth-tr.width-6);
    var top=er.top-tr.height-8;
    t.style.left=left+"px";
    t.style.top=(top<6?er.bottom+8:top)+"px";
  }
  function hideTip(){if(tip)tip.style.display="none";}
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
    root.addEventListener("click",function(){fetchQuota(true);});
    host.insertBefore(root,host.firstChild);
    return root;
  }
  function bindTip(group,key,snap){
    var lines=tipLines(key,snap);
    group.addEventListener("mouseenter",function(){showTip(lines,group);});
    group.addEventListener("mouseleave",hideTip);
  }
  function render(){
    var el=ensureRoot();
    if(!el)return;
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
      bindTip(group,p.key,snap);
      label.appendChild(group);
      shown++;
    }
    hideTip();
    el.style.display=shown?"inline-flex":"none";
  }
  function fetchQuota(force){
    if(fetching)return;
    var now=Date.now();
    if(!force&&now-lastFetch<15000)return;
    fetching=true;lastFetch=now;
    var url=BYOK_URL+"/ccursor/quota"+(force?"?refresh=1":"");
    fetch(url,{cache:"no-store"}).then(function(r){return r.json();}).then(function(j){if(j&&j.providers){data=j;render();}}).catch(function(){}).then(function(){fetching=false;});
  }
  function start(){
    render();
    fetchQuota();
    setInterval(function(){fetchQuota();if(!root||!document.contains(root)){root=null;render();}},60000);
    window.addEventListener("focus",function(){fetchQuota();});
    if(document.body){
      var obs=new MutationObserver(function(){if(!root||!document.contains(root)){root=null;render();}});
      obs.observe(document.body,{childList:true,subtree:true});
    }
  }
  if(document.body)start();else document.addEventListener("DOMContentLoaded",start);
})();`

export const QUOTA_STATUSBAR_SCRIPT = INJECTED_SCRIPT.replace('__BRANDS__', JSON.stringify(QUOTA_BRAND_PATHS))

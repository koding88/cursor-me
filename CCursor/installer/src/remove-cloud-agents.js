/**
 * Settings cleanup for BYOK:
 *  - Hides the "Cloud Agents" navigation entry and its settings page (cloud VMs are unusable in BYOK).
 *  - Hides the "Projects" / Coordinator effort section in Settings → Models (cloud Projects feature).
 * Native React nodes are only hidden; if Cloud Agents is active, navigate to General.
 */
const SCRIPT = `(function(){
  if(globalThis.__ccursorRemoveCloudAgents) return;
  globalThis.__ccursorRemoveCloudAgents=true;
  var HIDE_ATTR="data-ccursor-cloud-agents-hidden";
  var scheduled=false;
  function norm(v){return String(v||"").replace(/\\s+/g," ").trim();}
  function hide(el){
    if(!el||el.nodeType!==1) return;
    if(el.getAttribute(HIDE_ATTR)==="1") return;
    el.setAttribute(HIDE_ATTR,"1");
    el.style.display="none";
  }
  function interactiveOf(el){
    if(!el||!el.closest) return null;
    return el.closest('button,a,[role="tab"],[role="menuitem"],[role="treeitem"],[role="button"]');
  }
  function rowForTextNode(parent){
    var target=parent;
    while(target&&target!==document.body){
      var p=target.parentElement;
      if(!p||p===document.body) break;
      if(norm(p.textContent)==="Cloud Agents"&&!(p.closest&&p.closest('[data-component="glass-settings-tab"]'))) target=p;
      else break;
    }
    return target;
  }
  function findGeneralNav(){
    var els=document.querySelectorAll('button,a,[role="tab"],[role="menuitem"],[role="treeitem"],[role="button"]');
    for(var i=0;i<els.length;i++){
      if(norm(els[i].textContent)==="General") return els[i];
    }
    return null;
  }
  function hideProjectsSection(){
    var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,null,false);
    var node;
    while((node=walker.nextNode())){
      if(norm(node.nodeValue)!=="Coordinator effort") continue;
      var parent=node.parentElement;
      if(!parent||!parent.closest('[data-component="glass-settings-tab"]')) continue;
      var target=parent;
      while(target&&target!==document.body){
        var p=target.parentElement;
        if(!p||p===document.body) break;
        var txt=norm(p.textContent||"");
        if(txt.indexOf("Explore Subagent Model")!==-1||txt.indexOf("Task Models")!==-1||txt.indexOf("Add or search model")!==-1) break;
        if(txt.indexOf("Coordinator effort")===-1) break;
        target=p;
      }
      hide(target);
    }
  }
  function apply(){
    if(!document.body) return;
    var settingsPresent=document.querySelector('[data-component="glass-settings-tab"]')||document.querySelector('input[aria-label="Search settings"],input[placeholder="Search settings"]');
    if(!settingsPresent) return;
    var roots=document.querySelectorAll('[data-component="glass-settings-tab"]');
    var hiddenCloudPage=null;
    for(var i=0;i<roots.length;i++){
      var h1=roots[i].querySelector("h1");
      if(h1&&norm(h1.textContent)==="Cloud Agents"){
        hide(roots[i]);
        hiddenCloudPage=roots[i];
      }
    }
    var els=document.querySelectorAll('button,a,[role="tab"],[role="menuitem"],[role="treeitem"],[role="button"]');
    for(var j=0;j<els.length;j++){
      var el=els[j];
      if(el.closest&&el.closest('[data-component="glass-settings-tab"]')) continue;
      if(norm(el.textContent)==="Cloud Agents") hide(el);
    }
    var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,null,false);
    var node;
    while((node=walker.nextNode())){
      if(norm(node.nodeValue)!=="Cloud Agents") continue;
      var parent=node.parentElement;
      if(!parent) continue;
      var tab=parent.closest('[data-component="glass-settings-tab"]');
      if(tab){
        var h=tab.querySelector("h1");
        if(h&&norm(h.textContent)==="Cloud Agents") hide(tab);
        continue;
      }
      hide(interactiveOf(parent)||rowForTextNode(parent));
    }
    hideProjectsSection();
    if(hiddenCloudPage){
      var visibleTab=false;
      var allTabs=document.querySelectorAll('[data-component="glass-settings-tab"]');
      for(var k=0;k<allTabs.length;k++){
        var t=allTabs[k];
        if(t.getAttribute(HIDE_ATTR)==="1") continue;
        if(t.style.display==="none") continue;
        visibleTab=true;break;
      }
      if(!visibleTab){
        var general=findGeneralNav();
        if(general&&typeof general.click==="function") general.click();
      }
    }
  }
  function schedule(){
    if(scheduled) return;
    scheduled=true;
    setTimeout(function(){scheduled=false;apply();},50);
  }
  function start(){
    apply();
    if(document.body){
      var obs=new MutationObserver(function(){schedule();});
      obs.observe(document.body,{childList:true,subtree:true});
    }
  }
  if(document.body) start();else document.addEventListener("DOMContentLoaded",start);
})();`;

export const REMOVE_CLOUD_AGENTS_SCRIPT = SCRIPT;

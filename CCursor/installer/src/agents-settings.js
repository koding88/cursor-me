/**
 * Settings → Agents enhancements.
 *
 * Adds to Cursor's native Agents page, as sibling nodes only:
 *   - a "Utility Model" section before "Third-Party Imports"
 *   - a "Web Tools" section after it, with the search and fetch switches and provider setup
 *   - an "Auto-Review" section after that, with the classifier model, endpoint and test
 *   - a BYOK model dropdown in the native "Default Model" row
 *
 * React's own nodes are read, never changed, except for a data-ccas-hidden
 * attribute on the native Default Model control and the rows in HIDDEN_ROWS. The
 * hidden web switches stay the source of truth: ours show their state and click
 * them. Computed styles of native nodes are copied
 * into CSS variables so that the sections match the native cards. All nodes are built with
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
  var ACCEPT_ROW="Auto-Accept Web Search", DEFAULT_ROW="Default Model";
  var WEB_ROWS=[SEARCH_ROW,ACCEPT_ROW,FETCH_ROW];
  var HIDDEN_ROWS=WEB_ROWS.concat(["Legacy Terminal Tool","Sync Skills for Cloud Agents"]);
  var LABELS=HIDDEN_ROWS.concat([CONTEXT_SECTION,IMPORTS_SECTION,DEFAULT_ROW]);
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
  var MODES={decision:"Decision model · System One",chat:"Chat model"};

  var EYE="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z";
  var ICONS={
    chevron:"M4 6l4 4 4-4",
    eye:EYE,
    eyeOff:EYE+"M2.5 2.5l11 11",
    copy:"M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1ZM3.5 10.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1",
    check:"M3 8.5 6.5 12 13 4.5",
    // Provider marks, keyed by provider type: simplified line drawings, not official logo files.
    duckduckgo:"M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13ZM5.8 14V7a2.5 2.5 0 0 1 4.9-.7M8.4 8.1h3.3a.7.7 0 0 1 0 1.4H8.9M8.3 6.1v.01",
    exa:"M12.5 2.5h-9v11h9L8 8l4.5-5.5ZM3.5 8H8",
    tavily:"M6.5 9.5V2M4 4.5 6.5 2 9 4.5M6.5 9.5H14M11.5 7 14 9.5 11.5 12M6.5 9.5 2 14M2 10.8V14h3.2",
    brave:"M5 2h6l1.2 1.4 1.3-.1-.6 2.4.5 1.6-1.6 4.2L8 14.5l-3.8-3L2.6 7.3l.5-1.6-.6-2.4 1.3.1L5 2ZM5.4 6l1.3 1.7L6 9.4 8 11l2-1.6-.7-1.7L10.6 6",
    jina:"M4.4 8.6a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2ZM13 5.6v2.6c0 3.2-1.8 5.2-4.6 5.6M12.4 2.4h1.2v.8h-1.2Z",
    firecrawl:"M8 1.5c.4 2.6 4.5 4.4 4.5 8.3A4.5 4.5 0 0 1 8 14.5a4.5 4.5 0 0 1-4.5-4.7c0-1.7.9-2.9 1.9-3.8.2 1 .7 1.6 1.3 1.9C6.5 5.5 6.9 3.2 8 1.5Z",
    serper:"M11.6 4.7C11.1 3.3 9.8 2.5 8 2.5c-2 0-3.5 1-3.5 2.7 0 3.7 7.2 1.9 7.2 5.6 0 1.7-1.6 2.7-3.7 2.7-1.9 0-3.3-.8-3.8-2.2",
    bocha:"M4.5 2.5h4a2.6 2.6 0 0 1 0 5.2h-4ZM4.5 7.7h4.6a2.9 2.9 0 0 1 0 5.8H4.5Z",
    searxng:"M6.8 2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6ZM10.3 10.3 14 14M6.8 4.6A2.2 2.2 0 0 1 9 6.8",
    builtin:"M3.8 1.8h5.7l3 3v9.4H3.8ZM9.3 2v3h3M8.1 7v4.5M6.3 9.8l1.8 1.8 1.8-1.8",
    // Harness marks, keyed by harness id: our own drawings, not the vendors' logos.
    "harness-cursor":"M3 2.8 13.2 7 8.8 8.8 7 13.2Z",
    "harness-claude-code":"M8 2v12M2 8h12M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6",
    "harness-opencode":"M6 2.5c-1.5 0-2 .8-2 2v1.7C4 7.3 3.5 8 2.3 8 3.5 8 4 8.7 4 9.8v1.7c0 1.2.5 2 2 2M10 2.5c1.5 0 2 .8 2 2v1.7c0 1.1.5 1.8 1.7 1.8-1.2 0-1.7.7-1.7 1.8v1.7c0 1.2-.5 2-2 2",
    "harness-codex":"M2.5 4 6.5 8l-4 4M8.5 12h5",
    "harness-deepseek":"M2 4.6c2-1.7 4-1.7 6 0s4 1.7 6 0M2 8.4c2-1.7 4-1.7 6 0s4 1.7 6 0M2 12.2c2-1.7 4-1.7 6 0s4 1.7 6 0",
    "harness-zcode":"M3.5 3h9l-9 10h9M5.8 8h4.4",
    "harness-ccursor":"M13.2 8a5.2 5.2 0 1 1-1.6-3.7l1.6 1.5M13.2 2.6v3.2H10",
    "harness-other":"M5 3h6l2.8 5L11 13H5L2.2 8Z"
  };

  // measure() overrides many of these variables with values read from the native rows.
  var CSS=[
    "[data-ccas-hidden]{display:none!important;}",
    ".ccas{--ccas-text:var(--cursor-text-primary,var(--vscode-foreground,#e8e8e8));--ccas-muted:var(--cursor-text-secondary,#a3a3a3);--ccas-faint:var(--cursor-text-tertiary,#8a8a8a);--ccas-line:var(--cursor-stroke-secondary,rgba(128,128,128,0.2));--ccas-edge:var(--cursor-stroke-primary,rgba(128,128,128,0.35));--ccas-field-bg:var(--cursor-bg-tertiary,rgba(128,128,128,0.08));--ccas-pop-bg:var(--cursor-bg-elevated,var(--vscode-dropdown-background,#252526));--ccas-accent:var(--cursor-bg-blue-primary,#2f6fe0);--ccas-ok:var(--cursor-text-green-primary,#3fb950);--ccas-error:var(--cursor-text-red-primary,#f85149);--ccas-row-x:12px;--ccas-row-y:10px;--ccas-switch-w:30px;--ccas-switch-h:18px;box-sizing:border-box;flex-shrink:0;min-width:0;font-family:inherit;font-size:var(--ccas-desc-size,12px);font-weight:var(--ccas-desc-weight,400);line-height:var(--ccas-desc-line,16px);color:var(--ccas-text);}",
    ".ccas *{box-sizing:border-box;}",
    ".ccas .ccas-heading{margin:0 0 var(--ccas-heading-gap,8px);padding:var(--ccas-heading-top,0px) 0 0 var(--ccas-heading-x,0px);font-size:var(--ccas-heading-size,12px);font-weight:var(--ccas-heading-weight,400);line-height:var(--ccas-heading-line,16px);color:var(--ccas-heading-color,var(--ccas-muted));}",
    ".ccas .ccas-card{border:var(--ccas-card-border,1px solid var(--ccas-line));border-radius:var(--ccas-card-radius,8px);padding:var(--ccas-card-pad,0);background:var(--ccas-card-bg,transparent);box-shadow:var(--ccas-card-shadow,none);}",
    ".ccas-rows>*+*{border-top:1px solid var(--ccas-line);}",
    ".ccas .ccas-row{display:flex;align-items:center;gap:12px;min-width:0;padding:var(--ccas-row-y) var(--ccas-row-x);}",
    ".ccas .ccas-row>:first-child{flex:1 1 auto;min-width:0;}",
    ".ccas .ccas-block{display:flex;flex-direction:column;gap:8px;padding:var(--ccas-row-y) var(--ccas-row-x);}",
    ".ccas .ccas-text{display:flex;flex-direction:column;gap:2px;min-width:0;}",
    ".ccas .ccas-text>*{flex:none;max-width:100%;}",
    ".ccas .ccas-inline{display:flex;align-items:baseline;gap:2px 8px;flex-wrap:wrap;overflow-wrap:anywhere;}",
    ".ccas .ccas-title{font-size:var(--ccas-title-size,13px);font-weight:var(--ccas-title-weight,400);line-height:var(--ccas-title-line,18px);color:var(--ccas-text);overflow-wrap:anywhere;}",
    ".ccas .ccas-muted{color:var(--ccas-muted);overflow-wrap:anywhere;}",
    ".ccas .ccas-pill{display:inline-flex;align-items:center;flex:none;max-width:100%;height:18px;padding:0 7px;border-radius:999px;background:var(--ccas-field-bg);color:var(--ccas-muted);font-size:11px;line-height:18px;white-space:nowrap;}",
    ".ccas .ccas-pill.ccas-ok,.ccas .ccas-pill.ccas-error,.ccas .ccas-pill.ccas-running{background:color-mix(in srgb,currentColor 12%,transparent);}",
    ".ccas .ccas-running{color:var(--cursor-text-blue-primary,#4c9df3);}",
    ".ccas .ccas-ok{color:var(--ccas-ok);}",
    ".ccas .ccas-error{color:var(--ccas-error);overflow-wrap:anywhere;}",
    ".ccas .ccas-summary{align-items:center;gap:4px 6px;}",
    ".ccas .ccas-list{border:1px solid var(--ccas-line);border-radius:6px;}",
    ".ccas .ccas-row.ccas-case{gap:10px;padding:7px 10px;}",
    ".ccas .ccas-detail{overflow:hidden;color:var(--ccas-faint);text-overflow:ellipsis;white-space:nowrap;}",
    ".ccas .ccas-row>.ccas-endpoint{flex:0 1 320px;}",
    ".ccas .ccas-switch{position:relative;flex:none;width:var(--ccas-switch-w);height:var(--ccas-switch-h);margin:0;padding:0;border:0;border-radius:999px;background:var(--ccas-switch-off,rgba(128,128,128,0.4));cursor:pointer;transition:background-color 120ms;}",
    ".ccas .ccas-switch[aria-checked=true]{background:var(--ccas-switch-on,var(--ccas-accent));}",
    ".ccas .ccas-thumb{position:absolute;top:2px;left:2px;width:calc(var(--ccas-switch-h) - 4px);height:calc(var(--ccas-switch-h) - 4px);border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.25);transition:transform 120ms;}",
    ".ccas .ccas-switch[aria-checked=true] .ccas-thumb{transform:translateX(calc(var(--ccas-switch-w) - var(--ccas-switch-h)));}",
    "@media (prefers-reduced-motion:reduce){.ccas .ccas-switch,.ccas .ccas-thumb{transition:none;}}",
    ".ccas .ccas-radio{appearance:none;flex:none;width:14px;height:14px;margin:0;border:1px solid var(--ccas-muted);border-radius:50%;background:transparent;cursor:pointer;}",
    ".ccas .ccas-radio:checked{border:4px solid var(--ccas-accent);background:#fff;}",
    ".ccas .ccas-radio:disabled{opacity:0.5;cursor:default;}",
    // The Agent Harness roster: cells ruled by hairlines inside the one card, which clips them to its rounded corners.
    // It follows the width of the card, not of the window: one column, then two, then three.
    ".ccas .ccas-clip{position:relative;overflow:hidden;}",
    ".ccas .ccas-roster{container-type:inline-size;overflow:hidden;}",
    ".ccas .ccas-count{flex:none;font-variant-numeric:tabular-nums;}",
    // Every cell draws the line above it and, in the gap to its left, the one beside it. The roster clips the outermost.
    ".ccas .ccas-grid{display:grid;grid-template-columns:minmax(0,1fr);column-gap:1px;border-top:0;}",
    ".ccas .ccas-choice{position:relative;isolation:isolate;display:grid;grid-template-columns:14px minmax(0,1fr) fit-content(50%);grid-template-rows:auto auto 1fr;gap:2px 10px;min-width:0;padding:12px max(12px,var(--ccas-row-x));border-top:1px solid var(--ccas-line);box-shadow:-1px 0 0 var(--ccas-line);}",
    // The plate behind the chosen or hovered cell. Inset, so that it never meets a hairline or the corner of the card.
    ".ccas .ccas-choice::before{content:'';position:absolute;inset:4px;z-index:-1;border:1px solid transparent;border-radius:5px;pointer-events:none;}",
    ".ccas .ccas-choice.ccas-on::before{border-color:color-mix(in srgb,var(--ccas-accent) 55%,var(--ccas-line));background:var(--ccas-field-bg);}",
    ".ccas .ccas-choice:not(.ccas-on):not(.ccas-off):has(>.ccas-pick:hover)::before{border-color:var(--ccas-edge);background:color-mix(in srgb,var(--ccas-field-bg) 50%,transparent);}",
    // The label shares the columns of its cell, so the version can sit beside the name without being part of the label.
    ".ccas .ccas-pick{display:grid;grid-area:1/1/3/-1;grid-template-columns:subgrid;grid-template-rows:subgrid;min-width:0;cursor:pointer;}",
    ".ccas .ccas-choice:not(:has(>.ccas-foot))>.ccas-pick{grid-row-end:-1;}",
    ".ccas .ccas-pick>.ccas-radio{margin-top:calc((var(--ccas-title-line,18px) - 14px) / 2);}",
    ".ccas .ccas-name{display:flex;align-items:flex-start;gap:8px;min-width:0;}",
    ".ccas .ccas-name>svg{flex:none;margin-top:calc((var(--ccas-title-line,18px) - 16px) / 2);color:var(--ccas-muted);}",
    ".ccas .ccas-on .ccas-name>svg{color:var(--ccas-text);}",
    // Plain red is just under 4.5:1 on the dark plate.
    ".ccas .ccas-on .ccas-error{color:color-mix(in srgb,var(--ccas-error) 88%,var(--ccas-text));}",
    ".ccas .ccas-pick>.ccas-muted{grid-column:2/-1;text-wrap:pretty;}",
    ".ccas .ccas-off .ccas-pick,.ccas .ccas-off .ccas-radio{cursor:default;}",
    // Dims the circle only. Opacity would also fade the focus ring.
    ".ccas .ccas-off .ccas-radio:not(:checked){border-color:var(--ccas-edge);}",
    ".ccas .ccas-found{grid-area:1/3;z-index:1;min-width:0;text-align:right;line-height:var(--ccas-title-line,18px);font-variant-numeric:tabular-nums;}",
    ".ccas .ccas-foot{grid-area:3/2/4/-1;align-self:end;display:flex;align-items:center;gap:8px;min-width:0;padding-top:6px;font-variant-numeric:tabular-nums;}",
    ".ccas .ccas-foot>.ccas-text{flex:1 1 auto;text-wrap:pretty;}",
    ".ccas .ccas-btn.ccas-act{align-self:flex-end;min-width:64px;height:24px;margin-left:auto;padding:0 8px;}",
    // The one that is running stays readable. The ones it blocks fade like any other.
    ".ccas .ccas-btn.ccas-act.ccas-working{opacity:1;}",
    "@container (min-width:540px){.ccas .ccas-grid{grid-template-columns:repeat(2,minmax(0,1fr));}"
      // The default harness takes the whole first row, with its version and button at the right.
      +".ccas .ccas-lead{grid-column:1/-1;grid-template-rows:auto auto;padding-top:14px;padding-bottom:14px;}"
      +".ccas .ccas-lead>.ccas-pick{grid-area:1/1/-1/3;}"
      +".ccas .ccas-lead>.ccas-foot{grid-area:2/3;align-self:center;padding-top:0;text-align:right;}"
      +".ccas .ccas-lead:not(:has(>.ccas-found))>.ccas-foot{grid-row:1/-1;}"
      +".ccas .ccas-lead .ccas-btn.ccas-act{align-self:center;}"
      // A cell left alone in the last row fills it.
      +".ccas .ccas-lead~.ccas-choice:last-child:nth-child(even){grid-column:1/-1;}}",
    "@container (min-width:820px){.ccas .ccas-grid{grid-template-columns:repeat(3,minmax(0,1fr));}"
      +".ccas .ccas-lead~.ccas-choice:last-child:nth-child(even){grid-column:auto;}"
      +".ccas .ccas-lead~.ccas-choice:last-child:nth-child(3n+2){grid-column:1/-1;}}",
    ".ccas .ccas-copyable{user-select:text;}",
    ".ccas .ccas-status{padding:var(--ccas-row-y) var(--ccas-row-x);overflow-wrap:anywhere;}",
    // Collapsed, not display:none, so that screen readers keep watching the node.
    ".ccas .ccas-status:empty{padding:0;border:0;}",
    ".ccas .ccas-status.ccas-sr{position:absolute;width:1px;height:1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;}",
    ".ccas .ccas-bar{display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;}",
    ".ccas .ccas-options{display:flex;align-items:center;gap:8px 16px;flex-wrap:wrap;}",
    ".ccas .ccas-option-label{display:flex;align-items:center;gap:8px;}",
    ".ccas .ccas-tabs{display:inline-flex;gap:2px;padding:2px;border-radius:6px;background:var(--ccas-field-bg);}",
    ".ccas .ccas-tab{height:24px;margin:0;padding:0 12px;border:0;border-radius:4px;background:transparent;color:var(--ccas-muted);font:inherit;cursor:pointer;}",
    ".ccas .ccas-tab:hover{color:var(--ccas-text);}",
    ".ccas .ccas-tab[aria-selected=true]{background:var(--cursor-bg-quaternary,rgba(128,128,128,0.2));color:var(--ccas-text);}",
    // At most three columns, fewer when a tile would get narrower than 170px.
    ".ccas .ccas-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(max(170px,calc((100% - 16px) / 3)),1fr));gap:8px;}",
    ".ccas .ccas-tile{display:flex;align-items:center;gap:8px;min-width:0;padding:7px 10px;border:1px solid var(--ccas-line);border-radius:6px;color:var(--ccas-muted);cursor:pointer;}",
    ".ccas .ccas-tile:hover{border-color:var(--ccas-edge);}",
    ".ccas .ccas-tile.ccas-on{color:var(--ccas-text);}",
    ".ccas .ccas-tile>svg,.ccas .ccas-cred-name>svg{flex:none;}",
    ".ccas .ccas-tile>.ccas-text{flex:1 1 auto;}",
    ".ccas .ccas-cred{display:flex;align-items:center;gap:6px 8px;flex-wrap:wrap;}",
    ".ccas .ccas-cred-name{display:flex;align-items:center;gap:8px;flex:0 0 120px;min-width:0;}",
    ".ccas .ccas-cred>.ccas-input,.ccas .ccas-cred>.ccas-secret{flex:1 1 160px;width:auto;}",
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
    ".ccas .ccas-btn:disabled,.ccas .ccas-btn[aria-disabled=true],.ccas .ccas-trigger:disabled,.ccas .ccas-trigger[aria-disabled=true]{opacity:0.5;cursor:default;}",
    ".ccas .ccas-dd{position:relative;flex:none;min-width:0;}",
    ".ccas .ccas-dd-short{width:80px;}",
    ".ccas .ccas-dd-model{width:260px;max-width:55%;}",
    ".ccas .ccas-dd-default{flex:0 1 200px;width:200px;min-width:150px;}",
    ".ccas-default{display:flex;align-items:center;justify-content:flex-end;flex:none;gap:8px;max-width:100%;white-space:nowrap;}",
    ".ccas-default>.ccas-muted{flex:none;white-space:nowrap;}",
    ".ccas-default>.ccas-error{max-width:160px;white-space:normal;text-align:right;}",
    ".ccas .ccas-row>.ccas-default>.ccas-error{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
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
  var panels={}, rev={harness:0,web:0,utility:0,auto:0,"default":0};
  var utilityOpen=false, webTab="search";
  var look=null, shown={}, native={};
  var web={base:null,draft:null,saving:false,error:"",query:"",testing:false,result:null,testError:""};
  var def={pending:null,error:""};
  // draft is null while the form shows the saved values; test is the last result for the current draft.
  var auto={draft:null,test:null,testing:false,saving:false,error:"",sync:null};
  var util={edit:"",dirty:false,tests:{},running:false,saving:false,error:""};
  // data is the last confirmed harness state; pending is the mode being switched to.
  // action is the running install or update: {id,name,installed}, with installed as it was when clicked.
  // error is a failed refresh, actionError a failed switch, install or update, errorMode the mode it was about.
  // blocked is the harness that was already installing when our request was refused.
  // seq counts the switches, installs and updates. checking is the running version check, wantCheck asks for one
  // after the next good refresh. restart is set once an update needs Cursor to restart.
  var harness={data:null,error:"",actionError:"",errorMode:"",blocked:"",loading:false,pending:null,action:null,note:"",seq:0,checking:null,wantCheck:true,restart:false,watch:null};
  var harnessView=null;

  // ── Helpers ──
  function api(path,method,body,limit){
    var opts={method:method||"GET",headers:{}};
    if(body!==undefined){opts.headers["content-type"]="application/json";opts.body=JSON.stringify(body);}
    else{opts.cache="no-store";limit=limit||10000;}
    if(limit&&globalThis.AbortSignal&&AbortSignal.timeout) opts.signal=AbortSignal.timeout(limit);
    return fetch(BYOK_URL+path,opts).then(function(r){
      return r.json().catch(function(){return null;}).then(function(j){
        if(!r.ok){var failure=new Error(j&&j.error?j.error:"HTTP "+r.status);failure.body=j;throw failure;}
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
  function rowText(title,hint,tag){
    return add(el(tag||"div","ccas-text"),el("span","ccas-title",title),hint?el("span","ccas-muted",hint):null);
  }
  function switchButton(name,checked,onChange){
    var b=el("button","ccas-switch");
    b.type="button";
    b.setAttribute("role","switch");
    b.setAttribute("aria-checked",checked?"true":"false");
    b.setAttribute("aria-label",name);
    b.setAttribute("data-ccas-focus","switch-"+name);
    b.addEventListener("click",function(){
      if(onChange(!checked)===false) return;
      checked=!checked;
      b.setAttribute("aria-checked",checked?"true":"false");
    });
    return add(b,el("span","ccas-thumb"));
  }
  function radioButton(name,checked,onChange){
    var input=el("input","ccas-radio");
    input.type="radio";
    input.name="ccas-fetch-provider";
    input.checked=checked;
    input.setAttribute("aria-label",name);
    input.setAttribute("data-ccas-focus","radio-"+name);
    input.addEventListener("change",onChange);
    return input;
  }
  // The tile is a label, so a click anywhere on it reaches the switch or radio inside.
  function providerTile(meta,on,hint,control){
    var tile=el("label","ccas-tile"+(on?" ccas-on":""));
    tile.title=meta.hint;
    return add(tile,icon(meta.type,16),rowText(meta.name,hint,"span"),control);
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
    var input=textInput(label,value,function(v){sync();onInput(v);},{secret:true,placeholder:"API key"}), copied=null;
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
  function credentialRow(meta,read,write){
    var row=add(el("div","ccas-cred"),add(el("div","ccas-cred-name"),icon(meta.type,16),el("span","",meta.name)));
    if(meta.key) add(row,secretInput(meta.name+" API key",read("apiKey"),function(v){write("apiKey",v);}));
    if(meta.url) add(row,textInput(meta.name+" base URL",read("baseUrl"),function(v){write("baseUrl",v);},{placeholder:"Base URL"+(meta.url==="optional"?" (optional)":", https://")}));
    return row;
  }
  function pill(text,tone){return el("span","ccas-pill"+(tone?" "+tone:""),text);}
  function sectionShell(name){
    var title=el("div","ccas-heading",name);
    title.setAttribute("role","heading");
    title.setAttribute("aria-level","2");
    return add(el("section","ccas"),title,el("div","ccas-card ccas-rows"));
  }
  function icon(name,size){
    size=String(size||14);
    var s=document.createElementNS(SVGNS,"svg");
    var attrs={width:size,height:size,viewBox:"0 0 16 16",fill:"none",stroke:"currentColor","stroke-width":"1.3","stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"};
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
    if(o.busy) trigger.setAttribute("aria-disabled","true");
    trigger.setAttribute("role","combobox");
    trigger.setAttribute("aria-haspopup","listbox");
    trigger.setAttribute("aria-expanded","false");
    trigger.setAttribute("aria-label",o.label);
    trigger.setAttribute("data-ccas-focus","dropdown-"+o.label);
    add(trigger,el("span","",o.display||(selected<0?"Not set":options[selected].label)),icon("chevron"));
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
      if(list||trigger.disabled||o.busy) return;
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
    bump("web");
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
    if(!prev){bump("web");}
    if(next.webTools&&(!prev||!same(prev.webTools,next.webTools))) applyWeb(next.webTools);
    if(!prev||!same(prev.utilityModel,next.utilityModel)||!same(prev.utilityTestCases,next.utilityTestCases)) applyUtility(prev&&prev.utilityModel);
    if(!prev||!same(prev.defaultModel,next.defaultModel)) bump("default");
    if(!prev||!same(prev.autoReviewModel,next.autoReviewModel)) bump("auto");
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
      if(!state){bump("web");bump("utility");bump("auto");bump("default");}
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
  function dirtyText(){return isDirty("search")||isDirty("fetch")?"Unsaved changes":"";}
  function updateDirty(){
    var n=panels.web&&panels.web.node.querySelector("[data-ccas-dirty]");
    if(n) n.textContent=dirtyText();
  }
  function saveWeb(){
    if(web.saving||!web.draft) return;
    var searchDirty=isDirty("search"), fetchDirty=isDirty("fetch");
    var problem=searchDirty?searchProblem():"";
    web.error="";
    if(problem){web.error=problem;bump("web");return;}
    web.saving=true;bump("web");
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
      web.error="Could not save: "+message(e);
    }).then(function(){
      web.saving=false;bump("web");
    });
  }
  function runSearchTest(){
    var query=web.query.trim();
    if(web.testing||!query||!web.draft) return;
    web.testing=true;web.testError="";web.result=null;bump("web");
    api("/ccursor/web-tools/test","POST",{query:query,search:trimmed(clone(web.draft)).search}).then(function(res){
      if(!res||!res.result) throw new Error(res&&res.error?res.error:"The local server returned no result.");
      web.result=res.result;
    }).catch(function(e){
      web.testError="Search test failed: "+message(e);
    }).then(function(){
      web.testing=false;bump("web");
    });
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
  function selectTab(tab){
    if(webTab===tab) return;
    webTab=tab;shown={};bump("web");
  }
  function tabList(){
    var list=el("div","ccas-tabs");
    list.setAttribute("role","tablist");
    list.setAttribute("aria-label","Web tools");
    [["search","Search"],["fetch","Fetch"]].forEach(function(t,index){
      var on=webTab===t[0], b=el("button","ccas-tab",t[1]);
      b.type="button";
      b.tabIndex=on?0:-1;
      b.setAttribute("role","tab");
      b.setAttribute("aria-selected",on?"true":"false");
      b.setAttribute("data-ccas-focus","tab-"+t[0]);
      b.addEventListener("click",function(){selectTab(t[0]);});
      b.addEventListener("keydown",function(e){
        if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight") return;
        e.preventDefault();
        list.children[1-index].focus();
        selectTab(index?"search":"fetch");
      });
      list.appendChild(b);
    });
    return list;
  }
  // The switch does not flip by itself: the render after the native change shows the new state.
  function nativeSwitchRow(name,title,hint){
    if(typeof native[name]!=="boolean") return null;
    return add(el("div","ccas-row"),rowText(title,hint),switchButton(title,native[name],function(){
      var root=findRoot(), control=root&&nativeSwitch(root,findLabels(root),name);
      if(control) control.click();
      return false;
    }));
  }
  function addSearch(setup,bar,panel){
    var max=dropdown({
      label:"Max results",
      cls:"ccas-dd-short",
      value:web.draft.search.maxResults,
      options:[5,10,15,20,25].map(function(n){return {value:n,label:String(n)};}),
      onChange:function(v){web.draft.search.maxResults=v;bump("web");}
    });
    var parallel=add(el("label","ccas-option-label"),el("span","","Parallel search"),
      switchButton("Parallel search",web.draft.search.parallel===true,function(on){web.draft.search.parallel=on;updateDirty();}));
    parallel.title="Query every enabled provider at once";
    add(bar,add(el("div","ccas-options"),parallel,add(el("div","ccas-option-label"),el("span","","Max results"),max)));

    var tiles=el("div","ccas-tiles");
    tiles.setAttribute("role","group");
    tiles.setAttribute("aria-label","Search providers");
    add(setup,tiles);
    SEARCH_PROVIDERS.forEach(function(sp){
      var entry=searchEntry(sp.type), on=entry.enabled===true;
      add(tiles,providerTile(sp,on,"",switchButton(sp.name,on,function(v){searchEntry(sp.type).enabled=v;bump("web");})));
      if(on&&(sp.key||sp.url)) add(setup,credentialRow(sp,function(k){return entry[k];},function(k,v){searchEntry(sp.type)[k]=v;updateDirty();}));
    });

    var run=button(web.testing?"Testing…":"Test","search-test",runSearchTest,{busy:web.testing,disabled:!web.query.trim()});
    var query=textInput("Test query",web.query,function(v){web.query=v;run.disabled=!v.trim();},{placeholder:"Test a search with these settings, saved or not"});
    query.addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.isComposing){e.preventDefault();runSearchTest();}});
    add(panel,add(el("div","ccas-block"),
      add(el("div","ccas-query"),query,run),
      web.testError?errorLine(web.testError):null,
      web.result?testResults():null));
  }
  function addFetch(setup){
    var tiles=el("div","ccas-tiles");
    tiles.setAttribute("role","radiogroup");
    tiles.setAttribute("aria-label","Fetch provider");
    add(setup,tiles);
    FETCH_PROVIDERS.forEach(function(fp){
      var on=web.draft.fetch.provider===fp.type;
      add(tiles,providerTile(fp,on,fp.hint,radioButton(fp.name,on,function(){web.draft.fetch.provider=fp.type;bump("web");})));
      if(on&&fp.key) add(setup,credentialRow(fp,function(k){return (web.draft.fetch[fp.type]||{})[k];},function(k,v){fetchEntry(fp.type)[k]=v;updateDirty();}));
    });
  }
  function buildWeb(){
    var section=sectionShell("Web Tools"), card=section.children[1];
    var wait=loadingLine(web.draft,"Web tools configuration");
    var bar=add(el("div","ccas-bar"),tabList()), setup=el("div","ccas-block"), panel=add(el("div","ccas-rows"),add(el("div","ccas-block"),bar));
    panel.setAttribute("role","tabpanel");
    panel.setAttribute("aria-label",webTab==="search"?"Search":"Fetch");
    if(webTab==="search") add(panel,
      nativeSwitchRow(SEARCH_ROW,"Web Search","Let agents search the web."),
      native[SEARCH_ROW]?nativeSwitchRow(ACCEPT_ROW,"Auto-Accept","Run web searches without asking for approval."):null);
    else add(panel,nativeSwitchRow(FETCH_ROW,"Web Fetch","Let agents read the content of web pages."));
    if(wait) return add(section,add(card,add(panel,wait)));
    add(panel,setup);
    if(webTab==="search") addSearch(setup,bar,panel);
    else addFetch(setup);
    var dirty=el("span","ccas-muted",dirtyText());
    dirty.setAttribute("data-ccas-dirty","");
    dirty.setAttribute("role","status");
    return add(section,add(card,panel,add(el("div","ccas-row"),
      add(el("div","ccas-text"),web.error?errorLine(web.error):null,dirty),
      button(web.saving?"Saving…":"Save","web-save",saveWeb,{primary:true,busy:web.saving}))));
  }

  // ── Utility model ──
  // "Claude Agent (Claude Code)" is shown as "Claude Agent".
  function shortProvider(name){return norm(name).replace(/\\s*\\([^()]*\\)$/,"")||norm(name);}
  function modelLabel(m){return (m.displayName||m.modelId)+(m.providerName?" ("+shortProvider(m.providerName)+")":"");}
  function modelOption(m){return {value:m.modelId,label:modelLabel(m)+(m.enabled===false?" (disabled)":"")};}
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
    var tone={passed:"ccas-ok",failed:"ccas-error",running:"ccas-running"}[status];
    var text=rowText(meta.title,meta.description);
    if(res){
      if(status==="failed") add(text,el("div","ccas-error",res.error||"The local server gave no reason."));
      var parts=[];
      if(res.durationMs!==undefined) parts.push(res.durationMs+" ms");
      if(res.modelId) parts.push(res.modelId);
      if(res.provider) parts.push(res.provider);
      if(res.output) parts.push(String(res.output).trim());
      if(parts.length){
        var detail=el("div","ccas-detail",norm(parts.join(" · ")));
        detail.title=parts.join("\\n");
        add(text,detail);
      }
    }
    var run=button("Test","case-"+meta.id,function(){runTests([meta.id]);},{busy:util.running||util.saving});
    run.setAttribute("aria-label","Test "+meta.title);
    return add(el("div","ccas-row ccas-case"),text,pill(STATUS[status],tone),run);
  }
  function buildUtility(){
    var section=sectionShell("Utility Model"), card=section.children[1];
    var u=state&&state.utilityModel;
    var wait=loadingLine(u,"Utility model");
    if(wait){card.appendChild(wait);return section;}
    var toggle=button(utilityOpen?"Collapse":"Configure","utility-toggle",function(){utilityOpen=!utilityOpen;bump("utility");});
    toggle.setAttribute("aria-expanded",utilityOpen?"true":"false");
    toggle.setAttribute("aria-label",(utilityOpen?"Collapse":"Configure")+" utility model");
    var summary=add(el("div","ccas-inline ccas-summary"),
      el("span","ccas-title",u.modelId?u.displayName||u.modelId:"Not set"),
      u.modelId&&u.providerName?pill(shortProvider(u.providerName)):null,
      pill(!u.modelId?"No model":u.source==="configured"?"Configured":"Automatic"));
    add(card,add(el("div","ccas-row"),
      add(el("div","ccas-text"),summary,el("span","ccas-muted","Writes commit messages, branch names, tab titles, prompt hooks, and transcript overviews.")),
      toggle));
    if(!utilityOpen){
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
      options:[{value:"",label:"Automatic"}].concat(candidates.map(modelOption)),
      onChange:function(v){util.edit=v;util.dirty=true;util.tests={};util.error="";bump("utility");}
    });
    var progress=all.length?pill(passed+"/"+all.length+" passed",passed===all.length?"ccas-ok":""):null;
    if(progress) progress.setAttribute("role","status");
    var testsText=add(el("div","ccas-text"),
      add(el("div","ccas-inline ccas-summary"),el("span","ccas-title","Scenario tests"),progress),
      all.length?null:el("span","ccas-muted","The local server returned no scenario tests, so a model cannot be verified or saved."));
    var runAll=button(util.running?"Testing…":"Run all","run-all",function(){runTests(all.map(function(c){return c.id;}));},{busy:util.running||util.saving,disabled:!all.length});
    add(card,
      add(el("div","ccas-row"),rowText("Model","Changing the model clears its test results."),model),
      add(el("div","ccas-block"),
        add(el("div","ccas-bar"),testsText,runAll),
        all.length?add.apply(null,[el("div","ccas-list ccas-rows")].concat(all.map(caseRow))):null));
    add(card,add(el("div","ccas-row"),
      util.error?errorLine(util.error):el("div","ccas-muted",ready||!all.length?"":"Every scenario must pass before you can save."),
      u.source==="configured"?button("Use automatic","utility-auto",function(){saveUtility("");},{busy:util.saving||util.running}):null,
      button(util.saving?"Saving…":"Save","utility-save",function(){saveUtility(util.edit);},{primary:true,disabled:!ready,busy:util.saving})));
    return section;
  }

  // ── Default model and Auto-Review classifier ──
  // One model dropdown with its note. o.chosen is "" for Automatic, and o.auto is the model
  // that Automatic stands for, when known.
  function modelPicker(d,o){
    var node=el("div","ccas-default"), list=d&&Array.isArray(d.candidates)?d.candidates:[];
    if(!list.length) return add(node,dropdown({
      label:o.label,cls:"ccas-dd-default",disabled:true,options:[],
      display:d?"No models configured":state?"Not available":stateError?"Local server unavailable":"Loading…"
    }));
    var known=!o.chosen||!!candidate(d,o.chosen), current=o.chosen?candidate(d,o.chosen)||candidate(d,d.modelId):o.auto;
    var note=o.saving?"Saving…":!known?"Chosen model unavailable":o.chosen?"":"Automatic";
    var status=o.error?errorLine(o.error):note?el("span","ccas-muted",note):null;
    if(status&&!o.error) status.setAttribute("role","status");
    if(o.error) status.title=o.error;
    return add(node,status,dropdown({
      label:o.label,
      cls:"ccas-dd-default",
      busy:o.busy,
      value:known?o.chosen:undefined,
      display:current?modelLabel(current):"",
      options:[{value:"",label:"Automatic"+(o.auto?" — "+(o.auto.displayName||o.auto.modelId):"")}].concat(list.map(modelOption)),
      onChange:o.onChange
    }));
  }
  function candidate(d,id){return (d&&d.candidates||[]).filter(function(c){return c.modelId===id;})[0];}
  function checkResolution(res){
    if(!res||res.ok===false||!Array.isArray(res.candidates)) throw new Error(res&&res.error?res.error:"The local server did not confirm the save.");
    saveSeq++;
    return res;
  }
  function saveDefault(modelId){
    if(def.pending!==null) return;
    def.pending=modelId;def.error="";bump("default");
    api("/ccursor/default-model","POST",{modelId:modelId}).then(function(res){
      state.defaultModel=checkResolution(res);
      toast("Default model"+(modelId?" saved.":" set to automatic."));
    }).catch(function(e){
      def.error="Could not save: "+message(e);
    }).then(function(){
      def.pending=null;bump("default");
    });
  }
  function buildDefault(){
    var d=state&&state.defaultModel, saving=def.pending!==null;
    // Automatic for new agents is the first enabled model.
    var first=d&&(d.configuredModelId?(d.candidates||[]).filter(function(c){return c.enabled!==false;})[0]:candidate(d,d.modelId));
    var node=modelPicker(d,{label:"Default model",chosen:saving?def.pending:d&&d.configuredModelId||"",auto:first,saving:saving,busy:saving,error:def.error,onChange:saveDefault});
    node.className="ccas ccas-default";
    return node;
  }

  function autoBase(){
    var d=state&&state.autoReviewModel||{};
    return {modelId:d.configuredModelId||"",endpoint:d.configuredModelId&&d.endpoint||""};
  }
  function autoDraft(){return auto.draft||autoBase();}
  // What is tested and saved. The server compares endpoints without trailing slashes.
  function autoPair(form){return form.modelId?{modelId:form.modelId,endpoint:form.endpoint.trim().replace(/\\/+$/,"")}:{modelId:""};}
  function autoDirty(){return !same(autoPair(autoDraft()),autoPair(autoBase()));}
  function autoReady(){return autoDirty()&&!auto.testing&&!auto.saving&&(!autoDraft().modelId||!!auto.test&&auto.test.ok===true);}
  function editAuto(next){
    auto.draft=same(next,autoBase())?null:next;
    auto.test=null;auto.error="";
  }
  function testAuto(){
    if(auto.testing||auto.saving) return;
    var pair=autoPair(autoDraft());
    auto.testing=true;auto.test=null;auto.error="";bump("auto");
    api("/ccursor/auto-review-model/test","POST",pair).catch(function(e){return {ok:false,error:message(e)};}).then(function(res){
      auto.testing=false;
      if(same(pair,autoPair(autoDraft()))) auto.test=res||{};
      bump("auto");
    });
  }
  function saveAuto(){
    if(!autoReady()) return;
    var pair=autoPair(autoDraft());
    auto.saving=true;auto.error="";bump("auto");
    api("/ccursor/auto-review-model","POST",pair).then(function(res){
      state.autoReviewModel=checkResolution(res);
      if(same(pair,autoPair(autoDraft()))){auto.draft=null;auto.test=null;}
      toast("Classifier model"+(pair.modelId?" saved.":" set to automatic."));
    }).catch(function(e){
      auto.error="Could not save: "+message(e);
    }).then(function(){
      auto.saving=false;bump("auto");
    });
  }
  function autoStatus(){
    var t=auto.test, d=state.autoReviewModel;
    if(auto.error) return {error:true,text:auto.error};
    if(t&&!t.ok) return {error:true,text:"Test failed: "+(t.error||"The local server gave no reason.")};
    if(t) return {ok:true,text:["OK",MODES[t.mode],t.decision&&"sample decision "+t.decision].filter(Boolean).join(" · ")};
    if(!autoDirty()) return {text:MODES[d.mode]||""};
    return {text:autoDraft().modelId?"Test this model and endpoint before saving.":"Unsaved changes"};
  }
  function buildAuto(){
    var section=sectionShell("Auto-Review"), card=section.children[1], d=state&&state.autoReviewModel;
    var form=autoDraft(), busy=auto.testing||auto.saving;
    auto.sync=null;
    add(card,add(el("div","ccas-row"),
      rowText("Classifier model","Small model Auto-review uses to decide whether a tool action can run without asking. Pick a fast model (for example clef or a flash model)."),
      modelPicker(d,{label:"Classifier model",chosen:form.modelId,auto:d&&!d.configuredModelId?candidate(d,d.modelId):null,busy:busy,onChange:function(v){
        var base=autoBase();
        editAuto({modelId:v,endpoint:v===base.modelId?base.endpoint:""});
        bump("auto");
      }})));
    if(!d||!Array.isArray(d.candidates)||!d.candidates.length) return section;
    if(form.modelId){
      var input=textInput("Endpoint",form.endpoint,function(v){
        editAuto({modelId:form.modelId,endpoint:v});
        auto.sync();
      },{placeholder:form.modelId===d.modelId&&d.defaultEndpoint||"Provider default endpoint"});
      input.className="ccas-input ccas-endpoint";
      input.readOnly=auto.saving;
      add(card,add(el("div","ccas-row"),rowText("Endpoint","Leave empty to use the provider default."),input));
    }
    var status=el("div"), save=button(auto.saving?"Saving…":"Save","auto-save",saveAuto,{primary:true,busy:auto.saving});
    // Typing must not rebuild the panel, so it updates these two nodes in place.
    auto.sync=function(){
      var now=autoStatus();
      status.className=now.error?"ccas-error":now.ok?"ccas-ok":"ccas-muted";
      status.setAttribute("role",now.error?"alert":"status");
      if(status.textContent!==now.text) status.textContent=now.text;
      save.disabled=!auto.saving&&!autoReady();
    };
    auto.sync();
    return add(section,add(card,add(el("div","ccas-row"),status,
      form.modelId?button(auto.testing?"Testing…":"Test","auto-test",testAuto,{busy:busy}):null,
      save)));
  }

  // ── Agent Harness ──
  // Used when the server sends no harness list, or leaves out a description.
  var HARNESS_FALLBACK=[
    {id:"cursor",name:"Cursor Agent Harness",description:"Cursor's own agent, running your BYOK models."},
    {id:"ccursor",name:"CCursor",description:"Built-in agent loop. Works with any BYOK model.",available:true,installed:true}
  ];
  var HARNESS_PILLS={cursor:"Default",ccursor:"Legacy"};
  function harnessPosting(){return harness.pending!==null||harness.action!==null;}
  // Installs the server reports but this page did not start, for example from another window.
  function harnessInstalling(){return harness.data&&harnessList().filter(function(h){return h.installing===true;})[0]||null;}
  function harnessBusy(){return harnessPosting()||!!harnessInstalling();}
  function harnessList(){
    var data=harness.data;
    if(Array.isArray(data.harnesses)&&data.harnesses.length) return data.harnesses;
    return HARNESS_FALLBACK.map(function(h){return h.id==="cursor"?Object.assign({},h,data.cursorHarness):h;});
  }
  function harnessById(id){return harnessList().filter(function(h){return h.id===id;})[0]||null;}
  function harnessName(id){var h=harnessById(id);return h&&h.name||id;}
  function setHarness(next){
    var known=harness.data&&harness.data.harnesses;
    // A reply without the list must not shrink it to the fallback rows.
    if(known&&!next.harnesses) next=Object.assign({},next,{harnesses:known.map(function(h){return h.id==="cursor"?Object.assign({},h,next.cursorHarness):h;})});
    // Replies to an install also carry its result, which is not state.
    harness.data={mode:next.mode,cursorHarness:next.cursorHarness,harnesses:next.harnesses};
  }
  function fetchHarness(check){
    if(check===true&&!harness.checking) harness.wantCheck=true;
    // A running check returns the same state, so there is no need to read it twice.
    if(harness.loading||harness.checking||harnessPosting()) return;
    harness.loading=true;
    var seq=harness.seq, before=[harness.data,harness.error,harness.actionError], ok=false;
    api("/ccursor/harness").then(function(j){
      if(!j||!j.mode) throw new Error("Unexpected response from the local server.");
      if(seq!==harness.seq) return;
      // "Still using ..." is no longer true once the mode has changed elsewhere.
      if(harness.errorMode!==j.mode) harness.actionError="";
      setHarness(j);harness.error="";ok=true;
      // "Already installing" is no longer true once that install has ended.
      var blocker=harness.blocked&&harnessById(harness.blocked);
      if(blocker&&blocker.installing!==true){harness.blocked="";harness.actionError="";}
    }).catch(function(e){
      if(seq===harness.seq) harness.error=message(e);
    }).then(function(){
      harness.loading=false;
      // A switch, install or update started after this request, so what it read may be old.
      if(seq!==harness.seq){fetchHarness();return;}
      if(!same(before,[harness.data,harness.error,harness.actionError])) bump("harness");
      watchInstall();
      if(ok&&harness.wantCheck) checkHarness();
    });
  }
  // Asks the server to look up the newest versions. It can be slow and is never urgent, so a failure is not shown.
  function checkHarness(){
    if(harnessPosting()||!Array.isArray(harness.data.harnesses)||!harness.data.harnesses.length) return;
    var mine=harness.checking={}, before=[harness.data,harness.error];
    harness.wantCheck=false;
    api("/ccursor/harness/check","POST",{},30000).then(function(j){
      if(mine===harness.checking&&j&&j.mode){setHarness(j);harness.error="";}
    }).catch(function(){}).then(function(){
      // Superseded by a switch, install or update. The server has the new versions by now, so read them.
      if(mine!==harness.checking){fetchHarness();return;}
      harness.checking=null;
      if(!same(before,[harness.data,harness.error])) bump("harness");
      watchInstall();
    });
  }
  // The regular refresh is too slow to follow an install this page did not start.
  function watchInstall(){
    if(harness.watch||harnessPosting()||!harnessInstalling()) return;
    harness.watch=setTimeout(function(){
      harness.watch=null;
      if(findRoot()) fetchHarness();
    },3000);
  }
  function startHarnessAction(){
    harness.seq++;harness.checking=null;harness.actionError="";harness.errorMode=harness.data.mode;harness.blocked="";harness.note="";
    bump("harness");
  }
  function switchHarness(h){
    if(harnessBusy()) return;
    harness.pending=h.id;
    startHarnessAction();
    api("/ccursor/harness","POST",{mode:h.id}).then(function(j){
      if(!j||!j.mode) throw new Error("The local server did not confirm the change.");
      setHarness(j);harness.error="";
    }).catch(function(e){
      var mode=harness.data.mode;
      // A refusal carries the current list, which says why on the row itself.
      if(e&&e.body&&e.body.harnesses) setHarness(Object.assign({},e.body,{mode:mode}));
      harness.actionError="Could not switch to "+h.name+": "+message(e).replace(/[.\\s]+$/,"")+". Still using "+harnessName(mode)+".";
    }).then(function(){
      harness.pending=null;bump("harness");watchInstall();
    });
  }
  function cursorUpdateNote(j){
    var to=j.toVersion||j.version;
    return (j.updated?"Updated"+(to?" to "+to:""):"Already up to date")+(j.restartRequired?". Restart Cursor to finish.":".")+(j.message?" "+j.message:"");
  }
  function installNote(h,j,installed){
    if(j.alreadyUpToDate) return h.name+" is already up to date.";
    if(installed&&j.action!=="installed") return "Updated "+h.name+(j.version?" to "+j.version:"")+".";
    return "Installed "+h.name+(j.version?" "+j.version:"")+".";
  }
  // Installs or updates one harness. Cursor's own has a separate endpoint and can need a restart.
  function installHarness(h){
    if(harnessBusy()) return;
    var cursor=h.id==="cursor", installed=harnessCondition(h)!=="missing", done=false;
    harness.action={id:h.id,name:h.name,installed:installed};
    startHarnessAction();
    (cursor?api("/ccursor/harness/update","POST",{}):api("/ccursor/harness/install","POST",{mode:h.id})).then(function(j){
      if(!j||j.ok===false){
        var failure=new Error(j&&j.error?j.error:"The "+(installed?"update":"install")+" did not complete.");
        failure.body=j;
        throw failure;
      }
      var next=cursor?j.state:j;
      if(next&&next.mode){setHarness(next);harness.error="";}
      if(cursor&&j.restartRequired) harness.restart=true;
      harness.note=cursor?cursorUpdateNote(j):installNote(h,j,installed);
      done=true;
    }).catch(function(e){
      if(e&&e.body&&e.body.harnesses) setHarness(Object.assign({mode:harness.data.mode},e.body));
      var now=harnessById(h.id);
      if(now&&now.installing===true) harness.blocked=h.id;
      harness.errorMode=harness.data.mode;
      harness.actionError="Could not "+(installed?"update ":"install ")+h.name+": "+message(e);
    }).then(function(){
      harness.action=null;bump("harness");watchInstall();
      if(done) checkHarness();
    });
  }
  // "ready" and "unknown" can be chosen; the server refuses the others.
  function harnessCondition(h){
    if(h.installed===false) return "missing";
    if(h.compatibility==="incompatible"||h.compatible===false) return "incompatible";
    if(h.available===false) return h.installed===true?"unavailable":"missing";
    return typeof h.available==="boolean"||typeof h.installed==="boolean"?"ready":"unknown";
  }
  function incompatibleText(h){
    var need=norm(h.requiredCursor), least=/^(?:>=)?\\s*([^\\s<>=^~|]+)$/.exec(need);
    if(!need) return h.detail||"Does not work with this version of Cursor.";
    return "Needs Cursor "+(least?least[1]+" or later":need)+"."+(h.ideVersion?" You have "+h.ideVersion+".":"");
  }
  // What the row's button says while this harness is being installed or updated, or "".
  function harnessWork(h){
    var a=harness.action;
    if(a&&a.id===h.id) return a.installed?"Updating…":"Installing…";
    return h.installing===true?(h.installed===true?"Updating…":"Installing…"):"";
  }
  // Which button the row offers: "Install", "Update" or "".
  function harnessOffer(h,condition,selected){
    if(condition==="missing") return h.installable===true?"Install":"";
    if(h.updateSupported===false||h.updateAvailable===false||(condition!=="ready"&&condition!=="incompatible")) return "";
    // The server answers "already up to date" when it does not know of a newer version.
    if(h.id==="cursor") return h.updateAvailable===true||selected?"Update":"";
    return h.installable===true?"Update":"";
  }
  // How many of the listed harnesses are on this machine, or only how many there are while the server does not say.
  function harnessCount(){
    var list=harnessList(), known=list.every(function(h){return harnessCondition(h)!=="unknown";});
    if(!known) return list.length+" harnesses";
    return list.filter(function(h){return harnessCondition(h)!=="missing";}).length+" of "+list.length+" installed";
  }
  function harnessRow(h,index){
    var condition=harnessCondition(h), selected=harness.data.mode===h.id, switching=harness.pending===h.id;
    var open=condition==="ready"||condition==="unknown", work=harnessWork(h), offer=harnessOffer(h,condition,selected);
    var broken=selected&&(condition==="missing"||condition==="unavailable");
    var known=HARNESS_FALLBACK.filter(function(f){return f.id===h.id;})[0];
    var description=h.description||known&&known.description, described=[];
    function part(node,name){
      node.id="ccas-harness-"+index+"-"+name;
      described.push(node.id);
      return node;
    }

    // aria-disabled goes on the radio only. On the row it would also apply to the Install button.
    var row=el("div","ccas-choice"+(h.id==="cursor"&&index===0?" ccas-lead":"")+(selected?" ccas-on":open?"":" ccas-off"));
    var input=el("input","ccas-radio");
    input.type="radio";
    input.name="ccas-harness-mode";
    input.checked=selected;
    input.setAttribute("aria-label",h.name);
    input.setAttribute("data-ccas-focus","harness-"+h.id);
    if((!open&&!selected)||harnessBusy()) input.setAttribute("aria-disabled","true");
    // Space and a click on the label both arrive here. Cancelling keeps the old radio checked until the server confirms.
    input.addEventListener("click",function(e){
      e.preventDefault();
      if(open&&!selected) switchHarness(h);
    });
    var mark="harness-"+h.id;
    var head=add(el("span","ccas-name"),icon(ICONS[mark]?mark:"harness-other",16),
      add(el("span","ccas-inline ccas-summary"),el("span","ccas-title",h.name),HARNESS_PILLS[h.id]?part(pill(HARNESS_PILLS[h.id]),"pill"):null));
    add(row,add(el("label","ccas-pick"),input,head,description?part(el("span","ccas-muted",description),"about"):null));

    // Beside the name. Outside the label, like the footer, so that a click on it does not switch.
    var status=switching?"Switching…":condition==="missing"?(work?"":"Not installed"):condition==="unavailable"?"Unavailable":condition==="unknown"?"Status unknown":selected?"":h.version;
    if(status) add(row,add(el("div","ccas-found"),part(el("span",broken?"ccas-error":"ccas-muted",status),"status")));

    var about=el("div","ccas-text"), more=el("div","ccas-text");
    if(condition==="incompatible") add(more,el("span","ccas-error",incompatibleText(h)));
    else if((condition==="missing"||condition==="unavailable")&&!work){
      // Without an Install button the command is the only way forward, so it is shown in full. \\x60 is the code quote.
      var detail=norm(h.detail).replace(/\\x60/g,""), hint=offer!=="Install"&&detail.indexOf(norm(h.installHint))===-1?h.installHint:"";
      if(detail||hint) add(more,add(el("div","ccas-inline ccas-muted ccas-copyable"),
        detail?el("span","",detail):null,
        hint?el("span","",hint):null));
    }else if(selected&&h.detail&&condition!=="missing") add(more,el("span","ccas-muted",h.detail));
    if(selected&&h.version&&condition!=="missing"){
      // Until Cursor restarts, the old version may still be the one running.
      var current=h.updateSupported!==false&&h.updateAvailable===false&&!work&&!(h.id==="cursor"&&harness.restart);
      add(more,el("span","ccas-muted","Version "+h.version+(current?", up to date":"")));
    }
    if(more.children.length) add(about,part(more,"more"));
    if(offer==="Update"&&h.updateAvailable===true&&h.latestVersion) add(about,part(el("span","ccas-muted",h.latestVersion+" available"),"latest"));

    var foot=el("div","ccas-foot");
    if(about.children.length) add(foot,about);
    if(offer||work){
      // One key for both buttons, so that focus stays when Install turns into Update.
      var act=button(work||offer,"harness-act-"+h.id,function(){installHarness(h);},{busy:harnessBusy()});
      act.className="ccas-btn ccas-act"+(condition==="missing"?" ccas-primary":"")+(work?" ccas-working":"");
      act.setAttribute("aria-label",(condition==="missing"?"Install ":"Update ")+h.name);
      if(condition==="missing"&&h.installHint) act.title="To install it yourself: "+h.installHint;
      add(foot,act);
    }
    if(foot.children.length) add(row,foot);

    if(open&&!selected) described.push("ccas-harness-hint");
    if(described.length) input.setAttribute("aria-describedby",described.join(" "));
    return row;
  }
  // Arrows only move focus here, because choosing changes the running agent at once. Space chooses.
  function harnessArrows(group,e){
    var step={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[e.key];
    if(!step||e.ctrlKey||e.metaKey||e.altKey) return;
    var radios=Array.from(group.querySelectorAll("input")), at=radios.indexOf(e.target);
    if(at===-1) return;
    e.preventDefault();
    radios[(at+step+radios.length)%radios.length].focus();
  }
  function harnessBody(){
    var body=el("div","ccas-rows ccas-roster");
    if(!harness.data){
      var failed=harness.error;
      var row=add(el("div","ccas-row"),el("div",failed?"ccas-error":"ccas-muted",
        failed?"Could not load the agent harness: "+harness.error:"Loading…"));
      if(failed) add(row,button("Retry","harness-retry",fetchHarness,{}));
      return add(body,row);
    }
    var hint=el("span","","Press Space to switch.");
    hint.id="ccas-harness-hint";
    hint.hidden=true;
    var group=el("div","ccas-grid");
    group.setAttribute("role","radiogroup");
    group.setAttribute("aria-label","Agent harness");
    group.addEventListener("keydown",function(e){harnessArrows(group,e);});
    harnessList().forEach(function(h,i){add(group,harnessRow(h,i));});
    return add(body,add(el("div","ccas-row"),el("div","ccas-muted","Choose which agent drives your BYOK models."),el("div","ccas-muted ccas-count",harnessCount()),hint),group);
  }
  function harnessProgress(){
    if(harness.pending!==null) return "Switching to "+harnessName(harness.pending)+"…";
    var h=harness.action||harnessInstalling();
    return h?(h.installed===true?"Updating ":"Installing ")+h.name+"…":"";
  }
  function harnessMessages(){
    if(!harness.data) return [];
    var mode=harness.data.mode, current=harnessById(mode), condition=current&&harnessCondition(current);
    return [
      harness.actionError,
      harness.note,
      !current?"Active harness: "+mode+", not supported by this version.":
        condition==="missing"?current.name+" is selected but not installed. Install it or choose another harness.":
        condition==="unavailable"?current.name+" is selected but unavailable. Choose another harness.":"",
      harness.error?"Could not refresh harness status. Showing the last known state.":""
    ].filter(Boolean);
  }
  function syncHarnessStatus(node){
    // An error from the server need not end in a period, so add one before the next sentence.
    var text=harnessMessages().reduce(function(all,next){return all?all+(/[.!?…]$/.test(all)?" ":". ")+next:next;},"");
    var failed=!!(harness.data&&(harness.actionError||harness.error));
    var current=harness.data&&harnessById(harness.data.mode), condition=current&&harnessCondition(current);
    var broken=condition==="missing"||condition==="unavailable";
    var busy=!!harness.data&&harnessBusy()&&!harness.actionError;
    if(busy) text=harnessProgress();
    // A switch is quick and its row already shows it, so that text is only announced.
    node.className="ccas-status"+(!busy&&(failed||broken)?" ccas-error":"")+(busy&&harness.pending!==null?" ccas-sr":"");
    node.setAttribute("role",failed&&!busy?"alert":"status");
    if(node.textContent!==text) node.textContent=text;
  }
  // The section and its status node stay in place, so that screen readers announce a changed text. Only the body is replaced.
  function buildHarness(){
    var body=harnessBody(), view=harnessView;
    if(!view){
      view=harnessView={section:sectionShell("Agent Harness"),body:body,status:el("div")};
      view.section.children[1].className+=" ccas-clip";
      add(view.section.children[1],body,view.status);
    }else{
      var old=view.body;
      old.parentNode.insertBefore(body,old);
      restoreFocus(old,body);
      if(old.contains(document.activeElement)){
        // The focused button is gone: Install or Update when it finished, Retry when it worked.
        var radios=Array.from(body.querySelectorAll("input")), key=document.activeElement.getAttribute("data-ccas-focus"), owner=harnessById(key.replace("harness-act-",""));
        var usable=owner&&/^(ready|unknown)$/.test(harnessCondition(owner));
        var next=radios.filter(function(r){return usable?r.getAttribute("data-ccas-focus")==="harness-"+owner.id:r.checked;})[0]||radios[0];
        if(next) next.focus({preventScroll:true});
      }
      old.parentNode.removeChild(old);
      view.body=body;
    }
    syncHarnessStatus(view.status);
    return view.section;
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
      if(LABELS.indexOf(own)!==-1&&!found[own]&&!all[i].closest("[data-ccas-panel]")) found[own]=all[i];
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
  function nativeControls(node,selector){
    return Array.from(node.querySelectorAll(selector)).filter(function(c){return !c.closest("[data-ccas-panel]");});
  }
  // The row of one setting, or null when the match would take in another setting too.
  function findOwnRow(root,labels,name){
    var label=labels[name];
    function single(n){
      return n!==root&&!LABELS.some(function(other){return other!==name&&labels[other]&&n.contains(labels[other]);})
        &&nativeControls(n,'[role="switch"]').length<2&&nativeControls(n,'[role="switch"],[role="combobox"],button').length<3;
    }
    if(!label) return null;
    for(var row=label.parentElement;row&&single(row);row=row.parentElement){
      if(!nativeControls(row,'[role="switch"],[role="checkbox"],[role="combobox"],input,button').length) continue;
      while(single(row.parentElement)){
        var cs=getComputedStyle(row.parentElement);
        if(cs.display.indexOf("flex")===-1||cs.flexDirection.indexOf("row")!==0) break;
        row=row.parentElement;
      }
      return row;
    }
    return null;
  }
  function nativeSwitch(root,labels,name){
    var row=findOwnRow(root,labels,name);
    return row&&nativeControls(row,'[role="switch"]')[0]||null;
  }
  function isOn(control){return control.getAttribute("aria-checked")==="true"||control.getAttribute("data-state")==="checked";}
  // Shows a native switch change in Web Tools; does nothing while the shown state is current.
  function readNative(root,labels){
    var next={};
    WEB_ROWS.forEach(function(name){
      var control=nativeSwitch(root,labels,name);
      next[name]=control?isOn(control):null;
    });
    if(!same(next,native)){native=next;rev.web++;}
  }
  function setHidden(nodes){
    document.querySelectorAll("[data-ccas-hidden]").forEach(function(n){if(nodes.indexOf(n)===-1)n.removeAttribute("data-ccas-hidden");});
    nodes.forEach(function(n){if(n&&n.getAttribute("data-ccas-hidden")===null)n.setAttribute("data-ccas-hidden","");});
  }
  // Hides the native nodes and returns the Default Model control that ours replaces.
  function hideNative(root,labels){
    var row=findOwnRow(root,labels,DEFAULT_ROW);
    var control=row&&(nativeControls(row,'[role="combobox"],[aria-haspopup]')[0]||nativeControls(row,"button").pop());
    setHidden(HIDDEN_ROWS.map(function(name){return findOwnRow(root,labels,name);}).concat([control]));
    return control;
  }
  function solid(color){return !!color&&color!=="transparent"&&!/^rgba\\(.*,\\s*0\\)$|\\/\\s*0\\)$/.test(color);}
  // Reads the look of the native rows, card, heading and switches as CSS variables.
  // Anything that cannot be read falls back to the defaults in CSS.
  function measure(root,labels,rows,section){
    var vars={}, heading=labels[CONTEXT_SECTION];
    // A hovered row shows its hover colour, so read the other one.
    var name=[SEARCH_ROW,FETCH_ROW].filter(function(n){return rows[n];}).sort(function(a,b){return rows[a].matches(":hover")-rows[b].matches(":hover");})[0];
    var label=labels[name], row=rows[name];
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
      // What the user sees is every background from the row down to the card, so copy them all.
      var layers=[];
      for(var n=row;n&&n!==root&&!card&&!(heading&&n.contains(heading));n=n.parentElement){
        var cs=getComputedStyle(n), edge=parseFloat(cs.borderTopWidth)>0, image=!!cs.backgroundImage&&cs.backgroundImage!=="none";
        if(image) layers.push(cs.backgroundImage);
        if(solid(cs.backgroundColor)) layers.push(cs.backgroundColor);
        if(!(parseFloat(cs.borderTopLeftRadius)>0)||!(edge||image||solid(cs.backgroundColor)||(cs.boxShadow&&cs.boxShadow!=="none"))) continue;
        card=n.getBoundingClientRect();
        put("card-bg",layers.map(function(layer,i){return i<layers.length-1&&layer.indexOf("(")>0&&/^(rgb|hsl|color|lab|lch|ok)/.test(layer)?"linear-gradient("+layer+","+layer+")":layer;}).join(",")||"transparent");
        put("card-border",edge?cs.borderTopWidth+" "+cs.borderTopStyle+" "+cs.borderTopColor:"0");
        put("card-radius",cs.borderTopLeftRadius);
        put("card-shadow",cs.boxShadow);
        // The label offset is split into card padding and row padding, so dividers end where native ones do.
        var pad=n===row?0:parseFloat(cs.paddingLeft)||0, inset=label.getBoundingClientRect().left-card.left-(parseFloat(cs.borderLeftWidth)||0)-pad;
        if(inset>=0&&inset+pad>=8&&inset+pad<=24){
          put("row-x",inset+"px");
          if(n!==row) put("card-pad",[cs.paddingTop,cs.paddingRight,cs.paddingBottom,cs.paddingLeft].join(" "));
        }
      }
      if(heading&&card){
        var hr=heading.getBoundingClientRect(), hs=getComputedStyle(heading);
        putPx("heading-x",hr.left+parseFloat(hs.paddingLeft)-card.left,0,24);
        putPx("heading-gap",card.top-hr.bottom+parseFloat(hs.paddingBottom),4,24);
      }
    }
    if(heading) putText("heading","heading-color",heading);
    if(section){
      var ss=getComputedStyle(section);
      ["margin-top","margin-bottom","padding-top","padding-bottom","padding-left","padding-right"].forEach(function(k){
        vars[k]=ss[k.replace(/-(.)/,function(_,c){return c.toUpperCase();})]||"0px";
      });
      if(heading) putPx("heading-top",heading.getBoundingClientRect().top+(parseFloat(getComputedStyle(heading).paddingTop)||0)
        -section.getBoundingClientRect().top-(parseFloat(ss.borderTopWidth)||0)-(parseFloat(ss.paddingTop)||0),0,40);
    }
    var switches=Array.from(root.querySelectorAll('[role="switch"]')).filter(function(s){return !s.closest("[data-ccas-panel]");});
    switches.forEach(function(s){
      var on=isOn(s);
      [s].concat(Array.from(s.querySelectorAll("*"))).some(function(track){
        var r=track.getBoundingClientRect(), bg=getComputedStyle(track).backgroundColor;
        if(!solid(bg)||r.width<20||r.width>48||r.height<12||r.height>28||r.width<r.height*1.3) return false;
        put(on?"switch-on":"switch-off",bg);
        put("switch-w",r.width+"px");put("switch-h",r.height+"px");
        return true;
      });
    });
    if(row&&heading&&switches.length&&!row.matches(":hover")) look=vars;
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
      // buildHarness updates its own section instead of returning a new one.
      if(p&&p.node!==fresh&&p.node.parentNode){
        p.node.parentNode.insertBefore(fresh,p.node);
        restoreFocus(p.node,fresh);
        drop(kind);
      }
      p=panels[kind]={node:fresh,rev:rev[kind],style:p&&p.node===fresh?p.style:undefined};
    }
    if(!same(p.style,style)){
      for(var k in style) p.node.style.setProperty(k,style[k]);
      p.style=style;
    }
    if(p.node.parentNode!==parent||p.node.nextElementSibling!==before) parent.insertBefore(p.node,before);
  }
  // Where the new sections go, and the native section whose spacing they copy.
  function findPlace(root,labels){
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
    return {parent:parent,before:before,section:section};
  }
  function render(){
    if(!document.body) return;
    if(openDropdown&&!openDropdown.wrap.isConnected) openDropdown.close();
    var root=findRoot();
    if(!root){
      if(pageOpen){pageOpen=false;look=null;shown={};rev.web++;rev.auto++;rev.harness++;rev["default"]++;def.error="";auto.error="";harness.error="";harness.actionError="";harness.blocked="";harness.note="";harness.restart=false;harness.wantCheck=true;if(auto.test&&!auto.test.ok)auto.test=null;}
      setHidden([]);
      drop("harness");drop("web");drop("utility");drop("auto");drop("default");
      return;
    }
    if(!pageOpen){pageOpen=true;fetchState();fetchHarness();}
    var labels=findLabels(root), place=findPlace(root,labels), rows={};
    rows[SEARCH_ROW]=findRow(root,labels[SEARCH_ROW],labels[FETCH_ROW]);
    rows[FETCH_ROW]=findRow(root,labels[FETCH_ROW],labels[SEARCH_ROW]);
    // Hidden rows have no size, so show them while measuring. Nothing is painted before
    // hideNative below hides them again.
    if(!look) setHidden([]);
    var vars=look||measure(root,labels,rows,place.section);
    readNative(root,labels);
    mountPanel("auto",buildAuto,place.parent,place.before,vars);
    mountPanel("web",buildWeb,place.parent,panels.auto.node,vars);
    mountPanel("utility",buildUtility,place.parent,panels.web.node,vars);
    mountPanel("harness",buildHarness,place.parent,panels.utility.node,vars);
    var control=hideNative(root,labels);
    if(!control){drop("default");return;}
    // Only the colours and sizes: the rest of vars is the spacing of a whole section.
    var controlVars={}, mounted=panels["default"]&&panels["default"].node;
    for(var k in vars) if(k.indexOf("--")===0) controlVars[k]=vars[k];
    // Any place next to the native control is fine; moving ours would drop its focus.
    mountPanel("default",buildDefault,control.parentNode,(mounted&&mounted.parentNode===control.parentNode?mounted:control).nextElementSibling,controlVars);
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
    window.addEventListener("focus",function(){if(findRoot()){fetchState();fetchHarness(true);}});
    setInterval(function(){if(findRoot()){fetchState();fetchHarness();}},60000);
    // Hiding at once, not in the delayed render, keeps the native nodes from flashing.
    new MutationObserver(function(){
      var root=findRoot();
      if(root) hideNative(root,findLabels(root));
      schedule();
    }).observe(document.body,{childList:true,subtree:true,characterData:true});
    new MutationObserver(schedule).observe(document.body,{attributes:true,attributeFilter:["aria-checked","data-state"],subtree:true});
    // A theme switch only changes attributes here; measure again once its colour transitions end.
    var theme=new MutationObserver(function(){setTimeout(function(){look=null;schedule();},300);});
    [document.documentElement,document.body].forEach(function(n){if(n)theme.observe(n,{attributes:true,attributeFilter:["class","style","data-theme"]});});
    render();
  }
  if(document.body) start();else document.addEventListener("DOMContentLoaded",start);
})();`;

export const AGENTS_SETTINGS_SCRIPT = SCRIPT_TEMPLATE;

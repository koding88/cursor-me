/** Webview CSS — VS Code 主题变量适配 */
export const styles = /* css */ `
  :root {
    --ui-border: var(--vscode-widget-border, var(--vscode-sideBarSectionHeader-border, rgba(128, 128, 128, 0.28)));
    --ui-surface: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
    --ui-muted: var(--vscode-descriptionForeground, rgba(204, 204, 204, 0.65));
    --ui-radius: 6px;
    --ui-control-height: 28px;

    /* Icon tones, one meaning each. All pass 4.5:1 on the matching theme background. */
    --tone-orange: #e8926b; /* create, bring your own key */
    --tone-green: #4fc78e;  /* running, success */
    --tone-teal: #52bfb2;   /* fetch, data files */
    --tone-blue: #72b4f7;   /* server, search */
    --tone-cyan: #5fc4dd;   /* links, downloads, context */
    --tone-violet: #b59bf2; /* models */
    --tone-pink: #e893bd;   /* reasoning, routes */
    --tone-amber: #dfb354;  /* speed, credentials */
    --tone-red: var(--vscode-errorForeground, #f48771);
  }
  body.vscode-light, body.vscode-high-contrast-light {
    --tone-orange: #b0502a;
    --tone-green: #1c7a4c;
    --tone-teal: #0d7168;
    --tone-blue: #1d69b8;
    --tone-cyan: #0b6f86;
    --tone-violet: #6a48c0;
    --tone-pink: #ab3573;
    --tone-amber: #855d00;
  }
  .icon { display: inline-block; flex: none; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; vertical-align: -0.2em; }
  .tone-orange { color: var(--tone-orange); }
  .tone-green { color: var(--tone-green); }
  .tone-teal { color: var(--tone-teal); }
  .tone-blue { color: var(--tone-blue); }
  .tone-cyan { color: var(--tone-cyan); }
  .tone-violet { color: var(--tone-violet); }
  .tone-pink { color: var(--tone-pink); }
  .tone-amber { color: var(--tone-amber); }
  .tone-red { color: var(--tone-red); }
  .truncate { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  * { box-sizing: border-box; }
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size, 12px); line-height: 1.4; color: var(--vscode-foreground); padding: 0 14px 20px; margin: 0; }
  h3 { font-size: 12px; font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--vscode-foreground); border-bottom: 1px solid var(--ui-border); padding: 0 0 6px; margin: 18px 0 8px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 8px; }
  .h3-title { display: inline-flex; align-items: center; gap: 7px; }
  h3 .h3-actions { display: flex; gap: 6px; align-items: center; }
  .section-version { display: inline-flex; align-items: center; gap: 4px; font-variant-numeric: tabular-nums; font-size: 10px; font-weight: 500; letter-spacing: 0; text-transform: none; color: var(--ui-muted); }

  button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: 1px solid transparent; padding: 0 10px; height: var(--ui-control-height); border-radius: 4px; cursor: pointer; font-size: 11px; font-weight: 500; font-family: inherit; transition: background-color 0.12s ease, border-color 0.12s ease, opacity 0.12s ease; white-space: nowrap; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.secondary { background: var(--vscode-button-secondaryBackground, transparent); color: var(--vscode-button-secondaryForeground, var(--vscode-foreground)); border-color: var(--ui-border); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button.danger { background: transparent; color: var(--vscode-errorForeground); padding: 0 6px; }
  button.danger:hover { background: var(--vscode-inputValidation-errorBackground, rgba(190, 17, 0, 0.14)); }
  button.ghost { background: transparent; color: var(--vscode-foreground); padding: 0 8px; opacity: 0.72; }
  button.ghost:hover { opacity: 1; background: var(--vscode-list-hoverBackground); }
  button.tiny { height: 24px; padding: 0 8px; font-size: 10.5px; border-radius: 4px; }
  button.icon-btn { width: 24px; height: 24px; padding: 0; background: transparent; color: var(--ui-muted); }
  button.icon-btn:hover { background: var(--vscode-list-hoverBackground); color: var(--vscode-foreground); }
  .inline-action .icon { margin-right: 3px; }
  .inline-action { white-space: nowrap; font-weight: 600; color: var(--vscode-foreground); }

  input:not([type=checkbox]):not([type=radio]), select, textarea { width: 100%; min-height: var(--ui-control-height); background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, var(--ui-border)); padding: 4px 8px; font-size: 11.5px; line-height: 1.35; border-radius: 4px; outline: none; font-family: var(--vscode-font-family); transition: border-color 0.12s ease, box-shadow 0.12s ease; }
  textarea { min-height: 52px; padding: 6px 8px; resize: vertical; }
  input:not([type=checkbox]):not([type=radio]):focus, select:focus, textarea:focus { border-color: var(--vscode-focusBorder); box-shadow: 0 0 0 1px var(--vscode-focusBorder); }
  input[type=radio], input[type=checkbox] { accent-color: var(--vscode-button-background); }
  input[type=radio]:focus-visible, input[type=checkbox]:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  input:not([type=checkbox]):not([type=radio])::placeholder, textarea::placeholder { color: var(--vscode-input-placeholderForeground); opacity: 0.8; }
  textarea.mono, input.mono { font-family: var(--vscode-editor-font-family, monospace); font-size: 11px; }
  /* 禁用态强调 - webview 默认 disabled 几乎无视觉差异。
     删除线表达"值保留但不生效"(如 Max Output Tokens 的 Off 开关) */
  input:not([type=checkbox]):not([type=radio]):disabled, select:disabled, textarea:disabled {
    opacity: 0.45;
    color: var(--vscode-disabledForeground, var(--ui-muted));
    border-style: dashed;
    text-decoration: line-through;
    cursor: not-allowed;
  }

  /* 移除 number input 的原生上下 spinner - 视觉冗余, 用户直接输入数字即可 */
  input[type=number] { -moz-appearance: textfield; }
  input[type=number]::-webkit-outer-spin-button,
  input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }

  /* CustomSelect - 完全 div 实现的下拉选择器 (原生 <select> 的展开 list 由浏览器接管无法样式化)
     trigger 的视觉与 <input> 完全一致, dropdown 自绘, 样式跟随 VS Code 主题 */
  .custom-select { position: relative; width: 100%; }
  .custom-select-trigger {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--ui-control-height);
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, var(--ui-border));
    padding: 4px 8px;
    font-size: 11.5px;
    border-radius: 4px;
    cursor: pointer;
    font-family: var(--vscode-font-family);
    font-weight: 400;
    text-align: left;
  }
  .custom-select-trigger:hover { border-color: var(--vscode-focusBorder); }
  .custom-select-trigger:focus { outline: none; border-color: var(--vscode-focusBorder); box-shadow: 0 0 0 1px var(--vscode-focusBorder); }
  .custom-select-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .custom-select-caret { display: inline-flex; opacity: 0.7; margin-left: 6px; transition: transform 0.15s ease; }
  .custom-select-caret.open { transform: rotate(180deg); }
  .custom-select-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 50;
    background: var(--vscode-quickInput-background, var(--vscode-editorWidget-background));
    border: 1px solid var(--ui-border);
    border-radius: 6px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
    max-height: 240px;
    overflow-y: auto;
    padding: 4px;
  }
  .custom-select-option {
    display: flex;
    justify-content: flex-start;
    gap: 7px;
    width: 100%;
    height: auto;
    border: none;
    background: transparent;
    text-align: left;
    padding: 6px 8px;
    font-size: 11.5px;
    font-weight: 400;
    cursor: pointer;
    color: var(--vscode-foreground);
    border-radius: 4px;
  }
  .custom-select-option.hover,
  .custom-select-option:hover { background: var(--vscode-list-hoverBackground); }
  .custom-select-option.selected {
    background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground);
  }
  .custom-select-option.selected .icon { color: inherit; }
  input.invalid, textarea.invalid { border-color: var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground)); }

  label { display: block; font-size: 11px; font-weight: 500; color: var(--ui-muted); opacity: 1; margin: 0 0 4px; text-transform: none; letter-spacing: 0; }
  .label-hint { display: inline-block; color: var(--ui-muted); font-weight: 400; font-size: 10px; }
  /* Label icons stay quiet until their field has focus */
  label > .icon { margin-right: 5px; }
  .field > label > .icon { opacity: 0.8; }
  .field:focus-within > label > .icon { opacity: 1; }
  .field:focus-within > label:not(.check) { color: var(--vscode-foreground); }
  .label-split { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 0; }
  .label-split > .icon { margin-top: 0.15em; }
  .required { color: var(--vscode-errorForeground); margin-left: 2px; }
  .row { display: flex; align-items: center; justify-content: space-between; padding: 4px 0; font-size: 12px; gap: 8px; }

  .status-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 7px; flex: 0 0 7px; background: var(--vscode-disabledForeground, #777); }
  .status-dot.online { background: var(--tone-green); }
  .status-dot.offline { background: var(--vscode-errorForeground, #f48771); }

  .acc { border: 1px solid var(--ui-border); border-radius: 8px; margin-bottom: 10px; background: var(--ui-surface); overflow: hidden; }
  .acc.dirty { border-color: var(--vscode-inputValidation-warningBorder, #cca700); }
  .acc-head { display: flex; align-items: center; gap: 8px; padding: 9px 10px; cursor: pointer; user-select: none; }
  .acc-head:hover { background: var(--vscode-list-hoverBackground); }
  .acc-caret { display: inline-flex; flex: none; color: var(--ui-muted); transition: transform 0.15s ease; }
  .acc-caret.open { transform: rotate(90deg); }
  .ptype { display: inline-flex; flex: 0 0 20px; }
  .ptype .ptype-item { display: none; }
  .brand-icon { display: inline-block; flex: none; vertical-align: middle; }
  .ptype.is-anthropic .ptype-anthropic,
  .ptype.is-openai .ptype-openai-chat,
  .ptype.is-openai-chat .ptype-openai-chat,
  .ptype.is-openai-responses .ptype-openai-responses,
  .ptype.is-gemini .ptype-gemini { display: block; }
  .acc-heading { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .acc-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .acc-title { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .acc-sub { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .acc-type { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 9.5px; text-transform: none; padding: 1px 5px; border-radius: 3px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); letter-spacing: 0; opacity: 0.9; }
  .acc-meta { font-variant-numeric: tabular-nums; font-size: 10px; color: var(--ui-muted); white-space: nowrap; }
  .acc-unsaved { font-size: 9.5px; font-weight: 500; color: var(--vscode-inputValidation-warningBorder, #cca700); white-space: nowrap; }
  .acc-head:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .acc-sort { margin: -8px -6px -8px auto; align-self: stretch; display: flex; flex-direction: column; justify-content: center; flex: 0 0 24px; }
  .sort-btn { width: 24px; height: 24px; padding: 0; background: transparent; border: none; color: var(--ui-muted); }
  .sort-btn:hover { color: var(--vscode-foreground); background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
  .acc-body { padding: 12px; border-top: 1px solid var(--ui-border); }
  .field { margin-bottom: 10px; }
  .field:last-child { margin-bottom: 0; }
  .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: start; }
  .field-inline { display: flex; align-items: center; gap: 6px; }
  .field-inline input { flex: 1; min-width: 0; }
  .err { color: var(--vscode-errorForeground); font-size: 10px; margin-top: 3px; }

  .autocomplete { position: relative; }
  .ac-input-wrap { display: flex; align-items: stretch; }
  .ac-input-wrap input { flex: 1; border-top-right-radius: 0; border-bottom-right-radius: 0; border-right: none; min-width: 0; }
  .ac-toggle { display: flex; align-items: center; justify-content: center; width: 28px; padding: 0; border: 1px solid var(--vscode-input-border, var(--ui-border)); border-left: none; border-radius: 0 4px 4px 0; background: var(--vscode-input-background); color: var(--vscode-foreground); cursor: pointer; opacity: 0.75; min-width: auto; height: auto; }
  .ac-toggle:hover { opacity: 1; background: var(--vscode-list-hoverBackground); }
  .ac-toggle-caret { display: inline-flex; transition: transform 0.15s ease; }
  .ac-toggle-caret.open { transform: rotate(180deg); }
  .ac-loading { display: flex; align-items: center; justify-content: center; padding: 12px 0; }
  @keyframes ac-spin { to { transform: rotate(360deg); } }
  .ac-spinner { width: 16px; height: 16px; border: 2px solid var(--ui-border); border-top-color: var(--vscode-focusBorder); border-radius: 50%; animation: ac-spin 0.6s linear infinite; }
  button .ac-spinner { width: 11px; height: 11px; border-color: color-mix(in srgb, currentColor 35%, transparent); border-top-color: currentColor; }
  .autocomplete-list { position: absolute; top: 100%; left: 0; right: 0; z-index: 20; background: var(--vscode-quickInput-background, var(--vscode-editorWidget-background)); border: 1px solid var(--ui-border); border-radius: 6px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); max-height: min(45vh, 280px); overflow-y: auto; margin-top: 4px; padding: 4px; }
  .autocomplete-item { padding: 5px 8px; cursor: pointer; font-size: 11px; border-bottom: none; border-radius: 4px; }
  .autocomplete-item:last-child { border-bottom: none; }
  .autocomplete-item:hover, .autocomplete-item.selected { background: var(--vscode-list-hoverBackground); }
  .autocomplete-item .ac-name { font-weight: 500; }
  .autocomplete-item .ac-id { font-family: var(--vscode-editor-font-family); font-size: 10px; color: var(--ui-muted); margin-top: 1px; }
  .autocomplete-item .ac-meta { font-size: 10px; color: var(--ui-muted); margin-top: 1px; }

  .cloud-list { display: flex; flex-direction: column; gap: 8px; }
  .cloud-card { border: 1px solid var(--ui-border); border-radius: 8px; padding: 10px; background: var(--ui-surface); }
  .cloud-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .cloud-glyph { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; border-radius: 7px; background: color-mix(in srgb, currentColor 10%, transparent); }
  .cloud-heading { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .cloud-name { font-size: 12px; font-weight: 600; }
  .cloud-sub { font-size: 10px; color: var(--ui-muted); line-height: 1.35; }
  .cloud-pill { display: inline-flex; align-items: center; gap: 4px; flex: none; font-size: 9.5px; font-weight: 500; color: var(--ui-muted); border: 1px solid var(--ui-border); border-radius: 999px; padding: 2px 7px; white-space: nowrap; }
  .cloud-pill.is-on { color: var(--tone-green); border-color: color-mix(in srgb, var(--tone-green) 40%, var(--ui-border)); background: color-mix(in srgb, var(--tone-green) 8%, transparent); }
  .cloud-pill .status-dot { margin: 0; width: 5px; height: 5px; flex-basis: 5px; }
  .cloud-account { display: flex; align-items: center; gap: 5px; margin-top: 7px; font-size: 10.5px; color: var(--ui-muted); overflow-wrap: anywhere; }
  .cloud-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; margin-top: 9px; }
  .cloud-actions button { height: 25px; font-size: 10px; }
  .cloud-models { margin-top: 8px; border-top: 1px solid var(--ui-border); padding-top: 6px; display: flex; flex-direction: column; gap: 3px; max-height: 220px; overflow-y: auto; }
  .cloud-model-row { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 2px 0; font-size: 10.5px; }
  .cloud-model-glyph { display: inline-flex; color: var(--ui-muted); flex: none; }
  .cloud-model-glyph.is-on { color: var(--tone-violet); }
  .cloud-model-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cloud-model-id { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--vscode-editor-font-family, monospace); font-size: 9.5px; color: var(--ui-muted); }
  .cloud-model-empty { font-size: 10px; color: var(--ui-muted); padding: 4px 0; }
  .cloud-pending { margin-top: 9px; padding: 8px 9px; border: 1px dashed color-mix(in srgb, var(--tone-blue) 45%, var(--ui-border)); border-radius: 6px; background: color-mix(in srgb, var(--tone-blue) 6%, transparent); }
  .cloud-pending-title { display: flex; align-items: center; gap: 7px; font-size: 11px; font-weight: 600; }
  .cloud-pending-title .ac-spinner { width: 12px; height: 12px; flex: none; }
  .cloud-pending-hint { margin-top: 5px; font-size: 10.5px; color: var(--ui-muted); line-height: 1.4; overflow-wrap: anywhere; }
  .cloud-device-code { margin-top: 7px; text-align: center; }
  .cloud-device-code code { display: inline-block; font-family: var(--vscode-editor-font-family, monospace); font-size: 17px; font-weight: 700; letter-spacing: 0.14em; padding: 5px 12px; border-radius: 6px; background: var(--vscode-editor-background); border: 1px solid var(--ui-border); }
  .cloud-pending-actions { display: flex; gap: 6px; margin-top: 8px; }
  .cloud-pending-actions button { height: 24px; font-size: 10px; }
  .cloud-cli-hint { margin-top: 7px; font-size: 10px; line-height: 1.45; color: var(--ui-muted); }
  .cloud-cli-hint code { font-family: var(--vscode-editor-font-family, monospace); font-size: 9.5px; padding: 1px 4px; border-radius: 3px; background: var(--vscode-editor-background); border: 1px solid var(--ui-border); }
  .cloud-key-form { margin-top: 9px; }
  .cloud-key-form .input-reveal input { height: 28px; font-size: 11px; }
  .cloud-key-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin-top: 7px; }
  .cloud-key-actions button { height: 25px; font-size: 10px; }

  .cloud-quota { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--ui-border); }
  .cloud-quota-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 6px; }
  .cloud-quota-plan { font-size: 10.5px; font-weight: 600; }
  .quota-refresh { height: 22px; padding: 0 6px; font-size: 10px; }
  .quota-row { margin-bottom: 7px; }
  .quota-row:last-child { margin-bottom: 0; }
  .quota-row-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 3px; }
  .quota-label { font-size: 10.5px; }
  .quota-reset { font-size: 9.5px; color: var(--ui-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .quota-bar-row { display: flex; align-items: center; gap: 7px; }
  .quota-track { flex: 1; height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--tone-blue) 18%, transparent); overflow: hidden; }
  .quota-fill { height: 100%; border-radius: 999px; background: var(--tone-blue); }
  .quota-pct { flex: none; min-width: 52px; text-align: right; font-size: 10px; color: var(--ui-muted); font-variant-numeric: tabular-nums; }
  .quota-note { font-size: 10px; color: var(--ui-muted); line-height: 1.4; margin-top: 5px; }
  .quota-note.is-error { color: var(--vscode-errorForeground, #f48771); }

  .utility-summary { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
  .utility-summary-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .utility-model-name { font-size: 11.5px; font-weight: 600; overflow-wrap: anywhere; }
  .utility-model-sub { font-size: 10px; color: var(--ui-muted); line-height: 1.4; }
  .utility-source { flex: none; font-size: 9.5px; color: var(--ui-muted); border: 1px solid var(--ui-border); border-radius: 999px; padding: 2px 7px; }
  .utility-summary button { flex: none; }
  .utility-resolved { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; margin: 2px 0 10px; font-size: 11px; color: var(--ui-muted); }
  .utility-resolved strong { color: var(--vscode-foreground); overflow-wrap: anywhere; }
  .utility-resolved-label { font-size: 10px; }
  .utility-resolved-src { font-size: 10px; }
  #utility-model-select:disabled { text-decoration: none; opacity: 0.7; border-style: solid; }
  .web-tools-summary { align-items: flex-start; }
  .wt-summary-lines { gap: 5px; }
  .wt-summary-line { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
  .wt-summary-label { flex: none; font-size: 10px; color: var(--ui-muted); min-width: 38px; }
  .wt-summary-none { font-size: 10.5px; color: var(--ui-muted); }
  .wt-summary-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 2px 7px; border-radius: 999px; border: 1px solid var(--ui-border); background: var(--ui-surface); font-size: 10px; line-height: 1.4; color: var(--vscode-foreground); }
  .wt-summary-chip .truncate { max-width: 150px; }
  .web-tools-summary > button { flex: none; margin-top: 1px; }

  .utility-tests { margin-top: 10px; }
  .utility-tests-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .utility-tests-title { font-size: 11px; font-weight: 600; }
  .utility-tests-status { margin-left: auto; font-size: 10px; color: var(--ui-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .utility-tests-head button { height: 24px; font-size: 10px; }
  .utility-tests-head button[aria-busy="true"] .when-idle,
  .utility-tests-head button:not([aria-busy="true"]) .when-busy { display: none; }
  .utility-progress { height: 4px; border-radius: 999px; background: color-mix(in srgb, var(--tone-blue) 18%, transparent); overflow: hidden; margin-bottom: 8px; }
  .utility-progress-fill { height: 100%; border-radius: 999px; background: var(--tone-blue); transform-origin: left center; transition: transform 0.25s ease; }
  .utility-cases { display: flex; flex-direction: column; gap: 6px; margin-bottom: 4px; }
  .utility-case { display: flex; align-items: flex-start; gap: 8px; border: 1px solid var(--ui-border); border-radius: 6px; padding: 7px 8px; background: var(--vscode-editor-background); }
  .utility-case.is-running { border-color: color-mix(in srgb, var(--tone-blue) 55%, var(--ui-border)); }
  .utility-case.is-passed { border-color: color-mix(in srgb, var(--tone-green) 50%, var(--ui-border)); }
  .utility-case.is-failed { border-color: color-mix(in srgb, var(--tone-red) 60%, var(--ui-border)); }
  .utility-case-mark { flex: none; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; margin-top: 1px; }
  .utility-case-mark .when-running,
  .utility-case-mark .when-passed,
  .utility-case-mark .when-failed,
  .utility-case-mark .when-idle { display: none; }
  .utility-case.is-running .utility-case-mark .when-running { display: inline-flex; }
  .utility-case.is-running .utility-case-mark .ac-spinner { width: 12px; height: 12px; border-width: 1.5px; }
  .utility-case.is-passed .utility-case-mark .when-passed { display: inline-flex; }
  .utility-case.is-failed .utility-case-mark .when-failed { display: inline-flex; }
  .utility-case.is-idle .utility-case-mark .when-idle,
  .utility-case.is-queued .utility-case-mark .when-idle { display: block; width: 10px; height: 10px; border: 1.5px solid var(--ui-border); border-radius: 3px; }
  .utility-case-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .utility-case-head { display: flex; align-items: baseline; gap: 6px; }
  .utility-case-title { font-size: 11px; font-weight: 600; }
  .utility-case-state { font-size: 9.5px; color: var(--ui-muted); white-space: nowrap; }
  .utility-case.is-passed .utility-case-state { color: var(--tone-green); }
  .utility-case.is-failed .utility-case-state { color: var(--vscode-errorForeground, #f48771); }
  .utility-case-desc { font-size: 10px; color: var(--ui-muted); line-height: 1.4; }
  .utility-case-detail { font-size: 10px; color: var(--vscode-foreground); line-height: 1.4; overflow-wrap: anywhere; margin-top: 2px; }
  .utility-case.is-failed .utility-case-detail { color: var(--vscode-errorForeground, #f48771); }
  .utility-case-test { flex: none; height: 24px; font-size: 10px; padding: 0 7px; margin-top: 1px; }
  .utility-dialog-actions { flex-wrap: wrap; align-items: center; }
  .utility-save-hint { margin-right: auto; font-size: 10px; color: var(--ui-muted); }
  .utility-save-hint.is-ready { color: var(--tone-green); }

  .models-section { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--ui-border); }
  .models-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .models-title { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; font-size: 11px; font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--vscode-foreground); }
  .models-header-actions { display: flex; gap: 6px; align-items: center; }
  .model-item { border: 1px solid var(--ui-border); border-radius: 6px; margin-bottom: 8px; background: var(--vscode-editor-background); overflow: hidden; }
  .model-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; cursor: pointer; user-select: none; font-size: 11.5px; }
  .model-head:hover { background: var(--vscode-list-hoverBackground); }
  .model-body { padding: 10px 10px 12px; border-top: 1px solid var(--ui-border); }
  .model-glyph { display: inline-flex; flex: none; }
  .model-glyph:not(.is-on) .icon { color: var(--ui-muted); }
  .model-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  .model-empty { font-size: 11px; color: var(--ui-muted); line-height: 1.6; padding: 6px 0; }
  .model-auto-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 2px 0 6px; min-height: 24px; }
  .auto-badge { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 500; color: var(--ui-muted); padding: 2px 7px; border: 1px solid color-mix(in srgb, var(--tone-violet) 35%, var(--ui-border)); border-radius: 999px; background: color-mix(in srgb, var(--tone-violet) 8%, transparent); white-space: nowrap; }
  .detect-btn { margin-left: auto; }
  .detect-btn .icon { margin: 0; }

  /* 模型标题栏右侧 defaultOn 开关 — iOS 风格 toggle switch
     尺寸 32x18, knob 12x12, track 边框 1px 计入外框。
     几何: 容器 32x18, knob (32-12)/2=10 剩余水平空间, knob 水平居中时 top=(18-12)/2=3
     off 位: left=3      (3 + 12 + border=1 = 16, 离右边 16)
     on  位: left=3+16=19 (翻译 16px, 离右边 1px)
     用显式 track + knob 子元素, 避免 ::before 伪元素渲染差异 */
  .model-switch {
    position: relative;
    display: inline-block;
    width: 32px;
    height: 18px;
    flex: 0 0 32px;
    cursor: pointer;
    vertical-align: middle;
    /* 覆盖全局 label { opacity: 0.7 } — 那是给字段标签 (uppercase 灰字) 用的,
       作为 <label> 的 switch 必须显式还原不透明才能显示本色 */
    opacity: 1;
    /* 也重置 label 的其他全局样式 */
    text-transform: none;
    letter-spacing: normal;
    margin: 0;
    color: var(--vscode-foreground);
  }
  .model-switch input {
    position: absolute;
    inset: -3px 0;
    width: 100%;
    height: 24px;
    opacity: 0;
    margin: 0;
    cursor: pointer;
    z-index: 3;
  }
  .model-switch-track {
    position: absolute;
    inset: 0;
    background: var(--vscode-input-background, #3c3c3c);
    border: 1px solid var(--vscode-input-border, #6c6c6c);
    border-radius: 9px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
    z-index: 1;
    pointer-events: none;
    box-sizing: border-box;
  }
  .model-switch-knob {
    position: absolute;
    left: 3px;
    top: 3px;
    width: 12px;
    height: 12px;
    background: #cccccc;
    border-radius: 50%;
    transition: transform 0.2s ease, background-color 0.15s ease;
    z-index: 2;
    pointer-events: none;
    box-sizing: border-box;
  }
  .model-switch input:checked ~ .model-switch-track {
    background: var(--vscode-button-background, #d97757);
    border-color: var(--vscode-button-background, #d97757);
  }
  .model-switch input:checked ~ .model-switch-knob {
    transform: translateX(14px);
    background: #ffffff;
  }
  .model-switch input:focus-visible ~ .model-switch-track { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .model-switch:hover .model-switch-track { border-color: var(--vscode-focusBorder, #007fd4); }

  .actions-bar { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--ui-border); }
  .actions-bar button { height: 26px; font-size: 10.5px; }

  .qs-section { margin-top: 10px; border: 1px solid var(--ui-border); border-radius: 6px; overflow: hidden; }
  .qs-header { display: flex; align-items: center; justify-content: flex-start; gap: 7px; width: 100%; padding: 8px 10px; background: transparent; border: none; color: var(--vscode-foreground); cursor: pointer; font-size: 11px; font-weight: 600; text-align: left; min-width: auto; height: auto; }
  .qs-header:focus-visible { outline-offset: -2px; }
  .qs-header:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,.04)); }
  .qs-hint { margin-left: auto; display: inline-flex; color: var(--ui-muted); cursor: help; }
  .qs-hint:hover { color: var(--vscode-foreground); }
  .qs-body { padding: 2px 10px 8px; border-top: 1px solid var(--ui-border); display: flex; flex-direction: column; gap: 0; }
  .qs-item { border: none; border-bottom: 1px solid var(--ui-border); border-radius: 0; overflow: visible; }
  .qs-item:last-child { border-bottom: none; }
  .qs-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0; }
  .qs-label { display: inline-flex; align-items: center; gap: 7px; font-size: 11px; font-weight: 500; }
  .qs-item-body { padding: 0 0 8px; border-top: none; }
  .qs-switch { position: relative; display: inline-flex; align-items: center; min-height: 24px; cursor: pointer; flex-shrink: 0; opacity: 1; margin: 0; text-transform: none; }
  .qs-switch input { position: absolute; opacity: 0; width: 0; height: 0; }
  .qs-switch-track { width: 28px; height: 14px; border-radius: 7px; background: color-mix(in srgb, var(--vscode-foreground) 38%, transparent); transition: background-color .15s; }
  .qs-switch input:focus-visible + .qs-switch-track { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .qs-switch input:checked + .qs-switch-track { background: var(--vscode-button-background, #d4875a); }
  .qs-switch-knob { position: absolute; left: 2px; top: 50%; transform: translate(0, -50%); width: 10px; height: 10px; border-radius: 50%; background: #fff; transition: transform .15s; pointer-events: none; }
  .qs-switch input:checked ~ .qs-switch-knob { transform: translate(14px, -50%); }
  .qs-group { display: flex; flex-direction: column; gap: 4px; }
  .qs-chips { display: flex; flex-wrap: wrap; gap: 5px; padding-left: 0; }
  .qs-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; margin: 0; font-size: 10px; padding: 2px 8px; border: 1px solid var(--ui-border); border-radius: 999px; cursor: pointer; user-select: none; color: var(--ui-muted); }
  .qs-chip input { width: 12px; height: 12px; margin: 0; }
  .qs-chip:has(input:checked) { color: var(--vscode-foreground); background: var(--vscode-button-secondaryBackground, rgba(255,255,255,.1)); border-color: var(--vscode-focusBorder, #007fd4); }
  .qs-tags { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; padding-left: 0; }
  .qs-tag { display: inline-flex; align-items: center; gap: 0; height: 24px; font-variant-numeric: tabular-nums; font-size: 10px; padding: 0 0 0 7px; background: var(--vscode-badge-background, rgba(255,255,255,.15)); color: var(--vscode-badge-foreground); border-radius: 4px; font-weight: 600; }
  .qs-tag-x { width: 24px; height: 24px; padding: 0; background: none; border: none; color: inherit; }
  .qs-tag-x:hover { background: none; color: var(--vscode-errorForeground, #f48771); }
  .qs-tag-input { font-size: 10px; padding: 2px 6px; width: 104px; min-height: 24px; height: 24px; border: 1px dashed var(--ui-border); background: transparent; color: var(--vscode-input-foreground); border-radius: 4px; }
  .empty { font-size: 11px; line-height: 1.6; color: var(--ui-muted); padding: 14px 0; text-align: center; }
  .empty-sub { font-size: 10.5px; margin-top: 2px; }
  .cp-empty { display: flex; justify-content: center; padding: 10px 0 6px; color: var(--ui-muted); }
  .cp-empty svg { display: block; max-width: 100%; height: auto; }
  details.advanced { margin-top: 10px; border-top: 1px solid var(--ui-border); padding-top: 8px; }
  details.advanced > summary { cursor: pointer; font-size: 11px; color: var(--ui-muted); list-style: none; display: flex; align-items: center; gap: 5px; user-select: none; }
  details.advanced > summary::-webkit-details-marker { display: none; }
  details.advanced > summary::before { content: "▸"; font-size: 10px; }
  details.advanced[open] > summary::before { content: "▾"; }
  details.advanced > summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .advanced-body { margin-top: 8px; }
  .check { display: flex; align-items: center; gap: 5px; min-height: 24px; font-size: 10.5px; margin: 0; white-space: nowrap; font-weight: 400; color: var(--vscode-foreground); opacity: 1; text-transform: none; letter-spacing: 0; }
  .check input { width: 13px; height: 13px; margin: 0; flex: 0 0 13px; }
  .caps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 8px; margin: 10px 0; padding: 7px 10px; border: 1px solid var(--ui-border); border-radius: 6px; background: var(--vscode-editor-background); }
  .check > .icon { margin: 0; }
  .caps .check:has(> input:not(:checked)) .icon { color: var(--ui-muted); }
  .caps .thinking-cell { grid-column: 1 / 2; }
  .caps .thinking-sub-disabled { grid-column: 2 / 4; }
  .caps .thinking-level-cell { grid-column: 2 / 4; }
  .caps .thinking-level-cell .custom-select-trigger { min-height: 24px; height: 24px; padding: 0 7px; font-size: 10.5px; }
  .caps .thinking-mode-group { grid-column: 2 / 4; display: flex; align-items: center; gap: 5px; flex-wrap: nowrap; }
  .thinking-mode-tabs { display: flex; flex-shrink: 0; }
  .thinking-mode-tab { font-size: 9.5px; padding: 0 7px; border: 1px solid var(--ui-border); background: transparent; color: var(--vscode-foreground); cursor: pointer; opacity: 0.75; min-width: auto; height: 24px; border-radius: 0; font-weight: 400; }
  .thinking-mode-tab:first-child { border-radius: 4px 0 0 4px; }
  .thinking-mode-tab:last-child { border-radius: 0 4px 4px 0; border-left: none; }
  .thinking-mode-tab.active { opacity: 1; background: var(--vscode-button-secondaryBackground, rgba(255,255,255,0.08)); font-weight: 600; }
  .thinking-mode-value { flex: 1; min-width: 0; }
  .thinking-mode-value .custom-select-trigger { height: 24px; min-height: 24px; padding: 0 7px; font-size: 10.5px; }
  .thinking-budget-input { height: 24px; min-height: 24px; padding: 0 6px; font-size: 10.5px; width: 84px; }
  .input-reveal { position: relative; display: flex; align-items: center; width: 100%; }
  .input-reveal input { padding-right: 30px; width: 100%; }
  .input-reveal.has-copy input { padding-right: 56px; }
  .reveal-btn { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); background: transparent; border: none; padding: 2px 4px; cursor: pointer; color: var(--vscode-foreground); opacity: 0.55; min-width: auto; height: 24px; width: 24px; display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; }
  .reveal-btn.copy-btn { right: 28px; }
  .reveal-btn[aria-pressed="true"] .when-hidden, .reveal-btn:not([aria-pressed="true"]) .when-shown { display: none; }
  .reveal-btn .copy-done { display: none; color: var(--tone-green); }
  .reveal-btn.copied { opacity: 1; }
  .reveal-btn.copied .copy-done { display: inline-flex; }
  .reveal-btn.copied .copy-idle { display: none; }
  .reveal-btn:hover { opacity: 1; background: var(--vscode-list-hoverBackground); }
  [x-cloak] { display: none !important; }

  .models-loading-overlay { position: absolute; inset: 0; z-index: 10; background: color-mix(in srgb, var(--ui-surface) 88%, transparent); display: flex; align-items: center; justify-content: center; border-radius: 6px; }
  .models-loading-spinner { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; }
  .remote-models-panel { margin: 6px 0 10px; border: 1px solid var(--ui-border); border-radius: 6px; overflow: hidden; }
  .remote-models-header { display: flex; justify-content: space-between; align-items: center; gap: 6px; padding: 4px 4px 4px 9px; background: var(--vscode-sideBar-background, rgba(255,255,255,.03)); }
  .remote-models-title { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; font-size: 10.5px; color: var(--ui-muted); white-space: nowrap; }
  .remote-models-filter { flex: 1; min-width: 40px; max-width: 150px; height: 22px; min-height: 22px; padding: 1px 6px; font-size: 10.5px; }
  .remote-models-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); max-height: min(50vh, 360px); overflow-y: auto; }
  .remote-model-item { display: flex; justify-content: flex-start; align-items: center; gap: 6px; width: 100%; min-width: 0; height: 26px; padding: 0 8px; border: none; border-radius: 0; background: transparent; color: var(--vscode-foreground); font-size: 10.5px; font-weight: 400; font-family: var(--vscode-editor-font-family, monospace); text-align: left; }
  .remote-model-item .icon { color: var(--ui-muted); }
  .remote-model-item:hover .icon, .remote-model-item:focus-visible .icon { color: var(--tone-violet); }
  .remote-model-item:focus-visible { outline-offset: -1px; }
  .remote-model-item:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,.06)); }
  .remote-model-id { flex: 1; }
  .remote-model-meta { flex: none; font-family: var(--vscode-font-family); font-size: 9.5px; color: var(--ui-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }

  .toast-container { position: fixed; bottom: 12px; left: 12px; right: 12px; z-index: 999; display: flex; flex-direction: column; gap: 6px; pointer-events: none; }
  .toast { display: flex; align-items: flex-start; gap: 8px; overflow-wrap: anywhere; pointer-events: auto; padding: 8px 12px; border-radius: 6px; font-size: 12px; line-height: 1.4; cursor: pointer; box-shadow: 0 4px 16px rgba(0,0,0,.32); }
  .toast .icon { display: none; }
  .toast-error .on-error, .toast-warn .on-warn, .toast-info .on-info { display: block; }
  .toast-error { background: var(--vscode-inputValidation-errorBackground, #5a1d1d); border: 1px solid var(--vscode-inputValidation-errorBorder, #be1100); color: var(--vscode-errorForeground, #f48771); }
  .toast-warn { background: var(--vscode-inputValidation-warningBackground, #352a05); border: 1px solid var(--vscode-inputValidation-warningBorder, #9d8600); color: var(--vscode-foreground); }

  .modal-backdrop { position: fixed; inset: 0; z-index: 100; background: rgba(0,0,0,.55); display: flex; align-items: center; justify-content: center; padding: 12px; }
  .modal-dialog { display: flex; flex-direction: column; background: var(--vscode-editor-background, #1e1e1e); border: 1px solid var(--ui-border); border-radius: 8px; width: min(96%, 560px); max-height: min(90vh, 760px); overflow: hidden; box-shadow: 0 12px 40px rgba(0,0,0,.5); }
  .modal-dialog:has(.search-test-bar), .modal-dialog:has(.utility-tests) { width: min(96%, 640px); }
  .modal-header { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 9px 10px 9px 14px; border-bottom: 1px solid var(--ui-border); }
  .modal-title { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
  .modal-body { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 14px 14px; }

  .confirm-dialog { width: min(96%, 420px); }
  .confirm-icon { display: inline-flex; }
  .confirm-icon.is-danger .icon { color: var(--vscode-errorForeground, #f48771); }
  .confirm-body { padding-top: 12px; }
  .confirm-message { margin: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
  .confirm-detail { margin: 6px 0 0; font-size: 11px; line-height: 1.45; color: var(--ui-muted); overflow-wrap: anywhere; }
  .confirm-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px 12px; border-top: 1px solid var(--ui-border); }
  .confirm-actions button { height: 28px; }
  .confirm-accept.is-danger { background: var(--vscode-inputValidation-errorBorder, #be1100); color: #fff; }
  .confirm-accept.is-danger:hover { background: var(--vscode-errorForeground, #d13438); color: #101010; }

  .search-btn { font-size: 10.5px; height: 24px; padding: 0 8px; }
  .wt-tabs { display: flex; gap: 0; border-bottom: 1px solid var(--ui-border); margin-bottom: 8px; }
  .wt-tab { flex: 1; background: transparent; border: none; border-bottom: 2px solid transparent; border-radius: 0; color: var(--vscode-foreground); padding: 7px 0; gap: 6px; font-size: 12px; cursor: pointer; opacity: 0.75; min-width: auto; height: auto; font-weight: 500; }
  .wt-tab.active { opacity: 1; border-bottom-color: var(--vscode-button-background, #d4875a); font-weight: 600; }
  .wt-tab:not(.active) .icon { color: inherit; }
  .wt-tab:focus-visible { outline-offset: -2px; }
  .wt-tab:hover { opacity: 0.9; background: transparent; }
  .search-test-bar { margin-bottom: 6px; gap: 5px; }
  .search-test-bar label { margin: 0; white-space: nowrap; font-size: 10.5px; }
  .search-test-bar input { min-width: 0; height: 24px; min-height: 24px; }
  .search-test-bar button { height: 24px; }
  .search-test-bar button[aria-busy="true"] .when-idle, .search-test-bar button:not([aria-busy="true"]) .when-busy { display: none; }
  .search-test-report { font-variant-numeric: tabular-nums; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; color: var(--ui-muted); }
  .search-test-report strong { color: var(--vscode-foreground); }
  .search-providers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .search-provider-card { min-width: 0; border: 1px solid var(--ui-border); border-radius: 6px; padding: 6px 7px; background: var(--vscode-editor-background); }
  .search-provider-card.has-key:has(.qs-switch input:checked) { grid-column: 1 / -1; }
  .search-provider-row { display: flex; align-items: center; gap: 6px; min-height: 24px; }
  /* A disabled engine keeps its hue but steps back */
  .search-provider-row:has(input:not(:checked)) > .icon { opacity: 0.7; }
  .search-provider-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .search-provider-name { font-size: 10.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .search-provider-hint { font-size: 9.5px; color: var(--ui-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .search-provider-key { margin: 6px 0 0 0; }
  .search-provider-key input { width: 100%; font-size: 11px; padding: 4px 7px; }
  .search-options { grid-column: 1 / -1; padding-top: 8px; border-top: 1px solid var(--ui-border); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .search-max-results { display: flex; align-items: center; gap: 4px; font-size: 11px; }
  .search-max-results label { margin: 0; white-space: nowrap; }
  .search-max-results select { font-size: 11px; padding: 2px 4px; min-height: 24px; }
  .search-dialog-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--ui-border); }
  .fetch-providers { display: flex; flex-direction: column; gap: 0; }
  .fetch-provider-card { border-bottom: 1px solid var(--ui-border); padding: 7px 0; }
  .fetch-provider-card:last-of-type { border-bottom: none; }
  .fetch-provider-row { display: flex !important; width: 100%; align-items: center; gap: 8px; min-height: 24px; cursor: pointer; margin: 0 !important; text-transform: none !important; opacity: 1 !important; letter-spacing: normal !important; font-size: 12px !important; justify-content: flex-start; }
  .fetch-provider-row > .icon { margin: 0; }
  .fetch-provider-row .search-provider-name { color: var(--vscode-foreground); }
  .fetch-provider-hint { font-size: 10px; color: var(--ui-muted); padding-left: 47px; }
  .fetch-provider-card .search-provider-key { margin-left: 47px; }
  .fetch-provider-row input[type=radio] { flex: 0 0 13px; margin: 0; width: 13px; height: 13px; background: none; border: none; padding: 0; }
  .toast-info { background: var(--vscode-inputValidation-infoBackground, #063b49); border: 1px solid var(--vscode-inputValidation-infoBorder, #007acc); color: var(--vscode-foreground); }
  .toast-enter { animation: toast-in .2s ease-out; }
  .toast-leave { animation: toast-out .15s ease-in; }
  @keyframes toast-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes toast-out { from { opacity: 1; } to { opacity: 0; transform: translateY(8px); } }
  /* Narrow sidebar, or 200% zoom on a normal one */
  @media (max-width: 440px) {
    .search-provider-hint { display: none; }
    .search-providers { gap: 5px; }
    .search-provider-card { padding: 5px 6px; }
  }
  @media (max-width: 380px) {
    .caps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .caps .thinking-sub-disabled, .caps .thinking-level-cell { grid-column: 2; }
    .caps .thinking-mode-group { grid-column: 1 / -1; }
  }
  @media (max-width: 340px) {
    body { padding: 0 10px 16px; }
    .acc-body { padding: 10px; }
    .limits-row { grid-template-columns: minmax(0, 1fr); gap: 0; margin-bottom: 10px; }
    .search-test-bar { flex-wrap: wrap; }
    .search-test-bar label { flex-basis: 100%; }
    .search-test-bar input { flex: 1; }
    .utility-summary { flex-wrap: wrap; }
    .utility-summary-text { flex-basis: 100%; }
    .utility-case { flex-wrap: wrap; }
    .utility-case-test { margin-left: 26px; }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; }
  }
`

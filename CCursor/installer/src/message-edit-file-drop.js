import * as acorn from 'acorn';
import { full } from 'acorn-walk';

const PATCH_MARKER = '/*__byokEditFileDrop*/';
const COMPONENT_PATTERN = /\bfunction\s+[A-Za-z_$][\w$]*\s*\(\s*\{(?=[^}]*\binitialText\b)(?=[^}]*\binitialRichText\b)(?=[^}]*\bcomposerId\b)(?=[^}]*\bworkbench\b)/g;

/** Renderer-side chrome for history-edit file mentions: remove button + composer-sized pill style. */
export const EDIT_MENTION_CHROME_SCRIPT = `(function(){function __byokDecorate(){if(!document.body)return;var chips=document.querySelectorAll(".prompt-edit-input .ui-prompt-input-mention-chip");for(var i=0;i<chips.length;i++){var chip=chips[i];if(chip.querySelector("[data-byok-remove-mention]"))continue;var btn=document.createElement("button");btn.type="button";btn.setAttribute("data-byok-remove-mention","1");btn.setAttribute("aria-label","Remove mention");btn.setAttribute("title","Remove");btn.textContent="\\u00d7";chip.appendChild(btn);}}function __byokEnsureStyle(){if(!document.head||document.getElementById("byok-edit-mention-style"))return;var st=document.createElement("style");st.id="byok-edit-mention-style";st.textContent=".prompt-edit-input .ui-prompt-input-mention-chip{font-size:var(--cursor-font-size-base,13px);line-height:var(--cursor-line-height-base,18px);}.prompt-edit-input .ui-prompt-input-mention-chip [data-byok-remove-mention]{display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:inherit;cursor:pointer;padding:0 2px;margin-left:1px;font:inherit;line-height:1;opacity:.55;}.prompt-edit-input .ui-prompt-input-mention-chip [data-byok-remove-mention]:hover{opacity:1;}";document.head.appendChild(st);}function __byokStart(){__byokEnsureStyle();__byokDecorate();if(document.body)new MutationObserver(function(){__byokEnsureStyle();__byokDecorate();}).observe(document.body,{childList:!0,subtree:!0});}__byokEnsureStyle();if(document.body)__byokStart();else document.addEventListener("DOMContentLoaded",__byokStart,{once:!0});})();`;

export function hasMessageEditFileDrop(source) {
  return source.search(COMPONENT_PATTERN) !== -1;
}

export function isMessageEditFileDropPatched(source) {
  return source.includes(PATCH_MARKER);
}

function requireSingle(matches, label, target) {
  if (matches.length !== 1) {
    throw new Error(`${label}: expected one ${target}, found ${matches.length} (message edit file drop shape changed)`);
  }
  return matches[0];
}

function getProperty(node, propertyName) {
  return node.properties.find(property => property.type === 'Property'
    && !property.computed && property.key.name === propertyName);
}

function isEditRoot(node) {
  const className = getProperty(node, 'className');
  if (!className) return false;
  let found = false;
  full(className.value, child => {
    if (child.type === 'Literal' && child.value === 'prompt-edit-input') found = true;
  });
  return found;
}

function workspaceServiceName(component, source) {
  let name = null;
  full(component.body, node => {
    if (name || node.type !== 'Property' || node.computed || node.key.name !== 'workspaceContextService') return;
    if (node.value.type === 'Identifier') name = source.slice(node.value.start, node.value.end);
  });
  return name;
}

function resolverWrapper(resolverName, serviceName) {
  const service = serviceName || 'null';
  return `__byokAttrs=>{var __byokChip=${resolverName}(__byokAttrs);try{if(__byokChip&&__byokAttrs&&(__byokAttrs.mentionType==="file"||__byokAttrs.mentionTypeRaw==="file")){var __byokSlash=String.fromCharCode(92);var __byokNorm=function(__byokValue){return String(__byokValue||"").split(__byokSlash).join("/")};var __byokRaw=__byokNorm(__byokAttrs.rawText||"");var __byokRel="";var __byokWs=${service};var __byokFolders=__byokWs&&typeof __byokWs.getWorkspace==="function"?(__byokWs.getWorkspace().folders||[]):[];for(var __byokI=0;__byokI<__byokFolders.length;__byokI++){var __byokFolder=__byokFolders[__byokI];var __byokUri=__byokFolder&&__byokFolder.uri;var __byokRoot=__byokNorm(__byokUri&&(__byokUri.fsPath||__byokUri.path)||"");while(__byokRoot.charAt(__byokRoot.length-1)==="/")__byokRoot=__byokRoot.slice(0,-1);if(__byokRoot&&__byokRaw&&(__byokRaw===__byokRoot||__byokRaw.indexOf(__byokRoot+"/")===0)){__byokRel=__byokRaw.slice(__byokRoot.length);while(__byokRel.charAt(0)==="/")__byokRel=__byokRel.slice(1);break;}}if(!__byokRel)__byokRel=__byokChip.primaryText||__byokAttrs.label||__byokRaw.split("/").pop()||__byokRaw;return Object.assign({},__byokChip,{tooltipText:__byokRel,secondaryText:void 0});}}catch(__byokErr){}return __byokChip;}`;
}

function removeMentionHandler(refName) {
  return `onClickCapture:__byokEvent=>{var __byokTarget=__byokEvent.target;var __byokBtn=__byokTarget&&typeof __byokTarget.closest==="function"?__byokTarget.closest("[data-byok-remove-mention]"):null;if(!__byokBtn||!__byokEvent.currentTarget||!__byokEvent.currentTarget.contains(__byokBtn))return;__byokEvent.preventDefault();__byokEvent.stopPropagation();var __byokChip=__byokBtn.closest(".ui-prompt-input-mention-chip");var __byokRef=${refName};var __byokEditor=__byokRef&&__byokRef.current&&__byokRef.current.editor;if(!__byokChip||!__byokEditor)return;var __byokUuid=__byokChip.getAttribute("data-mention-uuid");var __byokRaw=__byokChip.getAttribute("data-mention-raw-text");var __byokFrom=-1,__byokTo=-1;__byokEditor.state.doc.descendants((__byokNode,__byokPos)=>{if(__byokFrom>=0)return false;if(__byokNode.type&&(__byokNode.type.name==="mentionNode"||__byokNode.type.name==="mention")){var __byokAttrs=__byokNode.attrs||{};if((__byokUuid&&__byokAttrs.uuid===__byokUuid)||(!__byokUuid&&__byokRaw&&(__byokAttrs.rawText===__byokRaw||__byokAttrs.label===__byokRaw))){__byokFrom=__byokPos;__byokTo=__byokPos+__byokNode.nodeSize;return false;}}return true;});if(__byokFrom<0)return;__byokEditor.chain().focus().deleteRange({from:__byokFrom,to:__byokTo}).run();},`;
}

/** Route workbench resource drags through the edit input's existing file mention handler. */
export function patchMessageEditFileDrop(source, label) {
  if (!hasMessageEditFileDrop(source) || isMessageEditFileDropPatched(source)) {
    return { source, changed: false };
  }

  const roots = [];
  for (const match of source.matchAll(COMPONENT_PATTERN)) {
    const component = acorn.parseExpressionAt(source, match.index, { ecmaVersion: 'latest', sourceType: 'module' });
    full(component.body, node => {
      if (node.type === 'ObjectExpression' && isEditRoot(node)) roots.push({ node, component });
    });
  }
  const { node: root, component } = requireSingle(roots, label, 'prompt edit root');
  if (getProperty(root, 'onDragOverCapture') || getProperty(root, 'onDropCapture')) {
    throw new Error(`${label}: prompt edit root already has capture handlers (message edit file drop shape changed)`);
  }

  const dropProps = [];
  full(root, node => {
    if (node.type !== 'ObjectExpression' || !getProperty(node, 'onImageDrop') || !getProperty(node, 'onSubmit')) return;
    const drop = getProperty(node, 'onDrop');
    if (drop?.value.type === 'Identifier') dropProps.push({ node, drop: drop.value });
  });
  const { node: inputProps, drop: dropHandler } = requireSingle(dropProps, label, 'prompt edit file drop handler');
  const dropHandlerName = source.slice(dropHandler.start, dropHandler.end);
  const inputRef = getProperty(inputProps, 'ref');
  if (inputRef?.value.type !== 'Identifier') {
    throw new Error(`${label}: prompt edit input ref not found (message edit file drop shape changed)`);
  }
  const inputRefName = source.slice(inputRef.value.start, inputRef.value.end);

  const edits = [];
  // PromptInput already captures Files and handles images. Only bridge the missing workbench formats.
  const condition = '!__byokEvent.dataTransfer.types.includes("Files")&&__byokEvent.dataTransfer.types.some(__byokType=>/^(codeeditors|resourceurls|codefiles)$/i.test(__byokType))';
  const capture = `${PATCH_MARKER}onDragOverCapture:__byokEvent=>{if(${condition}){__byokEvent.preventDefault();__byokEvent.stopPropagation();__byokEvent.dataTransfer.dropEffect="copy"}},onDropCapture:__byokEvent=>{if(${condition}){__byokEvent.preventDefault();__byokEvent.stopPropagation();${dropHandlerName}(__byokEvent)}},${removeMentionHandler(inputRefName)}`;
  edits.push({ start: root.start + 1, end: root.start + 1, text: capture });

  const resolver = getProperty(inputProps, 'mentionChipResolve');
  if (resolver?.value.type === 'Identifier') {
    const resolverName = source.slice(resolver.value.start, resolver.value.end);
    edits.push({
      start: resolver.value.start,
      end: resolver.value.end,
      text: resolverWrapper(resolverName, workspaceServiceName(component, source)),
    });
  }

  let patched = source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    patched = patched.slice(0, edit.start) + edit.text + patched.slice(edit.end);
  }
  acorn.parseExpressionAt(patched, component.start, { ecmaVersion: 'latest', sourceType: 'module' });
  return { source: patched, changed: true };
}

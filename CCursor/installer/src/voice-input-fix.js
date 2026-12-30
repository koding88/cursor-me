/**
 * Fix Cursor 3.36.19 voice input losing the transcript when the final message repeats
 * the already-streamed partial text.
 *
 * `voice-inserter.runCommit` computes the delta against the already-shown transcript.
 * When `no-final` falls back to `forwardFinal(lastPartial)` (or the server's final text
 * equals the partial), the delta is empty while `range` still points at the dictated text;
 * the original code calls `deleteRange(range)`, wiping the whole transcript.
 *
 * Patch: for a non-empty final text keep the range text and place the cursor after it.
 */
export const VOICE_FINAL_FIX_MARKER = '__byokVoiceFinalFix';
export const VOICE_KEEP_PARTIAL_MARKER = '__byokVoiceKeepPartial';

const DESKTOP_OLD = 'if(s.length===0)c!==null?(o.deleteRange(c).run(),this.anchor=c.from,this.editedSinceWrite=!1):i==="final"&&o.run(),this.range=null,this.suppressAdopt=!0;';
const DESKTOP_NEW = `if(s.length===0)c!==null?(/*${VOICE_FINAL_FIX_MARKER}*/i==="final"&&t.length>0?(this.anchor=c.to,this.editedSinceWrite=!1):(o.deleteRange(c).run(),this.anchor=c.from,this.editedSinceWrite=!1)):i==="final"&&o.run(),this.range=null,this.suppressAdopt=!0;`;

const GLASS_OLD = 'if(r.length===0)l!==null?(o.deleteRange(l).run(),this.anchor=l.from,this.editedSinceWrite=!1):n==="final"&&o.run(),this.range=null,this.suppressAdopt=!0;';
const GLASS_NEW = `if(r.length===0)l!==null?(/*${VOICE_FINAL_FIX_MARKER}*/n==="final"&&e.length>0?(this.anchor=l.to,this.editedSinceWrite=!1):(o.deleteRange(l).run(),this.anchor=l.from,this.editedSinceWrite=!1)):n==="final"&&o.run(),this.range=null,this.suppressAdopt=!0;`;

const RESTORE_DESKTOP_OLD = 'const b=s;s=void 0,y.status==="error"&&t.setEditorState(b),r.release(),y.status==="idle"&&Vi(l)&&t.focus()';
const RESTORE_DESKTOP_NEW = `const b=s;s=void 0,y.status==="error"&&(/*${VOICE_KEEP_PARTIAL_MARKER}*/!1&&t.setEditorState(b)),r.release(),y.status==="idle"&&Vi(l)&&t.focus()`;

const RESTORE_GLASS_OLD = 'const _=r;r=void 0,v.status==="error"&&e.setEditorState(_),s.release(),v.status==="idle"&&ts(c)&&e.focus()';
const RESTORE_GLASS_NEW = `const _=r;r=void 0,v.status==="error"&&(/*${VOICE_KEEP_PARTIAL_MARKER}*/!1&&e.setEditorState(_)),s.release(),v.status==="idle"&&ts(c)&&e.focus()`;

export function patchVoiceFinalCommit(code, label, log) {
  let out = code;
  let changed = false;
  if (!out.includes(VOICE_FINAL_FIX_MARKER)) {
    const pairs = label === 'glass'
      ? [[GLASS_OLD, GLASS_NEW]]
      : [[DESKTOP_OLD, DESKTOP_NEW], [GLASS_OLD, GLASS_NEW]];
    for (const [oldStr, newStr] of pairs) {
      if (out.includes(oldStr)) {
        out = out.replace(oldStr, newStr);
        changed = true;
        log?.('  Voice input final transcript fix applied');
        break;
      }
    }
  }
  if (!out.includes(VOICE_KEEP_PARTIAL_MARKER)) {
    const restorePairs = label === 'glass'
      ? [[RESTORE_GLASS_OLD, RESTORE_GLASS_NEW]]
      : [[RESTORE_DESKTOP_OLD, RESTORE_DESKTOP_NEW], [RESTORE_GLASS_OLD, RESTORE_GLASS_NEW]];
    for (const [oldStr, newStr] of restorePairs) {
      if (out.includes(oldStr)) {
        out = out.replace(oldStr, newStr);
        changed = true;
        log?.('  Voice input keep partial transcript on error fix applied');
        break;
      }
    }
  }
  return { source: out, changed };
}

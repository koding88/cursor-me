import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VOICE_FINAL_FIX_MARKER, VOICE_KEEP_PARTIAL_MARKER, patchVoiceFinalCommit } from './voice-input-fix.js';

const DESKTOP_FIXTURE = 'function runCommit(){if(s.length===0)c!==null?(o.deleteRange(c).run(),this.anchor=c.from,this.editedSinceWrite=!1):i==="final"&&o.run(),this.range=null,this.suppressAdopt=!0;}function onState(){const b=s;s=void 0,y.status==="error"&&t.setEditorState(b),r.release(),y.status==="idle"&&Vi(l)&&t.focus()}';
const GLASS_FIXTURE = 'function runCommit(){if(r.length===0)l!==null?(o.deleteRange(l).run(),this.anchor=l.from,this.editedSinceWrite=!1):n==="final"&&o.run(),this.range=null,this.suppressAdopt=!0;}function onState(){const _=r;r=void 0,v.status==="error"&&e.setEditorState(_),s.release(),v.status==="idle"&&ts(c)&&e.focus()}';

test('patches desktop and glass voice inserter to keep non-empty final transcript', () => {
  const desktop = patchVoiceFinalCommit(DESKTOP_FIXTURE, 'desktop');
  assert.equal(desktop.changed, true);
  assert.ok(desktop.source.includes(VOICE_FINAL_FIX_MARKER));
  assert.ok(desktop.source.includes('this.anchor=c.to'));
  assert.ok(desktop.source.includes('deleteRange(c).run()'));
  assert.ok(desktop.source.includes(VOICE_KEEP_PARTIAL_MARKER));

  const glass = patchVoiceFinalCommit(GLASS_FIXTURE, 'glass');
  assert.equal(glass.changed, true);
  assert.ok(glass.source.includes(VOICE_FINAL_FIX_MARKER));
  assert.ok(glass.source.includes('this.anchor=l.to'));
  assert.ok(glass.source.includes(VOICE_KEEP_PARTIAL_MARKER));

  // idempotent
  assert.equal(patchVoiceFinalCommit(desktop.source, 'desktop').changed, false);
  assert.equal(patchVoiceFinalCommit(glass.source, 'glass').changed, false);
});

test('leaves unrelated code untouched', () => {
  const code = 'const x = 1;';
  const result = patchVoiceFinalCommit(code, 'desktop');
  assert.equal(result.changed, false);
  assert.equal(result.source, code);
});

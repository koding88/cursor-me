import assert from 'node:assert/strict';
import { test } from 'node:test';
import { patchCodeBlockDefaultsSource } from './patch-code-block-defaults.js';

// Reduced from Cursor 3.36.19 workbench.anysphere-ui.js: code block component with
// destructured wordWrap/showLineNumbers aliases and false defaults.
const FIXTURE = 'function Hma(t){const e=Lot(172);e[0]!==t?({showLineNumbers:T,showIndentGuides:M,wordWrap:$,viewport:P}=t,e[0]=t):(T=e[0],M=e[1],$=e[2],P=e[3]);const z=T===void 0?!1:T,H=M===void 0?!0:M,q=$===void 0?!1:$,me=Er().codeBlock.actions??"Code block actions",[L,J]=Oyi(q),[Z,V]=Oyi(z);return null}';
const FIXTURE_DOLLAR_ALIAS = 'function CodeBlock(props){const {wordWrap:$,showLineNumbers:T}=props;const q=$===void 0?!1:$,z=T===void 0?!1:T;const x=Er().codeBlock.actions;return [q,z,x]}';

test('turns wordWrap and showLineNumbers defaults on, idempotently', () => {
  const patched = patchCodeBlockDefaultsSource(FIXTURE);
  assert.equal(patched.present, true);
  assert.equal(patched.matched, true);
  assert.equal(patched.changed, true);
  assert.equal(patched.patched, false);
  assert.ok(patched.source.includes('const z=T===void 0?!0:T'));
  assert.ok(patched.source.includes('q=$===void 0?!0:$'));
  // unchanged unrelated defaults
  assert.ok(patched.source.includes('H=M===void 0?!0:M'));
  const again = patchCodeBlockDefaultsSource(patched.source);
  assert.equal(again.changed, false);
  assert.equal(again.patched, true);
});

test('handles a $ alias and does not confuse other function bodies', () => {
  const patched = patchCodeBlockDefaultsSource(FIXTURE_DOLLAR_ALIAS);
  assert.equal(patched.changed, true);
  assert.equal(patched.patched, false);
  assert.ok(patched.source.includes('q=$===void 0?!0:$'));
  assert.ok(patched.source.includes('z=T===void 0?!0:T'));
});

test('reports missing anchor without changing source', () => {
  const result = patchCodeBlockDefaultsSource('function noop(){}');
  assert.equal(result.present, false);
  assert.equal(result.changed, false);
  assert.equal(result.source, 'function noop(){}');
});

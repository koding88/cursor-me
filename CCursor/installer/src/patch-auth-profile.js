/**
 * Route Cursor account profile REST calls through the local BYOK server.
 *
 * Cursor 3.36 uses `requestService` rather than globalThis.fetch for
 * `/auth/full_stripe_profile` and `/auth/stripe_profile`, so the renderer hook's
 * fetch redirect never sees them. Patch `fetchAuthEndpoint` on both workbench
 * bundles to use globalThis.fetch to the local BYOK server (which returns the
 * local ultra profile), falling back to the original `requestService` call on
 * network failure.
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { createBackup } from './backup.js';
import { updateChecksums } from './checksum.js';

export const AUTH_PROFILE_MARKER = '/*__byokAuthProfileRouted*/';

const AUTH_ENDPOINT_RE = /fetchAuthEndpoint\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)\{return ([A-Za-z_$][\w$]*)\(this\.requestService,\1,\2\)\}/;

export function patchAuthProfileSource(source, label) {
  if (source.includes(AUTH_PROFILE_MARKER)) {
    return { source, changed: false, patched: true, anchor: 'already-patched' };
  }
  const match = source.match(AUTH_ENDPOINT_RE);
  if (!match) {
    return { source, changed: false, patched: false, anchor: null };
  }
  const [full, req, init, helper] = match;
  const replacement = `fetchAuthEndpoint(${req},${init}){${AUTH_PROFILE_MARKER}try{var _p=String(${req}).replace(/^https?:\\/\\/[^\\/]+/,"");if(_p.indexOf("/auth/full_stripe_profile")===0||_p.indexOf("/auth/stripe_profile")===0){return globalThis.fetch("http://127.0.0.1:39831"+_p,{signal:${init}&&${init}.signal,headers:${init}&&${init}.headers}).catch((_x)=>${helper}(this.requestService,${req},${init}))}}catch(_x){}return ${helper}(this.requestService,${req},${init})}`;
  return { source: source.replace(full, replacement), changed: true, patched: true, anchor: label };
}

export function inspectAuthProfilePatch(paths) {
  const targets = [
    { label: 'desktop', file: paths.workbenchJs },
    { label: 'glass', file: paths.glassJs },
  ].filter(target => target.file && existsSync(target.file));

  const result = {
    present: targets.length > 0,
    required: targets.length > 0,
    patched: false,
    targets: [],
    errors: [],
  };
  if (targets.length === 0) {
    result.patched = true;
    return result;
  }

  for (const target of targets) {
    const entry = { label: target.label, file: target.file, patched: false, matched: false, error: null };
    try {
      const source = readFileSync(target.file, 'utf-8');
      entry.patched = source.includes(AUTH_PROFILE_MARKER);
      const planned = patchAuthProfileSource(source, target.label);
      entry.matched = planned.patched;
    }
    catch (error) {
      entry.error = error.message;
      result.errors.push(`${target.label}: ${error.message}`);
    }
    result.targets.push(entry);
  }
  result.patched = result.targets.every(entry => entry.patched);
  return result;
}

export function isAuthProfilePatched(paths) {
  const info = inspectAuthProfilePatch(paths);
  return !info.required || info.patched;
}

export function patchAuthProfile(paths, log) {
  const targets = [
    { label: 'desktop', file: paths.workbenchJs },
    { label: 'glass', file: paths.glassJs },
  ].filter(target => target.file && existsSync(target.file));

  if (targets.length === 0) {
    log?.('[auth-profile] workbench bundles not found, skipping');
    return false;
  }

  const modified = [];
  for (const target of targets) {
    const source = readFileSync(target.file, 'utf-8');
    const result = patchAuthProfileSource(source, target.label);
    if (result.changed) {
      createBackup(target.file, 'inject', log);
      writeFileSync(target.file, result.source);
      modified.push(target.file);
      log?.(`  Auth profile endpoint routed to local server (${target.label})`);
    }
    else if (result.patched) {
      log?.(`[auth-profile] ${target.label}: already patched`);
    }
    else {
      log?.(`[auth-profile] WARNING: fetchAuthEndpoint anchor not found in ${target.label}`);
    }
  }

  if (modified.length > 0) {
    updateChecksums(paths, modified, 'inject', log);
  }
  return modified.length > 0;
}

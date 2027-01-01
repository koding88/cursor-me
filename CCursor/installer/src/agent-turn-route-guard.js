/**
 * Agent Host turn 路由守卫 (Cursor 3.16.29+).
 *
 * Agent Host 在每个 turn 前选择运行时:
 *   - connect       → agent.v1.AgentService/RunSSE           (BYOK server 已实现)
 *   - managed-local → aiserver.v1.InferenceService/RunInferenceSSE (BYOK 未实现, 直发官方)
 * 判定链 (gate agent_host_local_loop 开启 + 模型无 apiKey 凭据 …) 最终落到
 * `{runtime:"managed-local",reason:"eligible"}`。BYOK 模型来自 AvailableModels, 不带凭据,
 * 于是被送往 managed-local → 官方 → "Taking longer than expected" / Unknown model ID (Issue #34)。
 *
 * 改写: 仅当 BYOK 接管 RunSSE 时 (同进程路由 payload 暴露的 __byokRpcRouted, 随 routes.json 热更新)
 * 才改为 Cursor 自己给「带凭据模型」用的 connect 分支; BYOK OFF 时原分支不变, 官方 local-loop 照常。
 *
 *   {runtime:"managed-local",reason:"eligible"}
 *   ⇒ (globalThis.__byokRpcRouted&&globalThis.__byokRpcRouted("/agent.v1.AgentService/RunSSE")
 *        ? {runtime:"connect",reason:"byok-connect-routed",disposition:"fallback"}
 *        : {runtime:"managed-local",reason:"eligible"})
 *
 * 版本边界: 3.16.29–3.18.25 位于懒加载 chunk, 3.19.19+ 在 dist/main.js; 守卫按内容扫描全部 dist 文件。
 * 定位用 AST (对象字面量恰好两个属性且值为字面量), 不用正则; 有路由指纹却找不到目标 → 抛错 (fail closed)。
 */
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';

// v2 marker: v1 guards (RunSSE check only) are re-patched to add the Route B harness-mode gate.
export const TURN_ROUTE_MARKER = '__byokTurnRouteGuard2';
const ROUTED_PATH = '/agent.v1.AgentService/RunSSE';
// 路由模块指纹: 3.19.19+ logger 名 local-loop-turn-router; 3.16.29–3.18.25 为 turn-routing
const ROUTER_FINGERPRINTS = ['local-loop-turn-router', 'agent-host:turn-routing'];
const CONNECT_ROUTE = '{runtime:"connect",reason:"byok-connect-routed",disposition:"fallback"}';
// Route B gate: __byokHarnessMode() reads routes.json harnessMode (hot-reloaded). Flip managed-local
// → connect only when BYOK has routed RunSSE AND the user is NOT on Route B ('cursor'); on Route B
// the official managed-local harness loop must stay.
const HARNESS_MODE_GUARD = '(!globalThis.__byokHarnessMode||globalThis.__byokHarnessMode()!=="cursor")';

function parseBundle(source, label) {
  try {
    return acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
  }
  catch (error) {
    throw new Error(`${label} JavaScript parse failed: ${error.message}`);
  }
}

const keyName = p => (p.key?.type === 'Identifier' ? p.key.name : (p.key?.type === 'Literal' ? p.key.value : null));

/** 目标: 恰好 {runtime:"managed-local", reason:"eligible"} 两个属性, 值为字符串字面量 */
function isEligibleRoute(node) {
  if (node.type !== 'ObjectExpression' || node.properties.length !== 2) return false;
  const props = {};
  for (const p of node.properties) {
    if (p.type !== 'Property' || p.computed || p.value.type !== 'Literal') return false;
    props[keyName(p)] = p.value.value;
  }
  return props.runtime === 'managed-local' && props.reason === 'eligible';
}

/**
 * 是否已被**当前版本**守卫包住: 父节点为三元表达式, test 同时引用 __byokRpcRouted 与
 * __byokHarnessMode。只认 __byokRpcRouted 的 v1 旧守卫被视为「未守卫」, 以便重新打补丁加上
 * Route B 的 harness-mode 门。
 */
/** 包住本 eligible 节点的父三元, 若其 test 引用 __byokRpcRouted (v1 旧守卫或当前守卫)。 */
function enclosingGuardTernary(ancestors, source) {
  const parent = ancestors[ancestors.length - 2];
  if (parent?.type !== 'ConditionalExpression' || parent.alternate !== ancestors[ancestors.length - 1])
    return null;
  const test = source.slice(parent.test.start, parent.test.end);
  return test.includes('__byokRpcRouted') ? parent : null;
}

function isGuarded(ancestors, source) {
  const parent = enclosingGuardTernary(ancestors, source);
  if (!parent) return false;
  // 当前版本必须同时含 harness-mode 门; 只有 __byokRpcRouted 的 v1 旧守卫视为未守卫, 触发重打。
  return source.slice(parent.test.start, parent.test.end).includes('__byokHarnessMode');
}

function scanTurnRoutes(source, label) {
  const ast = parseBundle(source, label);
  const unguarded = [];
  let guarded = 0;
  walk.ancestor(ast, {
    ObjectExpression(node, _state, ancestors) {
      if (!isEligibleRoute(node)) return;
      if (isGuarded(ancestors, source)) {
        guarded++;
        return;
      }
      // 重打 v1 旧守卫: 替换整个旧三元, 而不是把 eligible 对象再包一层 (否则旧 test 仍会为
      // Route B 翻到 connect)。否则替换 eligible 对象本身。
      const oldGuard = enclosingGuardTernary(ancestors, source);
      unguarded.push({ replaceStart: oldGuard ? oldGuard.start : node.start, replaceEnd: oldGuard ? oldGuard.end : node.end });
    },
  });
  return { unguarded, guarded };
}

/** 文件是否包含 turn 路由代码 (内容指纹 + 目标字面量) */
export function hasTurnRouter(source) {
  return ROUTER_FINGERPRINTS.some(f => source.includes(f)) && source.includes('"managed-local"');
}

/** 可能承载 eligible 分支的文件 (chunk 里不一定带 logger 名, 以字面量预筛) */
export function mayContainTurnRoute(source) {
  return source.includes('"managed-local"') && source.includes('"eligible"');
}

export function isTurnRouteGuarded(source, label = 'Agent Host bundle') {
  if (!mayContainTurnRoute(source)) return true;
  return scanTurnRoutes(source, label).unguarded.length === 0;
}

/**
 * @returns {{ source: string, changed: number, guarded: number }}
 */
export function guardTurnRoute(source, label = 'Agent Host bundle') {
  if (!mayContainTurnRoute(source)) return { source, changed: 0, guarded: 0 };
  const { unguarded, guarded } = scanTurnRoutes(source, label);
  if (unguarded.length === 0) return { source, changed: 0, guarded };

  let out = source;
  for (const hit of [...unguarded].sort((a, b) => b.replaceStart - a.replaceStart)) {
    const replacement = `(/*${TURN_ROUTE_MARKER}*/globalThis.__byokRpcRouted&&globalThis.__byokRpcRouted(${JSON.stringify(ROUTED_PATH)})&&${HARNESS_MODE_GUARD}?${CONNECT_ROUTE}:{runtime:"managed-local",reason:"eligible"})`;
    out = out.slice(0, hit.replaceStart) + replacement + out.slice(hit.replaceEnd);
  }
  parseBundle(out, `${label} (turn route guarded)`);
  const verify = scanTurnRoutes(out, label);
  if (verify.unguarded.length !== 0) throw new Error(`${label}: turn route guard verification failed (${verify.unguarded.length} unguarded)`);
  return { source: out, changed: unguarded.length, guarded: verify.guarded };
}

/**
 * 跨文件校验: 带路由指纹的文件集合中至少要有一个 eligible 目标 (已守卫或可守卫)。
 * 指纹在而目标为零 = 版本改写了判定形态, 不能当作「无需补丁」静默跳过。
 * @param {Array<{ file: string, source: string }>} files
 */
export function assertTurnRouteShape(files) {
  const withFingerprint = files.filter(f => hasTurnRouter(f.source));
  if (withFingerprint.length === 0) return { required: false };
  const total = files
    .filter(f => mayContainTurnRoute(f.source))
    .reduce((n, f) => {
      const r = scanTurnRoutes(f.source, f.file);
      return n + r.unguarded.length + r.guarded;
    }, 0);
  if (total === 0) throw new Error('Agent Host turn router present but managed-local eligible route not found (shape changed; installer needs update)');
  return { required: true };
}

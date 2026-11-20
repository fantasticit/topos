/**
 * 依赖声明（`WorkItem.dependsOn`）的不变量：**第二张图**。
 *
 * 从 `tree.ts` 里分出来的理由与 `gates.ts` / `terminal.ts` 逐字相同——行数逼出来的，
 * 但这条线本来就该在：`tree.ts` 管的是**父子那张图**与状态机，`gates.ts` 看**一层**，
 * `terminal.ts` 看**一棵子树**，本文件看的是**依赖那张图**。四种视野各自成篇。
 *
 * 本文件装两样东西：**声明立不立得住**（下面三条不变量），以及**声明满足了没有**
 * （`readyOf`）。两样同处一室是因为它们共用同一个判据来源——判据分了家，就会出现
 * "建项时按一套规矩收下的声明，运行期按另一套规矩永远算不满足"。
 *
 * 三条本模块自己裁决的规矩，改之前先读：
 *
 *  1. **这是第二张图，现成的检测一行都用不上。** `tree.ts` 的 `hasCycle` 沿 `parentId`
 *     上溯，那张图每个节点**至多一条出边**，因此"访问过第二次"就等于成环，一个 `seen`
 *     集合足够。`dependsOn` 是**多出边**的有向图：同一个前置被两条链共同指到（菱形）是
 *     完全合法的形状，照抄那个 `seen` 会把它误判成环。这里因此是真正的三色 DFS。
 *     成环的失败形态也不一样——不是死循环，是**所有项永远不就绪**，一个不报错的死锁。
 *
 *  2. **跨作用域的方向与父子那条相同**，共用同一个 `widerThan`。这不是复用一个碰巧长得
 *     一样的工具函数：父子那条的理由是"父项随会话消失，子项不该活得比它久"，依赖这条的
 *     理由是"会话一没，那个前置永远不会 `done`，被它挡着的那一项就永久卡死"——两句话说的
 *     是同一件事，**一个引用不许比它指向的东西活得久**。拆成两份判据的那天它们会各自
 *     漂移，而漂移的表现是"父子拒了、依赖放了"这种没人解释得清的不一致。
 *
 *  3. **不新造错误通道。** 三条校验各自复用一个既有的拒绝码：成环 `cycle`、跨作用域
 *     `scope-mismatch`、悬空 `not-found`（"这一项根本不存在"，出路是去把它建出来或改掉
 *     这个标识）。撞上的那一项一律走 `details.conflictingId` 透出去——只写进 message 的话，
 *     调用方就只能去解析一句中文，而那句话改一次措辞所有读取方一起失效。
 */
import { hasWaiver } from './terminal.js';
import type { WorkApplyResult, WorkId, WorkItem, WorkRejectionCode, WorkScope } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

const SCOPE_RANK: Record<WorkScope, number> = { session: 0, workspace: 1 };

/**
 * `scope` 是否比 `bound` 更宽。**父子与依赖两张图共用这一个方向判据**（文件头第 2 条）。
 */
export function widerThan(scope: WorkScope, bound: WorkScope): boolean {
  return SCOPE_RANK[scope] > SCOPE_RANK[bound];
}

function reject(
  code: WorkRejectionCode,
  message: string,
  conflictingId: WorkId | undefined,
): WorkApplyResult {
  return { ok: false, code, message, details: { conflictingId } };
}

// ── 环 ────────────────────────────────────────────────────────────────────

/**
 * 从 `deps` 出发沿 `dependsOn` 走，能不能走回 `startId`，或撞上一个已经存在的环。
 *
 * 三色 DFS：`stack` 是当前这条链上的节点（灰），`done` 是已经查完、确认无环的那一支
 * （黑）。`startId` 预先染灰，于是"走回自己"与"链上任意一处闭合"是同一次判定。
 * `done` 同时是菱形的救命稻草——同一个前置被第二条链指到时直接判黑返回，不再重走。
 *
 * `startId` 可以不在索引里（建项路径上新项还没落进去），因此 `deps` 单独传，不从索引取。
 */
function reachesCycle(index: Index, startId: WorkId, deps: readonly WorkId[]): boolean {
  const stack = new Set<WorkId>([startId]);
  const done = new Set<WorkId>();
  const walk = (id: WorkId): boolean => {
    if (stack.has(id)) {
      return true;
    }
    if (done.has(id)) {
      return false;
    }
    stack.add(id);
    const hit = (index.get(id)?.dependsOn ?? []).some(walk);
    stack.delete(id);
    done.add(id);
    return hit;
  };
  return deps.some(walk);
}

// ── 校验 ──────────────────────────────────────────────────────────────────

function edgeProblem(index: Index, entry: WorkItem, depId: WorkId): WorkApplyResult | undefined {
  if (typeof depId !== 'string' || depId.trim() === '') {
    return reject('invalid-input', `工作项 ${entry.id} 的前置标识不能是空的`, undefined);
  }
  // 自我依赖先按成环报，与父项那条"自挂自身"同一条理由：报"前置不存在"会把调用方引去
  // 建一个叫同一个名字的前置，而那个前置就是它自己。
  if (depId === entry.id) {
    return reject('cycle', `工作项 ${entry.id} 不能依赖自己`, entry.id);
  }
  const dep = index.get(depId);
  if (dep === undefined) {
    // **建项时就拒**：一个解析不到的前置在运行期一律判未满足（fail closed），
    // 于是它挡着的那一项永久卡死，而没有任何地方会报错。
    return reject(
      'not-found',
      `工作项 ${entry.id} 声明的前置 ${depId} 不存在；先把它建出来，或改掉这个标识`,
      depId,
    );
  }
  if (widerThan(entry.scope, dep.scope)) {
    return reject(
      'scope-mismatch',
      `工作项 ${entry.id} 的作用域 ${entry.scope} 比它的前置 ${dep.id} 的 ${dep.scope} 更宽；${dep.scope} 一消失，这个前置永远不会 done，${entry.id} 就永久卡死`,
      dep.id,
    );
  }
  return undefined;
}

/**
 * 这一项的依赖声明立不立得住。三条一起判，顺序即上面 `edgeProblem` 的顺序。
 *
 * **没有声明的项一条都不过**（`dependsOn` 缺省或为空），老工作项的行为因此逐字不变。
 */
export function dependsProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  const deps = entry.dependsOn ?? [];
  if (deps.length === 0) {
    return undefined;
  }
  for (const depId of deps) {
    const problem = edgeProblem(index, entry, depId);
    if (problem !== undefined) {
      return problem;
    }
  }
  return reachesCycle(index, entry.id, deps)
    ? reject('cycle', `工作项 ${entry.id} 的依赖会形成环`, entry.id)
    : undefined;
}

// ── 就绪 ──────────────────────────────────────────────────────────────────

/**
 * 一个前置**算不算数了**。
 *
 * 判据是 `done`，**不是「终态」**——`failed` / `cancelled` 的前置同样挡住后继，与
 * `gates.ts` 的必经项逐字同义（`requiredBlocker` 的 `status !== 'done'`）。同一个仓库里
 * 两条同类约束不许给出两个答案；放宽它的代价是「前置失败了，后继照样被派出去做一件
 * 输入不存在的活」。
 *
 * 第二条出路是**显式豁免**：一条永久失败的前置会把整条链钉死，出口只能是有人明确地说
 * 「这一条不再挡人」。豁免落在**前置身上**而不是每个后继身上，与 `required` 同一个形状
 * （`gates.ts` 的 `blocksAsRequired` 读的也是挡人者自己的 `waivers`）——一条死掉的前置是
 * 一个决定，不该按后继的个数重复做 N 次。
 *
 * 解析不到的前置一律**判未满足**（fail closed）：宁可多等一次人工介入，不可放一个输入
 * 根本不存在的活出去（D1）。
 */
function satisfied(dep: WorkItem | undefined): boolean {
  return dep !== undefined && (dep.status === 'done' || hasWaiver(dep, 'awaiting-dependency'));
}

/**
 * 就绪判据的答案。
 *
 * **不是布尔**，理由与 `gates.ts` 的 `busySibling` 逐字相同：两个消费者都要"指名道姓
 * 说出挡着的是谁"——闸门要把它写进 `details.conflictingId`（只说一句"还没轮到你"，
 * 模型没有任何线索该去推进谁），恢复那条路要据它改写"此刻卡在谁身上"。返回布尔的话，
 * 两处都得再走一遍同一份遍历，而那第二遍迟早与第一遍的判据漂移。
 */
export type Readiness =
  { readonly ready: true } | { readonly ready: false; readonly waitingFor: WorkId };

/**
 * **就绪判据**：这一项的前置是不是全都满足了；不是的话，此刻欠着的是哪一个。
 *
 * 与调度分开：它只回答「轮不轮得到它」，不回答「现在就该做它」。后者是闸门
 * （`gates.ts`）与派发的事，把两者揉在一起会让「为什么这一项没动」多出一个说不清的答案。
 *
 * 欠着的那个按 `dependsOn` 的**声明顺序**取，不按标识或时间重排：用户写下的顺序就是他
 * 心里的优先顺序，重排会让界面上「在等谁」那句话每次刷新都可能换一个人（D2）。
 *
 * **没有声明的项恒为就绪**，老工作项因此逐字不变。
 */
export function readyOf(index: Index, entry: WorkItem): Readiness {
  for (const depId of entry.dependsOn ?? []) {
    const dependency = index.get(depId);
    const ready =
      entry.requiresOutput === true
        ? dependency?.status === 'done' && dependency.outputLocator !== undefined
        : satisfied(dependency);
    if (!ready) {
      return { ready: false, waitingFor: depId };
    }
  }
  return { ready: true };
}

/**
 * 反过来看：把 `id` 改成 `scope` 之后，**依赖它的那些**还站得住吗。
 *
 * 只在 `rescope` 那条路上用得着——建项时不可能已经有人依赖一个尚不存在的标识
 * （那样的声明在它自己建项那一刻就被判成悬空了）。与父子那条"把父项降窄等于让每个子项
 * 变宽"完全对称：把前置降窄，等于让依赖它的那些失去一个活得够久的前置。
 */
export function dependentScopeProblem(
  index: Index,
  id: WorkId,
  scope: WorkScope,
): WorkApplyResult | undefined {
  for (const other of index.values()) {
    if ((other.dependsOn ?? []).includes(id) && widerThan(other.scope, scope)) {
      return reject(
        'scope-mismatch',
        `${id} 降到 ${scope} 会让依赖它的 ${other.id}（${other.scope}）失去一个活得够久的前置`,
        other.id,
      );
    }
  }
  return undefined;
}

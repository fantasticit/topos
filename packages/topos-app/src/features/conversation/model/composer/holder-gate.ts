/**
 * **归属插件的处境 → 输入区该不该收（design §23.15 S-APP-13a/b/c）。**
 *
 * 判据只有一处：会话日志里的归属事实（宿主 `session.holder` 只回插件标识）对上插件目录当前状态，
 * 打开会话即判，不等提交。平台不认识归属者是谁，只读目录上的状态与给人看的显示名。
 *
 * - `blocked`：归属插件已停用（13a，带显示名或通用说法）或不在目录（13b）——输入区整块不可用；
 * - `starting`：已启用、尚未就绪（13c）——中性提示，草稿可编辑、发送禁用，不设超时；
 * - `failed`：启动失败（13c）——三段式，「重试」与「前往「插件」页」。
 */
import {
  sessionHolderNotice,
  type SessionHolderNotice,
  type SessionHolderStanding,
} from '@topos/core/protocol';

interface HolderCatalogRow {
  readonly id: string;
  readonly state: string;
  readonly capability?: { readonly title?: string | undefined } | undefined;
}

export type HolderGate =
  | { readonly kind: 'open' }
  | { readonly kind: 'blocked'; readonly notice: SessionHolderNotice; readonly title?: string }
  | { readonly kind: 'starting'; readonly title?: string }
  | { readonly kind: 'failed'; readonly title?: string };

const RUNNING = new Set(['active', 'degraded']);
const STARTING = new Set(['discovered', 'activating', 'migration-pending', 'draining']);
const FAILED = new Set(['failed', 'unavailable', 'incompatible']);

function titleOf(row: HolderCatalogRow): string | undefined {
  const title = row.capability?.title?.trim();
  return title === undefined || title === '' ? undefined : title;
}

/** 启停开关（`plugin.list` 的启用栏）：插件按包名对上；它与运行状态是两件事，宿主两样都看。 */
interface HolderSwitch {
  readonly packageName: string;
  readonly enabled: boolean;
}

/**
 * 归属插件标识缺席（含还没问到）即放行：没有归属的会话本来就交主模型。
 *
 * **开关关着即停用**，不等运行状态跟上：下次运行才生效的插件在关掉之后运行状态仍是在跑，
 * 而宿主此刻已经按开关拒收——两边若各看一样，屏幕上会是一个点了才报错的输入框。
 */
export function holderGateOf(
  holder: string | null | undefined,
  catalog: readonly HolderCatalogRow[],
  switches: readonly HolderSwitch[] = [],
): HolderGate {
  if (holder === null || holder === undefined) {
    return { kind: 'open' };
  }
  const row = catalog.find((one) => one.id === holder);
  if (row === undefined) {
    return { kind: 'blocked', notice: sessionHolderNotice({ kind: 'absent' }) };
  }
  const switchedOff = switches.some((one) => one.packageName === holder && !one.enabled);
  if (!switchedOff && RUNNING.has(row.state)) {
    return { kind: 'open' };
  }
  const title = titleOf(row);
  if (switchedOff) {
    const named = title === undefined ? {} : { title };
    return {
      kind: 'blocked',
      notice: sessionHolderNotice({ kind: 'disabled', ...named }),
      ...named,
    };
  }
  const named = title === undefined ? {} : { title };
  if (STARTING.has(row.state)) {
    return { kind: 'starting', ...named };
  }
  if (FAILED.has(row.state)) {
    return { kind: 'failed', ...named };
  }
  const standing: SessionHolderStanding = { kind: 'disabled', ...named };
  return { kind: 'blocked', notice: sessionHolderNotice(standing), ...named };
}

/** 输入区里那句占位：说出「怎样才能继续」，不出现任何标识。 */
export function holderPlaceholderOf(gate: HolderGate): string | undefined {
  if (gate.kind !== 'blocked') {
    return undefined;
  }
  if (gate.notice.action === 'new-task') {
    return '此会话无法继续，请新建任务';
  }
  return gate.title === undefined
    ? '启用处理此会话的插件后可继续此会话'
    : `启用「${gate.title}」后可继续此会话`;
}

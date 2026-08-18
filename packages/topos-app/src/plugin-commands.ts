import type { HostBridge } from './host-bridge.js';
import type { PluginRow } from './live-state.js';

/**
 * 一份交给用户审批的材料：它是谁、要什么、因此会在什么限制下跑。
 *
 * 与 core 的 `PluginAudit`（`{ manifest, policy }`）同源，**压成一层**：界面要展示的
 * 就是这几条，让每个组件自己去 `audit.manifest.capabilities` 里掏，等于把宿主的
 * 内部形状散进每一个渲染分支。
 */
export interface PluginAuditView {
  readonly id: string;
  readonly name: string;
  /** 它声明要的能力。**空表是合法的**——只贡献提示词分节的插件什么都不需要。 */
  readonly capabilities: readonly string[];
  readonly mode: string;
  readonly network: boolean;
  readonly subprocess: boolean;
  readonly askUser: boolean;
  /**
   * 这台机器上**哪些声明真的拦得住**。老宿主不回这一段，因此可缺。
   *
   * 摆给用户看：他点「确认启用」是一次授权，而授权的前提是知道这份声明有多少是真的。
   */
  readonly enforcement?: { readonly files: string; readonly network: string } | undefined;
}

/**
 * 加载前审计。
 *
 * **读不出来时给不出审计，而不是一份"什么都不要"的空声明**：清单是权限声明，
 * 一份坏掉的清单若静默退化成"没有能力声明"，得到的就是一个不声明任何限制的插件，
 * 而清单驱动这套设计的全部意义正是防这件事。
 */
export async function auditPlugin(
  bridge: HostBridge,
  id: string,
): Promise<PluginAuditView | undefined> {
  const raw = await bridge.call('plugin.audit', { id }).catch(() => undefined);
  return auditViewOf(id, raw);
}

/**
 * 开或关一个插件。
 *
 * **回执以宿主为准**：它说没生效就是没生效（写盘失败、或那个标识根本不在盘上）。
 * 失败时给不出回执，界面据此不刷新，用户看到的仍是改之前那份真实状态。
 */
export async function setPluginEnabled(
  bridge: HostBridge,
  id: string,
  enabled: boolean,
): Promise<PluginRow | undefined> {
  const raw = await bridge
    .call(enabled ? 'plugin.enable' : 'plugin.disable', { id })
    .catch(() => undefined);
  const [row] = pluginRowsOf([raw]);
  return row;
}

/** 进程级的插件表。宿主不认这个方法时给空表，代价至多是那一栏为空。 */
export async function loadPlugins(bridge: HostBridge): Promise<PluginRow[]> {
  return pluginRowsOf(await bridge.call('plugin.list').catch(() => []));
}

/**
 * 清单里的一行。**坏掉的那一条带着错说明留在表里**——看不见就修不动，
 * 而"清单突然变短"是一类没有任何现象的故障。
 */
export function pluginRowsOf(value: unknown): PluginRow[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as {
      id?: unknown;
      enabled?: unknown;
      error?: unknown;
      name?: unknown;
      description?: unknown;
      capabilities?: unknown;
      tools?: unknown;
      bundled?: unknown;
    };
    if (typeof item.id !== 'string') {
      return [];
    }
    return [
      {
        id: item.id,
        enabled: item.enabled === true,
        ...(typeof item.error === 'string' ? { error: item.error } : {}),
        // 清单里的那几样：**可缺**，老宿主不回它们时卡片少几行而已。
        ...(typeof item.name === 'string' ? { name: item.name } : {}),
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        ...(strings(item.capabilities) === undefined
          ? {}
          : { capabilities: strings(item.capabilities) }),
        ...(strings(item.tools) === undefined ? {} : { tools: strings(item.tools) }),
        ...(item.bundled === true ? { bundled: true } : {}),
      },
    ];
  });
}

export function auditViewOf(id: string, raw: unknown): PluginAuditView | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const body = raw as { manifest?: unknown; policy?: unknown; enforcement?: unknown };
  if (typeof body.manifest !== 'object' || body.manifest === null) {
    return undefined;
  }
  if (typeof body.policy !== 'object' || body.policy === null) {
    return undefined;
  }
  const manifest = body.manifest as { name?: unknown; capabilities?: unknown };
  const policy = body.policy as {
    mode?: unknown;
    network?: unknown;
    subprocess?: unknown;
    askUser?: unknown;
  };
  return {
    id,
    name: typeof manifest.name === 'string' ? manifest.name : id,
    capabilities: (Array.isArray(manifest.capabilities) ? manifest.capabilities : []).filter(
      (one): one is string => typeof one === 'string',
    ),
    mode: typeof policy.mode === 'string' ? policy.mode : '',
    ...(enforcementViewOf(body.enforcement) === undefined
      ? {}
      : { enforcement: enforcementViewOf(body.enforcement) }),
    network: policy.network === true,
    subprocess: policy.subprocess === true,
    askUser: policy.askUser === true,
  };
}

/** 字符串数组，且**空数组也算没有**——摆一行空标签不如不摆。 */
function strings(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const kept = value.filter((one): one is string => typeof one === 'string');
  return kept.length === 0 ? undefined : kept;
}

/** 强制力那一段。**老宿主不回它就是没有**，不编一个"都拦得住"出来。 */
function enforcementViewOf(raw: unknown): { files: string; network: string } | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const one = raw as { files?: unknown; network?: unknown };
  if (typeof one.files !== 'string' || typeof one.network !== 'string') {
    return undefined;
  }
  return { files: one.files, network: one.network };
}

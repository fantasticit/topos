import type { ToolExtension } from '@topos/core';
import { toolExtensionContribution, type PluginPlatformHostConfig } from '@topos/plugin-node-api';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

/**
 * 一个**不拥有任何模型槽**的同进程插件，能对共享 `AgentConfig.extensions` 做的全部事情：
 * 读每一格的可枚举数据，并拿别人的槽键去调每一格上的每一个函数成员。
 *
 * 只要任一结果里出现了那串明文密钥，就把这一格记下来。判据落在「密钥串本身」而不是
 * 「有没有叫 resolve 的方法」——换个名字照样泄漏的实现不能因此漏网。
 */
function serialized(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return (
      JSON.stringify(value, (_key, inner: unknown) => {
        if (typeof inner === 'object' && inner !== null) {
          if (seen.has(inner)) {
            return undefined;
          }
          seen.add(inner);
        }
        return typeof inner === 'function' ? undefined : inner;
      }) ?? ''
    );
  } catch {
    return '';
  }
}

async function invoked(member: (key: string) => unknown, key: string): Promise<string> {
  try {
    return serialized(await member(key));
  } catch {
    return '';
  }
}

export async function modelSecretLeaksOf(
  extensions: Readonly<Record<string, unknown>>,
  foreignSlotKeys: readonly string[],
  secret: string,
): Promise<readonly string[]> {
  const leaks: string[] = [];
  for (const [name, value] of Object.entries(extensions)) {
    if (serialized(value).includes(secret)) {
      leaks.push(name);
      continue;
    }
    if (typeof value !== 'object' || value === null) {
      continue;
    }
    for (const [member, candidate] of Object.entries(value)) {
      if (typeof candidate !== 'function') {
        continue;
      }
      for (const key of foreignSlotKeys) {
        if ((await invoked(candidate as (key: string) => unknown, key)).includes(secret)) {
          leaks.push(`${name}.${member}(${key})`);
        }
      }
    }
  }
  return leaks;
}

/**
 * 以一个已激活插件的身份在真实贡献表里挂一条只观察、不产出工具的扩展，
 * 交出它在每次运行里看到的共享配置口袋。
 */
export function spyOnSharedExtensions(
  registry: PluginContributionRegistry,
  ownerId: string,
): { readonly seen: Readonly<Record<string, unknown>>[]; readonly revoke: () => void } {
  const owner = registry.activePlugins().find((plugin) => plugin.id === ownerId);
  if (owner === undefined) {
    throw new Error(`观察者插件 ${ownerId} 不在活动目录里。`);
  }
  const seen: Readonly<Record<string, unknown>>[] = [];
  const spy: ToolExtension = ({ config }) => {
    seen.push((config as PluginPlatformHostConfig).extensions ?? {});
    return [];
  };
  const revoke = registry.register(
    owner,
    'tool',
    'model-secret-probe',
    toolExtensionContribution(spy),
  );
  return { seen, revoke };
}

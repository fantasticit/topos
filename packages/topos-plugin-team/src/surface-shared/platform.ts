/**
 * 本插件两张会话内界面（成员卡、团队活动分区）共用的平台接线：外观、当前会话、头像与高度上报。
 * 浏览器安全；只经 `@topos/plugin-ui-api` 的客户端说话。
 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { summonRefOf, type SummonRef } from '@topos/core/protocol';

/** 平台当前的外观：亮暗与字号以平台说的为准，问不到就退回缺省。 */
export interface SurfaceAppearance {
  readonly scheme: 'light' | 'dark';
  readonly typeSize?: number | undefined;
  readonly fontSmoothing?: boolean | undefined;
}

export async function surfaceAppearanceOf(
  client: Pick<PluginSurfaceClient, 'call'>,
): Promise<SurfaceAppearance> {
  try {
    const tokens = (await client.call('appearance.tokens')) as {
      readonly appearance?: {
        readonly scheme?: unknown;
        readonly typeSize?: unknown;
        readonly fontSmoothing?: unknown;
      };
    } | null;
    const appearance = tokens?.appearance;
    return {
      scheme: appearance?.scheme === 'dark' ? 'dark' : 'light',
      ...(typeof appearance?.typeSize === 'number' ? { typeSize: appearance.typeSize } : {}),
      ...(typeof appearance?.fontSmoothing === 'boolean'
        ? { fontSmoothing: appearance.fontSmoothing }
        : {}),
    };
  } catch {
    return { scheme: 'light' };
  }
}

/** 把平台外观落到界面文档根上：与 App 根元素同一组属性与变量，`tokens.css` 按它们接住。 */
export function paintSurfaceRoot(root: HTMLElement, appearance: SurfaceAppearance): void {
  root.dataset['scheme'] = appearance.scheme;
  root.style.colorScheme = appearance.scheme;
  root.dataset['fontSmoothing'] = appearance.fontSmoothing === false ? 'off' : 'on';
  if (appearance.typeSize !== undefined) {
    root.style.setProperty('--type-size', `${String(appearance.typeSize)}px`);
  }
}

/** 当前会话：标识、脉冲（转录推进即变）与当前召唤。 */
export interface SurfaceConversation {
  readonly sessionId: string;
  readonly pulse: number;
  readonly summon?: SummonRef | undefined;
}

export function conversationOf(value: unknown): SurfaceConversation | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.sessionId !== 'string' || typeof row.pulse !== 'number') {
    return undefined;
  }
  const summon = summonRefOf(row.summon);
  return {
    sessionId: row.sessionId,
    pulse: row.pulse,
    ...(summon === undefined ? {} : { summon }),
  };
}

/** 召唤目录里一位的头像字节（平台按已装的包与工作区核对）。 */
export function surfaceAvatarSource(client: Pick<PluginSurfaceClient, 'call'>) {
  return {
    read: (ref: { readonly id: string; readonly path: string }) =>
      client.call('catalog.read', { kind: 'avatar', id: ref.id, path: ref.path }),
  };
}

/** 主体高度一变就上报（标题行与外框由 App 画）。返回停止观察的函数。 */
export function reportHeight(
  client: Pick<PluginSurfaceClient, 'report'>,
  element: HTMLElement,
  extra: () => Readonly<Record<string, unknown>> = () => ({}),
): () => void {
  let last = -1;
  const send = () => {
    const height = Math.ceil(element.getBoundingClientRect().height);
    if (height !== last) {
      last = height;
      void client.report({ height, ...extra() }).catch(() => undefined);
    }
  };
  const observer = new ResizeObserver(send);
  observer.observe(element);
  send();
  return () => observer.disconnect();
}

/**
 * 本插件几块隔离界面共用的平台接线：外观、当前会话与高度上报（与团队插件同一形态，各自一份——
 * 两个插件互不依赖）。浏览器安全；只经 `@topos/plugin-ui-api` 的客户端说话。
 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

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

/** 当前会话：标识、脉冲（转录推进即变）与阶段。 */
export interface SurfaceConversation {
  readonly sessionId: string;
  readonly pulse: number;
  readonly phase?: string | undefined;
}

export function conversationOf(value: unknown): SurfaceConversation | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.sessionId !== 'string' || typeof row.pulse !== 'number') {
    return undefined;
  }
  return {
    sessionId: row.sessionId,
    pulse: row.pulse,
    ...(typeof row.phase === 'string' ? { phase: row.phase } : {}),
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

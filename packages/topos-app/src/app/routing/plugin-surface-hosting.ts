/**
 * 插件界面的两组承载类请求（design §23.15 v2 修订）：输入框扩展读「这一句交给谁」、写自己的提交
 * 附注、请求暂停发送（`composer.*`）；打开本插件自己的面板、面板读回打开它时交的参数（`surface.openPanel` /
 * `surface.panel`）。**一律按调用方插件取它自己的那一份**，归属由平台按界面会话所属插件定。
 */
import type {
  SurfacePlatformRequest,
  ComposerInputSubmission,
  ComposerInputTicket,
} from '@topos/plugin-contract';

/** 输入框扩展那一路：由承载它的输入框按调用方插件绑定好再交进来。 */
export interface SurfaceComposerPort {
  captureInput?: (() => ComposerInputTicket | null) | undefined;
  applyInput?: ((ticket: ComposerInputTicket, text: string) => boolean) | undefined;
  submitInput?:
    ((ticket: ComposerInputTicket, text: string) => ComposerInputSubmission) | undefined;
  ownsInput?: (() => boolean) | undefined;
  presentInput?: ((active: boolean) => boolean) | undefined;
  draft(): unknown;
  annotate(value: Readonly<Record<string, unknown>> | null): void;
  /** 打开输入框自带的模型菜单，由用户自己挑；没有可打开的菜单即 `false`。 */
  openModelMenu?: (() => boolean) | undefined;
  /** 替调用方这块界面请求暂停 / 恢复发送；输入框不支持即 `false`。 */
  holdSend?: ((held: boolean) => boolean) | undefined;
}

/** 打开插件面板：只认调用方插件自己的面板；打不开即回 `false`。 */
export type SurfacePanelOpener = (
  pluginId: string,
  surfaceId: string,
  input: Readonly<Record<string, unknown>>,
) => boolean;

export type HostingRequest = Extract<
  SurfacePlatformRequest,
  {
    readonly capability:
      | `composer.${'draft' | 'annotate' | 'captureInput' | 'applyInput' | 'submitInput' | 'presentInput' | 'openModelMenu' | 'holdSend'}`
      | 'surface.openPanel'
      | 'surface.panel';
  }
>;

export function isHostingRequest(request: SurfacePlatformRequest): request is HostingRequest {
  return (
    request.capability === 'composer.draft' ||
    request.capability === 'composer.captureInput' ||
    request.capability === 'composer.applyInput' ||
    request.capability === 'composer.submitInput' ||
    request.capability === 'composer.presentInput' ||
    request.capability === 'composer.annotate' ||
    request.capability === 'composer.openModelMenu' ||
    request.capability === 'composer.holdSend' ||
    request.capability === 'surface.openPanel' ||
    request.capability === 'surface.panel'
  );
}

export function performHostingRequest(
  pluginId: string,
  platform: {
    readonly composer?: SurfaceComposerPort | undefined;
    readonly openPanel?: SurfacePanelOpener | undefined;
    readonly panelInput?: Readonly<Record<string, unknown>> | undefined;
  },
  request: HostingRequest,
): Promise<unknown> {
  if (request.capability === 'surface.panel') {
    return Promise.resolve({ input: platform.panelInput ?? {} });
  }
  if (request.capability === 'surface.openPanel') {
    const opened = platform.openPanel?.(pluginId, request.input.surface, request.input.input);
    return opened === true
      ? Promise.resolve({ accepted: true })
      : Promise.reject(new Error('目标面板不可用。'));
  }
  if (platform.composer === undefined) {
    return Promise.reject(new Error('当前位置不在输入框里。'));
  }
  if (request.capability === 'composer.draft') {
    return Promise.resolve(platform.composer.draft());
  }
  if (request.capability === 'composer.captureInput') {
    return Promise.resolve({ ticket: platform.composer.captureInput?.() ?? null });
  }
  if (request.capability === 'composer.submitInput') {
    return Promise.resolve(
      platform.composer.submitInput?.(request.input.ticket, request.input.text) ?? {
        applied: false,
        accepted: false,
      },
    );
  }
  if (request.capability === 'composer.presentInput') {
    return Promise.resolve({
      accepted: platform.composer.presentInput?.(request.input.active) ?? false,
    });
  }
  if (request.capability === 'composer.applyInput') {
    return Promise.resolve({
      accepted: platform.composer.applyInput?.(request.input.ticket, request.input.text) ?? false,
    });
  }
  if (request.capability === 'composer.openModelMenu') {
    return Promise.resolve({ accepted: platform.composer.openModelMenu?.() ?? false });
  }
  if (request.capability === 'composer.holdSend') {
    return Promise.resolve({
      accepted: platform.composer.holdSend?.(request.input.held) ?? false,
    });
  }
  platform.composer.annotate(request.input.value);
  return Promise.resolve({ accepted: true });
}

import { navigateSurfaceHistory } from './surface-location-store.js';
import { parseSurfacePlatformRequest } from '@topos/plugin-contract';
import {
  isNotificationRequest,
  performNotificationRequest,
} from './plugin-surface-notifications.js';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import { openExternalLink } from '@/platform/desktop/open-link.js';
import { openSystemSettings } from '@/platform/desktop/desktop-system.js';

import { performCatalogRead } from './plugin-surface-catalog.js';
import {
  performInputRequest,
  type InputRequestSurfaceRequest,
} from './plugin-surface-input-request.js';
import {
  isChannelRequest,
  performChannelRequest,
  type SurfaceChannel,
} from './plugin-surface-port.js';
import { isHostingRequest, performHostingRequest } from './plugin-surface-hosting.js';
import {
  performConversationRequest,
  performWorkspaceRequest,
  type WorkspaceSurfaceRequest,
} from './plugin-surface-requests.js';
import { performAppearanceRequest } from './plugin-surface-appearance.js';
import type { PluginSurfaceBridge, SurfacePlatform } from './plugin-surface-host-types.js';

function performPreferenceAndNavigation(
  platform: SurfacePlatform,
  request: ReturnType<typeof parseSurfacePlatformRequest>,
): Promise<unknown> {
  if (request === null) {
    return Promise.reject(new Error('插件界面请求不符合平台能力契约。'));
  }
  if (request.capability === 'preference.read') {
    return Promise.resolve({ key: request.input.key, value: platform.keepAwake ?? false });
  }
  if (request.capability === 'preference.write') {
    return platform.onSaveKeepAwake === undefined
      ? Promise.reject(new Error('该偏好设置当前不可修改。'))
      : platform.onSaveKeepAwake(request.input.value).then(() => ({ accepted: true }));
  }
  if (request.capability === 'navigation.history') {
    navigateSurfaceHistory(request.input.direction);
    return Promise.resolve({ accepted: true });
  }
  if (request.capability === 'navigation.location') {
    if (request.input.value !== undefined) {
      platform.location?.write(request.input.value);
    }
    return Promise.resolve(platform.location?.read() ?? null);
  }
  if (request.capability === 'navigation.targets') {
    return Promise.resolve({ targets: platform.navigation?.targets ?? {} });
  }
  if (request.capability === 'navigation.open') {
    if (
      platform.navigation === undefined ||
      !Object.values(platform.navigation.targets).includes(request.input.handle)
    ) {
      return Promise.reject(new Error('目标位置不可用。'));
    }
    platform.navigation.open(request.input.handle);
    return Promise.resolve({ accepted: true });
  }
  return Promise.reject(new Error('插件界面请求不符合平台能力契约。'));
}

function insertText(platform: SurfacePlatform, text: string): Promise<unknown> {
  if (platform.onCompose === undefined) {
    return Promise.reject(new Error('编写请求不可用。'));
  }
  platform.onCompose(text);
  return Promise.resolve({ accepted: true });
}

type LeaveAppRequest = Extract<
  NonNullable<ReturnType<typeof parseSurfacePlatformRequest>>,
  { readonly capability: 'external.open' | 'system.openSettings' }
>;

function isLeaveAppRequest(
  parsed: NonNullable<ReturnType<typeof parseSurfacePlatformRequest>>,
): parsed is LeaveAppRequest {
  return parsed.capability === 'external.open' || parsed.capability === 'system.openSettings';
}

/** 交给应用之外的两类请求：系统浏览器打开网址、系统设置打开固定一页。 */
function performLeaveApp(parsed: LeaveAppRequest): Promise<unknown> {
  if (parsed.capability === 'system.openSettings') {
    return openSystemSettings(window, parsed.input.section).then(() => ({ accepted: true }));
  }
  return openExternalLink(window, parsed.input.url).then((accepted) => {
    if (!accepted) {
      throw new Error('系统浏览器当前不可用。');
    }
    return { accepted: true };
  });
}

export function performRequest(
  bridge: PluginSurfaceBridge,
  surface: PluginCatalogSurface,
  sessionToken: string | (() => Promise<string>),
  platform: SurfacePlatform,
  request: { readonly capability: string; readonly input: Record<string, unknown> },
  channel: SurfaceChannel,
): Promise<unknown> {
  const parsed = parseSurfacePlatformRequest(request.capability, request.input);
  if (parsed === null || surface.lifecycle !== 'runtime') {
    return Promise.reject(new Error('插件界面请求不符合平台能力契约。'));
  }
  if (isChannelRequest(parsed)) {
    return performChannelRequest(channel, parsed);
  }
  if (isNotificationRequest(parsed)) {
    return performNotificationRequest(platform.clientNotifications === true, parsed);
  }
  if (isHostingRequest(parsed)) {
    return performHostingRequest(surface.pluginId, platform, parsed);
  }
  if (parsed.capability.startsWith('workspace.')) {
    return performWorkspaceRequest(platform, parsed as WorkspaceSurfaceRequest);
  }
  if (parsed.capability === 'composer.insertText') {
    return insertText(platform, parsed.input.text);
  }
  if (parsed.capability === 'catalog.read') {
    return performCatalogRead(
      bridge,
      parsed.input,
      (kind) => (platform as unknown as Record<string, readonly unknown[] | undefined>)[kind],
    );
  }
  if (parsed.capability.startsWith('preference.') || parsed.capability.startsWith('navigation.')) {
    return performPreferenceAndNavigation(platform, parsed);
  }
  if (parsed.capability.startsWith('conversation.')) {
    return performConversationRequest(bridge, platform, parsed, surface);
  }
  if (parsed.capability.startsWith('input-request.')) {
    return performInputRequest(
      surface,
      platform.inputRequest,
      parsed as InputRequestSurfaceRequest,
    );
  }
  if (parsed.capability.startsWith('appearance.')) {
    return performAppearanceRequest(
      platform.appearance,
      parsed as Parameters<typeof performAppearanceRequest>[1],
    );
  }
  if (isLeaveAppRequest(parsed)) {
    return performLeaveApp(parsed);
  }
  if (parsed.capability === 'folder.pick') {
    return platform.onPickFolder === undefined
      ? Promise.reject(new Error('当前环境无法选择本地文件夹。请在桌面应用中重试。'))
      : platform.onPickFolder().then((path) => ({ path: path ?? null }));
  }
  if (AUTHORIZATIONS.has(parsed.capability)) {
    return performAuthorization(bridge, surface, sessionToken, platform, parsed);
  }
  if (parsed.capability === 'process-grants.revoke') {
    // 插件身份取自承载这块界面的目录项，界面只说得出撤哪份请求、哪个程序。
    return bridge.call('plugin.process-grants.revoke', {
      pluginId: surface.pluginId,
      requests: [...parsed.input.requests],
    });
  }
  if (parsed.capability !== 'control.call') {
    return Promise.reject(new Error('插件界面请求不符合平台能力契约。'));
  }
  return resolveSessionToken(sessionToken).then((token) =>
    bridge.call('plugin.call', {
      pluginId: surface.pluginId,
      method: parsed.input.method,
      params: parsed.input.params,
      surfaceSession: token,
    }),
  );
}

function resolveSessionToken(token: string | (() => Promise<string>)): Promise<string> {
  return typeof token === 'string' ? Promise.resolve(token) : token();
}

const AUTHORIZATIONS = new Set(['network.authorize', 'process-grants.authorize']);
function performAuthorization(
  bridge: PluginSurfaceBridge,
  surface: PluginCatalogSurface,
  sessionToken: string | (() => Promise<string>),
  platform: SurfacePlatform,
  request: NonNullable<ReturnType<typeof parseSurfacePlatformRequest>>,
): Promise<unknown> {
  if (request.capability === 'network.authorize') {
    const approved = window.confirm(
      `是否允许此插件访问 ${request.input.host}？仅在确认该来源可信后允许。`,
    );
    if (!approved) {
      return Promise.resolve({ authorized: false });
    }
    return resolveSessionToken(sessionToken).then((token) =>
      bridge.call('plugin.network.authorize', {
        pluginId: surface.pluginId,
        host: request.input.host,
        approved: true,
        surfaceSession: token,
      }),
    );
  }
  if (request.capability === 'process-grants.authorize') {
    return platform.onAuthorizeProcesses === undefined
      ? Promise.reject(new Error('本机程序授权当前不可用。'))
      : platform
          .onAuthorizeProcesses(request.input.requests)
          .then((authorized) => ({ authorized }));
  }
  return Promise.reject(new Error('授权请求不符合平台契约。'));
}

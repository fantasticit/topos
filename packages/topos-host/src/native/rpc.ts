import os from 'node:os';
import { handleDesktopPrivacy } from '../desktop-privacy-rpc.js';
import { nativeAttentionOf, claimDesktopNotification } from './attention.js';
import { processObservationOf } from './process-monitor.js';
import { onlyKeys } from '../local-document.js';
import {
  readExecutionResources,
  saveExecutionResources,
  resourcePreset,
} from './resource-policy.js';
import { readWindowLayout, updateWindowLayout } from './layout.js';
import { desktopSummary } from './summary.js';
import { revisionOf } from '../local-document.js';
import type { ToposHost } from '../host.js';
import { requiredString, optionalString } from '../json-rpc.js';
import { nativeLifecycleOf } from './lifecycle.js';
import { checkpointOf, nativeError } from './window-registry.js';
import {
  readWindowPlacement,
  saveWindowPlacement,
  restoreWindowPlacement,
} from './window-placement.js';

type Method = (host: ToposHost, params: Record<string, unknown>, signal?: AbortSignal) => unknown;
export const NATIVE_METHODS: Readonly<Record<string, Method>> = {
  'desktop.placement.read': (host, p) => readWindowPlacement(host, requiredString(p, 'surfaceRef')),
  'desktop.placement.restore': (host, p) =>
    restoreWindowPlacement(host, requiredString(p, 'surfaceRef'), p.displays),
  'desktop.placement.save': (host, p) =>
    saveWindowPlacement(
      host,
      requiredString(p, 'surfaceRef'),
      revisionOf(p.expectedRevision),
      p.placement,
    ),
  'desktop.processes.read': (host) => {
    const privacy = handleDesktopPrivacy(host, 'desktop.privacy.read', {});
    if ('phase' in privacy && privacy.phase === 'covered') {
      return { state: 'hidden', entries: [] };
    }
    return processObservationOf(host).read();
  },
  'desktop.resources.capabilities': () => ({
    concurrency: true,
    toolchainThreads: true,
    priority: process.platform !== 'win32',
    logicalCpus: os.availableParallelism(),
  }),
  'desktop.processes.termination-preview': (host, p, signal) => {
    onlyKeys(p, ['opaqueRef', 'sampleRevision']);
    return processObservationOf(host).previewTermination(
      signal ?? host,
      requiredString(p, 'opaqueRef'),
      revisionOf(p.sampleRevision),
    );
  },
  'desktop.processes.terminate': (host, p, signal) => {
    onlyKeys(p, ['token', 'force']);
    return processObservationOf(host).confirmTermination(
      signal ?? host,
      requiredString(p, 'token'),
      p.force === true,
    );
  },

  'desktop.notifications.claim': (host, p) =>
    claimDesktopNotification(
      host,
      requiredString(p, 'sessionId'),
      requiredString(p, 'phase'),
      p.foreground === true,
    ),
  'desktop.attention.read': (host, p, signal) =>
    nativeAttentionOf(host).read(
      signal ?? host,
      requiredString(p, 'workspaceId'),
      requiredString(p, 'sessionId'),
    ),
  'desktop.attention.answer': (host, p, signal) =>
    nativeAttentionOf(host).answer(
      signal ?? host,
      requiredString(p, 'requestRevision'),
      requiredString(p, 'decision'),
    ),
  'desktop.notifications.route': (host, p) => {
    const kind = requiredString(p, 'kind');
    if (kind !== 'attention' && kind !== 'completed' && kind !== 'error') {
      return nativeError('INVALID_PARAMS', '提醒状态无效。请重新读取任务状态。');
    }
    return nativeAttentionOf(host).router.route(
      { eventId: requiredString(p, 'eventId'), revision: revisionOf(p.revision), kind },
      {
        foreground: p.foreground === true,
        statusVisible: p.statusVisible === true,
        notifications: p.notifications === true,
        privacy: p.privacy === true,
      },
    );
  },
  'desktop.resources.read': readExecutionResources,
  'desktop.resources.save': (host, p) =>
    saveExecutionResources(host, revisionOf(p.expectedRevision), p.patch),
  'desktop.resources.preset': (host, p) =>
    saveExecutionResources(
      host,
      revisionOf(p.expectedRevision),
      resourcePreset(requiredString(p, 'preset')),
    ),
  'desktop.layout.read': readWindowLayout,
  'desktop.layout.save': (host, p) =>
    updateWindowLayout(host, revisionOf(p.expectedRevision), 'save', p.root),
  'desktop.layout.reset': (host, p) =>
    updateWindowLayout(host, revisionOf(p.expectedRevision), 'reset'),
  'desktop.layout.undo': (host, p) =>
    updateWindowLayout(host, revisionOf(p.expectedRevision), 'undo'),
  'desktop.summary.read': (host, p, signal) =>
    desktopSummary(host, requiredString(p, 'timeZone'), signal),
  'desktop.surfaces.register': (host, p, signal) =>
    nativeLifecycleOf(host).surfaces.register(
      signal ?? host,
      requiredString(p, 'windowId'),
      requiredString(p, 'surfaceRef'),
    ),
  'desktop.surfaces.transfer': (host, p, signal) =>
    nativeLifecycleOf(host).surfaces.begin(
      signal ?? host,
      requiredString(p, 'surfaceRef'),
      requiredString(p, 'sourceWindowId'),
      requiredString(p, 'targetWindowId'),
      requiredString(p, 'generation'),
    ),
  'desktop.surfaces.accept': (host, p, signal) =>
    nativeLifecycleOf(host).surfaces.accept(signal ?? host, requiredString(p, 'token')),
  'desktop.surfaces.cancel': (host, p, signal) =>
    nativeLifecycleOf(host).surfaces.cancel(signal ?? host, requiredString(p, 'token')),
  'desktop.surfaces.read': (host) => nativeLifecycleOf(host).surfaces.read(),
  'desktop.surfaces.pending': (host, p, signal) =>
    nativeLifecycleOf(host).surfaces.pending(signal ?? host, requiredString(p, 'windowId')),
  'desktop.windows.register': (host, params, signal) =>
    nativeLifecycleOf(host).registerWindow(signal ?? host, requiredString(params, 'kind'), signal),
  'desktop.windows.reconnect': (host, p, signal) =>
    nativeLifecycleOf(host).reconnectWindow(
      signal ?? host,
      requiredString(p, 'windowId'),
      requiredString(p, 'recoveryKey'),
      signal,
    ),
  'desktop.windows.checkpoint': (host, params, signal) =>
    nativeLifecycleOf(host).windows.checkpoint(
      signal ?? host,
      requiredString(params, 'windowId'),
      checkpointOf({
        revision: params.revision,
        dirty: params.dirty,
        composing: params.composing,
        pendingWrites: params.pendingWrites,
      }),
      optionalString(params, 'barrierId'),
    ),
  'desktop.windows.ready': (host, p, signal) =>
    nativeLifecycleOf(host).windows.ready(
      signal ?? host,
      requiredString(p, 'windowId'),
      revisionOf(p.privacyGeneration),
      p.covered === true,
      p.themeReady === true,
    ),
  'desktop.windows.close': (host, params, signal) =>
    nativeLifecycleOf(host).windows.remove(signal ?? host, requiredString(params, 'windowId')),
  'desktop.lifecycle.inspect': (host, _p, signal) => nativeLifecycleOf(host).inspect(signal),
  'desktop.lifecycle.prepare': (host, params, signal) => {
    const kind = requiredString(params, 'kind');
    if (kind !== 'quit' && kind !== 'restart') {
      return nativeError('INVALID_PARAMS', '退出操作无效。请重新检查。');
    }
    return nativeLifecycleOf(host).prepare(
      signal ?? host,
      kind,
      signal,
      params.discardDrafts === true,
    );
  },
  'desktop.lifecycle.cancel': (host, params, signal) =>
    nativeLifecycleOf(host).cancel(signal ?? host, optionalString(params, 'token')),
  'desktop.lifecycle.handoff': (host, p, signal) =>
    nativeLifecycleOf(host).authorizeHandoff(signal ?? host, requiredString(p, 'token')),
  'desktop.lifecycle.commit': (host, params, signal) =>
    nativeLifecycleOf(host).commit(signal ?? host, requiredString(params, 'token')),
};

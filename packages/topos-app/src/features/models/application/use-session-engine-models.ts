/**
 * 模型菜单里的插件引擎行：按工作区问宿主 `session.engines.list`。
 *
 * 挂上即问一次（打开旧会话时触发器要按绑定画出那一行），菜单每次打开再问一次（插件那一侧的
 * 可执行性会变）。上一次的结果按连接与工作区记着，重挂时先画它，避免触发器闪回通用图标。
 * 宿主没有这个方法或出错时就是没有引擎行，不加提示——菜单与没装插件时一致。
 */
import { useCallback, useEffect, useState } from 'react';
import type { ComposerEngineModel } from '@topos/ui/platform/host/contracts/session-engine-listings.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import { sessionEngineModelsOf } from '@/platform/host/contracts/session-engine-listings.js';

const NONE: readonly ComposerEngineModel[] = [];
const remembered = new WeakMap<HostBridge, Map<string, readonly ComposerEngineModel[]>>();

function recall(bridge: HostBridge | undefined, workspaceId: string) {
  return bridge === undefined ? NONE : (remembered.get(bridge)?.get(workspaceId) ?? NONE);
}

/** 输入坞与模型菜单都要这份列表；同一时刻对同一工作区只问一次宿主。 */
const inFlight = new WeakMap<HostBridge, Map<string, Promise<readonly ComposerEngineModel[]>>>();

function listOnce(bridge: HostBridge, workspaceId: string) {
  let pending = inFlight.get(bridge);
  if (pending === undefined) {
    pending = new Map();
    inFlight.set(bridge, pending);
  }
  const existing = pending.get(workspaceId);
  if (existing !== undefined) {
    return existing;
  }
  const entries = pending;
  const request = bridge
    .call('session.engines.list', { workspaceId })
    .then(sessionEngineModelsOf, () => NONE)
    .then((models) => {
      let byWorkspace = remembered.get(bridge);
      if (byWorkspace === undefined) {
        byWorkspace = new Map();
        remembered.set(bridge, byWorkspace);
      }
      byWorkspace.set(workspaceId, models);
      return models;
    })
    .finally(() => entries.delete(workspaceId));
  entries.set(workspaceId, request);
  return request;
}

export function useSessionEngineModels(bridge: HostBridge | undefined, workspaceId: string) {
  const [state, setState] = useState(() => ({
    bridge,
    workspaceId,
    models: recall(bridge, workspaceId),
  }));
  const current =
    state.bridge === bridge && state.workspaceId === workspaceId
      ? state.models
      : recall(bridge, workspaceId);
  const reload = useCallback(() => {
    if (bridge === undefined || workspaceId === '') {
      return;
    }
    void listOnce(bridge, workspaceId).then((models) => {
      setState({ bridge, workspaceId, models });
    });
  }, [bridge, workspaceId]);
  useEffect(reload, [reload]);
  return { models: current, reload };
}

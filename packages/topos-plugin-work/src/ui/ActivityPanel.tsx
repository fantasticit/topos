import { Alert } from 'antd';
import { useEffect, useState } from 'react';
import type { WorkItemView } from '@topos/core/protocol';
import type { UiServices } from '@topos/ui-extension';
import { ActiveDock } from './ActiveDock.js';
import type { DockRowInput } from './active-dock.js';

export interface ActivityPanelInput {
  readonly rows: readonly DockRowInput[];
  readonly sessionId?: string | null | undefined;
  readonly workspaceId?: string | null | undefined;
}

function treeOf(value: unknown): readonly WorkItemView[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item: unknown) =>
        typeof item !== 'object' ||
        item === null ||
        !('id' in item) ||
        typeof item.id !== 'string' ||
        !('title' in item) ||
        typeof item.title !== 'string' ||
        !('status' in item) ||
        typeof item.status !== 'string' ||
        !('assignee' in item) ||
        typeof item.assignee !== 'string',
    )
  ) {
    throw new Error('活动列表返回了无法识别的数据。请重新连接后台服务后重试。');
  }
  return value as WorkItemView[];
}

/** 两个持久流由插件控制面合并；增量只触发重读，不混用两份序号。 */
export function ActivityPanel(props: ActivityPanelInput & { services: UiServices }) {
  const [tree, setTree] = useState<readonly WorkItemView[]>([]);
  const [error, setError] = useState<string>();
  const { services, workspaceId, sessionId } = props;
  useEffect(() => {
    setTree([]);
    setError(undefined);
    if (services.control === undefined || !workspaceId || !sessionId) {
      return;
    }
    let disposed = false;
    let revision = 0;
    let reading = false;
    const refresh = async () => {
      revision += 1;
      if (reading) {
        return;
      }
      reading = true;
      try {
        let captured: number;
        do {
          captured = revision;
          const result = treeOf(
            await services.control!.call('@topos/plugin-work.tree', { workspaceId, sessionId }),
          );
          if (!disposed && captured === revision) {
            setTree(result);
            setError(undefined);
          }
        } while (!disposed && captured !== revision);
      } catch (cause) {
        if (!disposed) {
          setError(
            cause instanceof Error ? cause.message : '活动列表读取失败。请重新连接后台服务后重试。',
          );
        }
      } finally {
        reading = false;
      }
    };
    const stop = services.events?.subscribe(sessionId, ({ event }) => {
      if (event.type === 'work.delta') {
        void refresh();
      }
    });
    void refresh();
    return () => {
      disposed = true;
      stop?.();
    };
  }, [services, workspaceId, sessionId]);
  return (
    <>
      {error === undefined ? null : <Alert type="error" message={error} data-activity-error="" />}
      <ActiveDock rows={props.rows} tree={tree} services={services} />
    </>
  );
}

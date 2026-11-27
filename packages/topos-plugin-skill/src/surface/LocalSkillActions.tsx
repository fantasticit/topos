import { useEffect, useMemo, useState } from 'react';
import { ActionButton, DangerConfirmation } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { SkillSurfaceItem } from '../browser.js';
import type { LibraryItem } from './library-client.js';
import { createSkillSurfaceService } from './skill-surface-service.js';

/** 旧管理方法按有效层操作；身份不一致时不得借名称删除另一层。 */
export function LocalSkillActions(props: {
  readonly item: LibraryItem;
  readonly workspaceId: string;
  readonly client: PluginSurfaceClient;
  readonly onRemoved: () => void;
  readonly onChanged: () => void;
}) {
  const service = useMemo(() => createSkillSurfaceService(props.client), [props.client]);
  const [effective, setEffective] = useState<SkillSurfaceItem>();
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const resource = props.item.resource;
  useEffect(() => {
    let active = true;
    setEffective(undefined);
    setLoaded(false);
    void service
      .list(props.workspaceId)
      .then((items) => {
        if (active) {
          setEffective(items.find((row) => row.name === props.item.name));
        }
      })
      .catch(() => {
        if (active) {
          setError('管理状态读取失败，请重新打开技能。');
        }
      })
      .finally(() => {
        if (active) {
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [service, props.workspaceId, props.item.name, retry]);
  const matches =
    resource.kind === 'local' &&
    effective !== undefined &&
    (effective.origin ?? 'builtin') === resource.origin;
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      setRetry((n) => n + 1);
      props.onChanged();
    } catch {
      setError('操作未完成，请检查技能状态后重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {matches ? (
        <>
          <ActionButton
            disabled={busy}
            onClick={() => {
              void run(async () => {
                await props.client.call('workspace.select', { workspaceId: props.workspaceId });
                await service.use(props.item.name);
              });
            }}
          >
            用于新对话
          </ActionButton>
          <ActionButton
            disabled={busy}
            onClick={() => {
              void run(() =>
                service.setEnabled(props.workspaceId, props.item.name, effective.enabled === false),
              );
            }}
          >
            {effective.enabled === false ? '启用' : '停用'}
          </ActionButton>
          {effective.removable ? (
            <ActionButton disabled={busy} danger onClick={() => setRemoving(true)}>
              删除
            </ActionButton>
          ) : null}
        </>
      ) : null}
      {!matches && loaded && error === undefined ? (
        <small>当前范围的有效来源与此文件不同，仅可阅读或编辑此文件。</small>
      ) : null}
      {error === undefined ? null : <small role="alert">{error}</small>}
      <DangerConfirmation
        open={removing}
        title="删除本地技能？"
        confirmLabel="删除"
        onClose={() => setRemoving(false)}
        onConfirm={async () => {
          const latest = (await service.list(props.workspaceId)).find(
            (row) => row.name === props.item.name,
          );
          if (resource.kind !== 'local' || latest?.origin !== resource.origin) {
            throw new Error('有效来源已变更，请重新读取。');
          }
          await service.remove(props.workspaceId, props.item.name);
          props.onRemoved();
        }}
      >
        <p>将删除所选范围中的技能文件。若存在同名下层版本，删除后将恢复使用该版本。</p>
        <p>启停状态按技能名称对当前用户生效，自后续对话轮次起应用。</p>
      </DangerConfirmation>
    </>
  );
}

import { readPluginDrafts } from '../application/read-plugin-drafts.js';
import { useCallback, useState } from 'react';
import { ActionButton, DangerConfirmation } from '@topos/ui/v6.js';
import {
  type PluginManagementBridge,
  type PluginSourceDraft,
  type PluginPublishDraft,
  type PluginInstallPreview,
} from '@/features/capabilities/model/plugin-management.js';
import { usePluginResource } from '@/features/capabilities/application/use-plugin-resource.js';
import { PluginSourceDialog, PluginPublishDraftDialog } from './PluginDraftDialogs.js';
import styles from './plugin-management.module.css';

type Draft = PluginSourceDraft | PluginPublishDraft;
export function PluginDraftList(props: {
  readonly bridge: PluginManagementBridge;
  readonly kind: 'sources' | 'publish-drafts';
  readonly create: number;
  readonly onCreated: () => void;
  readonly candidate: PluginInstallPreview | undefined;
  readonly onCandidate: (candidate: PluginInstallPreview) => void;
  readonly query: string;
}) {
  const load = useCallback(
    () => readPluginDrafts<Draft>(props.bridge, props.kind),
    [props.bridge, props.kind],
  );
  const resource = usePluginResource(load);
  const [editing, setEditing] = useState<Draft>();
  const [deleting, setDeleting] = useState<Draft>();
  const doc = resource.value;
  const close = () => {
    setEditing(undefined);
    props.onCreated();
  };
  const items = (doc?.items ?? []).filter((item) =>
    ('locator' in item ? `${item.displayName} ${item.locator}` : `${item.name} ${item.summary}`)
      .toLocaleLowerCase()
      .includes(props.query.trim().toLocaleLowerCase()),
  );
  return (
    <div className={styles.drafts}>
      {resource.status === 'loading' ? <p role="status">正在读取本机草稿…</p> : null}
      {resource.status === 'error' ? (
        <div role="alert">
          <p>本机草稿读取失败，原有内容未被覆盖。</p>
          <ActionButton onClick={() => void resource.refresh()}>重新读取草稿</ActionButton>
        </div>
      ) : null}
      {doc !== undefined && items.length === 0 ? (
        <p role="status">{props.query === '' ? '暂无本机草稿。' : '没有符合条件的草稿。'}</p>
      ) : null}
      {items.map((item) => (
        <article key={item.id} className={styles.draftRow}>
          <div>
            <h3>{'locator' in item ? item.displayName : item.name}</h3>
            <p>{'locator' in item ? item.locator : `${item.version} · ${item.summary}`}</p>
            <small>
              {'locator' in item
                ? '来源服务未连接'
                : `${item.validation === 'valid' ? '保存时已检查本地内容' : '本地内容未检查'} · 发布服务未连接`}
            </small>
          </div>
          <div className={styles.actions}>
            <ActionButton onClick={() => setEditing(item)}>编辑</ActionButton>
            <ActionButton danger onClick={() => setDeleting(item)}>
              删除
            </ActionButton>
          </div>
        </article>
      ))}
      {(props.create > 0 || editing !== undefined) &&
      doc !== undefined &&
      props.kind === 'sources' ? (
        <PluginSourceDialog
          bridge={props.bridge}
          draft={editing as PluginSourceDraft | undefined}
          revision={doc.revision}
          onClose={close}
          onSaved={resource.refresh}
        />
      ) : null}
      {(props.create > 0 || editing !== undefined) &&
      doc !== undefined &&
      props.kind === 'publish-drafts' ? (
        <PluginPublishDraftDialog
          bridge={props.bridge}
          draft={editing as PluginPublishDraft | undefined}
          candidate={props.candidate}
          revision={doc.revision}
          onClose={close}
          onSaved={resource.refresh}
          onCandidate={props.onCandidate}
        />
      ) : null}
      {deleting === undefined || doc === undefined ? null : (
        <DangerConfirmation
          open
          title="删除本机草稿"
          confirmLabel="删除草稿"
          onClose={() => setDeleting(undefined)}
          onConfirm={async () => {
            try {
              await props.bridge.call(`plugin.${props.kind}.remove`, {
                id: deleting.id,
                expectedRevision: doc.revision,
              });
            } catch (error) {
              await resource.refresh();
              throw error;
            }
            await resource.refresh();
          }}
        >
          <p>仅删除此草稿，不会卸载已安装的插件。</p>
        </DangerConfirmation>
      )}
    </div>
  );
}

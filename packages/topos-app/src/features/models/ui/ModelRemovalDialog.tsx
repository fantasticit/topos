import { useEffect, useState } from 'react';
import { ActionButton, EditorDialog } from '@topos/ui/v6.js';
import { errorMessage, objectOf, type ModelAction } from '../model/model-management.js';
import styles from './model-management.module.css';

export interface ModelRemovalTarget {
  kind: 'profile' | 'channel';
  id: string;
  name: string;
  references: readonly string[];
}
export function ModelRemovalDialog(props: {
  target: ModelRemovalTarget;
  run: ModelAction;
  onClose(): void;
  onRemoved(): void;
}) {
  const [preview, setPreview] = useState<Record<string, unknown>>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const { run, target } = props;
  useEffect(() => {
    let live = true;
    setPreview(undefined);
    setError('');
    void run('model.removal.preview', { kind: target.kind, id: target.id })
      .then((raw) => {
        const value = objectOf(raw);
        if (typeof value.confirmation !== 'string') {
          throw new Error('无法读取删除影响，请刷新后重试。');
        }
        if (live) {
          setPreview(value);
        }
      })
      .catch((cause) => {
        if (live) {
          setError(errorMessage(cause));
        }
      });
    return () => {
      live = false;
    };
  }, [run, target, revision]);
  const impact = preview === undefined ? undefined : objectOf(preview.impact);
  return (
    <EditorDialog
      open
      danger
      title={`删除“${target.name}”？`}
      submitLabel={target.kind === 'channel' ? '删除来源' : '删除模型'}
      disabled={preview === undefined}
      onClose={props.onClose}
      onSubmit={async () => {
        try {
          await run('model.removal.confirm', {
            kind: target.kind,
            id: target.id,
            confirmation: preview?.confirmation,
          });
          props.onRemoved();
        } catch (cause) {
          setError(errorMessage(cause));
          throw cause;
        }
      }}
    >
      <div className={styles.form}>
        {error === '' ? null : (
          <div role="alert" className={styles.error}>
            {error}
            <ActionButton onClick={() => setRevision((one) => one + 1)}>重新查看影响</ActionButton>
          </div>
        )}
        {impact === undefined ? (
          <p aria-busy>正在核对引用与删除范围。</p>
        ) : (
          <>
            <p>
              将删除 {Array.isArray(impact.profileIds) ? impact.profileIds.length : 0} 个模型配置
              {target.kind === 'channel' ? '及此来源的认证凭据' : ''}，保留任务历史。
            </p>
            {impact.clearedCurrent === true ? <p>默认对话模型将解除，需要重新选择。</p> : null}
            {target.references.length === 0 ? null : (
              <>
                <p>以下用途引用将受到影响：</p>
                <ul>
                  {target.references.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              </>
            )}
            {!Array.isArray(preview?.groups) || preview.groups.length === 0 ? null : (
              <>
                <p>以下模型组将保留缺失成员，请重新配置：</p>
                <ul>
                  {preview.groups.map((raw, index) => (
                    <li key={index}>{String(objectOf(raw).name)}</li>
                  ))}
                </ul>
              </>
            )}
            <p className={styles.muted}>
              已发出的请求不自动中断；尚未执行且引用该来源的请求可能无法继续。
            </p>
          </>
        )}
      </div>
    </EditorDialog>
  );
}

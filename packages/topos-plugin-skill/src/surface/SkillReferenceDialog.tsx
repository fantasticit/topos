import { useEffect, useState } from 'react';
import { ActionButton, EditorDialog, SelectField } from '@topos/ui/v6.js';
import type { LibraryCall, LibraryItem } from './library-client.js';

interface Reference {
  readonly providerId: string;
  readonly referenceId: string;
  readonly sourceId: string;
  readonly digest: string;
}
interface References {
  readonly revision: number;
  readonly references: readonly Reference[];
}
interface Target {
  readonly definitionId: string;
  readonly displayName: string;
  readonly writable: boolean;
}
export interface SkillReferenceLink {
  readonly definitionId: string;
  readonly displayName: string;
  readonly revision: number;
  readonly referenceId: string;
}
export function SkillReferenceDialog(props: {
  readonly item: LibraryItem;
  readonly workspaceId: string;
  readonly call: LibraryCall;
  readonly onClose: () => void;
  readonly onAdded?: (link: SkillReferenceLink) => void;
  readonly onRemoved?: () => void;
}) {
  const [targets, setTargets] = useState<readonly Target[]>();
  const [target, setTarget] = useState('');
  const [document, setDocument] = useState<References>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState(false);
  const resource = props.item.resource;
  const existing =
    resource.kind === 'catalog'
      ? document?.references.find(
          (ref) =>
            ref.providerId === '@topos/plugin-skill' &&
            ref.sourceId === resource.sourceId &&
            ref.digest === resource.digest,
        )
      : undefined;
  useEffect(() => {
    let active = true;
    setError(undefined);
    setTargets(undefined);
    void props
      .call<{ targets: readonly Target[] }>('skill.reference.targets', {
        workspaceId: props.workspaceId,
      })
      .then((reply) => {
        if (active) {
          setTargets(reply.targets);
          setTarget(reply.targets.find((row) => row.writable)?.definitionId ?? '');
        }
      })
      .catch(() => {
        if (active) {
          setError('智能体引用能力不可用。请启用相关能力后重试；仍可阅读或创建本地副本。');
        }
      });
    return () => {
      active = false;
    };
  }, [props.call, props.workspaceId, retry]);
  useEffect(() => {
    let active = true;
    setDocument(undefined);
    if (target !== '') {
      void props
        .call<References>('skill.reference.read', {
          workspaceId: props.workspaceId,
          definitionId: target,
        })
        .then((reply) => {
          if (active) {
            setDocument(reply);
          }
        })
        .catch(() => {
          if (active) {
            setError('目标资料读取失败，请重新选择或重试。');
          }
        });
    }
    return () => {
      active = false;
    };
  }, [props.call, props.workspaceId, target, retry]);
  const params = {
    workspaceId: props.workspaceId,
    definitionId: target,
    expectedRevision: document?.revision,
  };
  return (
    <EditorDialog
      open
      title="添加到智能体"
      onClose={props.onClose}
      submitLabel={existing === undefined ? '添加引用' : '已添加'}
      disabled={document === undefined || existing !== undefined || removing}
      onSubmit={async () => {
        try {
          await props.call('skill.reference.add', { ...params, resource });
          const persisted = await props.call<References>('skill.reference.read', {
            workspaceId: props.workspaceId,
            definitionId: target,
          });
          const reference = persisted.references.find(
            (one) =>
              resource.kind === 'catalog' &&
              one.providerId === '@topos/plugin-skill' &&
              one.sourceId === resource.sourceId &&
              one.digest === resource.digest,
          );
          if (reference === undefined) {
            throw new Error('引用回读未确认');
          }
          props.onAdded?.({
            definitionId: target,
            displayName: targets!.find((one) => one.definitionId === target)!.displayName,
            revision: persisted.revision,
            referenceId: reference.referenceId,
          });
        } catch (failure) {
          setError('未能添加引用。目标可能已变更，请重新读取后重试。');
          setDocument(undefined);
          throw failure;
        }
      }}
    >
      <div className="skill-form">
        <p>
          添加后，智能体将在后续运行中使用这份固定来源。此操作不会创建本地副本，也不会立即执行任务。
        </p>
        {error === undefined ? null : (
          <div role="alert">
            {error}
            <ActionButton onClick={() => setRetry((n) => n + 1)}>重试</ActionButton>
          </div>
        )}
        {targets === undefined && error === undefined ? (
          <p role="status">正在读取可用智能体…</p>
        ) : null}
        {targets?.length === 0 ? (
          <p role="status">当前工作区没有可添加的智能体，请先创建智能体。</p>
        ) : null}
        {targets !== undefined && targets.length > 0 ? (
          <SelectField
            label="选择智能体"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            <option value="" disabled>
              请选择
            </option>
            {targets.map((row) => (
              <option key={row.definitionId} value={row.definitionId} disabled={!row.writable}>
                {row.displayName}
              </option>
            ))}
          </SelectField>
        ) : null}
        {existing === undefined ? null : (
          <div role="status">
            此来源已添加到所选智能体。
            <ActionButton
              disabled={removing}
              onClick={() => {
                setRemoving(true);
                void props
                  .call<{ document: References }>('skill.reference.remove', {
                    ...params,
                    referenceId: existing.referenceId,
                  })
                  .then((reply) => {
                    setDocument(reply.document);
                    props.onRemoved?.();
                  })
                  .catch(() => setError('撤销失败，请重新读取后重试。'))
                  .finally(() => setRemoving(false));
              }}
            >
              撤销引用
            </ActionButton>
          </div>
        )}
      </div>
    </EditorDialog>
  );
}

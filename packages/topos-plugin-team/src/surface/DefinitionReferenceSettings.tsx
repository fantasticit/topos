import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionButton, DangerConfirmation, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import type { DefinitionReferences } from '../definition-reference.js';
import type { CollaborationService } from './model.js';

/** 引用正文由运行时按固定摘要解析；此处只展示公开来源元数据。 */
export function DefinitionReferenceSettings({
  service,
  workspaceId,
  definitionId,
}: {
  service: CollaborationService;
  workspaceId: string;
  definitionId: string;
}) {
  const [document, setDocument] = useState<DefinitionReferences>();
  const [error, setError] = useState(false);
  const [removing, setRemoving] = useState<string>();
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setError(false);
    try {
      const next = await service.readReferences?.(workspaceId, definitionId);
      if (current === generation.current) {
        setDocument(next);
      }
    } catch {
      if (current === generation.current) {
        setError(true);
      }
    }
  }, [service, workspaceId, definitionId]);
  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  return (
    <SettingsGroup
      title="已引用技能"
      description="保留添加时的固定版本；技能来源不可用时，运行会明确报告。"
    >
      <ActionButton disabled={service.readReferences === undefined} onClick={() => void load()}>
        刷新引用
      </ActionButton>
      {service.readReferences === undefined ? (
        <p role="status">引用管理尚未连接，请更新服务后重试。</p>
      ) : null}
      {document === undefined && !error && service.readReferences !== undefined ? (
        <WaitSkeleton label="正在读取引用" />
      ) : null}
      {error ? (
        <div role="alert">
          引用读取失败。<ActionButton onClick={() => void load()}>重试</ActionButton>
        </div>
      ) : null}
      {document?.references.length === 0 ? (
        <p>尚未引用技能。可在技能目录中选择要添加的内容。</p>
      ) : null}
      {document?.references.map((reference) => (
        <SettingsRow
          key={reference.referenceId}
          title={reference.displayName}
          description={reference.version ?? '固定快照'}
        >
          <ActionButton
            danger
            disabled={service.removeReference === undefined}
            onClick={() => setRemoving(reference.referenceId)}
          >
            移除引用
          </ActionButton>
        </SettingsRow>
      ))}
      {removing === undefined || document === undefined ? null : (
        <DangerConfirmation
          open
          title="移除技能引用"
          confirmLabel="移除"
          onClose={() => setRemoving(undefined)}
          onConfirm={async () => {
            if (service.removeReference === undefined) {
              throw new Error('服务未连接');
            }
            const next = await service.removeReference(
              workspaceId,
              definitionId,
              removing,
              document.revision,
            );
            setDocument(next);
          }}
        >
          <p>后续运行不再使用这份技能，已开始的运行保留原有快照。</p>
        </DangerConfirmation>
      )}
    </SettingsGroup>
  );
}

export function ExistingDefinitionReferences(props: {
  service: CollaborationService;
  workspaceId: string;
  definitionId: string | undefined;
  runtimeKind: string;
}) {
  if (props.definitionId === undefined || props.runtimeKind !== 'topos') {
    return null;
  }
  return (
    <DefinitionReferenceSettings
      service={props.service}
      workspaceId={props.workspaceId}
      definitionId={props.definitionId}
    />
  );
}

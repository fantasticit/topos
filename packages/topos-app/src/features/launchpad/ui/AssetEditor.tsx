import { Segmented } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { useState, type ReactNode } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { expertPreviewOf, prettyJsonOf } from '@/features/launchpad/model/asset-preview.js';
import { type AssetKind } from '@/features/launchpad/model/asset-types.js';
import { ExpertCardPreview, MarkdownAssetPreview } from '@/features/launchpad/ui/AssetPreview.js';
import styles from '@/shared/ui/panes.module.css';
import { AssetSourceEditor } from './AssetSourceEditor.js';

/** 预制资产只读；工作区资产可编辑，正文先展示渲染预览。 */
export function AssetEditor(props: {
  kind: AssetKind;
  name: string;
  body: string;
  readOnly?: boolean;
  displayName?: string | undefined;
  onSave: (body: string, name: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(props.body);
  const [draftName, setDraftName] = useState(props.name);
  const creating = props.name === '';
  const [mode, setMode] = useState<'preview' | 'source'>(creating ? 'source' : 'preview');
  const json = props.kind === 'expert';
  const previewable = !json || expertPreviewOf(draft) !== undefined;
  const viewing = mode === 'preview' && previewable && !creating;
  return (
    <AppModal
      open
      centered
      width={920}
      title={creating ? '新建资产' : (props.displayName ?? props.name)}
      onCancel={props.onClose}
      footer={
        props.readOnly ? null : (
          <Button
            type="primary"
            data-asset-save={creating ? 'true' : props.name}
            onClick={() => {
              const name = draftName.trim();
              if (name === '') {
                return;
              }
              props.onSave(draft, name);
            }}
          >
            {creating ? '创建资产' : '保存修改'}
          </Button>
        )
      }
    >
      <div
        data-asset-editor={creating ? 'new' : props.name}
        data-asset-editor-kind={props.kind}
        data-asset-write-scope={props.readOnly ? undefined : 'workspace'}
        {...(creating ? { 'data-asset-create': 'true' } : {})}
      >
        {props.readOnly ? null : (
          <p className={styles.hint}>
            保存仅写入当前工作区。若与内置或用户级的同名资产重名，工作区中的这一份将优先生效，
            另外两层保持不变。
          </p>
        )}
        {creating ? (
          <Input
            data-asset-name="true"
            value={draftName}
            onChange={(event) => {
              setDraftName(event.currentTarget.value);
            }}
          />
        ) : (
          <div className={styles.modeBar}>
            <Segmented
              value={viewing ? 'preview' : 'source'}
              options={[...modeOptions(json, previewable)]}
              onChange={(value) => {
                pickMode(String(value), json, draft, setDraft, setMode);
              }}
            />
          </div>
        )}
        {viewing ? (
          <AssetPreviewPane json={json} draft={draft} />
        ) : (
          <AssetSourceEditor text={draft} onChange={setDraft} readOnly={props.readOnly} />
        )}
      </div>
    </AppModal>
  );
}

function AssetPreviewPane(props: { json: boolean; draft: string }) {
  if (props.json) {
    return <ExpertCardPreview body={props.draft} />;
  }
  return <MarkdownAssetPreview text={props.draft} />;
}

function modeOptions(
  json: boolean,
  previewable: boolean,
): readonly { value: string; label: ReactNode; disabled?: boolean }[] {
  return [
    {
      value: 'preview',
      label: <span data-asset-mode="preview">预览</span>,
      ...(previewable ? {} : { disabled: true }),
    },
    {
      value: 'source',
      label: <span data-asset-mode={json ? 'json' : 'source'}>{json ? 'JSON' : '源码'}</span>,
    },
  ];
}

function pickMode(
  value: string,
  json: boolean,
  draft: string,
  setDraft: (next: string) => void,
  setMode: (next: 'preview' | 'source') => void,
): void {
  if (value === 'preview') {
    setMode('preview');
    return;
  }
  if (json) {
    const pretty = prettyJsonOf(draft);
    if (pretty !== undefined) {
      setDraft(pretty);
    }
  }
  setMode('source');
}

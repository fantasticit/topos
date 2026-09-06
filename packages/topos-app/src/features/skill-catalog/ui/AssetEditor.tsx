import { Button, Input, Segmented } from 'antd';
import { useState, type ReactNode } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { expertPreviewOf, prettyJsonOf } from '@/features/skill-catalog/model/asset-preview.js';
import { type AssetKind } from '@/features/skill-catalog/model/asset-types.js';
import {
  ExpertCardPreview,
  SkillMarkdownPreview,
} from '@/features/skill-catalog/ui/AssetPreview.js';
import styles from '@/shared/ui/panes.module.css';
import { AssetSourceEditor } from './AssetSourceEditor.js';

/**
 * 一份技能 / 专家的预览与编辑。
 *
 * **必须说清写到哪一层。** 技能与专家是三层叠加的（包自带 → 用户级 `~/.topos/skills`
 * → 工作区级），读到的很可能是内置的那一份，而保存**只写进当前工作区**：那等于在
 * 这个工作区里建一份同名的覆盖它。不说清的话，用户以为自己改的是全局那份，
 * 换个工作区回头发现改动"没了"——而它其实好好地待在另一个工作区里。
 *
 * 打开先给人看渲染过的正文：技能走 markdown，专家走字段。源码 / JSON 是改的时候才切。
 */
export function AssetEditor(props: {
  kind: AssetKind;
  name: string;
  body: string;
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
      title={creating ? '新技能' : props.name}
      onCancel={props.onClose}
      footer={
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
          保存到当前工作区
        </Button>
      }
    >
      <div
        data-asset-editor={creating ? 'new' : props.name}
        data-asset-editor-kind={props.kind}
        data-asset-write-scope="workspace"
        {...(creating ? { 'data-asset-create': 'true' } : {})}
      >
        <p className={styles.hint}>
          保存仅写入当前工作区。若与内置或用户级的同名资产重名，工作区中的这一份将优先生效，
          另外两层保持不变。
        </p>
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
          <AssetSourceEditor text={draft} onChange={setDraft} />
        )}
      </div>
    </AppModal>
  );
}

function AssetPreviewPane(props: { json: boolean; draft: string }) {
  if (props.json) {
    return <ExpertCardPreview body={props.draft} />;
  }
  return <SkillMarkdownPreview text={props.draft} />;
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

import { Button, Input, Modal } from 'antd';
import { useState } from 'react';

import type { AssetKind } from './asset-commands.js';
import styles from './app-panes.module.css';

/**
 * 一份技能 / 专家的正文编辑器。
 *
 * **必须说清写到哪一层。** 技能与专家是三层叠加的（包自带 → 用户级 `~/.topos/skills`
 * → 工作区级），读到的很可能是内置的那一份，而保存**只写进当前工作区**：那等于在
 * 这个工作区里建一份同名的覆盖它。不说清的话，用户以为自己改的是全局那份，
 * 换个工作区回头发现改动"没了"——而它其实好好地待在另一个工作区里。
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
  return (
    <Modal
      open
      centered
      width={760}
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
          保存只写入当前工作区这一层。与内置或用户级的同名资产重名时，工作区这一份会盖住
          它们，而那两层原样不动。
        </p>
        {creating ? (
          <Input
            data-asset-name="true"
            value={draftName}
            onChange={(event) => {
              setDraftName(event.currentTarget.value);
            }}
          />
        ) : null}
        <Input.TextArea
          variant="borderless"
          data-asset-body="true"
          className={styles.editor ?? ''}
          value={draft}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
          }}
        />
      </div>
    </Modal>
  );
}

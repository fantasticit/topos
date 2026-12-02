import { useMemo, useState } from 'react';
import { EditorDialog, SelectField, TextField } from '@topos/ui/v6.js';
import { copyRequest, createCopy, type LibraryCall, type LibraryItem } from './library-client.js';
import type { SkillCopyReceipt } from '../library-types.js';

export function SkillCopyDialog(props: {
  readonly item: LibraryItem;
  readonly workspaceId: string;
  readonly call: LibraryCall;
  readonly onClose: () => void;
  readonly onCopied: (receipt: SkillCopyReceipt) => void;
}) {
  const [name, setName] = useState(`${props.item.displayName} 副本`);
  const [scope, setScope] = useState<'user' | 'workspace'>('user');
  const [error, setError] = useState(false);
  const request = useMemo(
    () => copyRequest(props.item, scope, props.workspaceId),
    [props.item, scope, props.workspaceId],
  );
  return (
    <EditorDialog
      open
      title="创建本地副本"
      onClose={props.onClose}
      submitLabel="创建副本"
      disabled={name.trim() === ''}
      onSubmit={async () => {
        setError(false);
        try {
          props.onCopied(await createCopy(props.call, { ...request, displayName: name.trim() }));
        } catch (failure) {
          setError(true);
          throw failure;
        }
      }}
    >
      <div className="skill-form">
        <p>副本独立保存，编辑副本不会修改公开来源，也不会添加智能体引用。</p>
        <TextField
          label="副本名称"
          value={name}
          maxLength={160}
          onChange={(event) => setName(event.target.value)}
        />
        <SelectField
          label="保存范围"
          value={scope}
          onChange={(event) => setScope(event.target.value as 'user' | 'workspace')}
        >
          <option value="user">当前用户</option>
          <option value="workspace">当前工作区</option>
        </SelectField>
        {props.item.version === undefined ? null : <p>来源版本：{props.item.version}</p>}
        {error ? <p role="alert">副本未能确认创建，输入已保留。请检查本机存储后重试。</p> : null}
      </div>
    </EditorDialog>
  );
}

import { type McpSecretDraft } from '@/surface/model/mcp-secret-draft.js';
import { Select, Tag } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { Plus, Trash } from '@phosphor-icons/react';
import { useRef } from 'react';

import styles from './mcp-center.module.css';

export function McpSecretEditor(props: {
  readonly drafts: readonly McpSecretDraft[];
  readonly error?: string | undefined;
  readonly onChange: (drafts: readonly McpSecretDraft[]) => void;
}) {
  const nextId = useRef(0);
  const update = (id: string, patch: Partial<McpSecretDraft>) => {
    props.onChange(props.drafts.map((draft) => (draft.id === id ? { ...draft, ...patch } : draft)));
  };
  const add = () => {
    const id = `new:${nextId.current}`;
    nextId.current += 1;
    props.onChange([
      ...props.drafts,
      { id, name: '', operation: 'replace', source: 'literal', value: '', existing: false },
    ]);
  };
  return (
    <section
      className={styles.secretEditor}
      aria-labelledby="mcp-secret-editor-heading"
      aria-describedby={props.error === undefined ? undefined : 'mcp-error-secrets'}
    >
      <div className={styles.secretEditorHead}>
        <div>
          <span id="mcp-secret-editor-heading">凭据字段</span>
          <p>已有值保持遮罩；可逐项保留、替换或删除。</p>
        </div>
        <Button data-mcp-add-secret icon={<Plus size={14} />} onClick={add}>
          添加字段
        </Button>
      </div>
      {props.drafts.map((draft) => (
        <div
          key={draft.id}
          className={styles.secretRow}
          data-mcp-existing-secret={draft.existing ? draft.name : undefined}
          data-mcp-secret-source={draft.source === 'env' ? 'environment' : 'stored'}
          data-mcp-secret-operation={draft.operation}
        >
          {draft.existing ? (
            <code>{draft.name}</code>
          ) : (
            <Input
              data-mcp-new-secret-name
              aria-label="新凭据字段名称"
              value={draft.name}
              onChange={(event) => update(draft.id, { name: event.target.value })}
            />
          )}
          {draft.existing ? (
            <Select
              aria-label={`凭据字段「${draft.name}」的更新方式`}
              value={draft.operation}
              options={[
                { value: 'preserve', label: '保留' },
                { value: 'replace', label: '替换' },
                { value: 'delete', label: '删除' },
              ]}
              onChange={(operation) => update(draft.id, { operation })}
            />
          ) : (
            <Button
              aria-label={`移除新凭据字段${draft.name === '' ? '' : `「${draft.name}」`}`}
              icon={<Trash size={14} />}
              onClick={() => props.onChange(props.drafts.filter((item) => item.id !== draft.id))}
            />
          )}
          <SecretValue draft={draft} onChange={(patch) => update(draft.id, patch)} />
        </div>
      ))}
      {props.error === undefined ? null : (
        <span id="mcp-error-secrets" role="alert" data-mcp-field-error="secrets">
          {props.error}
        </span>
      )}
    </section>
  );
}

function SecretValue(props: {
  readonly draft: McpSecretDraft;
  readonly onChange: (patch: Partial<McpSecretDraft>) => void;
}) {
  if (props.draft.operation === 'preserve') {
    return (
      <Tag>{props.draft.source === 'env' ? `环境变量 ${props.draft.value}` : '已存入受限配置'}</Tag>
    );
  }
  if (props.draft.operation === 'delete') {
    return <Tag color="warning">保存后删除</Tag>;
  }
  return <SecretReplacement draft={props.draft} onChange={props.onChange} />;
}

function SecretReplacement(props: {
  readonly draft: McpSecretDraft;
  readonly onChange: (patch: Partial<McpSecretDraft>) => void;
}) {
  const inputProps = {
    'data-mcp-new-secret-value': props.draft.existing ? undefined : true,
    'aria-label': `凭据字段「${props.draft.name || '新字段'}」的替换值`,
    value: props.draft.value,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      props.onChange({ value: event.target.value }),
  };
  return (
    <div className={styles.secretReplacement}>
      <Select
        aria-label={`凭据字段「${props.draft.name || '新字段'}」的值来源`}
        value={props.draft.source}
        options={[
          { value: 'literal', label: '受限存储' },
          { value: 'env', label: '环境变量' },
        ]}
        onChange={(source) => props.onChange({ source, value: '' })}
      />
      {props.draft.source === 'env' ? (
        <Input {...inputProps} placeholder="环境变量名称" />
      ) : (
        <Input.Password {...inputProps} autoComplete="new-password" placeholder="重新输入秘密值" />
      )}
    </div>
  );
}

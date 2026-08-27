import { Button, Input, Select, Tag } from 'antd';
import { Plus, Trash2 } from 'lucide-react';
import { useRef } from 'react';

import type { McpSecretSummary } from './mcp-commands.js';
import styles from './mcp-center.module.css';

export interface McpSecretDraft {
  readonly id: string;
  readonly name: string;
  readonly operation: 'preserve' | 'replace' | 'delete';
  readonly source: 'literal' | 'env';
  readonly value: string;
  readonly existing: boolean;
}

export function secretDraftsOf(
  existing: Readonly<Record<string, McpSecretSummary>>,
): readonly McpSecretDraft[] {
  return Object.entries(existing).map(([name, summary]) => ({
    id: `existing:${name}`,
    name,
    operation: 'preserve',
    source: summary.source === 'environment' ? 'env' : 'literal',
    value: summary.source === 'environment' ? (summary.name ?? '') : '',
    existing: true,
  }));
}

export function validateSecretDrafts(drafts: readonly McpSecretDraft[]): string | undefined {
  const names = new Set<string>();
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (name === '') {
      return '请输入秘密字段名称。';
    }
    if (names.has(name)) {
      return `秘密字段名称「${name}」重复。`;
    }
    names.add(name);
    if (draft.operation !== 'replace') {
      continue;
    }
    if (draft.value === '') {
      return `请输入秘密字段「${name}」的替换值。`;
    }
    if (draft.source === 'env' && !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(draft.value.trim())) {
      return `秘密字段「${name}」的环境变量名无效。`;
    }
  }
  return undefined;
}

export function secretPatchesOfDrafts(
  drafts: readonly McpSecretDraft[],
): Readonly<Record<string, unknown>> {
  const error = validateSecretDrafts(drafts);
  if (error !== undefined) {
    throw new Error(error);
  }
  return Object.fromEntries(
    drafts.flatMap((draft) => {
      if (draft.operation === 'preserve') {
        return [];
      }
      const name = draft.name.trim();
      if (draft.operation === 'delete') {
        return [[name, { operation: 'delete' }]];
      }
      return [
        [
          name,
          {
            operation: 'replace',
            value:
              draft.source === 'env'
                ? { source: 'env', name: draft.value.trim() }
                : { source: 'literal', value: draft.value },
          },
        ],
      ];
    }),
  );
}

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
          <span id="mcp-secret-editor-heading">秘密字段</span>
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
              aria-label="新秘密字段名称"
              value={draft.name}
              onChange={(event) => update(draft.id, { name: event.target.value })}
            />
          )}
          {draft.existing ? (
            <Select
              aria-label={`秘密字段「${draft.name}」的更新方式`}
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
              aria-label={`移除新秘密字段${draft.name === '' ? '' : `「${draft.name}」`}`}
              icon={<Trash2 size={14} />}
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
    'aria-label': `秘密字段「${props.draft.name || '新字段'}」的替换值`,
    value: props.draft.value,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      props.onChange({ value: event.target.value }),
  };
  return (
    <div className={styles.secretReplacement}>
      <Select
        aria-label={`秘密字段「${props.draft.name || '新字段'}」的值来源`}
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

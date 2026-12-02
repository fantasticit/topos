import {
  Alert,
  Button,
  Input,
  Select,
  Segmented,
  Space,
  Switch,
  Table,
  Tabs,
  Typography,
} from 'antd';
import { useId, useState } from 'react';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { DiffView } from '@topos/ui/shared/file-preview/ui/DiffView.js';
import type { PreviewAction, PreviewBlock } from './design-preview-types.js';

interface BlockProps {
  blocks: readonly PreviewBlock[];
  onAction(action: PreviewAction): void;
}
function Field({
  block,
  value,
  onChange,
}: {
  block: PreviewBlock;
  value: string | boolean;
  onChange(value: string | boolean): void;
}) {
  const id = `preview-${useId()}`;
  const options = block.options ?? [];
  let field;
  if (block.control === 'switch') {
    field = (
      <Switch id={id} aria-label={block.title} checked={value === true} onChange={onChange} />
    );
  } else if (block.control === 'select') {
    field = (
      <Select
        id={id}
        aria-label={block.title}
        value={String(value)}
        options={options.map((label) => ({ label, value: label }))}
        onChange={onChange}
      />
    );
  } else if (block.control === 'segment') {
    field = (
      <Segmented
        id={id}
        aria-label={block.title}
        value={String(value)}
        options={options}
        onChange={(next) => onChange(String(next))}
      />
    );
  } else if (block.control === 'textarea') {
    field = (
      <Input.TextArea
        id={id}
        value={String(value)}
        rows={block.rows ?? 4}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  } else {
    field = (
      <Input id={id} value={String(value)} onChange={(event) => onChange(event.target.value)} />
    );
  }
  return (
    <SettingsRow title={block.title ?? ''} description={block.description} htmlFor={id}>
      {field}
    </SettingsRow>
  );
}
export function PreviewActions({
  actions = [],
  onAction,
}: {
  actions?: readonly PreviewAction[] | undefined;
  onAction(action: PreviewAction): void;
}) {
  return (
    <Space wrap>
      {actions.map((action) => (
        <Button
          key={action.label}
          type={action.primary ? 'primary' : 'default'}
          danger={action.danger === true}
          disabled={action.disabled === true}
          onClick={() => onAction(action)}
        >
          {action.label}
        </Button>
      ))}
    </Space>
  );
}
export function PreviewBlocks({ blocks, onAction }: BlockProps) {
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  return (
    <div className="design-preview-blocks">
      {blocks.map((block, index) => {
        if (
          block.when !== undefined &&
          (values[block.when.name] ??
            blocks.find((item) => item.name === block.when?.name)?.value) !== block.when.value
        ) {
          return null;
        }
        const key = block.name ?? `${block.kind}-${index}`;
        return (
          <Block
            key={key}
            block={block}
            value={values[key] ?? block.value ?? ''}
            onChange={(value) => setValues((previous) => ({ ...previous, [key]: value }))}
            onAction={onAction}
          />
        );
      })}
    </div>
  );
}
function Block({
  block,
  value,
  onChange,
  onAction,
}: {
  block: PreviewBlock;
  value: string | boolean;
  onChange(value: string | boolean): void;
  onAction(action: PreviewAction): void;
}) {
  if (block.kind === 'field') {
    return <Field block={block} value={value} onChange={onChange} />;
  }
  if (block.kind === 'group') {
    return (
      <SettingsGroup title={block.title ?? ''} description={block.description}>
        <PreviewBlocks blocks={block.blocks ?? []} onAction={onAction} />
        <PreviewActions actions={block.actions} onAction={onAction} />
      </SettingsGroup>
    );
  }
  if (block.kind === 'code') {
    return (
      <pre
        className="design-preview-code"
        data-fill={block.fill === true}
        tabIndex={0}
        aria-label={block.title}
      >
        {block.body}
      </pre>
    );
  }
  if (block.kind === 'diff') {
    return <DiffView before={block.before ?? ''} after={block.after ?? ''} textual />;
  }
  if (block.kind === 'notice') {
    return <Alert type="info" showIcon title={block.title} description={block.body} />;
  }
  if (block.kind === 'table') {
    return (
      <Table
        size="small"
        pagination={false}
        scroll={{ x: true }}
        columns={(block.columns ?? []).map((title, index) => ({
          title,
          dataIndex: `cell${index}`,
          key: String(index),
        }))}
        dataSource={(block.records ?? []).map((cells, key) =>
          Object.fromEntries([
            ['key', String(key)],
            ...cells.map((cell, index) => [`cell${index}`, cell]),
          ]),
        )}
      />
    );
  }
  if (block.kind === 'tabs') {
    return (
      <Tabs
        className="design-preview-tabs"
        data-fill={block.fill === true}
        items={(block.items ?? []).map((item, key) => ({
          key: String(key),
          label: item.title,
          children: <PreviewBlocks blocks={item.blocks} onAction={onAction} />,
        }))}
      />
    );
  }
  return <Typography.Paragraph className="design-preview-copy">{block.body}</Typography.Paragraph>;
}

import { Alert, Checkbox, Input, Modal, Select } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { McpServerRow } from './mcp-commands.js';
import {
  type McpEditorErrors,
  type McpEditorField,
  validateMcpEditor,
} from './mcp-editor-validation.js';
import {
  McpSecretEditor,
  type McpSecretDraft,
  secretDraftsOf,
  secretPatchesOfDrafts,
} from './mcp-secret-editor.js';
import { linesOf, messageOf, secretPatchOf } from './mcp-view-helpers.js';
import styles from './mcp-center.module.css';

export interface McpEditorState {
  readonly existing?: McpServerRow | undefined;
  readonly id: string;
  readonly name: string;
  readonly transport: 'stdio' | 'streamable-http';
  readonly toolApproval: 'ask' | 'trusted';
  readonly command: string;
  readonly args: string;
  readonly cwd: string;
  readonly url: string;
  readonly allowInsecureHttp: boolean;
  readonly secrets: readonly McpSecretDraft[];
  readonly bearer: string;
  readonly clearBearer: boolean;
}

export function McpEditor(props: {
  readonly state: McpEditorState;
  readonly onClose: () => void;
  readonly onSave: (draft: Record<string, unknown>) => Promise<void>;
}) {
  const [state, setState] = useState(props.state);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<McpEditorErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (Object.keys(fieldErrors).length > 0) {
      summaryRef.current?.focus();
    }
  }, [fieldErrors]);
  const update = (patch: Partial<McpEditorState>) =>
    setState((current) => ({ ...current, ...patch }));
  const save = async () => {
    const nextErrors = validateMcpEditor(state);
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }
    setSaving(true);
    setError('');
    setFieldErrors({});
    try {
      await props.onSave(draftOf(state));
    } catch (cause) {
      setError(messageOf(cause));
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      width={720}
      title={state.existing === undefined ? '添加 MCP 服务器' : '编辑 MCP 服务器'}
      confirmLoading={saving}
      closable={!saving}
      mask={{ closable: !saving }}
      cancelButtonProps={{ disabled: saving }}
      okButtonProps={{ disabled: saving }}
      okText="保存"
      onCancel={() => {
        if (!saving) {
          props.onClose();
        }
      }}
      onOk={() => void save()}
    >
      <div className={styles.form}>
        {error === '' ? null : <Alert type="error" showIcon title={error} />}
        {Object.keys(fieldErrors).length === 0 ? null : (
          <div ref={summaryRef} tabIndex={-1} data-mcp-editor-error-summary>
            <Alert
              type="error"
              showIcon
              title="服务器配置尚未保存。"
              description="请修正标出的字段后重新保存。"
            />
          </div>
        )}
        <CommonFields state={state} errors={fieldErrors} update={update} />
        {state.transport === 'stdio' ? (
          <StdioFields state={state} errors={fieldErrors} update={update} />
        ) : (
          <HttpFields state={state} errors={fieldErrors} update={update} />
        )}
      </div>
    </Modal>
  );
}

function CommonFields(props: EditorFieldsProps) {
  return (
    <>
      <Field label="服务器 ID" name="id" error={props.errors.id}>
        <Input
          data-mcp-field="id"
          value={props.state.id}
          disabled={props.state.existing !== undefined}
          aria-invalid={props.errors.id === undefined ? undefined : true}
          aria-describedby={props.errors.id === undefined ? undefined : 'mcp-error-id'}
          onChange={(event) => props.update({ id: event.target.value })}
        />
      </Field>
      <Field label="显示名" name="name" error={props.errors.name}>
        <Input
          value={props.state.name}
          aria-invalid={props.errors.name === undefined ? undefined : true}
          aria-describedby={props.errors.name === undefined ? undefined : 'mcp-error-name'}
          onChange={(event) => props.update({ name: event.target.value })}
        />
      </Field>
      <Field label="传输方式">
        <Select
          value={props.state.transport}
          options={[
            { value: 'stdio', label: 'stdio' },
            { value: 'streamable-http', label: 'Streamable HTTP' },
          ]}
          onChange={(transport) => props.update({ transport })}
        />
      </Field>
      <Field label="工具审批">
        <Select
          value={props.state.toolApproval}
          options={[
            { value: 'ask', label: '每次询问' },
            { value: 'trusted', label: '信任服务器' },
          ]}
          onChange={(toolApproval) => props.update({ toolApproval })}
        />
      </Field>
      {props.state.toolApproval === 'trusted' ? (
        <Alert
          type="warning"
          showIcon
          data-mcp-trust-warning
          title="此服务器的工具调用将免于逐次审批。"
          description="仅在服务器、传输配置及其运营方均可信时使用；启用服务器前仍会要求再次确认。"
        />
      ) : null}
    </>
  );
}

function StdioFields(props: EditorFieldsProps) {
  return (
    <>
      <Field label="命令" name="command" error={props.errors.command}>
        <Input
          value={props.state.command}
          aria-invalid={props.errors.command === undefined ? undefined : true}
          aria-describedby={props.errors.command === undefined ? undefined : 'mcp-error-command'}
          onChange={(event) => props.update({ command: event.target.value })}
        />
      </Field>
      <Field label="参数（每行一项；留空即保留已有值）">
        <Input.TextArea
          value={props.state.args}
          onChange={(event) => props.update({ args: event.target.value })}
        />
      </Field>
      <Field label="自定义工作目录（绝对路径）" name="cwd" error={props.errors.cwd}>
        <Input
          value={props.state.cwd}
          aria-invalid={props.errors.cwd === undefined ? undefined : true}
          aria-describedby={props.errors.cwd === undefined ? undefined : 'mcp-error-cwd'}
          onChange={(event) => props.update({ cwd: event.target.value })}
        />
      </Field>
      <McpSecretEditor
        drafts={props.state.secrets}
        error={props.errors.secrets}
        onChange={(secrets) => props.update({ secrets })}
      />
    </>
  );
}

function HttpFields(props: EditorFieldsProps) {
  return (
    <>
      <Field label="URL（留空即保留已有值）" name="url" error={props.errors.url}>
        <Input
          data-mcp-field="url"
          value={props.state.url}
          aria-invalid={props.errors.url === undefined ? undefined : true}
          aria-describedby={props.errors.url === undefined ? undefined : 'mcp-error-url'}
          onChange={(event) => props.update({ url: event.target.value })}
        />
      </Field>
      <Checkbox
        checked={props.state.allowInsecureHttp}
        onChange={(event) => props.update({ allowInsecureHttp: event.target.checked })}
      >
        允许非本机明文 HTTP
      </Checkbox>
      <Field label="Bearer（留空即保留已有值）">
        <Input.Password
          data-mcp-field="bearer"
          autoComplete="new-password"
          disabled={props.state.clearBearer}
          value={props.state.bearer}
          onChange={(event) => props.update({ bearer: event.target.value })}
        />
      </Field>
      <Checkbox
        checked={props.state.clearBearer}
        onChange={(event) => props.update({ clearBearer: event.target.checked, bearer: '' })}
      >
        删除已有 Bearer
      </Checkbox>
      <McpSecretEditor
        drafts={props.state.secrets}
        error={props.errors.secrets}
        onChange={(secrets) => props.update({ secrets })}
      />
    </>
  );
}

interface EditorFieldsProps {
  readonly state: McpEditorState;
  readonly errors: McpEditorErrors;
  readonly update: (patch: Partial<McpEditorState>) => void;
}

function Field(props: {
  readonly label: string;
  readonly name?: McpEditorField | undefined;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <label>
      <span>{props.label}</span>
      {props.children}
      {props.error === undefined || props.name === undefined ? null : (
        <span id={`mcp-error-${props.name}`} role="alert" data-mcp-field-error={props.name}>
          {props.error}
        </span>
      )}
    </label>
  );
}

function draftOf(state: McpEditorState): Record<string, unknown> {
  const common = { id: state.id.trim(), name: state.name.trim(), toolApproval: state.toolApproval };
  if (state.transport === 'stdio') {
    const env = secretPatchesOfDrafts(state.secrets);
    const args = linesOf(state.args);
    const preserveArgs =
      args.length === 0 &&
      state.existing?.transport === 'stdio' &&
      state.existing.args !== undefined;
    return {
      ...common,
      transport: 'stdio',
      command: state.command.trim(),
      ...(preserveArgs ? {} : { args }),
      ...(state.cwd.trim() === '' ? {} : { cwd: state.cwd.trim() }),
      ...(Object.keys(env).length === 0 ? {} : { env }),
    };
  }
  const headers = secretPatchesOfDrafts(state.secrets);
  const preserveUrl = state.url.trim() === '' && state.existing?.transport === 'streamable-http';
  return {
    ...common,
    transport: 'streamable-http',
    ...(preserveUrl ? {} : { url: state.url.trim() }),
    allowInsecureHttp: state.allowInsecureHttp,
    bearer: secretPatchOf(state.bearer, state.clearBearer),
    ...(Object.keys(headers).length === 0 ? {} : { headers }),
  };
}

export function emptyMcpEditor(): McpEditorState {
  return {
    id: '',
    name: '',
    transport: 'stdio',
    toolApproval: 'ask',
    command: '',
    args: '',
    cwd: '',
    url: '',
    allowInsecureHttp: false,
    secrets: [],
    bearer: '',
    clearBearer: false,
  };
}

export function mcpEditorOf(server: McpServerRow): McpEditorState {
  return {
    ...emptyMcpEditor(),
    existing: server,
    id: server.id,
    name: server.name,
    transport: server.transport,
    toolApproval: server.toolApproval,
    ...(server.transport === 'stdio'
      ? {
          command: server.command,
          args: '',
          cwd: server.cwd ?? '',
          secrets: secretDraftsOf(server.env ?? {}),
        }
      : {
          url: '',
          allowInsecureHttp: server.allowInsecureHttp === true,
          secrets: secretDraftsOf(server.headers ?? {}),
        }),
  };
}

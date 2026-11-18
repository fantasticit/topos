import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, Select, Space } from 'antd';
import { Button, Checkbox, Input } from '@topos/ui/controls.js';
import { ArrowLeft } from '@phosphor-icons/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
  secretDraftsOf,
  secretPatchesOfDrafts,
  type McpSecretDraft,
} from '@/surface/model/mcp-secret-draft.js';
import { type McpServerRow } from '@/surface/model/mcp-types.js';
import { McpSecretEditor } from '@/surface/ui/mcp-secret-editor.js';
import {
  validateMcpEditor,
  type McpEditorErrors,
  type McpEditorField,
} from '../model/mcp-editor-validation.js';
import {
  linesOf,
  messageOf,
  secretPatchOf,
  type McpToolLoadingValue,
} from '../model/mcp-view-helpers.js';
import { McpToolLoadingField } from './mcp-tool-loading-field.js';
import styles from './mcp-center.module.css';

export interface McpEditorState {
  readonly idLocked?: boolean;
  readonly existing?: McpServerRow | undefined;
  readonly id: string;
  readonly name: string;
  readonly transport: 'stdio' | 'streamable-http';
  readonly toolApproval: 'ask' | 'trusted';
  /** 服务写过的值或本次编辑选过的值；缺席表示从未写过，保存时不带这一格。 */
  readonly toolLoading?: McpToolLoadingValue | undefined;
  readonly command: string;
  readonly args: string;
  readonly cwd: string;
  readonly url: string;
  readonly allowInsecureHttp: boolean;
  readonly secrets: readonly McpSecretDraft[];
  readonly bearer: string;
  readonly clearBearer: boolean;
  readonly connectTimeoutMs: string;
  readonly callTimeoutMs: string;
}

export function McpEditor(props: {
  readonly state: McpEditorState;
  readonly connectOnSave?: boolean;
  readonly onClose: () => void;
  readonly onSave: (draft: Record<string, unknown>) => Promise<void>;
}) {
  const [state, setState] = useState(props.state);
  // 挂载时算一次：保存后父组件换进新状态（`McpSetupAnswer`）不该把用户正在看的区块收起。
  const [advancedOpen] = useState(() => advancedDeviates(props.state));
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
    } finally {
      setSaving(false);
    }
  };
  return (
    <section
      className={props.connectOnSave === true ? styles.inline : styles.page}
      data-mcp-editor="true"
    >
      <header className={styles.pageHeader}>
        <div>
          <Button
            type="text"
            icon={<ArrowLeft size={16} />}
            aria-label={props.connectOnSave === true ? '返回连接说明' : '返回 MCP 服务列表'}
            disabled={saving}
            data-mcp-editor-back="true"
            onClick={props.onClose}
          >
            返回
          </Button>
          {props.connectOnSave === true ? null : (
            <h2>{state.existing === undefined ? '添加 MCP 服务' : `编辑 ${state.name}`}</h2>
          )}
          <p>
            {props.connectOnSave === true
              ? '连接测试通过后启用服务，并继续当前任务。'
              : '保存后服务保持停用；连接测试通过后再启用。'}
          </p>
        </div>
      </header>
      <div className={styles.form}>
        {error === '' ? null : (
          <Alert
            type="error"
            showIcon
            title="服务配置未保存"
            description={`${error} 请核对标出的连接与凭据字段后重试。`}
          />
        )}
        {Object.keys(fieldErrors).length === 0 ? null : (
          <div ref={summaryRef} tabIndex={-1} data-mcp-editor-error-summary>
            <Alert
              type="error"
              showIcon
              title="服务配置未保存"
              description="请修正标出的字段后重新保存。"
            />
          </div>
        )}
        <section className={styles.formSection}>
          <h3>基本信息</h3>
          <BasicFields state={state} errors={fieldErrors} update={update} />
        </section>
        <section className={styles.formSection}>
          <h3>连接与凭据</h3>
          <ConnectionPolicyFields state={state} errors={fieldErrors} update={update} />
          {state.transport === 'stdio' ? (
            <StdioFields state={state} errors={fieldErrors} update={update} />
          ) : (
            <HttpFields state={state} errors={fieldErrors} update={update} />
          )}
        </section>
        {/* 任一高级项偏离缺省时打开即展开：藏在收起区里的非缺省设置，编辑时看不到。 */}
        <details className={styles.advanced} data-mcp-editor-advanced open={advancedOpen}>
          <summary>高级选项</summary>
          <div className={styles.advancedFields}>
            <AdvancedFields state={state} errors={fieldErrors} update={update} />
          </div>
        </details>
        <footer className={styles.formActions}>
          <Space wrap>
            <Button disabled={saving} data-mcp-editor-cancel="true" onClick={props.onClose}>
              取消
            </Button>
            <WaitButton
              type="primary"
              waiting={saving}
              disabled={saving}
              data-mcp-editor-save="true"
              onClick={() => void save()}
            >
              {props.connectOnSave === true ? '连接并继续' : '保存配置'}
            </WaitButton>
          </Space>
        </footer>
      </div>
    </section>
  );
}

function BasicFields(props: EditorFieldsProps) {
  return (
    <>
      <Field label="服务器 ID" name="id" error={props.errors.id}>
        <Input
          data-mcp-field="id"
          value={props.state.id}
          disabled={props.state.existing !== undefined || props.state.idLocked === true}
          aria-invalid={props.errors.id === undefined ? undefined : true}
          aria-describedby={props.errors.id === undefined ? undefined : 'mcp-error-id'}
          onChange={(event) => props.update({ id: event.target.value })}
        />
        {props.state.existing === undefined ? (
          <small>保存后不可修改；可使用小写字母、数字、连字符和下划线。</small>
        ) : (
          <small>稳定 ID 用于工具命名，保存后不可修改。</small>
        )}
      </Field>
      <Field label="显示名" name="name" error={props.errors.name}>
        <Input
          data-mcp-field="name"
          value={props.state.name}
          aria-invalid={props.errors.name === undefined ? undefined : true}
          aria-describedby={props.errors.name === undefined ? undefined : 'mcp-error-name'}
          onChange={(event) => props.update({ name: event.target.value })}
        />
      </Field>
    </>
  );
}

function ConnectionPolicyFields(props: EditorFieldsProps) {
  return (
    <>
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
          title="工具调用无需逐次确认"
          description="仅对经过组织审核的服务器使用此策略。启用服务时仍需再次确认。"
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
      <Field label="启动参数">
        <Input.TextArea
          value={props.state.args}
          placeholder="每行一个参数；编辑既有服务时留空表示保留"
          onChange={(event) => props.update({ args: event.target.value })}
        />
      </Field>
      <Field label="工作目录" name="cwd" error={props.errors.cwd}>
        <Input
          value={props.state.cwd}
          aria-invalid={props.errors.cwd === undefined ? undefined : true}
          aria-describedby={props.errors.cwd === undefined ? undefined : 'mcp-error-cwd'}
          onChange={(event) => props.update({ cwd: event.target.value })}
          placeholder="可选；必须使用绝对路径"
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
      <Field label="服务地址" name="url" error={props.errors.url}>
        <Input
          data-mcp-field="url"
          value={props.state.url}
          aria-invalid={props.errors.url === undefined ? undefined : true}
          aria-describedby={props.errors.url === undefined ? undefined : 'mcp-error-url'}
          onChange={(event) => props.update({ url: event.target.value })}
          placeholder={props.state.existing === undefined ? 'https://host/mcp' : '留空表示保留'}
        />
      </Field>
      <Checkbox
        checked={props.state.allowInsecureHttp}
        onChange={(event) => props.update({ allowInsecureHttp: event.target.checked })}
      >
        允许非本机明文 HTTP
      </Checkbox>
      <Field label="Bearer 令牌">
        <Input.Password
          data-mcp-field="bearer"
          autoComplete="new-password"
          disabled={props.state.clearBearer}
          value={props.state.bearer}
          onChange={(event) => props.update({ bearer: event.target.value })}
          placeholder="留空表示保留；可填写 ${ENV_NAME}"
        />
      </Field>
      <Checkbox
        checked={props.state.clearBearer}
        onChange={(event) => props.update({ clearBearer: event.target.checked, bearer: '' })}
      >
        保存时删除现有 Bearer 令牌
      </Checkbox>
      <McpSecretEditor
        drafts={props.state.secrets}
        error={props.errors.secrets}
        onChange={(secrets) => props.update({ secrets })}
      />
    </>
  );
}

function advancedDeviates(state: McpEditorState): boolean {
  return (
    state.toolLoading === 'eager' ||
    state.connectTimeoutMs.trim() !== '' ||
    state.callTimeoutMs.trim() !== ''
  );
}

function AdvancedFields(props: EditorFieldsProps) {
  return (
    <>
      <McpToolLoadingField
        value={props.state.toolLoading}
        onChange={(toolLoading) => props.update({ toolLoading })}
      />
      <Field label="连接超时（毫秒）" name="connectTimeoutMs" error={props.errors.connectTimeoutMs}>
        <Input
          inputMode="numeric"
          data-mcp-field="connect-timeout"
          value={props.state.connectTimeoutMs}
          aria-invalid={props.errors.connectTimeoutMs === undefined ? undefined : true}
          aria-describedby={
            props.errors.connectTimeoutMs === undefined ? undefined : 'mcp-error-connectTimeoutMs'
          }
          placeholder="使用系统默认值"
          onChange={(event) => props.update({ connectTimeoutMs: event.target.value })}
        />
      </Field>
      <Field label="工具调用超时（毫秒）" name="callTimeoutMs" error={props.errors.callTimeoutMs}>
        <Input
          inputMode="numeric"
          data-mcp-field="call-timeout"
          value={props.state.callTimeoutMs}
          aria-invalid={props.errors.callTimeoutMs === undefined ? undefined : true}
          aria-describedby={
            props.errors.callTimeoutMs === undefined ? undefined : 'mcp-error-callTimeoutMs'
          }
          placeholder="使用系统默认值"
          onChange={(event) => props.update({ callTimeoutMs: event.target.value })}
        />
      </Field>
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
  const common = {
    id: state.id.trim(),
    name: state.name.trim(),
    toolApproval: state.toolApproval,
    // 没写过、也没在本次编辑里选过就不带：宿主按保留原值处理，不把「未写过」改写成某个值。
    ...(state.toolLoading === undefined ? {} : { toolLoading: state.toolLoading }),
    ...timeoutDraftOf(state),
  };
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

function timeoutDraftOf(state: McpEditorState): Record<string, number> {
  return {
    ...(state.connectTimeoutMs.trim() === ''
      ? {}
      : { connectTimeoutMs: Number(state.connectTimeoutMs) }),
    ...(state.callTimeoutMs.trim() === '' ? {} : { callTimeoutMs: Number(state.callTimeoutMs) }),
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
    connectTimeoutMs: '',
    callTimeoutMs: '',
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
    ...(server.toolLoading === undefined ? {} : { toolLoading: server.toolLoading }),
    connectTimeoutMs: server.connectTimeoutMs === undefined ? '' : String(server.connectTimeoutMs),
    callTimeoutMs: server.callTimeoutMs === undefined ? '' : String(server.callTimeoutMs),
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

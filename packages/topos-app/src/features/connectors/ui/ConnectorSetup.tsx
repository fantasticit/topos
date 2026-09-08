import { type ConnectorPort } from '@/features/connectors/model/connector-port.js';
import {
  type AuthState,
  type Connection,
  type ConnectorDefinition,
  type ConnectorDraft,
} from '@/features/connectors/model/connector-types.js';
import { Alert, Button, Form, Input, QRCode, Result, Select, Spin, Switch } from 'antd';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';
import styles from './connector-center.module.css';

const AUTH_LABELS: Record<AuthState['status'], string> = {
  waiting: '请使用对应客户端扫描二维码',
  scanned: '已扫描，请在客户端中确认',
  confirmed: '授权完成',
  expired: '二维码已过期，请刷新',
  cancelled: '授权已取消',
  failed: '授权未完成，请检查账号后重试',
  'verification-required': '请填写客户端显示的验证码',
};
export function ConnectorSetup(props: {
  definition: ConnectorDefinition;
  connection?: Connection | undefined;
  port: ConnectorPort;
  workspaces: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (workspaceId: string) => void;
}) {
  const [auth, setAuth] = useState<AuthState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [savedWorkspaceId, setSavedWorkspaceId] = useState<string>();
  const attempt = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  const autoStarted = useRef(false);
  const [credentials] = Form.useForm<Record<string, string>>();
  const start = useCallback(async (): Promise<void> => {
    const version = ++generation.current;
    setBusy(true);
    setError('');
    setAuth(undefined);
    try {
      if (attempt.current !== undefined) {
        await props.port.cancel(attempt.current);
      }
      const credential =
        props.definition.auth === 'credentials' ? await credentials.validateFields() : {};
      const next = await props.port.begin(props.definition.id, credential, props.connection?.id);
      if (props.definition.auth === 'credentials') {
        credentials.resetFields(
          props.definition.setup?.credentialFields
            .filter((field) => field.secret)
            .map((field) => field.key) ?? [],
        );
      }
      if (generation.current !== version) {
        await props.port.cancel(next.id);
        return;
      }
      attempt.current = next.id;
      setAuth(next);
    } catch (cause) {
      if (generation.current === version) {
        setError(cause instanceof Error ? cause.message : '连接未完成，请重试。');
      }
    } finally {
      if (generation.current === version) {
        setBusy(false);
      }
    }
  }, [credentials, props.definition, props.port, props.connection?.id]);
  useEffect(() => {
    if (props.definition.auth === 'qr' && !autoStarted.current) {
      autoStarted.current = true;
      void start();
    }
  }, [props.definition.auth, start]);
  useEffect(
    () => () => {
      autoStarted.current = false;
      generation.current += 1;
      if (attempt.current !== undefined) {
        void props.port.cancel(attempt.current).catch(() => undefined);
      }
    },
    [props.port],
  );
  useEffect(() => {
    if (auth === undefined || !['waiting', 'scanned'].includes(auth.status)) {
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void props.port.poll(auth.id).then(
        (next) => {
          if (active) {
            setAuth(next);
          }
        },
        (cause: unknown) => {
          if (active) {
            setError(cause instanceof Error ? cause.message : '授权状态读取失败，请重试。');
          }
        },
      );
    }, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [auth, props.port]);
  const verify = async (): Promise<void> => {
    if (auth === undefined) {
      return;
    }
    setBusy(true);
    try {
      setAuth(await props.port.poll(auth.id, code));
    } catch {
      setError('验证码验证失败，请重试。');
    } finally {
      setBusy(false);
    }
  };
  const routing = auth?.status === 'confirmed' && savedWorkspaceId === undefined;
  let footer: ReactNode;
  if (savedWorkspaceId !== undefined) {
    footer = [
      <Button key="done" type="primary" onClick={() => props.onSaved(savedWorkspaceId)}>
        完成
      </Button>,
    ];
  } else if (routing) {
    footer = [
      <Button key="cancel" onClick={props.onClose}>
        取消
      </Button>,
      <Button
        key="save"
        type="primary"
        htmlType="submit"
        form="connector-routing"
        loading={busy}
        disabled={props.workspaces.length === 0}
      >
        保存连接
      </Button>,
    ];
  } else if (props.definition.auth === 'credentials') {
    footer = [
      <Button key="cancel" onClick={props.onClose}>
        取消
      </Button>,
      <Button
        key="verify"
        type="primary"
        htmlType="submit"
        form="connector-credentials"
        loading={busy}
      >
        验证并继续
      </Button>,
    ];
  } else {
    footer = [
      <Button key="cancel" onClick={props.onClose}>
        取消
      </Button>,
    ];
  }
  let content: ReactNode;
  if (savedWorkspaceId !== undefined) {
    content = (
      <Result
        status="success"
        title="连接已建立"
        subTitle={`任务将进入${props.workspaces.find((one) => one.id === savedWorkspaceId)?.name ?? savedWorkspaceId}。`}
      />
    );
  } else if (auth?.status === 'confirmed') {
    content = (
      <ConnectorRouting
        routing={props.port.routing}
        definition={props.definition}
        connection={props.connection}
        account={auth.account}
        workspaces={props.workspaces}
        busy={busy}
        onSave={async (draft) => {
          setBusy(true);
          setError('');
          try {
            await props.port.configure(auth.id, draft, props.connection?.revision);
            attempt.current = undefined;
            setSavedWorkspaceId(draft.workspaceId);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : '配置保存失败，请重试。');
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  } else {
    content = connectorAuthContent(
      props.definition,
      auth,
      busy,
      code,
      credentials,
      start,
      verify,
      setCode,
    );
  }
  return (
    <AppModal
      open
      title={`连接${props.definition.name}`}
      onCancel={props.onClose}
      footer={footer}
      width={720}
      styles={{ body: { maxHeight: 'calc(100dvh - 200px)', overflowY: 'auto' } }}
      destroyOnHidden
    >
      <div className={styles.setup}>
        {error === '' ? null : <Alert type="error" showIcon title={error} />}
        {content}
      </div>
    </AppModal>
  );
}

function connectorAuthContent(
  definition: ConnectorDefinition,
  auth: AuthState | undefined,
  busy: boolean,
  code: string,
  credentials: ReturnType<typeof Form.useForm<Record<string, string>>>[0],
  start: () => Promise<void>,
  verify: () => Promise<void>,
  setCode: (value: string) => void,
): ReactNode {
  return (
    <>
      <div className={styles.setupHeading}>
        <h2>{definition.setup?.title ?? `接入${definition.name}`}</h2>
        <p>{definition.setup?.instructions ?? definition.description}</p>
      </div>
      {definition.auth === 'credentials' ? (
        <Form
          id="connector-credentials"
          form={credentials}
          layout="vertical"
          onFinish={() => void start()}
        >
          {(definition.setup?.credentialFields ?? []).map((field) => (
            <Form.Item
              key={field.key}
              label={field.label}
              name={field.key}
              rules={[{ required: field.required }]}
              extra={field.help}
            >
              {field.secret ? (
                <Input.Password autoComplete="new-password" />
              ) : (
                <Input autoComplete="off" />
              )}
            </Form.Item>
          ))}
          <p className={styles.note}>凭据仅保存在本机宿主，不会提供给模型。</p>
        </Form>
      ) : (
        <ConnectorQr
          auth={auth}
          providerName={definition.name}
          busy={busy}
          code={code}
          codeLabel={definition.setup?.verificationCodeLabel ?? '验证码'}
          start={start}
          verify={verify}
          setCode={setCode}
        />
      )}
      <p className={styles.note}>授权后还需选择工作区和允许的消息来源。关闭窗口将取消本次接入。</p>
    </>
  );
}

function ConnectorQr(props: {
  auth: AuthState | undefined;
  providerName: string;
  busy: boolean;
  code: string;
  codeLabel: string;
  start: () => Promise<void>;
  verify: () => Promise<void>;
  setCode: (value: string) => void;
}) {
  const unavailable =
    props.auth?.qr === undefined || ['failed', 'cancelled'].includes(props.auth.status);
  if (unavailable) {
    return (
      <div className={styles.qrPanel}>
        <div className={styles.qrEmpty}>
          <p>
            {props.auth === undefined
              ? `使用${props.providerName}客户端扫码，完成绑定。`
              : AUTH_LABELS[props.auth.status]}
          </p>
          <Button type="primary" loading={props.busy} onClick={() => void props.start()}>
            {props.auth === undefined ? '获取授权二维码' : '重新获取二维码'}
          </Button>
        </div>
        {props.busy ? <Spin /> : null}
      </div>
    );
  }
  const auth = props.auth as AuthState & { qr: string };
  return (
    <div className={styles.qrPanel}>
      <QRCode
        value={auth.qr}
        color="black"
        bgColor="white"
        size={236}
        status={auth.status === 'expired' ? 'expired' : 'active'}
        onRefresh={() => void props.start()}
      />
      <p role="status">{AUTH_LABELS[auth.status]}</p>
      {auth.status === 'verification-required' ? (
        <div className={styles.toolbar}>
          <Input
            aria-label={props.codeLabel}
            value={props.code}
            onChange={(event) => props.setCode(event.target.value)}
          />
          <Button loading={props.busy} onClick={() => void props.verify()}>
            验证
          </Button>
        </div>
      ) : null}
      {auth.status === 'expired' ? (
        <Button loading={props.busy} onClick={() => void props.start()}>
          重新获取二维码
        </Button>
      ) : null}
      {props.busy ? <Spin /> : null}
    </div>
  );
}
function ConnectorRouting(props: {
  routing?: ConnectorPort['routing'] | undefined;
  definition: ConnectorDefinition;
  connection?: Connection | undefined;
  account?: string | undefined;
  workspaces: { id: string; name: string }[];
  busy: boolean;
  onSave: (draft: ConnectorDraft) => Promise<void>;
}) {
  const initial = {
    ...(props.connection ?? {
      name: props.definition.name,
      workspaceId: props.workspaces[0]?.id,
      allowedSenders:
        senderModeOf(props.definition) === 'authenticated-account' && props.account !== undefined
          ? [props.account]
          : [],
      allowedGroups: [],
      sandboxMode: 'workspace-write',
      receive: true,
      send: true,
    }),
    ...props.routing,
  };
  return (
    <Form
      id="connector-routing"
      layout="vertical"
      initialValues={initial}
      onFinish={(draft: ConnectorDraft) =>
        void props.onSave({
          ...draft,
          allowedSenders:
            senderModeOf(props.definition) === 'authenticated-account'
              ? [props.account ?? '']
              : draft.allowedSenders,
          allowedGroups: draft.allowedGroups ?? [],
        })
      }
    >
      <div className={styles.setupHeading}>
        <h2>设置任务接收方式</h2>
        <p>消息将进入所选工作区。需要补充信息或确认时，机器人会在原会话中提问。</p>
      </div>
      <Form.Item label="连接名称" name="name" rules={[{ required: true }]}>
        <Input maxLength={80} />
      </Form.Item>
      <Form.Item
        hidden={props.routing !== undefined}
        label="任务工作区"
        name="workspaceId"
        rules={[{ required: true }]}
      >
        <Select options={props.workspaces.map((one) => ({ value: one.id, label: one.name }))} />
      </Form.Item>
      {senderModeOf(props.definition) === 'authenticated-account' ? (
        <p>绑定账号：{props.account}</p>
      ) : (
        <>
          <Form.Item
            label="允许的成员 ID"
            name="allowedSenders"
            rules={[{ required: true }]}
            extra="填写稳定成员 ID，按回车添加；不使用显示名称匹配。"
          >
            <Select mode="tags" tokenSeparators={[',', '，']} />
          </Form.Item>
        </>
      )}
      {props.definition.capabilities.groups && (
        <Form.Item
          label="允许的群 ID"
          name="allowedGroups"
          extra="留空表示不接收群任务；只处理允许成员在群内提及机器人的消息。"
        >
          <Select mode="tags" tokenSeparators={[',', '，']} />
        </Form.Item>
      )}
      <Form.Item hidden={props.routing !== undefined} label="任务权限" name="sandboxMode">
        <Select
          options={[
            { value: 'read-only', label: '只读' },
            { value: 'workspace-write', label: '允许写入工作区' },
          ]}
        />
      </Form.Item>
      <Form.Item label="接收任务" name="receive" valuePropName="checked">
        <Switch />
      </Form.Item>
      <Form.Item label="发送消息与任务结果" name="send" valuePropName="checked">
        <Switch />
      </Form.Item>
      <p className={styles.note}>
        本机休眠或关机期间不会执行任务。
        {props.definition.capabilities.sendProactive === 'conditional'
          ? ' 主动发送取决于平台会话状态，失效时需要先收到一条新消息。'
          : ''}
      </p>
    </Form>
  );
}

function senderModeOf(definition: ConnectorDefinition): 'authenticated-account' | 'allowlist' {
  return (
    definition.setup?.senderMode ??
    (definition.auth === 'qr' ? 'authenticated-account' : 'allowlist')
  );
}

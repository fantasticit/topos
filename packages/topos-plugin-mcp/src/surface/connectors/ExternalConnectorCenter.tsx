import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { useEffect, useState } from 'react';
import { Alert, Form, Tag } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { ArrowLeft, BookOpen, FileText, Plug, Sliders, VideoCamera } from '@phosphor-icons/react';
import type { McpPort, McpConnectorDefinition } from '@/surface/model/index.js';
import { McpCenter } from '@/surface/index.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { McpConnectorSetup } from './McpConnectorSetup.js';
import styles from './connector-center.module.css';
const icons: Record<string, typeof Plug> = {
  'book-open': BookOpen,
  video: VideoCamera,
  'file-text': FileText,
};
const CREDENTIALS_FORM_ID = 'external-connector-credentials';
export function ExternalConnectorCenter({ port }: { port: McpPort }) {
  const [providers, setProviders] = useState<readonly McpConnectorDefinition[]>([]);
  const [configured, setConfigured] = useState<readonly string[]>([]);
  const [selected, setSelected] = useState<McpConnectorDefinition>();
  const [managing, setManaging] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const showSaving = useWaitIndicator(busy);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [credentials] = Form.useForm<Record<string, string>>();
  useEffect(() => {
    let live = true;
    void Promise.all([port.load(), port.listConnectors?.() ?? Promise.resolve([])])
      .then(([data, catalog]) => {
        if (live) {
          setConfigured(data.servers.map((one) => one.id));
          setProviders(catalog);
          setLoaded(true);
          setError('');
        }
      })
      .catch((cause: unknown) => {
        if (live) {
          setError(cause instanceof Error ? cause.message : '连接器读取失败，请重试。');
        }
      });
    return () => {
      live = false;
    };
  }, [port, managing, revision]);
  const configure = async (fields: Record<string, string> = {}) => {
    if (busy || !selected || !port.configureManaged) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await port.configureManaged(selected.id, fields);
      if (selected.setup.kind === 'credentials') {
        credentials.resetFields();
      }
      setSelected(undefined);
      setManaging(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '配置未保存，请重试。');
    } finally {
      setBusy(false);
    }
  };
  if (managing) {
    return (
      <section className={styles.center}>
        <Button
          className={styles.backButton ?? ''}
          size="small"
          type="text"
          icon={<ArrowLeft size={16} />}
          onClick={() => setManaging(false)}
        >
          返回连接器
        </Button>
        <McpCenter port={port} />
      </section>
    );
  }
  return (
    <section className={styles.center}>
      <div className={styles.toolbar}>
        <div>
          <p>连接外部应用，在不同对话中读取资料、创建内容和执行操作。</p>
        </div>
        <Button icon={<Sliders size={16} />} onClick={() => setManaging(true)}>
          管理连接与自定义接入
        </Button>
      </div>
      {error && !selected && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={
            <Button
              onClick={() => {
                setError('');
                setRevision((value) => value + 1);
              }}
            >
              重试
            </Button>
          }
        />
      )}
      {!loaded && !error ? <WaitSkeleton label="正在读取连接器" /> : null}
      {loaded && providers.length === 0 && (
        <p>尚未安装连接器插件。请安装并启用插件，或使用自定义接入。</p>
      )}
      <div className={styles.grid}>
        {providers.map((provider) => {
          const Icon = icons[provider.icon ?? ''] ?? Plug;
          const exists = provider.serverIds.some((id) => configured.includes(id));
          return (
            <div className={`${styles.card} ${styles.connectorCard}`} key={provider.id}>
              <div className={styles.cardHeading}>
                <ConnectorIcon icon={provider.icon} fallback={Icon} />
                <h3>{provider.name}</h3>
                <Tag>用户授权</Tag>
              </div>
              <p>{provider.description}</p>
              <Button
                aria-label={`${connectionLabel(provider, exists)} ${provider.name}`}
                disabled={
                  provider.setup.kind === 'flow' ? !port.connectConnector : !port.configureManaged
                }
                onClick={() => {
                  setError('');
                  if (exists && provider.setup.kind !== 'flow') {
                    setManaging(true);
                  } else {
                    setSelected(provider);
                  }
                }}
              >
                {connectionLabel(provider, exists)}
              </Button>
            </div>
          );
        })}
      </div>
      {selected?.setup.kind === 'flow' && (
        <McpConnectorSetup
          port={port}
          definition={selected}
          onClose={() => {
            setSelected(undefined);
            setRevision((value) => value + 1);
          }}
          onConnected={() => {
            setSelected(undefined);
            setRevision((value) => value + 1);
          }}
        />
      )}
      <AppModal
        open={selected?.setup.kind === 'oauth' || selected?.setup.kind === 'credentials'}
        title={`连接 ${selected?.name ?? ''}`}
        onCancel={() => {
          if (!busy) {
            if (selected?.setup.kind === 'credentials') {
              credentials.resetFields();
            }
            setSelected(undefined);
          }
        }}
        confirmLoading={showSaving}
        okText="保存并继续检测"
        okButtonProps={{
          'aria-busy': busy,
          'aria-disabled': busy,
          ...(selected?.setup.kind === 'credentials'
            ? { htmlType: 'submit' as const, form: CREDENTIALS_FORM_ID }
            : {}),
        }}
        {...(selected?.setup.kind === 'credentials' ? {} : { onOk: () => void configure() })}
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon title={error} />}
        <p>{selected?.setup.introduction}</p>
        {selected?.setup.kind === 'credentials' ? (
          <Form
            id={CREDENTIALS_FORM_ID}
            form={credentials}
            layout="vertical"
            requiredMark={false}
            onFinish={(fields) => void configure(fields)}
          >
            {selected.setup.fields.map((field) => (
              <Form.Item
                key={field.key}
                name={field.key}
                label={field.label}
                extra={field.description}
                rules={[{ required: true, whitespace: true, message: `请填写${field.label}` }]}
              >
                {field.secret ? (
                  <Input.Password
                    placeholder={field.placeholder}
                    autoComplete="new-password"
                    visibilityToggle={false}
                  />
                ) : (
                  <Input placeholder={field.placeholder} autoComplete="off" />
                )}
              </Form.Item>
            ))}
          </Form>
        ) : null}
      </AppModal>
    </section>
  );
}

function ConnectorIcon({
  icon,
  fallback: Fallback,
}: {
  icon: string | undefined;
  fallback: typeof Plug;
}) {
  const [failed, setFailed] = useState(false);
  if (!icon?.startsWith('data:image/') || failed) {
    return <Fallback size={32} aria-hidden />;
  }
  return <img src={icon} width={32} height={32} alt="" onError={() => setFailed(true)} />;
}

function connectionLabel(provider: McpConnectorDefinition, exists: boolean): string {
  if (provider.setup.kind === 'flow') {
    return exists ? '重新连接' : '连接';
  }
  return exists ? '管理连接' : '配置连接';
}

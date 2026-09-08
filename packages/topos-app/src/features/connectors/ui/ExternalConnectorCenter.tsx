import { TencentMeetingConnectorSetup } from './TencentMeetingConnectorSetup.js';
import { FeishuConnectorSetup } from './FeishuConnectorSetup.js';
import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Tag } from 'antd';
import { ArrowLeft, Settings2, BookOpen, Video } from 'lucide-react';
import { FeishuIcon } from '@/shared/ui/FeishuIcon.js';
import type { McpPort } from '@/features/mcp/model/index.js';
import { McpCenter } from '@/features/mcp/index.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import styles from './connector-center.module.css';

export function ExternalConnectorCenter({ port }: { port: McpPort }) {
  const [configured, setConfigured] = useState<readonly string[]>([]);
  const [meetingSetup, setMeetingSetup] = useState(false);
  const [feishuSetup, setFeishuSetup] = useState(false);
  const [revision, setRevision] = useState(0);
  const [managing, setManaging] = useState(false);
  const [provider, setProvider] = useState<'feishu' | 'notion'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form] = Form.useForm();
  useEffect(() => {
    let live = true;
    void port
      .load()
      .then((data) => {
        if (live) {
          setConfigured(data.servers.map((one) => one.id));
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
  const configure = async (): Promise<void> => {
    if (provider === undefined || port.configureManaged === undefined) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const fields = provider === 'feishu' ? await form.validateFields() : {};
      await port.configureManaged(provider, fields);
      if (provider === 'feishu') {
        form.resetFields();
      }
      setProvider(undefined);
      setManaging(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '配置未保存，请检查后重试。');
    } finally {
      setBusy(false);
    }
  };
  if (managing) {
    return (
      <section className={styles.center}>
        <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => setManaging(false)}>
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
          <h2>连接器</h2>
          <p>连接外部应用，在不同对话中读取资料、创建内容和执行操作。</p>
        </div>
        <Button icon={<Settings2 size={16} />} onClick={() => setManaging(true)}>
          管理连接与自定义接入
        </Button>
      </div>
      {error && provider === undefined && <Alert type="error" showIcon title={error} />}
      <div className={styles.grid}>
        {[
          {
            id: 'feishu' as const,
            name: '飞书连接器',
            icon: <FeishuIcon size={32} />,
            description: '调用飞书文档、多维表格及其他已授权业务工具。此接入不会接收机器人消息。',
            identity: '用户授权',
          },
          {
            id: 'notion' as const,
            name: 'Notion',
            icon: <BookOpen size={32} aria-hidden />,
            description: '搜索与读取工作区资料，创建和更新页面及数据库内容。',
            identity: '用户授权',
          },
          {
            id: 'tencent-meeting' as const,
            name: '腾讯会议',
            icon: <Video size={32} aria-hidden />,
            description: '创建、查询和管理会议，查询及管理会议受邀成员。',
            identity: '用户授权',
          },
        ].map((item) => (
          <div className={styles.card} key={item.id}>
            <div className={styles.cardHeading}>
              {item.icon}
              <h3>{item.name}</h3>
              <Tag>{item.identity}</Tag>
            </div>
            <p>{item.description}</p>
            <Button
              aria-label={`连接 ${item.name}`}
              disabled={
                item.id === 'tencent-meeting'
                  ? !port.connectTencentMeeting
                  : port.configureManaged === undefined
              }
              onClick={() => {
                setError('');
                if (item.id === 'tencent-meeting') {
                  setMeetingSetup(true);
                } else if (item.id === 'feishu' && port.connectFeishu) {
                  setFeishuSetup(true);
                } else if (configured.includes(`managed-${item.id}`)) {
                  setManaging(true);
                } else {
                  setProvider(item.id);
                }
              }}
            >
              {connectionLabel(item.id, configured)}
            </Button>
          </div>
        ))}
      </div>
      {meetingSetup && (
        <TencentMeetingConnectorSetup
          port={port}
          onClose={() => setMeetingSetup(false)}
          onConnected={() => {
            setMeetingSetup(false);
            setRevision((value) => value + 1);
          }}
        />
      )}
      {feishuSetup && (
        <FeishuConnectorSetup
          port={port}
          onClose={() => setFeishuSetup(false)}
          onConnected={() => {
            setFeishuSetup(false);
            setRevision((value) => value + 1);
          }}
        />
      )}
      <AppModal
        open={provider !== undefined}
        title={provider === 'notion' ? '连接 Notion' : '连接飞书业务工具'}
        onCancel={() => {
          if (!busy) {
            setProvider(undefined);
            if (provider === 'feishu') {
              form.resetFields();
            }
          }
        }}
        onOk={() => void configure()}
        confirmLoading={busy}
        okText="保存并继续检测"
        destroyOnHidden
      >
        {error && <Alert type="error" showIcon title={error} />}
        {provider === 'notion' ? (
          <p>
            保存后，在管理页面选择“测试并启用”，并在浏览器中完成 Notion 官方授权。可访问范围由
            Notion 授权页面决定；授权完成并检测成功后才能使用。
          </p>
        ) : (
          <Form form={form} layout="vertical">
            <p>
              使用飞书企业自建应用凭据。请发布所需文档、表格等权限，并将目标资料授权给应用。机器人集成在助理设置中单独管理。
            </p>
            <Form.Item name="appId" label="App ID" rules={[{ required: true }]}>
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item name="appSecret" label="App Secret" rules={[{ required: true }]}>
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </Form>
        )}
      </AppModal>
    </section>
  );
}

function connectionLabel(id: string, configured: readonly string[]): string {
  if (id === 'tencent-meeting') {
    return configured.includes('managed-tencent-meeting') ? '重新授权' : '连接';
  }
  if (id === 'feishu') {
    return configured.includes('managed-feishu-cli') ? '重新授权' : '连接';
  }
  return configured.includes(`managed-${id}`) ? '管理连接' : '配置连接';
}

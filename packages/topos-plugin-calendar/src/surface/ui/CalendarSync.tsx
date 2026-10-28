import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Space, Tabs, Typography } from 'antd';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { confirmOverlay } from '@topos/ui/shared/ui/AppOverlay.js';
import type { HostBridge } from '@topos/ui/rpc.js';
import type { CalendarProvider, CalendarSyncStatus } from '../../sync-types.js';

function Connection({ provider, bridge }: { provider: CalendarProvider; bridge: HostBridge }) {
  const [status, setStatus] = useState<CalendarSyncStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form] = Form.useForm();
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await bridge.call('calendar.sync.status', { provider });
        if (active) {
          setStatus(result as CalendarSyncStatus);
        }
      } catch {
        if (active) {
          setError('无法读取同步状态，请关闭后重试。');
        }
      }
      if (active) {
        timer = setTimeout(() => void load(), 5000);
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [bridge, provider]);
  const action = async (method: string, input: Record<string, unknown> = {}) => {
    setBusy(true);
    setError('');
    try {
      const result = await bridge.call(`calendar.sync.${method}`, { ...input, provider });
      setStatus(result as CalendarSyncStatus);
      form.setFieldValue('authorizationCode', '');
    } catch {
      setError(
        method === 'connect'
          ? '连接未完成。请检查账号配置、授权权限和网络后重试。'
          : '操作未完成，请稍后重试。已有会议已保留。',
      );
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || status === undefined || status.busy;
  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Paragraph type="secondary">
        {provider === 'outlook'
          ? '读取 Outlook 默认日历，包含日历中已有的会议邀请、改期和取消。'
          : '读取 QQ 邮箱收件箱中的标准会议邀请附件。首次检查最近 90 天邮件；不会修改邮件的已读状态。'}
        同步范围为过去 90 天至未来 365 天，应用运行时每 5 分钟更新。
        {provider === 'qq' ? '会议默认提前 15 分钟提醒，全天事项不提醒。' : ''}
      </Typography.Paragraph>
      {error || status?.error ? (
        <Alert type="error" showIcon title={error || status?.error} />
      ) : null}
      {status?.connected ? (
        <>
          <Typography.Text>
            已连接 ·{' '}
            {status.lastSync
              ? `上次同步：${new Date(status.lastSync).toLocaleString('zh-CN')}`
              : '等待首次同步'}
          </Typography.Text>
          <Space wrap>
            <Button
              type="primary"
              loading={busy || status.busy}
              disabled={disabled}
              onClick={() => void action('now')}
            >
              立即同步
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                confirmOverlay({
                  title: '断开邮箱连接',
                  content: '停止自动同步并移除本机授权。已导入会议和提醒会保留。',
                  okText: '断开连接',
                  onOk: () => action('disconnect'),
                })
              }
            >
              断开连接
            </Button>
          </Space>
        </>
      ) : null}
      {!status?.connected && status?.userCode ? (
        <>
          <Typography.Paragraph>
            在微软登录页面输入以下验证码，完成日历读取授权。
          </Typography.Paragraph>
          <Typography.Text code copyable>
            {status.userCode}
          </Typography.Text>
          <Typography.Text type="secondary">
            有效期至 {new Date(status.expiresAt ?? 0).toLocaleTimeString('zh-CN')}
          </Typography.Text>
          <Space wrap>
            <Button
              href="https://microsoft.com/devicelogin"
              target="_blank"
              rel="noopener noreferrer"
            >
              打开微软登录页面
            </Button>
            <Button disabled={busy} onClick={() => void action('disconnect')}>
              取消授权
            </Button>
          </Space>
        </>
      ) : null}
      {!status?.connected && !status?.userCode ? (
        <Form
          form={form}
          layout="vertical"
          onFinish={(input) => void action('connect', input)}
          disabled={disabled}
        >
          {provider === 'outlook' ? (
            <>
              <Form.Item
                label="应用客户端 ID"
                name="clientId"
                rules={[{ required: true, message: '请填写应用客户端 ID' }]}
              >
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item
                label="租户 ID（可选）"
                name="tenant"
                extra="留空可使用个人或组织账号；单租户应用请填写租户 ID。"
              >
                <Input autoComplete="off" />
              </Form.Item>
              <Typography.Paragraph type="secondary">
                首次使用需在 Microsoft Entra 注册应用并允许公共客户端登录，仅申请日历读取权限。
              </Typography.Paragraph>
              <Typography.Paragraph>
                <a
                  href="https://learn.microsoft.com/entra/identity-platform/quickstart-register-app"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看应用注册说明
                </a>
              </Typography.Paragraph>
            </>
          ) : (
            <>
              <Form.Item
                label="QQ 邮箱地址"
                name="email"
                rules={[{ required: true, type: 'email', message: '请填写有效邮箱地址' }]}
              >
                <Input autoComplete="username" />
              </Form.Item>
              <Form.Item
                label="客户端授权码"
                name="authorizationCode"
                extra="请在 QQ 邮箱设置中开启 IMAP 服务并生成授权码，不要填写邮箱登录密码。"
                rules={[{ required: true, message: '请填写客户端授权码' }]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </>
          )}
          <Button type="primary" htmlType="submit" loading={busy} disabled={disabled}>
            连接并同步
          </Button>
        </Form>
      ) : null}
    </Space>
  );
}
export function CalendarSync({ bridge, onClose }: { bridge: HostBridge; onClose: () => void }) {
  return (
    <AppModal
      open
      title="邮箱日历同步"
      width={600}
      footer={null}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      <Tabs
        destroyOnHidden
        items={(['outlook', 'qq'] as const).map((provider) => ({
          key: provider,
          label: provider === 'outlook' ? 'Outlook' : 'QQ 邮箱',
          children: <Connection provider={provider} bridge={bridge} />,
        }))}
      />
    </AppModal>
  );
}

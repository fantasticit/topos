/** 消息通道初稿：连接和凭据均为内存夹具，不登录、不接收、不发送消息。 */
import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Segmented, Space, Switch, Tag } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Blank, Draft, mountDraft, view, type DraftState } from './draft.js';
const channels = [
  { name: 'Telegram', account: '项目通知', status: '已连接' },
  { name: 'Slack', account: '产品协作', status: '已连接' },
  { name: 'Discord', account: '', status: '未配置' },
  { name: '钉钉', account: '', status: '未配置' },
];
function moveToDetail(channel = 'Telegram') {
  const url = new URL(location.href);
  url.searchParams.set('view', 'detail');
  url.searchParams.set('channel', channel);
  location.assign(url);
}
function Directory({ state }: { state: DraftState }) {
  const [enabled, setEnabled] = useState(true);
  return (
    <div className="q4-stack">
      <SettingsGroup title="官方服务">
        <SettingsRow
          title="托管消息通道"
          description="当前没有已连接的官方服务。您可以配置自己的机器人。"
        >
          <Tag>未连接</Tag>
        </SettingsRow>
      </SettingsGroup>
      <section>
        <h2>自配消息通道</h2>
        <p className="q4-note" style={{ marginBottom: 12 }}>
          使用您自己的账号或机器人。凭据和接收权限按连接独立配置。
        </p>
        {state === 'empty' ? (
          <Blank
            title="尚无消息通道连接"
            action={<Button onClick={() => moveToDetail('Telegram')}>添加连接</Button>}
          />
        ) : (
          <div className="q4-card">
            {channels.map((item, index) => (
              <div className="q4-row" key={item.name}>
                <div>
                  <h3>{item.name}</h3>
                  <p className="q4-note">
                    {item.account ? `${item.account} · 默认模型` : '配置机器人凭据后接收任务'}
                  </p>
                </div>
                <Space wrap>
                  <Tag>{state === 'disconnected' ? '未连接' : item.status}</Tag>
                  {index === 0 ? (
                    <Switch
                      aria-label={`启用 ${item.name}`}
                      checked={enabled}
                      onChange={setEnabled}
                    />
                  ) : null}
                  <Button onClick={() => moveToDetail(item.name)}>
                    {item.account ? '配置' : '连接'}
                  </Button>
                </Space>
              </div>
            ))}
          </div>
        )}
      </section>
      <p className="q4-note">仅本机运行。退出应用后停止接收消息。</p>
    </div>
  );
}
function Detail({ state }: { state: DraftState }) {
  const [saved, setSaved] = useState(false);
  const [receive, setReceive] = useState(true);
  const [quote, setQuote] = useState('首条');
  const [activation, setActivation] = useState('仅被提及时');
  const requested = new URLSearchParams(location.search).get('channel') ?? 'Telegram';
  const channel = channels.some((item) => item.name === requested) ? requested : 'Telegram';
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const fields: Record<string, string[]> = {
    Slack: ['机器人令牌', '应用令牌'],
    钉钉: ['应用标识', '应用密钥'],
  };
  const labels = fields[channel] ?? ['机器人令牌'];
  const empty = state === 'empty';
  return (
    <div className="q4-stack">
      <div className="q4-toolbar">
        <Button
          type="text"
          onClick={() => {
            const url = new URL(location.href);
            url.searchParams.set('view', 'settings');
            location.assign(url);
          }}
        >
          返回连接列表
        </Button>
        <Tag>
          {channel} · {empty || state === 'disconnected' ? '未连接' : '项目通知'}
        </Tag>
      </div>
      <SettingsGroup title="连接">
        <SettingsRow title="连接名称">
          <Input
            aria-label="连接名称"
            className="q4-field"
            defaultValue={empty ? '' : '项目通知'}
          />
        </SettingsRow>
        {labels.map((label) => (
          <SettingsRow key={label} title={label} description="凭据保存在本机，不会显示在任务中。">
            <Input.Password
              aria-label={label}
              className="q4-field"
              value={credentials[label] ?? ''}
              onChange={(event) => setCredentials({ ...credentials, [label]: event.target.value })}
              placeholder={empty ? `输入${label}` : '已配置；输入以替换'}
            />
          </SettingsRow>
        ))}
        <SettingsRow title="接收消息" description="仅允许下方指定的发送者与群组。">
          <Switch aria-label="接收消息" checked={receive} onChange={setReceive} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="接收权限">
        <SettingsRow title="允许的发送者" description="名单为空时不接收任何人的任务。">
          <Select
            mode="tags"
            aria-label="允许的发送者"
            className="q4-field"
            defaultValue={empty ? [] : ['1200456']}
            options={[]}
            placeholder="输入发送者标识"
          />
        </SettingsRow>
        <SettingsRow title="允许的群组" description="仅参与已授权的群组。">
          <Select
            mode="tags"
            aria-label="允许的群组"
            className="q4-field"
            defaultValue={empty ? [] : ['项目讨论组']}
            options={[]}
            placeholder="输入群组标识"
          />
        </SettingsRow>
        <SettingsRow title="群聊参与方式">
          <Segmented
            aria-label="群聊参与方式"
            options={['仅被提及时', '始终参与']}
            value={activation}
            onChange={setActivation}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="新任务默认" description="仅用于之后新建的任务，不改变已有任务。">
        <SettingsRow title="工作区">
          <Select
            aria-label="默认工作区"
            defaultValue="产品资料"
            options={[{ value: '产品资料', label: '产品资料' }]}
          />
        </SettingsRow>
        <SettingsRow title="模型">
          <Select
            aria-label="默认模型"
            defaultValue="默认模型"
            options={[{ value: '默认模型', label: '默认模型' }]}
          />
        </SettingsRow>
        <SettingsRow title="权限">
          <Select
            aria-label="任务权限"
            defaultValue="只读"
            options={[
              { value: '只读', label: '只读' },
              { value: '允许修改工作区', label: '允许修改工作区' },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="回应与引用">
        <SettingsRow title="消息回应" description="当前适配器未声明回应能力。">
          <Segmented
            aria-label="消息回应"
            disabled
            options={['关闭', '简洁', '丰富']}
            value="关闭"
          />
        </SettingsRow>
        <SettingsRow title="群聊引用">
          <Segmented
            aria-label="群聊引用"
            options={['不引用', '首条', '每条']}
            value={quote}
            onChange={setQuote}
          />
        </SettingsRow>
        <SettingsRow title="私聊引用">
          <Checkbox defaultChecked>回复时引用首条消息</Checkbox>
        </SettingsRow>
      </SettingsGroup>
      <Alert
        type="info"
        showIcon
        title="远程设备未连接"
        description="当前连接仅由本机处理，不会发送远程控制请求。"
      />
      <div className="q4-actions">
        <span role="status" className="q4-note">
          {saved ? '已在预览中保存' : ''}
        </span>
        <Button type="primary" onClick={() => setSaved(true)}>
          保存配置
        </Button>
      </div>
    </div>
  );
}
export function mountPluginSurface(element: HTMLElement, _client?: unknown, previewView = view) {
  return mountDraft(
    element,
    <Draft>
      {(state) =>
        previewView === 'detail' ? <Detail state={state} /> : <Directory state={state} />
      }
    </Draft>,
  );
}

/** 仅供通用 gallery 发现，不注册产品路由。 */
export const previewEntryUrl = import.meta.url;
export const previewScenes = [
  { view: 'settings', title: '消息通道', placement: 'settings', icon: 'messages-square' },
  { view: 'detail', title: '消息通道连接配置', placement: 'settings', icon: 'messages-square' },
] as const;

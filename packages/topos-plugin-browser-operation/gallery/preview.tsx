/** 浏览器初稿：只显示本机文档夹具，不创建进程或加载外部网页。 */
import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Space, Switch, Tag, Typography } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Blank, Draft, mountDraft, view, type DraftState } from './draft.js';
function BrowserSettings({ state }: { state: DraftState }) {
  const [path, setPath] = useState(state === 'empty' ? '' : 'Chromium.app');
  const [saved, setSaved] = useState(false);
  return (
    <div className="q4-stack">
      <SettingsGroup title="本机浏览器">
        <SettingsRow title="浏览器程序" description="选择本机已安装的 Chromium。不会自动下载。">
          <Space>
            <Input aria-label="浏览器程序" value={path} readOnly />
            <Button onClick={() => setPath('Chromium.app')}>选择程序</Button>
          </Space>
        </SettingsRow>
        <SettingsRow title="浏览器配置" description="使用独立配置，仅用于本应用中的任务。">
          <span>专用配置</span>
        </SettingsRow>
        <SettingsRow title="连接状态" description="首次打开后，在浏览器窗口中手动登录。">
          <Tag>{state === 'empty' || state === 'disconnected' ? '未连接' : '已选择程序'}</Tag>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="操作授权">
        <SettingsRow
          title="每次任务单独授权"
          description="确认目标网站和允许的操作。切换网站后需要重新确认。"
        >
          <Switch aria-label="每次任务单独授权" checked disabled />
        </SettingsRow>
        <SettingsRow title="授权有效期" description="每次授权最长五分钟。您可随时停止或接管。">
          <span>5 分钟</span>
        </SettingsRow>
      </SettingsGroup>
      <Alert
        type="info"
        showIcon
        title="独立的浏览器环境"
        description="不会读取其他浏览器的登录状态、扩展或下载记录。"
      />
      <div className="q4-actions">
        <span role="status" className="q4-note">
          {saved ? '已保存本地预览配置' : ''}
        </span>
        <Button type="primary" disabled={!path} onClick={() => setSaved(true)}>
          保存
        </Button>
      </div>
    </div>
  );
}
function BrowserTask({ state }: { state: DraftState }) {
  const [address, setAddress] = useState('http://127.0.0.1:8080/project');
  const [approved, setApproved] = useState(false);
  const [takeover, setTakeover] = useState(false);
  const [allowWrite, setAllowWrite] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [opened, setOpened] = useState(state !== 'empty' && state !== 'disconnected');
  const statusTitle = approved ? '已批准本次任务' : '允许此任务操作网页？';
  const connected = opened && state !== 'disconnected' && !stopped;
  return (
    <div className="q4-compact q4-stack">
      <div className="q4-browser-bar">
        <Button size="small" aria-label="后退" disabled>
          后退
        </Button>
        <Button size="small" aria-label="前进" disabled>
          前进
        </Button>
        <Button size="small" disabled={!connected}>
          刷新
        </Button>
        <Input
          size="small"
          aria-label="页面地址"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      </div>
      {connected ? (
        <div className="q4-stage">
          <article className="q4-sheet">
            <Typography.Title level={3}>项目资料</Typography.Title>
            <p>交付范围、评审记录与项目进展。</p>
            <p className="q4-note">本地页面样例 · 不会访问此地址</p>
            <Button style={{ marginTop: 16 }} onClick={() => setTakeover(true)}>
              查看交付清单
            </Button>
          </article>
        </div>
      ) : (
        <Blank
          title={stopped ? '浏览器操作已停止' : '尚未打开页面'}
          action={
            <Button
              onClick={() => {
                setStopped(false);
                setOpened(true);
              }}
            >
              重新打开
            </Button>
          }
        />
      )}
      {connected ? (
        <div className="q4-card">
          <div className="q4-row">
            <div>
              <h3>{takeover ? '您正在接管' : statusTitle}</h3>
              <p className="q4-note">网站：127.0.0.1:8080 · 仅当前任务 · 5 分钟</p>
            </div>
            <Tag>{approved ? '已授权' : '待确认'}</Tag>
          </div>
          <div className="q4-row">
            <div className="q4-stack">
              <Checkbox checked disabled>
                读取页面与导航
              </Checkbox>
              <Checkbox
                checked={allowWrite}
                disabled={approved}
                onChange={(event) => setAllowWrite(event.target.checked)}
              >
                点击和填写普通字段
              </Checkbox>
              <p className="q4-note">密码、文件上传和表单提交需要另行确认。</p>
            </div>
          </div>
          <div className="q4-row">
            <Button
              onClick={() => {
                setStopped(true);
                setApproved(false);
              }}
            >
              停止
            </Button>
            <Space>
              <Button
                onClick={() => {
                  setTakeover(!takeover);
                  setApproved(false);
                }}
              >
                {takeover ? '结束接管' : '手动接管'}
              </Button>
              <Button
                type="primary"
                disabled={approved || takeover}
                onClick={() => setApproved(true)}
              >
                允许本次操作
              </Button>
            </Space>
          </div>
        </div>
      ) : null}
    </div>
  );
}
export function mountPluginSurface(element: HTMLElement, _client?: unknown, previewView = view) {
  return mountDraft(
    element,
    <Draft>
      {(state) =>
        previewView === 'task' ? <BrowserTask state={state} /> : <BrowserSettings state={state} />
      }
    </Draft>,
  );
}

/** 仅供通用 gallery 发现，不注册产品路由。 */
export const previewEntryUrl = import.meta.url;
export const previewScenes = [
  { view: 'settings', title: '浏览器设置', placement: 'settings', icon: 'globe' },
  { view: 'task', title: '浏览器操作', placement: 'tab', icon: 'globe' },
] as const;

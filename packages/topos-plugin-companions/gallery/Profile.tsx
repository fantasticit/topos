import { useState } from 'react';
import { Alert, Button, Form, Input, Select, Space, Switch, Tabs } from 'antd';
import { SettingsGroup, SettingsRow, DangerConfirmation } from '@topos/ui/v6.js';
import { MEMORIES, ROUTINES, type Screen, type ViewState } from './fixtures.js';
import { CompanionHeader } from './CompanionHeader.js';
import { StateView } from './StateView.js';
import styles from './preview.module.css';

const TABS = [
  { key: 'profile', label: '资料与能力' },
  { key: 'memory', label: '记忆' },
  { key: 'routines', label: '例行任务' },
  { key: 'connection', label: '连接' },
];
export function Profile({
  screen,
  state,
  reset,
  navigate,
}: {
  screen: Screen;
  state: ViewState;
  reset: () => void;
  navigate: (screen: Screen) => void;
}) {
  const [notice, setNotice] = useState('');
  const [archive, setArchive] = useState(false);
  return (
    <div className={styles.page ?? ''}>
      <CompanionHeader title="文档助理" subtitle="伙伴设置 · 仅本机" navigate={navigate} />
      <div className={styles.settingsScroll ?? ''}>
        <div className={styles.settings ?? ''}>
          <div className={styles.pageHeading ?? ''}>
            <Button type="text" onClick={() => navigate('main')}>
              返回主对话
            </Button>
          </div>
          <Tabs activeKey={screen} items={TABS} onChange={(key) => navigate(key as Screen)} />
          {notice ? (
            <Alert type="info" showIcon title={notice} closable onClose={() => setNotice('')} />
          ) : null}
          {state === 'ready' || state === 'disconnected' ? (
            <>
              {state === 'disconnected' && screen !== 'connection' ? (
                <Alert showIcon type="warning" title="相关能力未连接，已有记录可以查看。" />
              ) : null}
              {screen === 'profile' ? (
                <>
                  <SettingsGroup
                    title="基本资料"
                    description="角色定义为创建时的独立副本，后续修改只影响这位伙伴。"
                  >
                    <SettingsRow title="名称">
                      <Input aria-label="伙伴名称" defaultValue="文档助理" />
                    </SettingsRow>
                    <SettingsRow title="模型" description="使用工作区配置的模型来源。">
                      <Select
                        aria-label="伙伴模型"
                        defaultValue="default"
                        options={[{ value: 'default', label: '工作区默认模型' }]}
                      />
                    </SettingsRow>
                    <SettingsRow title="角色来源" description="本机角色定义 · 创建时复制">
                      <span>文档协作</span>
                    </SettingsRow>
                  </SettingsGroup>
                  <SettingsGroup title="角色说明" framed={false}>
                    <Input.TextArea
                      aria-label="角色说明"
                      autoSize={{ minRows: 5, maxRows: 9 }}
                      defaultValue="帮助核对文档与交付记录。先给结论，再列出依据和下一步；保留尚未确认的事项。"
                    />
                  </SettingsGroup>
                  <SettingsGroup title="能力授权" description="只允许访问你选择的工作区与能力。">
                    <SettingsRow title="工作区文件" description="仅访问当前工作区。">
                      <Switch aria-label="工作区文件" defaultChecked />
                    </SettingsRow>
                    <SettingsRow
                      title="保存记忆"
                      description={
                        state === 'disconnected' ? '记忆能力未启用。' : '可在记忆页查看和删除。'
                      }
                    >
                      <Switch
                        aria-label="保存记忆"
                        defaultChecked={state !== 'disconnected'}
                        disabled={state === 'disconnected'}
                      />
                    </SettingsRow>
                    <SettingsRow title="例行任务" description="仅在本机运行期间执行。">
                      <Switch aria-label="例行任务" defaultChecked />
                    </SettingsRow>
                  </SettingsGroup>
                  <SettingsGroup title="运行与归档">
                    <SettingsRow title="暂停伙伴" description="暂停后保留记录，不再接收新任务。">
                      <Switch aria-label="暂停伙伴" />
                    </SettingsRow>
                    <SettingsRow title="归档" description="从侧栏移除，保留已有对话与记忆。">
                      <Button danger onClick={() => setArchive(true)}>
                        归档伙伴
                      </Button>
                    </SettingsRow>
                  </SettingsGroup>
                  <Button type="primary" onClick={() => setNotice('资料已保存在当前预览中。')}>
                    保存更改
                  </Button>
                </>
              ) : null}
              {screen === 'memory' ? <Memory state={state} onNotice={setNotice} /> : null}
              {screen === 'routines' ? <Routines onNotice={setNotice} /> : null}
              {screen === 'connection' ? <Connection /> : null}
            </>
          ) : (
            <StateView
              state={state}
              reset={reset}
              emptyTitle={screen === 'memory' ? '这位伙伴还没有记忆' : '还没有记录'}
            />
          )}
        </div>
      </div>
      <DangerConfirmation
        open={archive}
        title="归档文档助理"
        confirmLabel="归档"
        onClose={() => setArchive(false)}
        onConfirm={async () => setNotice('归档操作已在预览中确认，样例记录仍保留。')}
      >
        归档后不再接收新任务，已有对话与记忆仍可查看。
      </DangerConfirmation>
    </div>
  );
}
function Memory({ state, onNotice }: { state: ViewState; onNotice: (value: string) => void }) {
  const [items, setItems] = useState(MEMORIES);
  const [selected, setSelected] = useState('style');
  const [draft, setDraft] = useState(MEMORIES[0]?.body ?? '');
  const active = items.find((item) => item.id === selected);
  return (
    <>
      <div className={styles.pageHeading ?? ''}>
        <div>
          <h2>记忆</h2>
          <p>查看、编辑或移除伙伴保留的协作信息。</p>
        </div>
        <Button
          disabled={state === 'disconnected'}
          onClick={() => {
            setItems([
              ...items,
              { id: 'new', title: '新记忆', body: '', category: '手动添加', date: '刚刚' },
            ]);
            setSelected('new');
            setDraft('');
          }}
        >
          添加记忆
        </Button>
      </div>
      <div className={styles.split ?? ''}>
        <div className={styles.recordList ?? ''}>
          {items.map((item) => (
            <Button
              key={item.id}
              type="text"
              data-selected={selected === item.id}
              className={styles.record ?? ''}
              onClick={() => {
                setSelected(item.id);
                setDraft(item.body);
              }}
            >
              <strong>{item.title}</strong>
              <small>
                {item.category} · {item.date}
              </small>
            </Button>
          ))}
        </div>
        {active === undefined ? (
          <p>请选择一条记忆</p>
        ) : (
          <Form layout="vertical" className={styles.detail ?? ''}>
            <h3>{active.title}</h3>
            <p className={styles.muted ?? ''}>
              {active.category} · {active.date}
            </p>
            <Form.Item label="内容">
              <Input.TextArea
                aria-label="记忆内容"
                autoSize={{ minRows: 7, maxRows: 12 }}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                disabled={state === 'disconnected'}
              />
            </Form.Item>
            <Space>
              <Button
                type="primary"
                disabled={state === 'disconnected' || !draft.trim()}
                onClick={() => {
                  setItems(
                    items.map((item) => (item.id === selected ? { ...item, body: draft } : item)),
                  );
                  onNotice('记忆已保存在当前预览中。');
                }}
              >
                保存
              </Button>
              <Button
                danger
                disabled={state === 'disconnected'}
                onClick={() => {
                  setItems(items.filter((item) => item.id !== selected));
                  setSelected('');
                }}
              >
                删除记忆
              </Button>
            </Space>
          </Form>
        )}
      </div>
    </>
  );
}
function Routines({ onNotice }: { onNotice: (value: string) => void }) {
  const [selected, setSelected] = useState('review');
  const [items, setItems] = useState(ROUTINES);
  const active = items.find((item) => item.id === selected);
  return (
    <>
      <div className={styles.pageHeading ?? ''}>
        <div>
          <h2>例行任务</h2>
          <p>任务仅在本机运行期间执行，错过后不会自动补跑。</p>
        </div>
        <Button
          onClick={() => {
            setItems([
              ...items,
              {
                id: 'new',
                name: '新例行任务',
                timing: '每天 09:00',
                next: '尚未运行',
                delivery: '主对话',
                enabled: false,
              },
            ]);
            setSelected('new');
          }}
        >
          新建任务
        </Button>
      </div>
      <div className={styles.split ?? ''}>
        <div className={styles.recordList ?? ''}>
          {items.map((item) => (
            <Button
              type="text"
              className={styles.record ?? ''}
              data-selected={selected === item.id}
              key={item.id}
              onClick={() => setSelected(item.id)}
            >
              <strong>{item.name}</strong>
              <small>
                {item.timing} · {item.enabled ? '已启用' : '已暂停'}
              </small>
            </Button>
          ))}
        </div>
        {active === undefined ? null : (
          <div className={styles.detail ?? ''} key={active.id}>
            <h3>{active.name}</h3>
            <Form layout="vertical">
              <Form.Item label="任务内容">
                <Input.TextArea
                  aria-label="例行任务内容"
                  defaultValue="回顾最近的交付记录，列出需要确认的事项。"
                  autoSize={{ minRows: 3, maxRows: 6 }}
                />
              </Form.Item>
              <Form.Item label="执行时间">
                <Input aria-label="执行时间" defaultValue={active.timing} />
              </Form.Item>
              <Form.Item label="结果位置">
                <Select
                  aria-label="结果位置"
                  defaultValue={active.delivery}
                  options={[
                    { value: '主对话', label: '主对话' },
                    { value: '例行任务记录', label: '例行任务记录' },
                  ]}
                />
              </Form.Item>
              <Space>
                <Switch
                  aria-label="启用例行任务"
                  checked={active.enabled}
                  onChange={(enabled) =>
                    setItems(
                      items.map((item) => (item.id === selected ? { ...item, enabled } : item)),
                    )
                  }
                />
                <span>{active.enabled ? '已启用' : '已暂停'}</span>
              </Space>
              <div className={styles.actionRow ?? ''}>
                <Button type="primary" onClick={() => onNotice('例行任务已保存在当前预览中。')}>
                  保存
                </Button>
              </div>
            </Form>
            <p className={styles.muted ?? ''}>{active.enabled ? active.next : '已暂停'}</p>
            <h3>最近运行</h3>
            <p className={styles.muted ?? ''}>尚无运行记录</p>
          </div>
        )}
      </div>
    </>
  );
}
function Connection() {
  return (
    <>
      <SettingsGroup title="本机运行" description="伙伴、对话和记忆保存在此设备。">
        <SettingsRow title="保存范围">
          <span>仅本机</span>
        </SettingsRow>
        <SettingsRow title="跨设备同步" description="当前版本未连接云端服务。">
          <span>未连接</span>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="远程连接" description="当前仅支持本机运行，无法创建或接受远程连接。">
        <SettingsRow title="连接状态">
          <span>未连接</span>
        </SettingsRow>
        <SettingsRow title="邀请与配对">
          <Button disabled>创建连接邀请</Button>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}

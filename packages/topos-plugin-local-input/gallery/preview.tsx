/** 截图、交接及输入设备初稿；所有标注与映射仅保留在本地组件内。 */
import { useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Blank, Draft, mountDraft, view, type DraftState } from './draft.js';
const captureUrl = new URL('./sample-document.svg', import.meta.url).href;
function Capture({ state }: { state: DraftState }) {
  const [annotation, setAnnotation] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [sent, setSent] = useState(false);
  const [target, setTarget] = useState(false);
  const [text, setText] = useState('请确认交付范围与验收时间。');
  const [hasCapture, setHasCapture] = useState(state !== 'empty');
  return (
    <div className="q4-compact">
      <Tabs
        defaultActiveKey="capture"
        items={[
          {
            key: 'capture',
            label: '截图',
            children: (
              <div className="q4-stack">
                <div className="q4-toolbar">
                  <Button onClick={() => setHasCapture(true)} disabled={state === 'disconnected'}>
                    重新选区
                  </Button>
                  <Button onClick={() => setAnnotation(!annotation)} disabled={!hasCapture}>
                    矩形标注
                  </Button>
                  <Button onClick={() => setAnnotation(false)} disabled={!annotation}>
                    撤销
                  </Button>
                  <Button onClick={() => setPinned(true)} disabled={!hasCapture}>
                    钉在屏幕
                  </Button>
                </div>
                {hasCapture ? (
                  <div className="q4-capture">
                    <img src={captureUrl} className="q4-media" alt="项目交付清单，本地截图样例" />
                    {annotation ? <div className="q4-annotation" aria-label="矩形标注" /> : null}
                  </div>
                ) : (
                  <Blank
                    title="尚未截取屏幕"
                    action={<Button onClick={() => setHasCapture(true)}>选择屏幕区域</Button>}
                  />
                )}
                {hasCapture ? (
                  <p className="q4-note">项目交付清单 · 720 × 480 · 图片仅保留在本机</p>
                ) : null}
                <div className="q4-actions">
                  <Button
                    onClick={() => {
                      setHasCapture(false);
                      setSent(false);
                    }}
                  >
                    丢弃
                  </Button>
                  <Button
                    type="primary"
                    disabled={!hasCapture || state === 'disconnected'}
                    onClick={() => setSent(true)}
                  >
                    添加到当前草稿
                  </Button>
                </div>
                <p role="status" className="q4-note">
                  {sent
                    ? '已添加到预览草稿，尚未发送。'
                    : '确认后作为附件加入当前任务；不会自动发送。'}
                </p>
              </div>
            ),
          },
          {
            key: 'handoff',
            label: '人工输入交接',
            children: (
              <div className="q4-stack">
                <Alert
                  showIcon
                  type="info"
                  title="先选择并确认目标"
                  description="只向您确认的普通文本框插入，不读取或填写密码。"
                />
                <SettingsGroup title="目标应用">
                  <SettingsRow
                    title="文本框"
                    description={target ? '文稿应用 · 项目评审 · 正文' : '尚未选择目标'}
                  >
                    <Button disabled={state === 'disconnected'} onClick={() => setTarget(true)}>
                      选择目标
                    </Button>
                  </SettingsRow>
                </SettingsGroup>
                <Input.TextArea
                  aria-label="待插入文字"
                  value={text}
                  rows={5}
                  onChange={(event) => setText(event.target.value)}
                />
                <div className="q4-actions">
                  <Button onClick={() => setTarget(false)}>取消</Button>
                  <Button
                    type="primary"
                    disabled={!target || !text || state === 'disconnected'}
                    onClick={() => {
                      setSent(true);
                      setTarget(false);
                    }}
                  >
                    确认插入
                  </Button>
                </div>
                <p role="status" className="q4-note">
                  {sent
                    ? '预览已确认；未向外部应用写入。'
                    : '目标变化、锁屏或授权过期后，需要重新确认。'}
                </p>
              </div>
            ),
          },
        ]}
      />
      <Modal
        open={pinned}
        title="钉图预览"
        footer={<Button onClick={() => setPinned(false)}>取消钉图</Button>}
        onCancel={() => setPinned(false)}
      >
        <img src={captureUrl} alt="本地钉图样例" className="q4-media" />
        <p className="q4-note">仅演示钉图尺寸，不创建原生悬浮窗口。</p>
      </Modal>
    </div>
  );
}
const shortcuts = [
  ['应用内语音输入', '在当前任务中转写录音', '⌥ Space'],
  ['全局听写', '将文字插入确认的目标应用', '⌃ ⌥ Space'],
  ['截图', '选择区域、标注并添加到任务', '⌃ ⇧ A'],
  ['停止浏览器操作', '立即撤销当前操作授权', '⌘ Escape'],
];
function Devices({ state }: { state: DraftState }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [value, setValue] = useState('');
  const [keys, setKeys] = useState(shortcuts.map((item) => item[2] ?? ''));
  const [accessory, setAccessory] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <div className="q4-stack">
      <SettingsGroup title="输入设备">
        <SettingsRow title="配件" description="键盘、控制器等外部输入设备。">
          <Button onClick={() => setAccessory(true)}>管理配件</Button>
        </SettingsRow>
      </SettingsGroup>
      <section>
        <h2>快捷键</h2>
        <div className="q4-card">
          {shortcuts.map((item, index) => (
            <div className="q4-row" key={item[0]}>
              <div>
                <h3>{item[0]}</h3>
                <p className="q4-note">{item[1]}</p>
              </div>
              <Space>
                <Typography.Text keyboard>
                  {state === 'empty' ? '未设置' : keys[index] || '未设置'}
                </Typography.Text>
                <Button
                  size="small"
                  aria-label={`修改${item[0]}快捷键`}
                  onClick={() => {
                    setEditing(index);
                    setValue(keys[index] ?? '');
                  }}
                >
                  修改
                </Button>
                <Button
                  size="small"
                  aria-label={`清除${item[0]}快捷键`}
                  onClick={() => setKeys(keys.map((key, i) => (i === index ? '' : key)))}
                >
                  清除
                </Button>
              </Space>
            </div>
          ))}
        </div>
      </section>
      <p className="q4-note">快捷键不占用系统保留组合；能力未连接时不注册后台动作。</p>
      <Modal
        title="修改快捷键"
        open={editing !== null}
        okText="保存"
        cancelText="取消"
        onCancel={() => setEditing(null)}
        onOk={() => {
          setKeys(keys.map((key, i) => (i === editing ? value : key)));
          setEditing(null);
        }}
      >
        <p className="q4-note">在下方按下组合键；Escape 取消。</p>
        <Input
          autoFocus
          aria-label="快捷键组合"
          value={value}
          placeholder="按下组合键"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              return;
            }
            event.preventDefault();
            setValue(
              [
                event.metaKey ? '⌘' : '',
                event.ctrlKey ? '⌃' : '',
                event.altKey ? '⌥' : '',
                event.shiftKey ? '⇧' : '',
                event.code === 'Space' ? 'Space' : event.key.toUpperCase(),
              ]
                .filter(Boolean)
                .join(' '),
            );
          }}
        />
      </Modal>
      <Drawer title="配件" open={accessory} size={400} onClose={() => setAccessory(false)}>
        {state === 'empty' || state === 'disconnected' ? (
          <Blank title="没有已连接的输入设备" />
        ) : (
          <div className="q4-stack">
            <div>
              <Typography.Text strong>快捷控制器</Typography.Text>
              <Tag>本地样例</Tag>
            </div>
            <p className="q4-note">只在预览中修改映射，不连接物理设备。</p>
            <Radio.Group defaultValue="hold">
              <Radio value="hold">按住</Radio>
              <Radio value="press">按一下</Radio>
            </Radio.Group>
            <Select
              aria-label="配件动作"
              defaultValue="语音输入"
              options={['语音输入', '截图', '停止操作'].map((label) => ({ label, value: label }))}
            />
            <Button type="primary" onClick={() => setSaved(true)}>
              保存映射
            </Button>
            <p role="status">{saved ? '已保存预览映射' : ''}</p>
          </div>
        )}
      </Drawer>
    </div>
  );
}
export function mountPluginSurface(element: HTMLElement, _client?: unknown, previewView = view) {
  return mountDraft(
    element,
    <Draft>
      {(state) =>
        previewView === 'devices' ? <Devices state={state} /> : <Capture state={state} />
      }
    </Draft>,
  );
}

/** 仅供通用 gallery 发现，不注册产品路由。 */
export const previewEntryUrl = import.meta.url;
export const previewScenes = [
  { view: 'capture', title: '截图与交接', placement: 'tab', icon: 'camera' },
  { view: 'devices', title: '快捷键与设备', placement: 'settings', icon: 'keyboard' },
] as const;

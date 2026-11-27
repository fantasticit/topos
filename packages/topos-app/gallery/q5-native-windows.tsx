import { useContext, useEffect, useState } from 'react';
import {
  ExternalLink as ArrowSquareOut,
  RefreshCw as ArrowsClockwise,
  Columns2 as Columns,
  CircleStop as StopCircle,
} from '@topos/ui/icons.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import {
  Alert,
  Button,
  Descriptions,
  Divider,
  Input,
  List,
  Space,
  Splitter,
  Table,
  Tag,
  Typography,
  Tooltip,
} from 'antd';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import {
  NativeWorkbarTools,
  Conversation,
  PreviewStatus,
  type NativePreviewProps,
} from './q5-native-shell.js';
import styles from './q5-native-preview.module.css';

export function MenuSummary(props: NativePreviewProps) {
  const [selection, setSelection] = useState('');
  return (
    <div className={styles.menuSurface ?? ''} role="dialog" aria-label="菜单栏摘要">
      <header>
        <strong>梅莉</strong>
        <Tag>本机</Tag>
      </header>
      {props.state === 'ready' ? (
        <>
          <div className={styles.usage ?? ''}>
            <span>今日用量</span>
            <strong>
              29,184 <small>token</small>
            </strong>
            <span>本机记录 · 刚刚更新</span>
          </div>
          <Divider />
          <List
            size="small"
            dataSource={[
              { title: '梳理接口变更', state: '运行中' },
              { title: '检查构建日志', state: '待确认' },
            ]}
            renderItem={(item) => (
              <List.Item>
                <Space direction="vertical" size={0}>
                  <strong>{item.title}</strong>
                  <Typography.Text type="secondary">{item.state}</Typography.Text>
                </Space>
                <Button type="text" size="small" onClick={() => setSelection(item.title)}>
                  打开
                </Button>
              </List.Item>
            )}
          />
        </>
      ) : (
        <PreviewStatus {...props} />
      )}
      <Divider />
      {selection ? <Alert type="info" title={`已选择“${selection}”，可在主窗口继续。`} /> : null}
      <div className={styles.summaryRow ?? ''}>
        <span>外部服务</span>
        <span>未连接</span>
      </div>
      <Divider />
      <Space direction="vertical" className={styles.fullWidth ?? ''}>
        <Button block type="primary" onClick={() => props.onState('ready')}>
          新建任务
        </Button>
        <Button block onClick={() => props.onState('ready')}>
          打开应用
        </Button>
      </Space>
    </div>
  );
}
export function TaskWindow(props: NativePreviewProps) {
  const [decision, setDecision] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <section className={styles.taskWindow ?? ''} aria-label="任务状态浮窗">
      <header>
        <strong>任务状态</strong>
        <Button type="text" size="small" onClick={() => setCollapsed((value) => !value)}>
          {collapsed ? '展开' : '收起'}
        </Button>
      </header>
      {!collapsed && props.state !== 'ready' ? <PreviewStatus {...props} /> : null}
      {!collapsed && props.state === 'ready' ? (
        <>
          <List
            size="small"
            dataSource={[
              { title: '梳理接口变更', phase: '运行中' },
              { title: '检查构建日志', phase: '需要确认' },
            ]}
            renderItem={(item) => (
              <List.Item>
                <div>
                  <strong>{item.title}</strong>
                  <div className={styles.secondary ?? ''}>{item.phase}</div>
                </div>
                <Button size="small" type="text" onClick={() => setOpened(true)}>
                  查看
                </Button>
              </List.Item>
            )}
          />
          {opened ? (
            <Alert type="info" title="原任务已在主窗口中显示，请在主窗口继续处理。" />
          ) : null}
          <Divider />
          <Typography.Text strong>允许读取变更记录？</Typography.Text>
          <p className={styles.secondary ?? ''}>仅本次读取，不修改文件。</p>
          <Descriptions
            size="small"
            column={1}
            items={[
              { key: 'task', label: '任务', children: '检查构建日志' },
              { key: 'scope', label: '工作区', children: '本机工作区' },
            ]}
          />
          <pre className={styles.command ?? ''}>cat CHANGELOG.md</pre>
          {decision ? (
            <Alert title={decision} type="info" />
          ) : (
            <Space className={styles.actions ?? ''}>
              <Button onClick={() => setDecision('已拒绝本次读取')}>拒绝</Button>
              <Button type="primary" onClick={() => setDecision('已允许本次读取')}>
                允许一次
              </Button>
            </Space>
          )}
          <p className={styles.secondary ?? ''}>其他请求请返回原任务处理。</p>
        </>
      ) : null}
    </section>
  );
}
const processes = [
  {
    key: 'command',
    name: '构建命令',
    task: '梳理接口变更',
    cpu: '6.8%',
    residentSize: '148 MB',
    pid: 8142,
    terminable: true,
  },
  {
    key: 'host',
    name: '应用后台',
    task: '应用自身',
    cpu: '0.9%',
    residentSize: '92 MB',
    pid: 8100,
    terminable: false,
  },
  {
    key: 'window',
    name: '主窗口',
    task: '应用自身',
    cpu: '0.4%',
    residentSize: '176 MB',
    pid: 8101,
    terminable: false,
  },
];
export function ResourceMonitor(props: NativePreviewProps) {
  const [selected, setSelected] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [terminated, setTerminated] = useState(false);
  const [query, setQuery] = useState('');
  const item = processes.find((entry) => entry.key === selected);
  return (
    <aside className={styles.monitor ?? ''} aria-label="资源监视器">
      <header>
        <strong>资源监视器</strong>
        <Button
          size="small"
          onClick={() => {
            setTerminated(false);
            props.onState('ready');
          }}
        >
          刷新
        </Button>
      </header>
      <Input.Search
        aria-label="搜索进程或任务"
        placeholder="搜索进程或任务"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {props.state === 'ready' || props.state === 'error' ? (
        <>
          {props.state === 'error' ? (
            <Alert type="warning" title="采样未完成，以下为上次记录。结束操作暂不可用。" />
          ) : null}
          <p className={styles.secondary ?? ''}>
            {props.state === 'error' ? '本机 · 上次记录' : '本机 · 刚刚更新'}
          </p>
          <Table
            size="small"
            pagination={false}
            scroll={{ x: 430 }}
            dataSource={processes.filter(
              (entry) =>
                (!terminated || entry.key !== 'command') &&
                `${entry.name}${entry.task}`.includes(query),
            )}
            rowKey="key"
            rowClassName={(entry) => (entry.key === selected ? (styles.selectedRow ?? '') : '')}
            onRow={(entry) => ({
              tabIndex: 0,
              'aria-selected': entry.key === selected,
              onClick: () => setSelected(entry.key),
              onKeyDown: (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setSelected(entry.key);
                }
              },
            })}
            columns={[
              {
                title: '进程 / 任务',
                dataIndex: 'name',
                width: 156,
                render: (_, entry) => (
                  <div>
                    <strong>{entry.name}</strong>
                    <div className={styles.secondary ?? ''}>{entry.task}</div>
                  </div>
                ),
              },
              {
                title: 'CPU',
                dataIndex: 'cpu',
                width: 70,
                sorter: (a, b) => parseFloat(a.cpu) - parseFloat(b.cpu),
              },
              {
                title: '内存',
                dataIndex: 'residentSize',
                width: 80,
                sorter: (a, b) => parseFloat(a.residentSize) - parseFloat(b.residentSize),
              },
              { title: 'PID', dataIndex: 'pid', width: 72 },
            ]}
          />
          {terminated ? <Alert type="info" title="所选进程已从本次预览中移除。" /> : null}
          <footer>
            <span className={styles.secondary ?? ''}>
              {item?.terminable
                ? '结束范围仅包含所选受控命令及其子进程。'
                : '选择受控命令以查看结束操作；应用自身仅供查看。'}
            </span>
            {item?.terminable && !terminated && props.state === 'ready' ? (
              <Button
                type="text"
                danger
                icon={<StopCircle size={16} />}
                onClick={() => setConfirm(true)}
              >
                结束所选进程
              </Button>
            ) : null}
          </footer>
        </>
      ) : (
        <PreviewStatus {...props} />
      )}
      <AppModal
        getContainer={false}
        open={confirm}
        title="结束所选进程？"
        onCancel={() => setConfirm(false)}
        footer={
          <Space>
            <Button autoFocus onClick={() => setConfirm(false)}>
              取消
            </Button>
            <Button
              danger
              type="primary"
              onClick={() => {
                setTerminated(true);
                setConfirm(false);
              }}
            >
              强制结束
            </Button>
          </Space>
        }
      >
        <p>将强制结束“构建命令”及其子进程。尚未写入的结果可能丢失。</p>
        <p className={styles.secondary ?? ''}>其他任务及应用自身保持运行。</p>
      </AppModal>
    </aside>
  );
}
export function SplitWorkspace(props: NativePreviewProps) {
  const [layout, setLayout] = useState('split');
  const [separate, setSeparate] = useState(false);
  const [sizes, setSizes] = useState<Array<number | string>>(['50%', '50%']);
  const setTools = useContext(NativeWorkbarTools);
  useEffect(() => {
    setTools(
      <Space size={0}>
        <Tooltip title={layout === 'split' ? '切换为单工作面' : '左右分屏'}>
          <Button
            type="text"
            aria-label="切换分屏布局"
            icon={<Columns size={17} />}
            onClick={() => setLayout((value) => (value === 'split' ? 'single' : 'split'))}
          />
        </Tooltip>
        <Tooltip title="在独立窗口打开">
          <Button
            type="text"
            aria-label="在独立窗口打开"
            icon={<ArrowSquareOut size={17} />}
            onClick={() => setSeparate(true)}
          />
        </Tooltip>
        <Tooltip title="重置布局">
          <Button
            type="text"
            aria-label="重置布局"
            icon={<ArrowsClockwise size={17} />}
            onClick={() => {
              setLayout('single');
              setSizes(['50%', '50%']);
              setSeparate(false);
            }}
          />
        </Tooltip>
      </Space>,
    );
    return () => setTools(null);
  }, [layout, setTools]);
  return (
    <div className={styles.splitWorkspace ?? ''}>
      {props.state !== 'ready' ? (
        <PreviewStatus {...props} />
      ) : (
        <Splitter className={styles.splitter ?? ''} orientation="horizontal" onResize={setSizes}>
          <Splitter.Panel min={180} size={layout === 'single' ? '100%' : (sizes[0] ?? '50%')}>
            <Conversation />
          </Splitter.Panel>
          <Splitter.Panel
            size={layout === 'single' ? 0 : (sizes[1] ?? '50%')}
            defaultSize="50%"
            min={layout === 'single' ? 0 : 180}
            resizable={layout === 'split'}
          >
            <div className={styles.document ?? ''}>
              <header>变更摘要</header>
              <MarkdownBody
                live={false}
                text={
                  '本次调整涉及请求校验、取消处理及连接恢复，以下为需要逐项确认的内容。\n\n## 参数兼容\n保留已有调用方式，新增参数使用明确默认值。\n\n- 核对必填项、空值与边界输入。\n- 检查返回字段及错误类型。\n- 旧客户端仍可读取完整结果。\n\n## 取消与恢复\n取消后停止新增写入，并保留尚未提交的输入。\n\n- 等待在途操作结束后再返回。\n- 保存失败时保留当前内容。\n- 再次操作前重新检查状态。\n\n## 连接重试\n连接恢复后读取最新结果，不沿用过期的操作凭据。\n\n- 丢弃旧连接的迟到回执。\n- 为新的请求重新分配归属。\n- 仍未连接时提供明确的重试入口。\n\n## 验证安排\n先验证空闲路径，再检查运行中、失败与取消场景；最后补充多窗口与键盘操作记录。'
                }
              />
            </div>
          </Splitter.Panel>
        </Splitter>
      )}
      <AppModal
        getContainer={false}
        open={separate}
        title="变更摘要 · 独立窗口预览"
        onCancel={() => setSeparate(false)}
        footer={
          <Button autoFocus onClick={() => setSeparate(false)}>
            移回原窗口
          </Button>
        }
      >
        <Typography.Paragraph>
          这份内容在独立窗口中显示，原工作面保留返回位置。
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary">关闭时可将内容移回原窗口。</Typography.Paragraph>
      </AppModal>
    </div>
  );
}

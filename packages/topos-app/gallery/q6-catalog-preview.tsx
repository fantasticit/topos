import {
  Files,
  Braces as BracketsCurly,
  ArrowLeftRight as ArrowsLeftRight,
  Folder as FolderSimple,
  ListChecks,
  Type as TextAa,
  FileText,
  Share as Export,
} from '@topos/ui/icons.js';
import { PreviewModal as Modal } from './q6-preview-modal.js';
import { useState } from 'react';
import {
  Button,
  Dropdown,
  Select,
  Space,
  Switch,
  Tabs,
  Typography,
  Checkbox,
  Descriptions,
} from 'antd';
import { CollectionShell } from '@topos/ui/v6.js';
import {
  PreviewBody,
  button,
  group,
  row,
  note,
  table,
  type PreviewProps,
} from './q6-preview-kit.js';
const PACKAGES = [
  {
    key: 'a',
    icon: Files,
    name: '格式工具箱',
    description: '本机文件处理',
    version: '1.2.0',
    state: '已安装',
  },
  {
    key: 'b',
    icon: BracketsCurly,
    name: '结构阅读器',
    description: '结构化结果阅读',
    version: '2.1.0',
    state: '有可用更新',
  },
  {
    key: 'c',
    icon: ArrowsLeftRight,
    name: '内容转换器',
    description: '本机格式转换',
    version: '1.0.0',
    state: '已停用',
  },
  {
    key: 'd',
    icon: FolderSimple,
    name: '目录快照',
    description: '保留所选目录的文件清单',
    version: '1.3.0',
    state: '已安装',
  },
  {
    key: 'e',
    icon: ListChecks,
    name: '清单校验',
    description: '检查清单格式与缺失字段',
    version: '1.1.0',
    state: '已安装',
  },
  {
    key: 'f',
    icon: TextAa,
    name: '文本清理',
    description: '整理编码、空白和重复行',
    version: '2.0.0',
    state: '已安装',
  },
  {
    key: 'g',
    icon: FileText,
    name: '文件摘要',
    description: '生成所选文件的本机摘要',
    version: '1.4.0',
    state: '已停用',
  },
  {
    key: 'h',
    icon: Export,
    name: '结果导出',
    description: '将处理结果保存为独立文件',
    version: '1.2.0',
    state: '已安装',
  },
];
export function CatalogPreview({
  state,
  review = false,
  retirement = false,
}: PreviewProps & { review?: boolean; retirement?: boolean }) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('installed');
  const [open, setOpen] = useState(review);
  const [details, setDetails] = useState(retirement);
  const [confirmed, setConfirmed] = useState(false);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(PACKAGES.map((item) => [item.key, item.state !== '已停用'])),
  );
  const entries = PACKAGES.filter((item) => item.name.includes(query));
  const collectionStatus = entries.length ? 'ready' : 'no-results';
  return (
    <>
      <CollectionShell
        title="插件"
        headingPresentation="toolbar"
        searchPresentation="expandable"
        query={query}
        onQuery={setQuery}
        tabs={{
          label: '插件来源',
          value: tab,
          onChange: setTab,
          items: [
            { id: 'installed', label: '已安装' },
            { id: 'local', label: '本机目录' },
          ],
        }}
        tabActions={
          <Select
            aria-label="管理范围"
            defaultValue="user"
            options={[
              { value: 'user', label: '当前电脑 / 当前用户' },
              { value: 'workspace', label: '当前工作区' },
              { value: 'remote', label: '远程设备 · 未连接', disabled: true },
            ]}
          />
        }
        actions={
          <Space>
            {button('发布草稿')}
            <Dropdown
              menu={{
                items: [
                  { key: 'local', label: '添加本机包' },
                  { key: 'directory', label: '读取本机目录' },
                ],
                onClick: () => setOpen(true),
              }}
            >
              <Button>添加插件</Button>
            </Dropdown>
          </Space>
        }
        status={state === 'main' || state === 'disconnected' ? collectionStatus : state}
        layout="rows"
        empty={{
          title: '尚未添加插件',
          description: '选择本机包，检查来源和权限后安装。',
          action: button('添加本机包', () => setOpen(true), true),
        }}
        error={{ message: '本机目录读取失败，已保留原安装。', retry: () => setTab('installed') }}
        detail={
          details && state === 'main'
            ? {
                onBack: () => setDetails(false),
                content: (
                  <div className="q6-stack">
                    <h2 className="q6-title">结构阅读器 · 退役说明</h2>
                    {note('此版本已停止维护，现有资料会保留。', 'warning')}
                    {group(
                      '影响与替代',
                      row('影响范围', '仅当前用户安装的 2.1 系列；不影响其他插件。'),
                      row(
                        '替代方案',
                        '格式工具箱；需重新检查权限后安装。',
                        button('检查替代包', () => {
                          setDetails(false);
                          setOpen(true);
                        }),
                      ),
                      row('保留数据', '卸载不会删除用户资料，替代包不会继承旧授权。'),
                    )}
                    <Space>
                      {button('稍后提醒', () => setDetails(false))}
                      {button('导出资料')}
                      {button('卸载旧包')}
                    </Space>
                  </div>
                ),
              }
            : undefined
        }
      >
        <div className="q6-package-list">
          {state === 'disconnected' ? note('在线目录尚未连接，本机安装继续可用。') : null}
          {tab === 'local' ? note('来源：本机发行目录；仅展示已检查的本地制品。') : null}
          {['已启用', '未启用'].map((section) => {
            const rows = entries.filter((item) => !enabled[item.key] === (section === '未启用'));
            return rows.length ? (
              <section key={section} aria-label={section}>
                <h2 className="q6-group-heading">
                  {section}
                  <span>{rows.length}</span>
                </h2>
                {rows.map((item) => (
                  <CatalogPackageRow
                    key={item.key}
                    item={item}
                    enabled={enabled[item.key] === true}
                    onToggle={(value) =>
                      setEnabled((current) => ({ ...current, [item.key]: value }))
                    }
                    onDetails={() => setDetails(true)}
                    onChange={() => setOpen(true)}
                  />
                ))}
              </section>
            ) : null;
          })}
        </div>
      </CollectionShell>
      <Modal
        open={open}
        width={650}
        title="检查本机插件包"
        onCancel={() => setOpen(false)}
        footer={
          <Space>
            {button('取消', () => setOpen(false))}
            <Button
              type="primary"
              disabled={!confirmed}
              onClick={() => {
                setOpen(false);
                setConfirmed(false);
              }}
            >
              确认操作
            </Button>
          </Space>
        }
      >
        <div className="q6-stack">
          <PreviewBody state={state} empty="尚未选择本机包">
            <Descriptions
              size="small"
              column={2}
              items={[
                { key: 'name', label: '包名称', children: '结构阅读器' },
                { key: 'version', label: '版本变化', children: '2.1.0 → 2.2.0' },
                { key: 'scope', label: '安装范围', children: '当前电脑 / 当前用户' },
                { key: 'digest', label: '完整性', children: '摘要已核对（样例）' },
              ]}
            />
            <Tabs
              items={[
                {
                  key: 'permissions',
                  label: '权限变化',
                  children: table(
                    ['权限', '原版本', '新版本'],
                    [
                      ['读取所选目录', '已声明', '保持'],
                      ['写入输出文件', '未声明', '新增'],
                    ],
                  ),
                },
                {
                  key: 'dependencies',
                  label: '依赖影响',
                  children: table(
                    ['依赖', '影响'],
                    [
                      ['基础解析组件', '满足版本要求'],
                      ['用户资料', '保留，不参与覆盖'],
                    ],
                  ),
                },
              ]}
            />
            {note('安装变更将在安全维护窗口生效；当前运行不会中断。')}
            <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)}>
              已核对来源、权限变化与安装范围
            </Checkbox>
          </PreviewBody>
        </div>
      </Modal>
    </>
  );
}

function CatalogPackageRow({
  item,
  enabled,
  onToggle,
  onDetails,
  onChange,
}: {
  item: (typeof PACKAGES)[number];
  enabled: boolean;
  onToggle(value: boolean): void;
  onDetails(): void;
  onChange(): void;
}) {
  const Icon = item.icon;
  return (
    <div className="q6-package-row">
      <div className="q6-package-icon">
        <Icon size={23} />
      </div>
      <div className="q6-package-copy">
        <Typography.Text strong>{item.name}</Typography.Text>
        <p className="q6-muted">{item.description}</p>
        <span className="q6-muted">
          {item.version} · 本机来源{item.state === '有可用更新' ? ' · 有可用更新' : ''}
        </span>
      </div>
      <Space size={12}>
        <Switch
          checked={enabled}
          onChange={onToggle}
          aria-label={`启用${item.name}`}
          checkedChildren="开启"
          unCheckedChildren="关闭"
        />
        {button('详情', onDetails)}
        <Dropdown
          menu={{
            items: [
              { key: 'upgrade', label: '检查更新' },
              { key: 'restore', label: '恢复旧版本' },
              { key: 'remove', label: '卸载', danger: true },
            ],
            onClick: onChange,
          }}
        >
          <Button aria-label={`${item.name}更多操作`}>更多</Button>
        </Dropdown>
      </Space>
    </div>
  );
}

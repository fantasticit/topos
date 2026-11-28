import { useState } from 'react';
import { Input, Select } from 'antd';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { FileText, FilePlus, FilePen, FolderSearch, Search, Terminal, Wrench } from 'lucide-react';
import { ActionButton, SettingsRow, Switch } from '@topos/ui/v6.js';
import {
  usePreferenceResource,
  type PreferenceCall,
} from '../application/use-preference-resource.js';
import styles from './preferences-v6.module.css';

interface ToolCatalog {
  readonly userRevision: number;
  readonly workspaceRevision: number;
  readonly commandUnavailableReason?: string;
  readonly items: readonly {
    key: string;
    title: string;
    description: string;
    configurable: boolean;
    requestedEnabled: boolean;
    effectiveEnabled: boolean;
    source: string;
  }[];
}
export function BuiltinToolsCenter(props: {
  call: PreferenceCall;
  workspaceId?: string | undefined;
  visible: boolean;
  onExternalTools?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('user');
  const resource = usePreferenceResource<ToolCatalog>(
    props.call,
    'security.tools.list',
    { workspaceId: props.workspaceId ?? '' },
    props.visible,
  );
  const items =
    resource.value?.items
      .map((item) => ({ ...item, ...toolPresentation(item.key, item.title, item.description) }))
      .filter((item) =>
        `${item.title} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()),
      ) ?? [];
  let status: 'loading' | 'error' | 'empty' | 'no-results' | 'ready' = 'ready';
  if (resource.loading && resource.value === null) {
    status = 'loading';
  } else if (resource.error !== '') {
    status = 'error';
  } else if (resource.value?.items.length === 0) {
    status = 'empty';
  } else if (items.length === 0) {
    status = 'no-results';
  }
  const save = (key: string, enabled: boolean | null) =>
    resource.execute(() =>
      props.call('security.tools.save', {
        workspaceId: props.workspaceId,
        scope,
        key,
        enabled,
        expectedRevision:
          scope === 'user' ? resource.value?.userRevision : resource.value?.workspaceRevision,
      }),
    );
  return (
    <div className={styles.toolCollection}>
      <div className={styles.toolHeading}>
        <div>
          <p>设置个人默认值，或为当前工作区单独配置。修改从下一次运行开始生效。</p>
        </div>
        <div className={styles.toolFilters}>
          <Input
            type="search"
            aria-label="搜索工具"
            placeholder="搜索工具"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select
            aria-label="设置范围"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'user', label: '个人默认' },
              { value: 'workspace', label: '当前工作区', disabled: !props.workspaceId },
            ]}
          />
        </div>
      </div>
      {status === 'loading' ? <WaitSkeleton label="正在读取工具" rows={4} /> : null}
      {status === 'error' ? (
        <div role="alert">
          {resource.error}
          <ActionButton onClick={() => void resource.refresh()}>重试</ActionButton>
        </div>
      ) : null}
      {status === 'empty' ? (
        <p role="status">{props.workspaceId ? '当前没有可配置的内置工具' : '请先打开工作区'}</p>
      ) : null}
      {status === 'no-results' ? <p role="status">没有匹配的工具，请调整搜索条件。</p> : null}
      {resource.value?.commandUnavailableReason ? (
        <p className={styles.muted}>命令执行环境不可用，请在权限与执行设置中检查运行环境。</p>
      ) : null}
      <div className={styles.toolRows} hidden={items.length === 0}>
        {items.map((item) => (
          <SettingsRow
            key={item.key}
            title={
              <span className={styles.toolTitle}>
                <item.Icon size={16} strokeWidth={1.8} aria-hidden="true" />
                {item.title}
              </span>
            }
            description={
              <>
                <span>{item.description}</span>
                {item.requestedEnabled && !item.effectiveEnabled ? (
                  <span className={styles.muted}>依赖的工具未启用</span>
                ) : null}
              </>
            }
          >
            {item.source !== 'default' ? (
              <ActionButton
                emphasis="tool"
                disabled={resource.saving || !item.configurable}
                onClick={() => void save(item.key, null).catch(() => undefined)}
              >
                恢复默认
              </ActionButton>
            ) : null}
            <Switch
              aria-label={item.title}
              checked={item.requestedEnabled}
              disabled={resource.saving || !item.configurable}
              onChange={(enabled) => void save(item.key, enabled).catch(() => undefined)}
            />
          </SettingsRow>
        ))}
      </div>

      {props.onExternalTools ? (
        <div>
          <ActionButton onClick={props.onExternalTools}>管理外部工具连接</ActionButton>
        </div>
      ) : null}
      <p className={styles.toolCaption}>工作区设置优先于个人默认值，恢复默认后沿用上一级配置。</p>
    </div>
  );
}

function toolPresentation(key: string, title: string, description: string) {
  const definitions: Record<string, { title: string; description: string; Icon: typeof Wrench }> = {
    PowerShell: {
      title: '执行系统命令',
      description: '在允许的工作目录中运行系统命令，每次操作独立执行。',
      Icon: Terminal,
    },
    BackgroundOutput: {
      title: '查看后台命令输出',
      description: '读取正在后台执行的命令输出。',
      Icon: FileText,
    },
    BackgroundKill: {
      title: '停止后台命令',
      description: '停止当前任务启动的后台命令。',
      Icon: Terminal,
    },
    Read: { title: '读取文件', description: '读取工作区中的文件内容。', Icon: FileText },
    Write: { title: '写入文件', description: '创建文件或保存完整内容。', Icon: FilePlus },
    Edit: { title: '编辑文件', description: '修改已有文件中的指定内容。', Icon: FilePen },
    Glob: { title: '查找文件', description: '按文件名或路径查找工作区文件。', Icon: FolderSearch },
    Grep: { title: '搜索文件内容', description: '在工作区文件中查找文字。', Icon: Search },
    Bash: {
      title: '执行命令',
      description: '在允许的工作目录中运行命令，每次操作独立执行。',
      Icon: Terminal,
    },
  };
  return definitions[key] ?? { title, description, Icon: Wrench };
}

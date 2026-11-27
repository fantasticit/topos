import { EditorDialog, TextField, TextAreaField } from '@topos/ui/v6.js';
import { Alert, Select } from 'antd';
import { Input } from '@topos/ui/controls.js';
import { FolderOpen, Terminal } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import type { AgentRuntimeOption } from '@topos/ui/surface.js';
import { effortsFor, type AgentEffort } from '../agent-effort.js';
import type { AgentAccess, AgentProfile } from '../agent-profile.js';
import {
  AvatarField,
  CatalogSectionHead,
  PromptRows,
  promptRowsOf,
  promptTextsOf,
  type PromptRow,
} from './AvatarField.js';
import {
  runtimeChoicesOf,
  runtimeHintOf,
  runtimeKeyOf,
  TOPOS_RUNTIME,
} from './agent-runtime-choices.js';
import { idOf } from './agent-form.js';
import type { AvatarUpload, CollaborationService } from './model.js';
import { ExistingDefinitionReferences } from './DefinitionReferenceSettings.js';
import { StateSwitch } from './StateSwitch.js';
import styles from './collaboration-pane.module.css';
function permissionDescription(label: string): string {
  if (label === '读取工作区文件') {
    return '查看源代码与项目文档';
  }
  if (label === '修改工作区文件') {
    return '创建、编辑和删除文件';
  }
  return '遵循当前沙箱与审批策略';
}
function shown(overridable: boolean, value: string, disabled = ''): string {
  return overridable ? value : disabled;
}
function overridesOf(input: {
  readonly model: string;
  readonly effort: AgentEffort | '';
  readonly workdir: string;
  readonly extraDirs: string;
  readonly access: AgentAccess;
}): Partial<AgentProfile> {
  const dirs = dirList(input.extraDirs);
  return {
    ...(input.model.trim() === '' ? {} : { model: input.model.trim() }),
    ...(input.effort === '' ? {} : { effort: input.effort }),
    ...(input.workdir.trim() === '' ? {} : { workdir: input.workdir.trim() }),
    ...(dirs.length === 0 ? {} : { extraDirs: dirs }),
    ...(input.access === 'unrestricted' ? { access: input.access } : {}),
  };
}
function accessHintOf(overridable: boolean, access: AgentAccess): string {
  if (!overridable) {
    return '内置运行时的边界由沙箱模式与审批规则决定。';
  }
  return access === 'unrestricted'
    ? '这位成员将以你的本机账号运行任意命令（容器、包管理器、网络服务都在内），不再逐条拦截。只给你信任的用途。'
    : '默认档：文件读写按上面的目录范围，命令类调用仍受命令行自身的权限模型限制。';
}
function identityOf(input: {
  readonly avatar: string | undefined;
  readonly tags: readonly string[];
  readonly prompts: readonly PromptRow[];
}): Partial<AgentProfile> {
  const quickPrompts = promptTextsOf(input.prompts);
  return {
    ...(input.avatar === undefined ? {} : { avatar: input.avatar }),
    ...(input.tags.length === 0 ? {} : { tags: [...input.tags] }),
    ...(quickPrompts.length === 0 ? {} : { quickPrompts }),
  };
}
function dirList(text: string): readonly string[] {
  return text
    .split(/\r?\n/)
    .map((one) => one.trim())
    .filter((one) => one !== '');
}
function lookupOf(initial: AgentProfile | undefined): { lookup?: string } {
  return initial?.expert === undefined ? {} : { lookup: initial.expert };
}
export function AgentEditorView(props: {
  readonly initialProfile?: AgentProfile | undefined;
  readonly workspaceName: string;
  readonly profiles: readonly AgentProfile[];
  readonly runtimes?: readonly AgentRuntimeOption[] | undefined;
  readonly workspaceId: string;
  readonly service: CollaborationService;
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  readonly onSaved: () => void;
  readonly onDone: () => void;
}) {
  const initial = props.initialProfile;
  const runtimes = useMemo(() => props.runtimes ?? [], [props.runtimes]);
  const runtimeChoices = useMemo(
    () => runtimeChoicesOf(runtimes, props.profiles),
    [runtimes, props.profiles],
  );
  const [name, setName] = useState(initial?.displayName ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [avatar, setAvatar] = useState(initial?.avatar);
  const [pendingAvatar, setPendingAvatar] = useState<AvatarUpload>();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [tags, setTags] = useState<readonly string[]>(initial?.tags ?? []);
  const [prompts, setPrompts] = useState<readonly PromptRow[]>(() =>
    promptRowsOf(initial?.quickPrompts ?? []),
  );
  const [instructions, setInstructions] = useState(initial?.instructions ?? '');
  const [runtimeKey, setRuntimeKey] = useState(runtimeKeyOf(initial?.runtime));
  const [model, setModel] = useState<string | undefined>(initial?.model);
  const [workdir, setWorkdir] = useState(initial?.workdir ?? '');
  const [extraDirs, setExtraDirs] = useState((initial?.extraDirs ?? []).join('\n'));
  const [access, setAccess] = useState<AgentAccess>(initial?.access ?? 'workspace');
  const pick = async () => {
    const picked = await props.onPickFolder?.();
    if (picked !== undefined && picked !== '') {
      setWorkdir(picked);
    }
  };
  const [effort, setEffort] = useState<AgentEffort | ''>(initial?.effort ?? '');
  const choice = runtimeChoices.find((one) => one.key === runtimeKey);
  const runtime = choice?.runtime ?? initial?.runtime ?? TOPOS_RUNTIME;
  const modelValue = model ?? choice?.model ?? '';
  const efforts = effortsFor(runtime);
  const overridable = runtime.kind === 'local-cli';
  const currentEffort = effort !== '' && efforts.includes(effort) ? effort : '';
  const [read, setRead] = useState(
    initial === undefined || initial.tools.some((tool) => ['Read', 'Glob', 'Grep'].includes(tool)),
  );
  const [write, setWrite] = useState(initial?.writable ?? false);
  const [commands, setCommands] = useState(
    initial === undefined || initial.tools.some((tool) => ['Bash', 'PowerShell'].includes(tool)),
  );
  const [error, setError] = useState('');
  const save = async () => {
    if (avatarBusy) {
      return;
    }
    if ([name, description, instructions].some((value) => value.trim() === '')) {
      setError('请填写显示名称、主要职责和行为指令。');
      throw new Error('请填写必要信息');
    }
    const tools = [
      ...(read ? ['Read', 'Glob', 'Grep'] : []),
      ...(write ? ['Write', 'Edit'] : []),
      ...(commands ? ['Bash'] : []),
    ];
    const id = initial?.id ?? idOf(name);
    setError('');
    try {
      const profile = {
        id,
        displayName: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        expert: initial?.expert ?? id,
        tools,
        writable: write,
        ...identityOf({ avatar, tags, prompts }),
        ...(overridable
          ? overridesOf({ model: modelValue, effort: currentEffort, workdir, extraDirs, access })
          : {}),
        runtime,
      };
      if (pendingAvatar === undefined) {
        await props.service.saveAgent(props.workspaceId, profile);
      } else {
        await props.service.saveAgent(props.workspaceId, profile, pendingAvatar);
      }
      props.onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  return (
    <EditorDialog
      open
      title={initial === undefined ? '新建智能体' : '编辑智能体'}
      onClose={props.onDone}
      onSubmit={save}
      disabled={avatarBusy}
      submitLabel="保存智能体"
    >
      <section className={`${styles.view} ${styles.builderView}`} data-collaboration-view="custom">
        {error === '' ? null : <Alert type="error" showIcon title={error} />}
        <div className={`${styles.builderGrid} ${styles.editorGrid}`} data-builder-grid="agent">
          <div className={styles.formColumn}>
            <AvatarField
              name={name}
              {...lookupOf(initial)}
              avatar={avatar}
              onPendingChange={setPendingAvatar}
              onBusyChange={setAvatarBusy}
              onChange={setAvatar}
            >
              <TextField
                label="显示名称"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </AvatarField>
            <TextField
              label="主要职责"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
            <TextAreaField
              label="工作指令"
              rows={6}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
            <label>
              运行时
              <Select
                aria-label="运行时"
                value={runtimeKey}
                options={runtimeChoices.map((one) => ({ label: one.label, value: one.key }))}
                onChange={setRuntimeKey}
              />
              <small>{runtimeHintOf(runtime, runtimes.length)}</small>
            </label>
            <label>
              工作目录
              <Input
                aria-label="工作目录"
                disabled={!overridable}
                value={overridable ? workdir : ''}
                placeholder={
                  overridable
                    ? '留空即工作区根目录'
                    : '内置运行时在工作区根内执行，暂不支持另指目录'
                }
                onChange={(event) => setWorkdir(event.target.value)}
                addonAfter={
                  props.onPickFolder === undefined || !overridable ? undefined : (
                    <button
                      type="button"
                      className={styles.pickDirButton ?? ''}
                      aria-label="选择工作目录"
                      onClick={() => void pick()}
                    >
                      <FolderOpen size={14} />
                    </button>
                  )
                }
              />
              <small>
                {overridable
                  ? '该智能体 的命令行进程会在这里启动；工作区根仍然可达，用于读取素材与写出交付。'
                  : '内置运行时走 Topos 自己的沙箱，可读范围只有工作区根。'}
              </small>
            </label>
            <label>
              额外可访问目录
              <Input.TextArea
                aria-label="额外可访问目录"
                rows={3}
                disabled={!overridable}
                value={shown(overridable, extraDirs)}
                placeholder={shown(
                  overridable,
                  '每行一个绝对路径，留空即不额外开放',
                  '内置运行时不适用',
                )}
                onChange={(event) => setExtraDirs(event.target.value)}
              />
              <small>
                {overridable
                  ? '一行一个。素材、参考仓库、要处理的文件不在工作目录里时写在这儿——不写它就够不着。'
                  : '内置运行时的可读范围由工作区根决定。'}
              </small>
            </label>
            <label>
              本机执行档位
              <Select
                aria-label="本机执行档位"
                disabled={!overridable}
                value={overridable ? access : 'workspace'}
                options={[
                  { label: '按工作区权限执行（默认）', value: 'workspace' },
                  { label: '不限制：可运行任意本机命令', value: 'unrestricted' },
                ]}
                onChange={(value: AgentAccess) => setAccess(value)}
              />
              <small>{accessHintOf(overridable, access)}</small>
            </label>
            <div className={styles.overrideRow}>
              <label>
                模型
                <Input
                  aria-label="模型"
                  disabled={!overridable}
                  value={shown(overridable, modelValue)}
                  placeholder={shown(overridable, '默认（跟随运行时）', '跟随工作区模型配置')}
                  onChange={(event) => setModel(event.target.value)}
                />
              </label>
              <label>
                思考等级
                <Select
                  aria-label="思考等级"
                  disabled={!overridable}
                  value={currentEffort}
                  options={[
                    { label: overridable ? '跟随 CLI 配置' : '跟随工作区配置', value: '' },
                    ...efforts.map((one) => ({ label: one, value: one })),
                  ]}
                  onChange={(value: AgentEffort | '') => setEffort(value)}
                />
              </label>
            </div>
            <ExistingDefinitionReferences
              service={props.service}
              workspaceId={props.workspaceId}
              definitionId={initial?.id}
              runtimeKind={runtime.kind}
            />
            <CatalogSectionHead />
            <label>
              擅长领域
              <Select
                mode="tags"
                aria-label="擅长领域"
                value={[...tags]}
                onChange={setTags}
                open={false}
                suffixIcon={null}
              />
            </label>
            <div className={styles.promptField}>
              <span>试试这样问我</span>
              <PromptRows rows={prompts} onChange={setPrompts} />
            </div>
          </div>
          <aside className={styles.permissionPanel}>
            <h3>工具与权限</h3>
            <p>权限按工作区生效；没有获得的能力不会进入该智能体 的工具列表。</p>
            {[
              ['读取工作区文件', read, setRead],
              ['修改工作区文件', write, setWrite],
              ['运行本机命令', commands, setCommands],
            ].map(([label, checked, setter]) => (
              <div className={styles.switchRow} key={String(label)}>
                <div>
                  <strong>{String(label)}</strong>
                  <span>{permissionDescription(String(label))}</span>
                </div>
                <StateSwitch
                  label={String(label)}
                  checked={Boolean(checked)}
                  onChange={setter as (value: boolean) => void}
                />
              </div>
            ))}
            <label>
              可用范围
              <Input value={`仅 ${props.workspaceName} 工作区`} disabled />
            </label>
            <div className={styles.safetyNote}>
              <Terminal size={16} />
              <span>运行环境和角色定义相互独立，同一运行环境可以承载多个不同职责的智能体。</span>
            </div>
          </aside>
        </div>
      </section>
    </EditorDialog>
  );
}

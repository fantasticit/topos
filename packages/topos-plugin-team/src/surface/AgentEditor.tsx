/**
 * **创建与编辑一个 Agent 的表单。**
 *
 * 从 `AgentDialogs.tsx` 分出来，是行数逼出来的（`max-lines`）：那个文件同时装着远程连接
 * 与这张表单，而这张表单是两者里唯一会继续长的——运行时、覆盖项、权限各占一块。
 *
 * 运行时那张表与它的说明在 `agent-runtime-choices.ts`：它们是纯函数，
 * 「表里有没有那个新路径」这条性质因此断言得到，不必先渲染一个表单。
 */
import { Alert, Button, Input, Select } from 'antd';
import { FolderOpen, Terminal } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import type { AgentRuntimeOption } from '@topos/ui/surface.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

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

/**
 * 覆盖项那几格在**禁用时**显示什么。
 *
 * 内置运行时下它们不可编辑，摆着用户上一次填的值会让人以为它仍然生效——
 * 那正是这几格最容易骗人的地方。
 */
function shown(overridable: boolean, value: string, disabled = ''): string {
  return overridable ? value : disabled;
}

/**
 * 表单上那几格覆盖项 → 写进档案的那几个键。
 *
 * **留空即不写这个键**：下游据"有没有它"决定要不要给命令行传参，一个空串会被传成
 * `--model ""`，命令行当场报错。缺省档同理不写——不写与写 `workspace` 行为相同，
 * 而不写让"用户显式选过放开档"在数据上看得出来。
 *
 * 抽成纯函数不只是为了压行数：这几条"什么时候写、什么时候不写"是这张表最容易写错的
 * 地方，而留在组件里它们只能靠渲染一次表单去断言。
 */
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

/**
 * 执行档位那一行下面的说明。
 *
 * **最宽的一档必须写清它意味着什么**（`rules/user-facing-copy.md`：判据是读完知不知道
 * 接下来会发生什么）。只写一个档位名，用户按下它时并不知道自己交出去的是什么。
 */
function accessHintOf(overridable: boolean, access: AgentAccess): string {
  if (!overridable) {
    return '内置运行时的边界由沙箱模式与审批规则决定。';
  }
  return access === 'unrestricted'
    ? '这位成员将以你的本机账号运行任意命令（容器、包管理器、网络服务都在内），不再逐条拦截。只给你信任的用途。'
    : '默认档：文件读写按上面的目录范围，命令类调用仍受命令行自身的权限模型限制。';
}

/**
 * 身份那三格 → 写进档案的那三个键（`topos-agent-identity` D1）。
 *
 * **留空与空表都不写这个键**：交一份空表上去，盘上那份 JSON 里就多出几行空的，
 * 而它们此后每一次往返都在——"没写过"与"写了又清空"在读的那一侧本来就不该是两件事。
 *
 * 与 {@link overridesOf} 同一个理由抽成纯函数：这几条"什么时候写、什么时候不写"是这张
 * 表最容易写错的地方，而留在组件里它们只能靠渲染一次表单去断言。
 */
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

/**
 * 这张头像归哪一位。
 *
 * **编辑既有的一位时钉在原来的标识上**，不跟着改名走——跟着走的后果是同一位在工作区里
 * 留下两张图，而旧的那张没有任何一处说得出它是谁的。
 *
 * **名称还没填时回 `undefined`**：标识是从名称派生的，先传的后果是一张归属不明的图。
 */
function ownerOf(initial: AgentProfile | undefined, name: string): string | undefined {
  const id = initial?.id;
  if (id !== undefined) {
    return id;
  }
  return name.trim() === '' ? undefined : idOf(name);
}

/** 一行一个目录。**空行与首尾空白丢掉**：用户换行时按回车留下的空行不是一个目录。 */
function dirList(text: string): readonly string[] {
  return text
    .split(/\r?\n/)
    .map((one) => one.trim())
    .filter((one) => one !== '');
}

/**
 * 去头像表里查这一位用哪个键：**专家名**，与卡片那一侧同一个。
 *
 * 新建时还没有专家名，那时本来也没有已设过的头像，退回首字母是对的。
 * 抽成模块级函数是因为写在 JSX 里会把这个组件的圈复杂度顶过上限（机检 30）——
 * 那条上限拦的正是"又往这个组件里塞一个判断"。
 */
function lookupOf(initial: AgentProfile | undefined): { lookup?: string } {
  return initial?.expert === undefined ? {} : { lookup: initial.expert };
}

function pendingAvatarOf(
  initial: AgentProfile | undefined,
  onChange: (file: AvatarUpload | undefined) => void,
): { readonly onPendingChange?: (file: AvatarUpload | undefined) => void } {
  return initial === undefined ? { onPendingChange: onChange } : {};
}

export function AgentEditorView(props: {
  readonly initialProfile?: AgentProfile | undefined;
  readonly workspaceName: string;
  readonly profiles: readonly AgentProfile[];
  /**
   * **可选的运行时**，由宿主从「Agent 运行时」那一档读来（`topos-agent-runtime` D3）。
   *
   * 此前这一组是这一屏自己扫一遍本机扫出来的，于是用户在那一页配好的程序路径与模型，
   * 到了这里一个字都用不上：两边各扫一次、各存一份，而屏幕上没有一处说得出哪份作数。
   *
   * **不给即这一组为空**：内置与远程照常可选，保存不被挡住；那一行说明会指向
   * 运行时那一档。这是明确的降级，不是错误。
   */
  readonly runtimes?: readonly AgentRuntimeOption[] | undefined;
  readonly workspaceId: string;
  readonly service: CollaborationService;
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  readonly onSaved: () => void;
  readonly onDone: () => void;
}) {
  const initial = props.initialProfile;
  const runtimes = props.runtimes ?? [];
  const runtimeChoices = useMemo(
    () => runtimeChoicesOf(runtimes, props.profiles),
    [runtimes, props.profiles],
  );
  const [name, setName] = useState(initial?.displayName ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  /*
   * **身份那三格**（`topos-agent-identity` D1）。它们决定这一位在「/」召唤目录与详情里
   * 怎么被读到，与上半那几格是两件事：上半回答"它是什么、怎么干活"。
   *
   * **「能力介绍」不在这里**：`AgentProfile` 上给人读的那一句就是 `description`
   * （表单上的「主要职责」），宿主保存时把它同时写成专家档案的 `description` 与
   * `displayDescription`（`agent-rpc.ts`）。再摆一格是同一件事问两遍。
   */
  const [avatar, setAvatar] = useState(initial?.avatar);
  const [pendingAvatar, setPendingAvatar] = useState<AvatarUpload>();
  const [tags, setTags] = useState<readonly string[]>(initial?.tags ?? []);
  const [prompts, setPrompts] = useState<readonly PromptRow[]>(() =>
    promptRowsOf(initial?.quickPrompts ?? []),
  );
  const [instructions, setInstructions] = useState(initial?.instructions ?? '');
  const [runtimeKey, setRuntimeKey] = useState(runtimeKeyOf(initial?.runtime));
  /**
   * **`undefined` 是「这一格还没被动过」，不是「空」。**
   *
   * 没动过时显示的是所选运行时在那一档上配的模型——用户在那一页已经答过一遍这个问题。
   * 一旦他自己改了（哪怕改成空串），这一格就归他，换运行时也不再被覆盖。
   */
  const [model, setModel] = useState<string | undefined>(initial?.model);
  const [workdir, setWorkdir] = useState(initial?.workdir ?? '');
  const [extraDirs, setExtraDirs] = useState((initial?.extraDirs ?? []).join('\n'));
  const [access, setAccess] = useState<AgentAccess>(initial?.access ?? 'workspace');
  /** 用户取消选择时**保留原值**：取消不是"清空"，那是两件事。 */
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
  /*
   * **换运行时之后，新运行时不支持的那个档位当场落回"跟随配置"。**
   * 留着它的后果是保存一个会被静默忽略的值（Codex 没有 xhigh / max），
   * 而用户以为自己设好了。
   */
  const currentEffort = effort !== '' && efforts.includes(effort) ? effort : '';
  const [read, setRead] = useState(
    initial === undefined || initial.tools.some((tool) => ['Read', 'Glob', 'Grep'].includes(tool)),
  );
  const [write, setWrite] = useState(initial?.writable ?? false);
  const [commands, setCommands] = useState(
    initial === undefined || initial.tools.some((tool) => ['Bash', 'PowerShell'].includes(tool)),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if ([name, description, instructions].some((value) => value.trim() === '')) {
      setError('请填写显示名称、主要职责和行为指令。');
      return;
    }
    const tools = [
      ...(read ? ['Read', 'Glob', 'Grep'] : []),
      ...(write ? ['Write', 'Edit'] : []),
      ...(commands ? ['Bash'] : []),
    ];
    const id = initial?.id ?? idOf(name);
    setBusy(true);
    setError('');
    try {
      const savedAvatar =
        pendingAvatar === undefined
          ? avatar
          : await props.service.uploadAgentAvatar(props.workspaceId, id, pendingAvatar);
      await props.service.saveAgent(props.workspaceId, {
        id,
        displayName: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        expert: initial?.expert ?? id,
        tools,
        writable: write,
        ...identityOf({ avatar: savedAvatar, tags, prompts }),
        ...(overridable
          ? overridesOf({ model: modelValue, effort: currentEffort, workdir, extraDirs, access })
          : {}),
        runtime,
      });
      props.onSaved();
      props.onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const agentId = ownerOf(initial, name);
  const uploadAvatar = (id: string, file: AvatarUpload) =>
    props.service.uploadAgentAvatar(props.workspaceId, id, file);
  return (
    /*
     * **外壳是弹窗，不再整页铺开**（`topos-agent-modal-builders` D3）。
     *
     * 从前这张表铺在页签正文里，点「添加 Agent」之后**整条页签跟着消失**——用户失去
     * 「我在智能体页的哪一档」这个唯一的坐标。弹窗把身后那一屏留在原地，坐标一直在。
     *
     * **标题与动作条走 `title` / `footer` 两格，不写在正文里**（D4）：那两格落在
     * `.ant-modal-header` 与 `.ant-modal-footer` 上，而全局那份弹窗样式
     * （`@topos/app` 的 `antd-modal.css`）把它们钉住、只让 `.ant-modal-body` 滚。
     * 写进正文的话它们会跟着内容一起滚走，用户填到下面就再也看不见「保存」在哪。
     */
    <AppModal
      open
      width={980}
      title={
        <div className={styles.builderTitle}>
          <h2>{initial === undefined ? '自定义 Agent' : '编辑 Agent'}</h2>
          <p>角色描述决定何时应指派给它，行为指令决定它如何完成工作。</p>
        </div>
      }
      footer={
        <div className={styles.actions}>
          <Button onClick={props.onDone}>取消</Button>
          <Button type="primary" loading={busy} onClick={() => void save()}>
            保存 Agent
          </Button>
        </div>
      }
      onCancel={props.onDone}
    >
      <section className={`${styles.view} ${styles.builderView}`} data-collaboration-view="custom">
        {error === '' ? null : <Alert type="error" showIcon message={error} />}
        {/* 并写两个类，与组建小队那张表同一档版式（`topos-agent-runtime` D6）。 */}
        <div className={`${styles.builderGrid} ${styles.editorGrid}`} data-builder-grid="agent">
          <div className={styles.formColumn}>
            {/*
             * **头像与显示名称并排**（`topos-agent-identity` D6）：详情卡上它们本来就是
             * 并排的，表单在这里对上。与组建小队那张表同一形态。
             */}
            <AvatarField
              name={name}
              identity={agentId}
              {...lookupOf(initial)}
              avatar={avatar}
              onUpload={uploadAvatar}
              {...pendingAvatarOf(initial, setPendingAvatar)}
              onChange={setAvatar}
            >
              <label>
                显示名称
                <Input value={name} onChange={(event) => setName(event.target.value)} />
              </label>
            </AvatarField>
            <label>
              主要职责
              <Input value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <label>
              行为指令
              <Input.TextArea
                rows={6}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </label>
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
                /*
                 * **宿主给不出选择器时不摆这个按钮。** 浏览器里 `showDirectoryPicker`
                 * 只拿得到目录名，交上来的会是 `project` 而不是 `/Users/me/project`——
                 * 摆一个点了没反应、或者填出一个错路径的按钮，都比不摆更糟。
                 */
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
                  ? '这个 Agent 的命令行进程会在这里启动；工作区根仍然可达，用于读取素材与写出交付。'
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
            <CatalogSectionHead />
            {/*
             * **自由标签，没有一张写死的候选表**——一张写死的表在第 15 个领域出现时
             * 不会报错，只会让用户把它归进一个不对的档。输入后回车即成一枚。
             */}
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
            <p>权限按工作区生效；没有获得的能力不会进入该 Agent 的工具列表。</p>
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
              <span>运行环境和角色定义相互独立，同一运行环境可以承载多个不同职责的 Agent。</span>
            </div>
          </aside>
        </div>
      </section>
    </AppModal>
  );
}

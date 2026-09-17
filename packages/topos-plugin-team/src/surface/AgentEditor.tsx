/**
 * **创建与编辑一个 Agent 的表单。**
 *
 * 从 `AgentDialogs.tsx` 分出来，是行数逼出来的（`max-lines`）：那个文件同时装着本机发现、
 * 远程连接与这张表单，而这张表单是三者里唯一会继续长的——运行时、覆盖项、权限各占一块。
 *
 * 运行时那张表与它的说明在 `agent-runtime-choices.ts`：它们是纯函数，
 * 「列表里有没有本机 Codex」这条性质因此断言得到，不必先渲染一个表单。
 */
import { Alert, Button, Input, Select } from 'antd';
import { FolderOpen, Terminal } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';

import { effortsFor, type AgentEffort } from '../agent-effort.js';
import type { AgentAccess, AgentProfile } from '../agent-profile.js';
import {
  runtimeChoicesOf,
  runtimeHintOf,
  runtimeKeyOf,
  TOPOS_RUNTIME,
} from './agent-runtime-choices.js';
import { idOf } from './agent-form.js';
import type { CollaborationService, LocalAgentView } from './model.js';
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

/** 一行一个目录。**空行与首尾空白丢掉**：用户换行时按回车留下的空行不是一个目录。 */
function dirList(text: string): readonly string[] {
  return text
    .split(/\r?\n/)
    .map((one) => one.trim())
    .filter((one) => one !== '');
}

export function AgentEditorView(props: {
  readonly initialProfile?: AgentProfile | undefined;
  readonly workspaceName: string;
  readonly profiles: readonly AgentProfile[];
  readonly workspaceId: string;
  readonly service: CollaborationService;
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  readonly onSaved: () => void;
  readonly onDone: () => void;
}) {
  const initial = props.initialProfile;
  const [locals, setLocals] = useState<readonly LocalAgentView[]>([]);
  const [scanning, setScanning] = useState(true);
  /*
   * **本机那一组是扫出来的，不是从已有档案里借的。**
   *
   * 此前这张表列的是**别的 Agent 档案**，用户挑一个再借走它的 `runtime`。于是
   * 「我要一个跑在本机 Codex 上的评审员」只有在已经存在一个 Codex 档案时才做得到，
   * 而那个档案是本机发现流程的副产品——运行时因此不是一个选择，是一个副作用。
   *
   * 扫描失败只影响这一组：内置与远程照常可选，保存不被挡住（UX-21 的空态约定）。
   */
  useEffect(() => {
    let alive = true;
    void props.service
      .discoverLocal(props.workspaceId)
      .then((found) => {
        if (alive) {
          setLocals(found);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) {
          setScanning(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [props.service, props.workspaceId]);
  const runtimeChoices = useMemo(
    () => runtimeChoicesOf(locals, props.profiles),
    [locals, props.profiles],
  );
  const [name, setName] = useState(initial?.displayName ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [instructions, setInstructions] = useState(initial?.instructions ?? '');
  const [runtimeKey, setRuntimeKey] = useState(runtimeKeyOf(initial?.runtime));
  const [model, setModel] = useState(initial?.model ?? '');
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
  const runtime =
    runtimeChoices.find((choice) => choice.key === runtimeKey)?.runtime ??
    initial?.runtime ??
    TOPOS_RUNTIME;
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
      await props.service.saveAgent(props.workspaceId, {
        id,
        displayName: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        expert: initial?.expert ?? id,
        tools,
        writable: write,
        ...(overridable
          ? overridesOf({ model, effort: currentEffort, workdir, extraDirs, access })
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
  return (
    <section className={styles.view} data-collaboration-view="custom">
      <header className={styles.pageHead}>
        <div>
          <h2>{initial === undefined ? '自定义 Agent' : '编辑 Agent'}</h2>
          <p>角色描述决定何时应指派给它，行为指令决定它如何完成工作。</p>
        </div>
        <div className={styles.actions}>
          <Button onClick={props.onDone}>取消</Button>
          <Button type="primary" loading={busy} onClick={() => void save()}>
            保存 Agent
          </Button>
        </div>
      </header>
      {error === '' ? null : <Alert type="error" showIcon message={error} />}
      <div className={styles.editorGrid}>
        <div className={styles.formColumn}>
          <label>
            显示名称
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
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
              loading={scanning}
              options={runtimeChoices.map((choice) => ({
                label: choice.label,
                value: choice.key,
              }))}
              onChange={setRuntimeKey}
            />
            <small>{runtimeHintOf(runtime, scanning, locals.length)}</small>
          </label>
          <label>
            工作目录
            <Input
              aria-label="工作目录"
              disabled={!overridable}
              value={overridable ? workdir : ''}
              placeholder={
                overridable ? '留空即工作区根目录' : '内置运行时在工作区根内执行，暂不支持另指目录'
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
                value={shown(overridable, model)}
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
  );
}

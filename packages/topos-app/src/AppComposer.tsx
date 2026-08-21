import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from 'antd';
import { ArrowUp, Loader } from 'lucide-react';

import type { AppAction, AppState, LaunchpadAsset } from './app-state.js';
import { listedExperts, listedSkills } from './app-state.js';
import { ComposerAnswer } from './ComposerAnswer.js';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor.js';
import type { Mention } from './mention.js';
import { ComposerModel } from './ComposerModel.js';
import { ComposerFooter } from './ComposerFooter.js';
import { ComposerAttach } from './ComposerAttach.js';
import { ComposerPlus } from './ComposerPlus.js';
import type { TeamPicker } from './use-team-picker.js';
import { uploadAsMention, type UploadFile } from './attachments.js';
import type { PendingRequest, RequestAnswer } from './pending-request.js';
import { SlashPicker } from './SlashPicker.js';
import { slashNeedle, slashPicks, stepActive, type SlashPick } from './slash-picker.js';
import { buildPayload, modelChoice } from './slash.js';
import type { ListedModel } from './live-state.js';
import { GlassLayers } from './LiquidGlass.js';
import { cx } from './cx.js';
import styles from './app-composer.module.css';

function handleSlashKey(
  event: KeyboardEvent,
  listing: boolean,
  picks: readonly SlashPick[],
  active: number,
  setActive: (index: number) => void,
  pick: (item: SlashPick) => void,
): boolean {
  if (!listing) {
    return false;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    setActive(stepActive(active, picks.length, event.key === 'ArrowDown' ? 1 : -1));
    return true;
  }
  if (event.key !== 'Enter' || event.shiftKey) {
    return false;
  }
  const item = picks[active];
  if (item === undefined) {
    return false;
  }
  event.preventDefault();
  pick(item);
  return true;
}

/**
 * 输入框右下角那个圆钮：**在跑就是停止钮，不在跑才是发送钮**。
 *
 * 抽成一个组件是因为**待答那一摆也要它**。此前它内联在输入框那一支里，于是
 * `pending` 一到、界面切到应答面，圆钮整个从屏幕上消失——「还在等你回话」
 * 与「任务已经结束」长得一模一样，而运行其实正挂在宿主那儿。
 *
 * `aria-busy` 不是装饰：忙态此前只写在 `data-composer-send` 与一个转圈的 class 上，
 * 前者是我们自己的钩子、后者是表现层，读屏软件两个都读不出来。
 */
function SendButton(props: {
  busy: boolean;
  onStop: () => void;
  onSend: () => void;
}): ReactElement {
  return (
    <Button
      type="primary"
      htmlType="button"
      shape="circle"
      className={styles.send ?? ''}
      data-composer-send={props.busy ? 'stop' : 'send'}
      aria-busy={props.busy}
      aria-label={props.busy ? '停止' : '发送'}
      icon={props.busy ? <Loader size={16} className={styles.spin ?? ''} /> : <ArrowUp size={16} />}
      onClick={() => {
        if (props.busy) {
          props.onStop();
          return;
        }
        props.onSend();
      }}
    />
  );
}

export function AppComposer(props: {
  workspaceId: string;
  sandboxMode: AppState['sandboxMode'];
  placement: 'launchpad' | 'transcript' | 'hidden';
  assets?: readonly LaunchpadAsset[];
  workspaces?: readonly { id: string; name: string }[];
  files?: readonly { id: string; name: string }[];
  dispatch: (action: AppAction) => void;
  onSend?: (payload: ReturnType<typeof buildPayload>) => void;
  onStop?: () => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string) => void;
  models?: readonly ListedModel[];
  currentModelId?: string | null;
  onSelectModel?: (profileId: string) => void;
  /**
   * 把一份文件交给宿主，落进工作区的 `uploads/`。
   *
   * **不给即不摆按钮**：摆了就是邀请一次不会发生的交互。上传成功后插一个 `file` chip，
   * 模型据此拿到**精确路径**——「我刚上传了一张图」这种说法它无从下手。
   */
  onUpload?: UploadFile;
  busy?: boolean;
  pending?: PendingRequest;
  onAnswer?: (payload: RequestAnswer) => void;
  /**
   * 团队这一档。**不给即整档不显示**——摆一个点了没反应的入口比不摆更糟。
   *
   * 它不是 mention：选中发的是一次真的状态变更（`team.select`），而 mention 只是
   * 往编辑器里插一段文本。两者在这一层长得像，语义完全不同。
   */
  teamPicker?: TeamPicker;
  /**
   * 别的页面选中、等着插进来的那一份技能标识。**空串即没有。**
   *
   * 走的就是 `+` 号那一档用的同一条路（`placeMention`），不另造一条——另造一条的
   * 后果是两处插芯片的行为慢慢分叉，而分叉不会有任何东西报错。
   */
  pendingSkill?: string;
}) {
  const workspaces = props.workspaces ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [draft, setDraft] = useState('');
  const [plusOpen, setPlusOpen] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  const needle = slashNeedle(draft);
  const listing = needle !== undefined;
  useEffect(() => {
    setSlashActive(0);
  }, [needle]);
  /*
   * 清单要露面之前先把团队那一份取回来。
   *
   * **不在这里另存一份团队清单**：走的就是 `+` 号那一档用的同一个口子
   * （`useTeamPicker` 的 `onOpenTeams`），两份状态必然漂移。用 ref 拿它是因为它
   * 每次渲染都是新函数，进依赖数组会变成每渲染一次取一次。
   */
  const openTeams = props.teamPicker?.onOpenTeams;
  const openTeamsRef = useRef(openTeams);
  openTeamsRef.current = openTeams;
  useEffect(() => {
    if (listing) {
      openTeamsRef.current?.();
    }
  }, [listing]);
  /*
   * 接住别处选中的那一份技能。
   *
   * **消费掉之后立刻回报**（发一个空串回去），否则每次重渲染都会再插一枚芯片——
   * 同一份技能被装载好几遍，而模型那边只会觉得这段指令重复得莫名其妙。
   *
   * 用 ref 拿 `dispatch` 是因为它每次渲染都是新函数，进依赖数组会变成每渲染一次
   * 插一枚（与上面那个 `openTeamsRef` 同一条理由）。
   */
  const dispatchRef = useRef(props.dispatch);
  dispatchRef.current = props.dispatch;
  const pendingSkill = props.pendingSkill ?? '';
  /*
   * **要等编辑器真的挂上。** 它是 `immediatelyRender: false` 的，第一次渲染时
   * `editorRef.current` 还是 `null`——不等的话这一枚芯片静静地落空，而用户看到的是
   * "点了『开发插件』，输入框里什么都没有"。
   */
  const [editorReady, setEditorReady] = useState(false);
  useEffect(() => {
    if (pendingSkill === '' || !editorReady) {
      return;
    }
    /*
     * **推到微任务里再插。** 编辑器的 `setContent` 内部走 `flushSync`，而在
     * effect 里直接调它会撞上 React 的「已经在渲染中」警告。往后挪一拍不改变行为，
     * 只是让它落在渲染之外——用户视角上仍是同一帧。
     */
    queueMicrotask(() => {
      editorRef.current?.insertMention({ kind: 'skill', id: pendingSkill, label: pendingSkill });
      dispatchRef.current({ type: 'compose-skill', skill: '' });
    });
  }, [pendingSkill, editorReady]);
  /**
   * 粘贴 / 拖进来的文件：上传，成了就插一枚 `file` 芯片。
   *
   * **与回形针那个按钮走同一条 `uploadAsMention`**——粘贴不是第四种附件来源，它就是
   * "用户给了一份文件"。逐个上传、逐个插芯片，某一份失败不拖累其余的（`ComposerAttach`
   * 里那条同样的理由）。
   *
   * 没有上传能力（`onUpload` 没给）时**根本不往下传这个回调**，于是编辑器那边不拦粘贴
   * ——拦下来却没处可上传，用户会以为粘上了。
   */
  const takePastedFiles = (files: readonly File[]): void => {
    const upload = props.onUpload;
    if (upload === undefined) {
      return;
    }
    void (async () => {
      for (const file of files) {
        const mention = await uploadAsMention(file, upload);
        if (mention !== undefined) {
          placeMention(mention);
        }
      }
    })();
  };
  const placeMention = (mention: Mention) => {
    const editor = editorRef.current;
    if (editor === null) {
      return;
    }
    editor.insertMention(mention);
    setDraft(editor.serialized());
    setPlusOpen(false);
  };
  const pickTeam = props.teamPicker?.onPickTeam;
  const pickSlash = (item: SlashPick) => {
    /*
     * **团队这一支不走 mention。**
     *
     * 技能与专家选中后插一段 `@skill{x}` 文本，模型可看可不看；团队是一次真的
     * 状态变更——带不带它决定这次运行装不装黑板、装不装编排权闸门、系统提示词里
     * 有没有团章，三样都在装配那一刻定死，一段文本改变不了它们。顺手把它改成
     * mention 的效果是「用户选了团队，界面上有个漂亮的芯片，而运行时一切照旧」，
     * 且不报错。
     *
     * 草稿要自己收：`insertMention` 那条路顺带把 `/xxx` 换成了节点，这条没有。
     */
    if (item.kind === 'team') {
      pickTeam?.(item.id);
      editorRef.current?.clear();
      setDraft('');
      return;
    }
    placeMention({ kind: item.kind, id: item.id, label: item.id });
  };
  if (props.placement === 'hidden') {
    return null;
  }
  if (props.pending !== undefined) {
    return answering({ ...props, placement: props.placement }, workspaces, props.pending);
  }
  const atListing = draft === '@' || /(?:^|\s)@$/.test(draft);
  const skills = listedSkills(props.assets ?? []);
  const experts = listedExperts(props.assets ?? []);
  const picks =
    needle === undefined
      ? []
      : slashPicks({ skills, experts, teams: props.teamPicker?.teamChoices ?? [], needle });
  return (
    <div
      className={cx(
        styles.stack,
        props.placement === 'launchpad' ? styles.launchpad : styles.transcript,
      )}
    >
      <form
        ref={formRef}
        className={styles.form}
        data-composer="true"
        data-liquid-glass="true"
        data-glass-overflow="visible"
        onSubmit={(event) => {
          event.preventDefault();
          if (props.busy === true) {
            props.onStop?.();
            return;
          }
          const form = event.currentTarget;
          const fromEditor = editorRef.current?.serialized() ?? '';
          const fromForm = String(new FormData(form).get('text') ?? '');
          const text = fromEditor.trim() === '' ? fromForm : fromEditor;
          if (text.trim() === '') {
            return;
          }
          props.onSend?.(
            buildPayload({
              workspaceId: props.workspaceId,
              sandboxMode: props.sandboxMode,
              text,
              ...modelChoice(props.currentModelId),
            }),
          );
          editorRef.current?.clear();
          setDraft('');
        }}
      >
        <GlassLayers />
        <div data-glass-layer="content">
          <div className={styles.body}>
            {atListing ? (
              <div className={styles.menu} data-at-menu="true">
                {(props.files ?? []).map((file) => (
                  <Button
                    key={file.id}
                    type="text"
                    htmlType="button"
                    data-file-id={file.id}
                    onClick={() => {
                      placeMention({ kind: 'file', id: file.id, label: file.name });
                    }}
                  >
                    {file.name}
                  </Button>
                ))}
              </div>
            ) : null}
            {listing ? (
              <SlashPicker
                items={picks}
                active={slashActive}
                onHover={setSlashActive}
                onPick={pickSlash}
              />
            ) : null}
            <div className={styles.field}>
              <ComposerEditor
                ref={editorRef}
                text={draft}
                onChange={setDraft}
                onReady={() => {
                  setEditorReady(true);
                }}
                {...(props.onUpload === undefined ? {} : { onFiles: takePastedFiles })}
                submitOnEnter={!listing && !atListing && !plusOpen}
                onKey={(event) =>
                  handleSlashKey(event, listing, picks, slashActive, setSlashActive, pickSlash)
                }
                onSubmit={() => {
                  formRef.current?.requestSubmit();
                }}
              />
            </div>
            <div className={styles.toolbar}>
              <div className={styles.toolbarLeft}>
                {props.onUpload === undefined ? null : (
                  <ComposerAttach
                    upload={props.onUpload}
                    onAttached={(mention) => {
                      placeMention(mention);
                    }}
                  />
                )}
                <ComposerPlus
                  assets={props.assets ?? []}
                  onPickSkill={(id) => {
                    placeMention({ kind: 'skill', id, label: id });
                  }}
                  onPickExpert={(id) => {
                    placeMention({ kind: 'expert', id, label: id });
                  }}
                  onManageSkills={() => {
                    setPlusOpen(false);
                    props.dispatch({ type: 'route', route: 'connectors' });
                  }}
                  onOpenChange={setPlusOpen}
                  teams={props.teamPicker?.teamChoices ?? []}
                  currentTeam={props.teamPicker?.currentTeam ?? null}
                  {...(props.teamPicker?.onPickTeam === undefined
                    ? {}
                    : { onPickTeam: props.teamPicker.onPickTeam })}
                  {...(props.teamPicker?.onOpenTeams === undefined
                    ? {}
                    : { onOpenTeams: props.teamPicker.onOpenTeams })}
                />
              </div>
              <div className={styles.toolbarRight}>
                <ComposerModel
                  models={props.models ?? []}
                  currentModelId={props.currentModelId ?? null}
                  onSelect={(profileId) => {
                    props.onSelectModel?.(profileId);
                  }}
                  onConfigure={() => {
                    props.dispatch({ type: 'open-settings' });
                  }}
                />
                <SendButton
                  busy={props.busy === true}
                  onStop={() => {
                    props.onStop?.();
                  }}
                  onSend={() => {
                    formRef.current?.requestSubmit();
                  }}
                />
              </div>
            </div>
          </div>
          <ComposerFooter
            workspaceId={props.workspaceId}
            workspaces={workspaces}
            sandboxMode={props.sandboxMode}
            dispatch={props.dispatch}
            onSelectWorkspace={props.onSelectWorkspace}
            onCreateWorkspace={props.onCreateWorkspace}
            teamPicker={props.teamPicker}
          />
        </div>
      </form>
    </div>
  );
}

function AnsweringComposer(props: {
  workspaceId: string;
  sandboxMode: AppState['sandboxMode'];
  placement: 'launchpad' | 'transcript';
  workspaces: readonly { id: string; name: string }[];
  dispatch: (action: AppAction) => void;
  models: readonly ListedModel[];
  currentModelId: string | null;
  pending: PendingRequest;
  /**
   * 这一轮还在跑吗。**待答时它就是 `true`**——`needs-input` 的语义是
   * "还在跑、但在等你"，运行仍挂在宿主那儿。
   */
  busy: boolean;
  onStop: () => void;
  onAnswer?: (payload: RequestAnswer) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string) => void;
  onSelectModel?: (profileId: string) => void;
  /** 页脚那一格团队。**待答这一摆同样要有**——不然答一次问题团队凭据就消失了。 */
  teamPicker?: TeamPicker | undefined;
}) {
  return (
    <div
      className={cx(
        styles.stack,
        props.placement === 'launchpad' ? styles.launchpad : styles.transcript,
      )}
    >
      <form
        className={styles.form}
        data-composer="true"
        data-liquid-glass="true"
        data-glass-overflow="visible"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <GlassLayers />
        <div data-glass-layer="content">
          <div className={styles.body}>
            <div className={styles.field}>
              <ComposerAnswer
                pending={props.pending}
                onAnswer={(payload) => {
                  props.onAnswer?.(payload);
                }}
              />
            </div>
            <div className={styles.toolbar}>
              <div className={styles.toolbarLeft} />
              <div className={styles.toolbarRight}>
                <ComposerModel
                  models={props.models}
                  currentModelId={props.currentModelId}
                  onSelect={(profileId) => {
                    props.onSelectModel?.(profileId);
                  }}
                  onConfigure={() => {
                    props.dispatch({ type: 'open-settings' });
                  }}
                />
                {/*
                 * **不在跑就不摆**：这一摆没有编辑器，圆钮既没得停也没得发，
                 * 摆一个点了没反应的钮比不摆更糟。在跑时它是唯一的逃生口——
                 * 那次运行真的还挂着，只有中断收得了场。
                 */}
                {props.busy ? (
                  <SendButton busy onStop={props.onStop} onSend={() => undefined} />
                ) : null}
              </div>
            </div>
          </div>
          <ComposerFooter
            workspaceId={props.workspaceId}
            workspaces={props.workspaces}
            sandboxMode={props.sandboxMode}
            dispatch={props.dispatch}
            onSelectWorkspace={props.onSelectWorkspace}
            onCreateWorkspace={props.onCreateWorkspace}
            teamPicker={props.teamPicker}
          />
        </div>
      </form>
    </div>
  );
}

/**
 * 待答那一支。
 *
 * 抽出来是因为它整支都是**转发**：四个可选回调各带一个"没给就不传这个键"的展开
 * （`exactOptionalPropertyTypes` 下不能传显式 `undefined`），而每一个都给外层
 * `AppComposer` 加一分圈复杂度——加满之后它撞上了上限，而这些分支与输入框本身
 * 的逻辑毫无关系。
 */
function answering(
  props: {
    workspaceId: string;
    sandboxMode: AppState['sandboxMode'];
    /** `hidden` 在调用点之前已经早返回，所以这里只剩两种。 */
    placement: 'launchpad' | 'transcript';
    dispatch: (action: AppAction) => void;
    models?: readonly ListedModel[];
    currentModelId?: string | null;
    busy?: boolean;
    onStop?: () => void;
    onAnswer?: (payload: RequestAnswer) => void;
    onSelectWorkspace?: (workspaceId: string) => void;
    onCreateWorkspace?: (workspaceId: string) => void;
    onSelectModel?: (profileId: string) => void;
    teamPicker?: TeamPicker | undefined;
  },
  workspaces: readonly { id: string; name: string }[],
  pending: PendingRequest,
) {
  return (
    <AnsweringComposer
      workspaceId={props.workspaceId}
      sandboxMode={props.sandboxMode}
      placement={props.placement}
      workspaces={workspaces}
      dispatch={props.dispatch}
      models={props.models ?? []}
      currentModelId={props.currentModelId ?? null}
      pending={pending}
      busy={props.busy === true}
      onStop={() => {
        props.onStop?.();
      }}
      {...(props.onAnswer === undefined ? {} : { onAnswer: props.onAnswer })}
      {...(props.onSelectWorkspace === undefined
        ? {}
        : { onSelectWorkspace: props.onSelectWorkspace })}
      {...(props.onCreateWorkspace === undefined
        ? {}
        : { onCreateWorkspace: props.onCreateWorkspace })}
      {...(props.onSelectModel === undefined ? {} : { onSelectModel: props.onSelectModel })}
      {...(props.teamPicker === undefined ? {} : { teamPicker: props.teamPicker })}
    />
  );
}

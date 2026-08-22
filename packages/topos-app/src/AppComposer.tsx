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
import { SummonChip } from './SummonChip.js';
import type { SummonPort } from './use-summon.js';
import type { TeamPicker } from './use-team-picker.js';
import { uploadAsMention, type UploadFile } from './attachments.js';
import type { PendingRequest, RequestAnswer } from './pending-request.js';
import { SlashPicker } from './SlashPicker.js';
import {
  slashEffectOf,
  slashNeedle,
  slashPicks,
  stepActive,
  type SlashPick,
} from './slash-picker.js';
import { buildPayload, modelChoice } from './slash.js';
import type { ListedModel } from './live-state.js';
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
      /*
       * **把发送键写在按钮上。** 回车改成换行之后，不说的话用户会一直按回车、
       * 一直换行，然后以为发不出去。两个修饰键都写出来（⌘ 与 Ctrl），与
       * `ComposerEditor` 那边"两个都收、不嗅探平台"同一条理由。
       */
      title={props.busy ? '停止' : '发送（⌘/Ctrl + Enter）'}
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
  onCreateWorkspace?: (workspaceId: string, root?: string) => void;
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
   * 团队。**不给即 `/` 里那一分区整个不出现**——摆一个点了没反应的入口比不摆更糟。
   *
   * 它不是 mention：选中发的是一次真的状态变更（走 `summon.select`，见下面的
   * `summon`），而 mention 只是往编辑器里插一段文本。两者在这一层长得像，语义完全不同。
   *
   * **它只管"能选什么"**：选中之后落到哪儿由 `summon` 那一份说了算——界面上
   * 「这一段带着谁」只有一份真相，两份必然漂移（`use-team-picker.ts` 的头注释里
   * 有两个实测形态，两边都零报错）。因此 `onPickTeam` 缺席时这一分区也不摆。
   *
   * **只剩 `/` 这一条路**：`+` 号里那一档与页脚那一格都撤了（`composer-team-removed.test.tsx`）。
   */
  teamPicker?: TeamPicker;
  /**
   * 召唤。**不给即 `/` 里那两分区、`+` 里那两档与下方那枚芯片全都不出现。**
   *
   * 它与 `teamPicker` 是同一类东西（一次真的状态变更，落在宿主同一个字段上、互斥），
   * 与技能 / 专家配置卡那两档不是：那两档走 `placeMention`，往编辑器里插一段文本。
   */
  summon?: SummonPort;
  /**
   * 别的页面选中、等着插进来的那一份技能标识。**空串即没有。**
   *
   * 走的就是 `+` 号那一档用的同一条路（`placeMention`），不另造一条——另造一条的
   * 后果是两处插芯片的行为慢慢分叉，而分叉不会有任何东西报错。
   */
  pendingSkill?: string;
  /**
   * 召唤时带进来的那句开场白。**空串即没有。**
   *
   * 与 `pendingSkill` 是两个入口而不是一个：那一个插 mention 节点，这一个填裸文本。
   * 复用那一条的结果是开场白变成一枚指向不存在技能的芯片，而不报错。
   */
  pendingPrompt?: string;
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
   * **不在这里另存一份团队清单**：走 `useTeamPicker` 的 `onOpenTeams`，那是唯一
   * 出处，两份状态必然漂移。用 ref 拿它是因为它每次渲染都是新函数，进依赖数组会
   * 变成每渲染一次取一次。
   */
  const openTeams = props.teamPicker?.onOpenTeams;
  const openTeamsRef = useRef(openTeams);
  openTeamsRef.current = openTeams;
  /*
   * 召唤目录同理，且理由一字不差：模型可以在会话中途装上一个新的专家包，而一份开场
   * 缓存里没有它——用户刚让它装完，`/` 里却找不到。
   */
  const openSummon = props.summon?.onOpen;
  const openSummonRef = useRef(openSummon);
  openSummonRef.current = openSummon;
  useEffect(() => {
    if (listing) {
      openTeamsRef.current?.();
      openSummonRef.current?.();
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
  /*
   * 接住召唤带进来的那句开场白。**三件事与上面那一条逐字同一条理由**：等编辑器真的
   * 挂上（`immediatelyRender: false`）、推到微任务里再填（`setContent` 内部走
   * `flushSync`）、消费掉立刻回报空串（不清的话每次重渲染都再填一遍）。
   *
   * **草稿不在这里另写一遍。** 真正提交出去的是 `draft`（表单里那格 hidden input 与
   * `buildPayload` 读的都是它），而它由编辑器自己的 `onUpdate` 回灌——`setText` 一落
   * 就走那条路。手动再 `setDraft(pendingPrompt)` 一次是**实测出来的死代码**（删掉它
   * 一条用例都不红），而且它在编辑器已经卸载、`setText` 没落地的那一拍会让草稿与屏幕
   * 上的字分家。守住这件事的是那条断言 hidden input 值的用例，不是这一行。
   */
  const pendingPrompt = props.pendingPrompt ?? '';
  useEffect(() => {
    if (pendingPrompt === '' || !editorReady) {
      return;
    }
    queueMicrotask(() => {
      editorRef.current?.setText(pendingPrompt);
      dispatchRef.current({ type: 'compose-prompt', text: '' });
    });
  }, [pendingPrompt, editorReady]);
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
     * **团队与召唤这两支不走 mention。**
     *
     * 技能与专家配置卡选中后插一段 `@skill{x}` 文本，模型可看可不看；团队与召唤是
     * 真的状态变更——带不带团队决定这次运行装不装黑板、装不装编排权闸门、系统提示词
     * 里有没有团章；召唤决定装不装那位专家的正文、进不进他那几份技能。全都在装配
     * 那一刻定死，一段文本改变不了它们。顺手把它改成 mention 的效果是「用户选了，
     * 界面上有个漂亮的芯片，而运行时一切照旧」，且不报错。
     *
     * **分流判据来自 `slashEffectOf`，不在这里再写一遍 `kind` 比对**：多一种 kind
     * 而这里漏认的话，它会静静地落进 mention 那一支——正是上面那句话描述的东西。
     *
     * 草稿要自己收：`insertMention` 那条路顺带把 `/xxx` 换成了节点，这两条没有。
     */
    const effect = slashEffectOf(item.kind);
    if (effect.on === 'mention') {
      placeMention({ kind: effect.kind, id: item.id, label: item.id });
      return;
    }
    if (effect.on === 'team') {
      pickTeam?.(item.id);
    } else {
      props.summon?.onSummon?.({ kind: effect.kind, id: item.id });
    }
    editorRef.current?.clear();
    setDraft('');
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
      : slashPicks({
          skills,
          experts,
          // **选不动就不列**：`onPickTeam` 缺席时那几行点下去什么都不会发生。
          teams: pickTeam === undefined ? [] : (props.teamPicker?.teamChoices ?? []),
          summonExperts: props.summon?.experts ?? [],
          summonTeams: props.summon?.teams ?? [],
          needle,
        });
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
              <div className={styles.toolbarLeft} data-composer-tools="left">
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
                  {...(props.summon === undefined ? {} : { summon: props.summon })}
                  onPickSkill={(id) => {
                    placeMention({ kind: 'skill', id, label: id });
                  }}
                  onManageSkills={() => {
                    setPlusOpen(false);
                    props.dispatch({ type: 'route', route: 'connectors' });
                  }}
                  onOpenChange={setPlusOpen}
                />
                {/*
                 * **紧挨着「+」**：那个按钮是"去召唤"，这枚芯片是"现在带着谁"，
                 * 一件事的两半。此前它自成一行夹在工具条与页脚之间，用户要在两处
                 * 各看一眼才知道这次运行是怎么配的。
                 *
                 * 仍然**不进 `[data-composer-footer]`**：那一排两格是常驻的
                 * （工作区、权限），而召唤只有一态才出现，混进去会让格数随会话变，
                 * 而 `composer-team-removed.test.tsx` 把「恰好两格」钉成了规格。
                 * 那条理由否掉的是页脚，不是工具条。
                 *
                 * 没召唤时什么都不渲染（`SummonChip` 自己早返回），工具条不留空档。
                 */}
                {props.summon === undefined ? null : <SummonChip summon={props.summon} />}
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
  onCreateWorkspace?: (workspaceId: string, root?: string) => void;
  onSelectModel?: (profileId: string) => void;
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
        data-glass-overflow="visible"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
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
    onCreateWorkspace?: (workspaceId: string, root?: string) => void;
    onSelectModel?: (profileId: string) => void;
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
    />
  );
}

import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { ArrowUp, Loader } from 'lucide-react';

import type { AppAction, AppState, LaunchpadAsset } from './app-state.js';
import { listedExperts, listedSkills } from './app-state.js';
import { ComposerAnswer } from './ComposerAnswer.js';
import { ComposerEditor, type ComposerEditorHandle } from './ComposerEditor.js';
import type { Mention } from './mention.js';
import { ComposerModel } from './ComposerModel.js';
import { ComposerPermission } from './ComposerPermission.js';
import { ComposerAttach } from './ComposerAttach.js';
import { ComposerPlus } from './ComposerPlus.js';
import type { UploadFile } from './attachments.js';
import { ComposerWorkspace } from './ComposerWorkspace.js';
import type { PendingRequest, RequestAnswer } from './pending-request.js';
import { SlashPicker } from './SlashPicker.js';
import { slashNeedle, slashPicks, stepActive, type SlashPick } from './slash-picker.js';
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
}) {
  const workspaces = props.workspaces ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [draft, setDraft] = useState('');
  const [plusOpen, setPlusOpen] = useState(false);
  const [slashActive, setSlashActive] = useState(0);
  const needle = slashNeedle(draft);
  useEffect(() => {
    setSlashActive(0);
  }, [needle]);
  const placeMention = (mention: Mention) => {
    const editor = editorRef.current;
    if (editor === null) {
      return;
    }
    editor.insertMention(mention);
    setDraft(editor.serialized());
    setPlusOpen(false);
  };
  const pickSlash = (item: SlashPick) => {
    placeMention({ kind: item.kind, id: item.id, label: item.id });
  };
  if (props.placement === 'hidden') {
    return null;
  }
  if (props.pending !== undefined) {
    return answering({ ...props, placement: props.placement }, workspaces, props.pending);
  }
  const listing = needle !== undefined;
  const atListing = draft === '@' || /(?:^|\s)@$/.test(draft);
  const skills = listedSkills(props.assets ?? []);
  const experts = listedExperts(props.assets ?? []);
  const picks = listing ? slashPicks({ skills, experts, needle }) : [];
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
              <Button
                type="primary"
                htmlType="button"
                shape="circle"
                className={styles.send ?? ''}
                data-composer-send={props.busy === true ? 'stop' : 'send'}
                aria-label={props.busy === true ? '停止' : '发送'}
                icon={
                  props.busy === true ? (
                    <Loader size={16} className={styles.spin ?? ''} />
                  ) : (
                    <ArrowUp size={16} />
                  )
                }
                onClick={() => {
                  if (props.busy === true) {
                    props.onStop?.();
                    return;
                  }
                  formRef.current?.requestSubmit();
                }}
              />
            </div>
          </div>
        </div>
        <div className={styles.footer} data-composer-footer="true">
          <ComposerWorkspace
            workspaceId={props.workspaceId}
            workspaces={workspaces}
            onSelect={(workspaceId) => {
              props.dispatch({ type: 'workspace', workspaceId });
              props.onSelectWorkspace?.(workspaceId);
            }}
            {...(props.onCreateWorkspace === undefined
              ? {}
              : { onCreate: props.onCreateWorkspace })}
          />
          <ComposerPermission
            sandboxMode={props.sandboxMode}
            onChange={(sandboxMode) => {
              props.dispatch({ type: 'sandbox', sandboxMode });
            }}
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
  onAnswer?: (payload: RequestAnswer) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string) => void;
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
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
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
            </div>
          </div>
        </div>
        <div className={styles.footer} data-composer-footer="true">
          <ComposerWorkspace
            workspaceId={props.workspaceId}
            workspaces={props.workspaces}
            onSelect={(workspaceId) => {
              props.dispatch({ type: 'workspace', workspaceId });
              props.onSelectWorkspace?.(workspaceId);
            }}
            {...(props.onCreateWorkspace === undefined
              ? {}
              : { onCreate: props.onCreateWorkspace })}
          />
          <ComposerPermission
            sandboxMode={props.sandboxMode}
            onChange={(sandboxMode) => {
              props.dispatch({ type: 'sandbox', sandboxMode });
            }}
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
    onAnswer?: (payload: RequestAnswer) => void;
    onSelectWorkspace?: (workspaceId: string) => void;
    onCreateWorkspace?: (workspaceId: string) => void;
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

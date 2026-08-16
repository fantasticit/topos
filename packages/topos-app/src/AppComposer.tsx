import { useRef, useState } from 'react';
import { Button } from 'antd';
import { ArrowUp, Loader } from 'lucide-react';

import type { AppAction, AppState, LaunchpadAsset } from './app-state.js';
import { listedSkills } from './app-state.js';
import { ComposerAnswer } from './ComposerAnswer.js';
import { ComposerEditor } from './ComposerEditor.js';
import { ComposerModel } from './ComposerModel.js';
import { ComposerPermission } from './ComposerPermission.js';
import { ComposerPlus } from './ComposerPlus.js';
import { ComposerWorkspace } from './ComposerWorkspace.js';
import type { PendingRequest, RequestAnswer } from './pending-request.js';
import { buildPayload, resolveSlash, SLASH_COMMANDS } from './slash.js';
import type { ListedModel } from './live-state.js';
import { cx } from './cx.js';
import styles from './app-composer.module.css';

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
  onCommand?: (name: string) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace?: (workspaceId: string) => void;
  models?: readonly ListedModel[];
  currentModelId?: string | null;
  onSelectModel?: (profileId: string) => void;
  busy?: boolean;
  pending?: PendingRequest;
  onAnswer?: (payload: RequestAnswer) => void;
}) {
  const workspaces = props.workspaces ?? [];
  const formRef = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState('');
  const [skillId, setSkillId] = useState<string | null>(null);
  const [expertId, setExpertId] = useState<string | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  if (props.placement === 'hidden') {
    return null;
  }
  if (props.pending !== undefined) {
    return (
      <AnsweringComposer
        workspaceId={props.workspaceId}
        sandboxMode={props.sandboxMode}
        placement={props.placement}
        workspaces={workspaces}
        dispatch={props.dispatch}
        models={props.models ?? []}
        currentModelId={props.currentModelId ?? null}
        pending={props.pending}
        onAnswer={props.onAnswer}
        onSelectWorkspace={props.onSelectWorkspace}
        onCreateWorkspace={props.onCreateWorkspace}
        onSelectModel={props.onSelectModel}
      />
    );
  }
  const slash = resolveSlash(draft);
  const listing =
    slash.kind === 'listing' || (slash.kind === 'unregistered' && draft.startsWith('/'));
  const atListing = draft === '@' || /(?:^|\s)@$/.test(draft);
  const skills = listedSkills(props.assets ?? []);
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
          const text = String(new FormData(form).get('text') ?? '');
          const slashNow = resolveSlash(text);
          if (slashNow.kind === 'command') {
            form.dataset.receipt = slashNow.name;
            props.onCommand?.(slashNow.name);
            return;
          }
          const sent = skillId === null ? text : `/${skillId} ${text}`.trim();
          props.onSend?.(
            buildPayload({
              workspaceId: props.workspaceId,
              sandboxMode: props.sandboxMode,
              text: sent,
            }),
          );
          setSkillId(null);
          setExpertId(null);
          setDraft('');
        }}
      >
        <div className={styles.body}>
          {skillId === null && expertId === null ? null : (
            <div className={styles.chips}>
              {skillId === null ? null : (
                <div className={styles.chip} data-skill-chip={skillId}>
                  {skillId}
                </div>
              )}
              {expertId === null ? null : (
                <div className={styles.chip} data-expert-chip={expertId}>
                  {expertId}
                </div>
              )}
            </div>
          )}
          {atListing ? (
            <div className={styles.menu} data-at-menu="true">
              {(props.files ?? []).map((file) => (
                <button key={file.id} type="button" data-file-id={file.id}>
                  {file.name}
                </button>
              ))}
            </div>
          ) : null}
          {listing ? (
            <div className={styles.menu} data-slash-menu="true">
              <div data-slash-section="skills">
                {skills.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    data-asset-id={asset.id}
                    data-asset-kind={asset.kind}
                    onClick={() => {
                      setSkillId(asset.id);
                      setDraft('');
                    }}
                  >
                    {asset.id}
                  </button>
                ))}
              </div>
              <div data-slash-section="commands">
                {SLASH_COMMANDS.map((command) => (
                  <button key={command.name} type="button" data-slash-command={command.name}>
                    /{command.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className={styles.field}>
            <ComposerEditor
              text={draft}
              onChange={setDraft}
              submitOnEnter={!listing && !atListing && !plusOpen}
              onSubmit={() => {
                formRef.current?.requestSubmit();
              }}
            />
          </div>
          <div className={styles.toolbar}>
            <div className={styles.toolbarLeft}>
              <ComposerPlus
                assets={props.assets ?? []}
                onPickSkill={(id) => {
                  setSkillId(id);
                  setPlusOpen(false);
                  setDraft('');
                }}
                onPickExpert={(id) => {
                  setExpertId(id);
                  setPlusOpen(false);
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
                htmlType={props.busy === true ? 'button' : 'submit'}
                shape="circle"
                data-composer-send={props.busy === true ? 'stop' : 'send'}
                aria-label={props.busy === true ? '停止' : '发送'}
                icon={
                  props.busy === true ? (
                    <Loader size={16} className={styles.spin ?? ''} />
                  ) : (
                    <ArrowUp size={16} />
                  )
                }
                onClick={
                  props.busy === true
                    ? () => {
                        props.onStop?.();
                      }
                    : undefined
                }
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

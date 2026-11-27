import { Alert, Dropdown } from 'antd';
import { ActionButton } from '@topos/ui/v6.js';
import { Button } from '@topos/ui/controls.js';
import { PaneTabs } from '@topos/ui/shared/ui/PaneTabs.js';
import { Plus, Ellipsis as DotsThree, PlugZap as PlugsConnected } from '@topos/ui/icons.js';
import { useCallback, useState } from 'react';

import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import { useDefaultModelSelection } from '../application/use-default-model-selection.js';
import { backfillModels } from '../model/model-backfill.js';
import { needsPurposeConfirmation, libraryEndpointLabel } from '../model/model-library.js';
import {
  CORE_MODEL_PURPOSE_OPTIONS,
  type ModelPurposeOption,
} from '../model/model-purpose-options.js';
import { ModelAddDialog } from './model-add-dialog.js';
import { ModelBackfillDialog } from './model-backfill-dialog.js';
import styles from './model-center.module.css';
import sourceStyles from './model-source-detail.module.css';
import { ModelDetailDrawer } from './model-detail-drawer.js';
import { ModelLibrary } from './model-library.js';
import { ModelProfileEditor, type ProfileEditorTarget } from './model-profile-editor.js';
import { updateProfile, type ModelAction } from './model-profile-update.js';
import { ProviderEditor } from './provider-editor.js';
import { ProviderPane, type ChannelReadRecord } from './provider-pane.js';
import type { ModelSettings } from '../model/model-management.js';
import { ModelRemovalDialog, type ModelRemovalTarget } from './ModelRemovalDialog.js';

/** 添加弹窗对着什么：`undefined` 从选提供商开始，给了连接就直接读它。 */
type AddTarget = { readonly channel?: ListedModelChannel | undefined };

function aliasesOf(models: readonly ListedModel[], channelId: string, exceptId?: string) {
  return models
    .filter((model) => model.channelId === channelId && model.id !== exceptId)
    .map((model) => model.displayName.trim());
}

function summaryOf(
  models: readonly ListedModel[],
  channels: readonly ListedModelChannel[],
  currentModelId: string | null,
): string {
  const current = models.find((model) => model.id === currentModelId);
  const base = `已添加 ${models.length} 个模型，来自 ${channels.length} 个提供商`;
  return current === undefined
    ? `${base} · 尚未选择默认对话模型`
    : `${base} · 默认对话模型：${current.displayName}`;
}

export function ModelCenter(props: {
  channelId?: string | undefined;
  presentation?: ModelSettings | undefined;
  onPresentation?: ((patch: Record<string, unknown>) => void) | undefined;
  models: readonly ListedModel[];
  channels: readonly ListedModelChannel[];
  currentModelId?: string | null | undefined;
  purposeOptions?: readonly ModelPurposeOption[] | undefined;
  onModelAction?: ModelAction | undefined;
}) {
  const { onModelAction } = props;
  const currentModelId = props.currentModelId ?? null;
  const purposeOptions = props.purposeOptions ?? CORE_MODEL_PURPOSE_OPTIONS;
  const disabled = onModelAction === undefined;
  const defaultSelection = useDefaultModelSelection(onModelAction);
  const [adding, setAdding] = useState<AddTarget>();
  const [editingChannel, setEditingChannel] = useState<ListedModelChannel>();
  const [profileEditor, setProfileEditor] = useState<ProfileEditorTarget>();
  const [openModelId, setOpenModelId] = useState<string>();
  const [removing, setRemoving] = useState<ModelRemovalTarget>();
  /* 补全清单对着哪些模型：提示条给全部，详情抽屉只给当前这一个。 */
  const [backfilling, setBackfilling] = useState<readonly ListedModel[]>();
  const [reads, setReads] = useState<Readonly<Record<string, ChannelReadRecord>>>({});
  const run = useCallback<ModelAction>(
    async (method, params) => {
      if (onModelAction === undefined) {
        throw new Error('后台服务未连接，无法修改模型配置。请等待连接恢复后重试。');
      }
      return onModelAction(method, params);
    },
    [onModelAction],
  );
  const recordRead = (channelId: string, error?: string) => {
    setReads((current) => ({
      ...current,
      [channelId]: { at: new Date(), ...(error === undefined ? {} : { error }) },
    }));
  };
  const removeProfile = (profile: ListedModel) => {
    setRemoving({
      kind: 'profile',
      id: profile.id,
      name: profile.displayName,
      references: profile.references,
    });
  };
  const removeChannel = (channel: ListedModelChannel) => {
    const affected = props.models.filter((model) => model.channelId === channel.id);
    const references = [...new Set(affected.flatMap((model) => model.references))];
    setRemoving({ kind: 'channel', id: channel.id, name: channel.displayName, references });
  };
  const incomplete = backfillModels(props.models);
  const openModel = props.models.find((model) => model.id === openModelId);
  const currentChannel = props.channels.find((one) => one.id === props.channelId);
  const readError = currentChannel === undefined ? undefined : reads[currentChannel.id]?.error;
  return (
    <div data-model-center="true" className={styles.center}>
      {removing === undefined ? null : (
        <ModelRemovalDialog
          target={removing}
          run={run}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => setOpenModelId(undefined)}
        />
      )}
      {currentChannel === undefined ? null : (
        <section className={sourceStyles.sourceDetail} aria-label="来源详情">
          <span className={sourceStyles.sourceDetailIcon} aria-hidden="true">
            <PlugsConnected size={20} />
          </span>
          <div className={sourceStyles.sourceDetailCopy}>
            <h2>{currentChannel.displayName}</h2>
            <p>{libraryEndpointLabel(currentChannel.baseUrl)}</p>
            <p>
              {currentChannel.auth === 'bearer' && !currentChannel.apiKeySet
                ? '缺少认证凭据'
                : '已配置，连接尚未验证'}
            </p>
          </div>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                {
                  key: 'edit',
                  label: '编辑来源',
                  disabled: disabled || currentChannel.protocol === 'local-client',
                  onClick: () => setEditingChannel(currentChannel),
                },
                {
                  key: 'read',
                  label: '读取模型',
                  disabled,
                  onClick: () => setAdding({ channel: currentChannel }),
                },
                { type: 'divider' },
                {
                  key: 'remove',
                  label: '删除来源',
                  danger: true,
                  disabled,
                  onClick: () => removeChannel(currentChannel),
                },
              ],
            }}
          >
            <ActionButton emphasis="icon" aria-label="来源操作" icon={<DotsThree size={18} />} />
          </Dropdown>
        </section>
      )}
      <header className={styles.pageHead}>
        {readError !== undefined && adding === undefined && currentChannel !== undefined ? (
          <Alert
            type="error"
            showIcon
            title="上次读取模型目录失败"
            description={readError}
            action={
              <ActionButton onClick={() => setAdding({ channel: currentChannel })}>
                重新读取
              </ActionButton>
            }
          />
        ) : null}
        <div>
          <p className={styles.hint} data-model-summary="true">
            {summaryOf(
              props.models.filter(
                (one) => props.channelId === undefined || one.channelId === props.channelId,
              ),
              props.channels.filter(
                (one) => props.channelId === undefined || one.id === props.channelId,
              ),
              currentModelId,
            )}
          </p>
        </div>
        <Button
          type="default"
          icon={<Plus size={14} aria-hidden="true" />}
          data-model-add="true"
          disabled={disabled}
          onClick={() => setAdding(currentChannel === undefined ? {} : { channel: currentChannel })}
        >
          添加模型
        </Button>
      </header>
      <PaneTabs
        showDivider={false}
        className={styles.tabs ?? ''}
        items={[
          {
            key: 'models',
            label: '模型',
            children: (
              <div className={styles.tabBody}>
                {incomplete.length === 0 ? null : (
                  <Alert
                    type="warning"
                    showIcon
                    className={styles.notice ?? ''}
                    data-model-backfill-notice={String(incomplete.length)}
                    title={backfillTitle(incomplete)}
                    description="上下文窗口、最大输出和思考能力可从模型资料库补全；您手动填写的内容不会被覆盖。"
                    action={
                      <Button
                        size="small"
                        disabled={disabled}
                        data-model-backfill-open="true"
                        onClick={() => setBackfilling(incomplete)}
                      >
                        查看并补全
                      </Button>
                    }
                  />
                )}
                {props.models.length === 0 ? (
                  <EmptyState
                    title="添加第一个模型"
                    description={`选择提供商并填写 API 密钥，${BRAND_NAME}会自动读取可用模型及其能力。`}
                  />
                ) : (
                  <ModelLibrary
                    models={props.models.filter(
                      (one) => props.channelId === undefined || one.channelId === props.channelId,
                    )}
                    channels={props.channels}
                    currentModelId={currentModelId}
                    openModelId={openModelId}
                    selection={defaultSelection}
                    purposeOptions={purposeOptions}
                    presentation={props.presentation}
                    onPresentation={props.onPresentation}
                    actions={{
                      onOpen: (model) => setOpenModelId(model.id),
                      onEdit: (model) => setProfileEditor({ mode: 'edit', model }),
                      onCopy: (model) => setProfileEditor({ mode: 'copy', model }),
                      onRemove: removeProfile,
                    }}
                  />
                )}
              </div>
            ),
          },
          {
            key: 'providers',
            label: '提供商',
            children: (
              <ProviderPane
                channels={props.channels.filter(
                  (one) => props.channelId === undefined || one.id === props.channelId,
                )}
                models={props.models}
                reads={reads}
                disabled={disabled}
                run={run}
                onAddModels={(channel) => setAdding({ channel })}
                onEdit={setEditingChannel}
                onRemove={removeChannel}
              />
            ),
          },
        ].filter((item) => props.channelId === undefined || item.key !== 'providers')}
      />
      <ModelDetailDrawer
        model={openModel}
        currentModelId={currentModelId}
        purposeOptions={purposeOptions}
        selection={defaultSelection}
        disabled={disabled}
        onClose={() => setOpenModelId(undefined)}
        onClosed={(id) => {
          /* 模型 ID 是用户数据，不拼进选择器。 */
          [...document.querySelectorAll<HTMLElement>('[data-model-open]')]
            .find((row) => row.dataset.modelOpen === id)
            ?.focus();
        }}
        onEdit={(model) => setProfileEditor({ mode: 'edit', model })}
        onApply={(model) => setBackfilling([model])}
      />
      {adding === undefined ? null : (
        <ModelAddDialog
          channel={adding.channel}
          channels={props.channels}
          models={props.models}
          currentModelId={currentModelId}
          purposeOptions={purposeOptions}
          run={run}
          onClose={() => setAdding(undefined)}
          onReadFailed={(channelId, message) => recordRead(channelId, message)}
          onReadSucceeded={(channelId) => recordRead(channelId)}
        />
      )}
      {backfilling === undefined ? null : (
        <ModelBackfillDialog
          models={backfilling}
          purposeOptions={purposeOptions}
          run={run}
          onClose={() => setBackfilling(undefined)}
        />
      )}
      {editingChannel === undefined ? null : (
        <ProviderEditor
          key={editingChannel.id}
          channels={props.channels}
          editing={editingChannel}
          onClose={() => setEditingChannel(undefined)}
          onSaved={() => {
            setEditingChannel(undefined);
          }}
          onSave={(draft) => run('model.channel.upsert', draft)}
        />
      )}
      {profileEditor === undefined ? null : (
        <ModelProfileEditor
          open
          target={profileEditor}
          currentModelId={currentModelId}
          unavailableAliases={aliasesOf(
            props.models,
            profileEditor.model.channelId,
            profileEditor.mode === 'edit' ? profileEditor.model.id : undefined,
          )}
          purposeOptions={purposeOptions}
          onClose={() => setProfileEditor(undefined)}
          onSave={async (draft, setAsDefault) => {
            if (profileEditor.mode === 'copy') {
              await run('model.profile.create-many', {
                profiles: [draft],
                ...(setAsDefault ? { defaultProfileIndex: 0 } : {}),
              });
            } else if (!(await updateProfile(run, profileEditor.model, draft))) {
              return;
            }
            setProfileEditor(undefined);
          }}
        />
      )}
    </div>
  );
}

function backfillTitle(models: readonly ListedModel[]): string {
  const confirm = models.filter(needsPurposeConfirmation).length;
  const base = `${models.length} 个模型的资料不完整`;
  return confirm === 0 ? `${base}。` : `${base}，其中 ${confirm} 个的用途需要确认。`;
}

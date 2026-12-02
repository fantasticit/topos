import { Dropdown } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { ActionButton, ChoiceStrip, CollectionShell, Switch } from '@topos/ui/v6.js';
import { Ellipsis as DotsThree } from '@topos/ui/icons.js';
import { useState } from 'react';
import type { ModelSettings } from '../model/model-management.js';

import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { cx } from '../../../shared/lib/cx.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import type { DefaultModelSelection } from '../application/use-default-model-selection.js';
import { embeddingDetailLabel } from '../model/model-capability.js';
import { MAIN_MODEL_REQUIREMENTS, isListedModelCompatible } from '../model/model-compatibility.js';
import {
  EMPTY_FILTERS,
  libraryGroups,
  needsPurposeConfirmation,
  purposeLabelOf,
  type LibraryFilters,
  type LibraryView,
} from '../model/model-library.js';
import { purposeHasConsumer, type ModelPurposeOption } from '../model/model-purpose-options.js';
import styles from './model-center.module.css';

export interface ModelRowActions {
  readonly onOpen: (model: ListedModel) => void;
  readonly onEdit: (model: ListedModel) => void;
  readonly onCopy: (model: ListedModel) => void;
  readonly onRemove: (model: ListedModel) => void;
}

const VIEW_OPTIONS = [
  { value: 'purpose', label: '按用途' },
  { value: 'provider', label: '按提供商' },
];

export function ModelLibrary(props: {
  presentation?: ModelSettings | undefined;
  onPresentation?: ((patch: Record<string, unknown>) => void) | undefined;
  models: readonly ListedModel[];
  channels: readonly ListedModelChannel[];
  currentModelId: string | null;
  openModelId: string | undefined;
  selection: DefaultModelSelection;
  purposeOptions: readonly ModelPurposeOption[];
  actions: ModelRowActions;
}) {
  const [localView, setView] = useState<LibraryView>('provider');
  const [purpose, setPurpose] = useState('all');
  const view = props.presentation?.grouping ?? localView;
  const [filters, setFilters] = useState<LibraryFilters>(EMPTY_FILTERS);
  const groups = libraryGroups({
    models: props.models.filter((one) => purpose === 'all' || one.purpose === purpose),
    channels: props.channels,
    options: props.purposeOptions,
    view,
    filters,
  });
  const filtered = filters.query.trim() !== '' || filters.thinking || filters.vision;
  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
  };
  let status: 'empty' | 'no-results' | 'ready' = 'ready';
  if (props.models.length === 0) {
    status = 'empty';
  } else if (groups.length === 0) {
    status = 'no-results';
  }
  return (
    <CollectionShell
      title="模型"
      query={filters.query}
      onQuery={(query) => setFilters({ ...filters, query })}
      layout="rows"
      status={status}
      headingCount={props.models.length}
      headingPresentation="toolbar"
      searchPresentation="field"
      actions={
        <div className={styles.tools}>
          <ChoiceStrip
            label="模型类型"
            value={purpose}
            items={[
              { id: 'all', label: '全部' },
              ...props.purposeOptions.map((one) => ({ id: one.value, label: one.label })),
            ]}
            onChange={setPurpose}
          />
          <Dropdown
            trigger={['click']}
            menu={{
              items: VIEW_OPTIONS.map((one) => ({ key: one.value, label: one.label })),
              onClick: ({ key }) => {
                setView(key as LibraryView);
                props.onPresentation?.({ grouping: key });
              },
            }}
          >
            <ActionButton>{view === 'provider' ? '按厂商分组' : '按用途分组'}</ActionButton>
          </Dropdown>
          {filtered ? <ActionButton onClick={clearFilters}>清除筛选</ActionButton> : null}
        </div>
      }
    >
      <div className={styles.modelTable}>
        {filtered && groups.length > 0 ? (
          <div className={styles.filterStatus}>
            <span role="status">
              找到 {groups.reduce((count, group) => count + group.models.length, 0)} 个模型
            </span>
            <Button size="small" type="text" data-model-clear-filters onClick={clearFilters}>
              清除筛选
            </Button>
          </div>
        ) : null}
        {groups.length === 0 ? (
          <EmptyState
            compact
            title="没有匹配的模型"
            description="请调整搜索词或清除筛选条件。"
            action={
              <Button data-model-clear-filters="true" onClick={clearFilters}>
                清除筛选
              </Button>
            }
          />
        ) : (
          <div className={styles.providerModels}>
            {groups.map((group) => (
              <section key={group.key} data-model-group={group.key}>
                <h4 className={styles.groupHead}>
                  {group.label}
                  <small>{group.models.length}</small>
                </h4>
                {group.models.map((model) => (
                  <ModelRow
                    key={model.id}
                    model={model}
                    view={view}
                    current={props.currentModelId === model.id}
                    open={props.openModelId === model.id}
                    selection={props.selection}
                    purposeOptions={props.purposeOptions}
                    actions={props.actions}
                    visible={!props.presentation?.hiddenProfileIds.includes(model.id)}
                    onVisibility={
                      props.onPresentation === undefined
                        ? undefined
                        : (visible) =>
                            props.onPresentation?.({
                              hiddenProfileIds: visible
                                ? (props.presentation?.hiddenProfileIds.filter(
                                    (id) => id !== model.id,
                                  ) ?? [])
                                : [...(props.presentation?.hiddenProfileIds ?? []), model.id],
                            })
                    }
                  />
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </CollectionShell>
  );
}

function ModelRow(props: {
  visible?: boolean;
  onVisibility?: ((visible: boolean) => void) | undefined;
  model: ListedModel;
  view: LibraryView;
  current: boolean;
  open: boolean;
  selection: DefaultModelSelection;
  purposeOptions: readonly ModelPurposeOption[];
  actions: ModelRowActions;
}) {
  const { model } = props;
  const confirming = needsPurposeConfirmation(model);
  return (
    <article
      className={cx(styles.row, props.open && styles.rowOpen)}
      data-model-profile={model.id}
      data-model-current={String(props.current)}
      data-model-selected={String(props.open)}
    >
      <div className={styles.rowName}>
        <div className={styles.rowTitle}>
          <Button
            type="text"
            className={styles.rowLink ?? ''}
            data-model-open={model.id}
            aria-label={`查看 ${model.displayName} 的详情`}
            title={model.remoteModelId}
            onClick={() => props.actions.onOpen(model)}
          >
            <span className={styles.rowLinkText}>{model.displayName}</span>
          </Button>
          {props.current ? <span className={styles.defaultMark}>默认</span> : null}
        </div>
        <RowSubtitle {...props} />
      </div>
      {confirming ? (
        <span className={styles.rowNote}>{suggestionNote(model, props.purposeOptions)}</span>
      ) : null}
      <div className={styles.rowControls}>
        <RowMenu {...props} />
        {props.onVisibility === undefined ? null : (
          <Switch
            aria-label={`${model.displayName}可见性`}
            checked={props.visible !== false}
            onChange={props.onVisibility}
          />
        )}
      </div>
    </article>
  );
}

function RowSubtitle(props: {
  model: ListedModel;
  view: LibraryView;
  current: boolean;
  purposeOptions: readonly ModelPurposeOption[];
}) {
  const { model } = props;
  const usedBy = model.references.filter((reference) => reference !== '默认对话模型');
  const noTools = model.purpose === 'chat' && model.knowledge?.toolCalls === false;
  const parts = [
    props.view === 'purpose' ? model.channelDisplayName : model.remoteModelId,
    usedBy.length > 0 ? `用于${usedBy.join('、')}` : undefined,
    model.purpose === 'embedding'
      ? embeddingDetailLabel(model.knowledge?.dimensions, model.contextWindow)
      : undefined,
    needsPurposeConfirmation(model) ? suspicionNote(model, props.purposeOptions) : undefined,
  ].filter((part) => part !== undefined && part !== '');
  return (
    <div className={styles.rowSub}>
      {parts.join(' · ')}
      {noTools ? <span className={styles.warnText}> · 不支持工具调用</span> : null}
    </div>
  );
}

function suspicionNote(
  model: ListedModel,
  options: readonly ModelPurposeOption[],
): string | undefined {
  const suggested = model.suggestion?.purpose;
  if (suggested === undefined) {
    return '用途未分类';
  }
  const current = purposeLabelOf(model.purpose, options);
  const target = purposeLabelOf(suggested, options);
  return model.suggestion?.sources.purpose === 'name'
    ? `标记为${current}，名称显示为${target}模型`
    : `标记为${current}，资料库记录为${target}`;
}

function suggestionNote(model: ListedModel, options: readonly ModelPurposeOption[]): string {
  const suggested = model.suggestion?.purpose;
  if (suggested === undefined) {
    return '请在详情中选择用途';
  }
  const label = purposeLabelOf(suggested, options);
  return purposeHasConsumer(suggested, options)
    ? `建议改为「${label}」`
    : `建议改为「${label}」；当前没有功能使用此类模型`;
}

function RowMenu(props: {
  model: ListedModel;
  current: boolean;
  selection: DefaultModelSelection;
  actions: ModelRowActions;
}) {
  const { model, actions } = props;
  const canDefault = !props.current && isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS);
  const items = [
    ...(canDefault
      ? [{ key: 'default', label: '设为默认对话模型', disabled: props.selection.disabled }]
      : []),
    { key: 'edit', label: '修改' },
    { key: 'copy', label: '复制为新模型' },
    { type: 'divider' as const },
    { key: 'remove', label: '删除', danger: true },
  ];
  const handlers: Readonly<Record<string, () => void>> = {
    default: () => props.selection.select(model.id),
    edit: () => actions.onEdit(model),
    copy: () => actions.onCopy(model),
    remove: () => actions.onRemove(model),
  };
  return (
    <Dropdown
      trigger={['click']}
      menu={{ items, onClick: ({ key }) => handlers[key]?.() }}
      placement="bottomRight"
    >
      <Button
        type="text"
        size="small"
        className={styles.rowMore ?? ''}
        aria-label={`${model.displayName} 的更多操作`}
        data-model-more={model.id}
        icon={<DotsThree size={16} aria-hidden="true" />}
      />
    </Dropdown>
  );
}

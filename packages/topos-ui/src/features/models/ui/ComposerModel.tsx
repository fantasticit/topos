import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown as CaretDown, Check, Bot, Settings as Gear } from '../../../icons.js';
import { ActionButton, AnchoredMenu, ChoiceStrip, SearchField } from '../../../v6.js';
import type {
  ListedModel,
  ModelBindingRequirements,
} from '../../../platform/host/contracts/model-listings.js';
import { composerCapabilityLabel } from '../model/model-capability.js';
import { isListedModelCompatible, MAIN_MODEL_REQUIREMENTS } from '../model/model-compatibility.js';
import type { ComposerEngineModel } from '../../../platform/host/contracts/session-engine-listings.js';
import {
  EngineModelSections,
  EngineTriggerIcon,
  engineRowsMatching,
  selectedEngineRow,
} from './ComposerEngineRows.js';
import styles from './composer-model.module.css';

export type ComposerModelPlacement = 'up-end' | 'up-start' | 'down-start';
import type { ModelSelection } from '../model/model-selection.js';
export type { ModelSelection } from '../model/model-selection.js';
export interface ComposerModelGroup {
  readonly id: string;
  readonly name: string;
  readonly available: boolean;
}
export interface ComposerModelProps {
  readonly configuration?: ReactNode;
  readonly configurationSummary?: string | undefined;
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
  readonly placement?: ComposerModelPlacement | undefined;
  readonly maxHeight?: number | undefined;
  readonly placeholder?: string | undefined;
  readonly requirements?: ModelBindingRequirements | undefined;
  readonly hiddenProfileIds?: readonly string[] | undefined;
  readonly sourceOrder?: readonly string[] | undefined;
  readonly groups?: readonly ComposerModelGroup[] | undefined;
  readonly selection?: ModelSelection | undefined;
  readonly loading?: boolean | undefined;
  readonly error?: string | undefined;
  readonly onOpen?: (() => void) | undefined;
  readonly onChange?: ((selection: ModelSelection) => void) | undefined;
  readonly onSelect: (profileId: string) => void;
  readonly onConfigure: () => void;
  readonly renderSourceIcon?: ((channelId: string) => ReactNode) | undefined;
  /**
   * 菜单挂出来时把「打开菜单」登记给宿主，返回撤销函数；没有可选模型（只剩配置入口）时不登记。
   * 只打开，由用户自己挑，登记方不能借它改写所选模型。
   */
  readonly bindOpen?: ((open: () => void) => () => void) | undefined;
  /**
   * 插件贡献的整会话引擎行。选中只经 `onChange` 写 `kind: 'engine'`，不走 `onSelect`
   * （那是改主模型默认档案）。不给即菜单与今天一致。
   */
  readonly engineModels?: readonly ComposerEngineModel[] | undefined;
  readonly renderEngineSourceIcon?: ((row: ComposerEngineModel) => ReactNode) | undefined;
  /** 引擎来源组头右侧的额度（Q01）。不给即组头与今天一致。 */
  readonly renderEngineSourceQuota?: ((row: ComposerEngineModel) => ReactNode) | undefined;
  /** 菜单开合时告知调用方（底部额度摘要据它让位，同一数字不在两处同时出现）。 */
  readonly onMenuOpenChange?: ((open: boolean) => void) | undefined;
}
// 只滚动列表；scrollIntoView 会连同尚未对齐的浮层及文档祖先一起滚动。
function revealModelChoice(node: HTMLElement | null) {
  const list = node?.closest<HTMLElement>('[data-model-list]');
  if (!node || !list) {
    return;
  }
  const top = node.offsetTop;
  const bottom = top + node.offsetHeight;
  if (top < list.scrollTop) {
    list.scrollTop = top;
  } else if (bottom > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom - list.clientHeight;
  }
}

export function ComposerModel(props: ComposerModelProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const trigger = useRef<HTMLButtonElement>(null);
  const focusSearch = useCallback(
    (node: HTMLDivElement | null) => {
      if (open) {
        node?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
      }
    },
    [open],
  );
  const engineModels = props.engineModels ?? [];
  const menu = props.models.length > 0 || engineModels.length > 0 || props.loading === true;
  const { bindOpen, onOpen } = props;
  useEffect(() => {
    if (!menu || bindOpen === undefined) {
      return undefined;
    }
    return bindOpen(() => {
      setOpen(true);
      onOpen?.();
    });
  }, [menu, bindOpen, onOpen]);
  const { onMenuOpenChange } = props;
  useEffect(() => {
    onMenuOpenChange?.(open);
  }, [open, onMenuOpenChange]);
  const current = props.models.find((one) => one.id === props.currentModelId);
  const selection = props.selection;
  const selectedGroup = props.groups?.find(
    (one) => selection?.kind === 'group' && one.id === selection.groupId,
  );
  const engineRow = selectedEngineRow(engineModels, selection);
  // 选了引擎行：触发器只说那一行，不再回落到主模型默认档案的名字。
  const profileSelected = selection?.kind !== 'group' && selection?.kind !== 'engine';
  let label = current?.displayName ?? props.placeholder ?? '选择模型';
  if (selection?.kind === 'group') {
    label = selectedGroup?.name ?? '模型组已移除';
  } else if (selection?.kind === 'engine') {
    label = engineRow?.displayName ?? props.placeholder ?? '选择模型';
  }
  const needle = query.trim().toLocaleLowerCase();
  const matches = (value: string) => value.toLocaleLowerCase().includes(needle);
  const models = props.models.filter(
    (model) =>
      isListedModelCompatible(model, props.requirements ?? MAIN_MODEL_REQUIREMENTS) &&
      !props.hiddenProfileIds?.includes(model.id) &&
      (category !== 'thinking' || model.thinking !== undefined) &&
      (category !== 'vision' || model.inputModalities.includes('image')) &&
      matches([model.displayName, model.remoteModelId, model.channelDisplayName].join(' ')),
  );
  const engineRows = engineRowsMatching(engineModels, needle, category);
  const order = [...new Set([...(props.sourceOrder ?? []), ...models.map((one) => one.channelId)])];
  const groups =
    props.onChange === undefined || category !== 'all'
      ? []
      : (props.groups ?? []).filter((one) => matches(one.name));
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  if (!menu) {
    return (
      <ActionButton
        ref={trigger}
        emphasis="tool"
        icon={<Bot size={14} aria-hidden="true" />}
        className={styles.trigger ?? ''}
        data-composer-model="true"
        data-model-id=""
        onClick={props.onConfigure}
      >
        <span>选择模型</span>
        <CaretDown size={14} aria-hidden="true" />
      </ActionButton>
    );
  }
  return (
    <AnchoredMenu
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          props.onOpen?.();
        }
      }}
      placement={
        ({ 'down-start': 'bottomLeft', 'up-start': 'topLeft', 'up-end': 'topRight' } as const)[
          props.placement ?? 'up-end'
        ]
      }
      align={{
        offset: [0, 0],
        overflow: { shiftX: true, shiftY: true, adjustX: true, adjustY: true },
      }}
      classNames={{ root: styles.popup ?? '' }}
      styles={{ root: { padding: 8 } }}
      menu={{ items: [] }}
      popupRender={() => (
        <div
          ref={focusSearch}
          className={styles.panel}
          data-model-menu
          style={props.maxHeight === undefined ? undefined : { maxHeight: props.maxHeight }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              const buttons = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  'button[data-model-choice]:not(:disabled)',
                ),
              );
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const start = index < 0 && event.key === 'ArrowUp' ? 0 : index;
              const next =
                buttons[
                  (start + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
                ];
              if (next !== undefined) {
                event.preventDefault();
                next.focus({ preventScroll: true });
                revealModelChoice(next);
              }
            }
          }}
        >
          <SearchField
            label="搜索模型"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ChoiceStrip
            label="模型筛选"
            kind="segment"
            value={category}
            onChange={setCategory}
            items={[
              { id: 'all', label: '全部' },
              { id: 'thinking', label: '支持思考' },
              { id: 'vision', label: '图像输入' },
            ]}
          />
          {props.error ? (
            <div role="alert">
              {props.error}
              <ActionButton onClick={props.onOpen}>重试</ActionButton>
            </div>
          ) : null}
          <div className={styles.list} data-model-list aria-busy={props.loading === true}>
            {props.loading ? <p role="status">正在加载模型配置</p> : null}
            {models.length === 0 &&
            engineRows.length === 0 &&
            groups.length === 0 &&
            !props.loading ? (
              <div className={styles.empty} role="status">
                <strong>
                  {props.models.length === 0 && engineModels.length === 0
                    ? '尚未配置模型'
                    : '没有匹配的模型'}
                </strong>
                <p>
                  {props.models.length === 0 && engineModels.length === 0
                    ? '打开模型设置，添加来源并选择可用模型。'
                    : '请尝试其他关键词或调整筛选条件。'}
                </p>
              </div>
            ) : null}
            {category === 'all' && groups.length > 0 ? (
              <section>
                <h3>模型组</h3>
                {groups.map((group) => (
                  <ActionButton
                    key={group.id}
                    block
                    emphasis="tool"
                    className={styles.row ?? ''}
                    data-model-choice
                    data-model-group-option={group.id}
                    disabled={!group.available || props.loading === true || Boolean(props.error)}
                    onClick={() => {
                      props.onChange?.({ kind: 'group', groupId: group.id });
                      close();
                    }}
                  >
                    <span>
                      {group.name}
                      {group.available ? '' : ' · 暂无可用候选'}
                    </span>
                    {selectedGroup?.id === group.id ? <Check /> : null}
                  </ActionButton>
                ))}
              </section>
            ) : null}
            {order.map((channelId) => {
              const entries = models.filter((one) => one.channelId === channelId);
              return entries.length === 0 ? null : (
                <section key={channelId} data-model-channel-group={channelId}>
                  <h3>
                    {props.renderSourceIcon?.(channelId)} {entries[0]?.channelDisplayName}
                  </h3>
                  {entries.map((model) => (
                    <ActionButton
                      key={model.id}
                      emphasis="tool"
                      block
                      className={styles.row ?? ''}
                      data-model-choice
                      data-model-option={model.id}
                      aria-pressed={profileSelected && model.id === props.currentModelId}
                      title={model.displayName}
                      ref={(node) => {
                        if (open && profileSelected && model.id === props.currentModelId) {
                          revealModelChoice(node);
                        }
                      }}
                      disabled={props.loading === true || Boolean(props.error)}
                      onClick={() => {
                        props.onChange?.({ kind: 'profile', profileId: model.id });
                        props.onSelect(model.id);
                        close();
                      }}
                    >
                      <span>
                        <span className={styles.name}>{model.displayName}</span>
                        <small>{composerCapabilityLabel(model)}</small>
                      </span>
                      {profileSelected && model.id === props.currentModelId ? (
                        <Check size={14} />
                      ) : null}
                    </ActionButton>
                  ))}
                </section>
              );
            })}
            <EngineModelSections
              rows={engineRows}
              selection={selection}
              disabled={props.loading === true}
              renderSourceIcon={props.renderEngineSourceIcon}
              renderSourceQuota={props.renderEngineSourceQuota}
              reveal={(node) => {
                if (open) {
                  revealModelChoice(node);
                }
              }}
              onPick={(row) => {
                props.onChange?.({
                  kind: 'engine',
                  owner: row.owner,
                  engineId: row.engineId,
                  ref: row.ref,
                });
                close();
              }}
            />
          </div>
          <footer>
            {props.configuration}
            <ActionButton
              block
              icon={<Gear size={16} />}
              emphasis="tool"
              data-model-configure
              onClick={() => {
                close();
                props.onConfigure();
              }}
            >
              模型设置
            </ActionButton>
          </footer>
        </div>
      )}
    >
      <ActionButton
        ref={trigger}
        icon={
          engineRow === undefined ? (
            <Bot size={14} aria-hidden="true" />
          ) : (
            <EngineTriggerIcon row={engineRow} />
          )
        }
        emphasis="tool"
        data-composer-model
        data-model-id={engineRow?.ref ?? (profileSelected ? (current?.id ?? '') : '')}
        data-engine-selected={engineRow?.engineId}
        aria-expanded={open}
        className={styles.trigger ?? ''}
      >
        <span>{label}</span>
        {props.configurationSummary ? <small>{props.configurationSummary}</small> : null}
        <CaretDown size={14} />
      </ActionButton>
    </AnchoredMenu>
  );
}

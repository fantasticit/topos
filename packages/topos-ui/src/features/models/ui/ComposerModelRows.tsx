import type { KeyboardEvent } from 'react';
import { Check, Star } from '../../../icons.js';
import { ActionButton } from '../../../v6.js';
import { Tooltip } from 'antd';
import type { ListedModel } from '../../../platform/host/contracts/model-listings.js';
import { composerCapabilityLabel } from '../model/model-capability.js';
import styles from './composer-model.module.css';

/**
 * 模型选择器里的「已收藏」与「最近使用」（U11）。
 *
 * 收藏与最近使用都由调用方持有（收藏落宿主、最近使用全局记在本机）；不给即两组不出、
 * 行尾也不摆星标，与此前完全一致。
 */
export interface ComposerModelPins {
  readonly favorites: readonly string[];
  readonly recents: readonly string[];
  readonly onToggleFavorite: (profileId: string) => void;
}

/** 最近使用最多列几个（不与收藏重复）。 */
export const RECENT_MODEL_LIMIT = 3;

/** 切换收藏的快捷键：`⌘D` / `Ctrl+D`，作用于当前聚焦的那一行。 */
export function favoriteShortcut(
  event: KeyboardEvent<HTMLElement>,
  pins: ComposerModelPins | undefined,
): boolean {
  if (pins === undefined || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'd') {
    return false;
  }
  const active = event.currentTarget.ownerDocument.activeElement;
  const row = active?.closest<HTMLElement>('[data-model-row]');
  const profileId = row?.dataset.modelRow;
  if (profileId === undefined) {
    return false;
  }
  event.preventDefault();
  pins.onToggleFavorite(profileId);
  return true;
}

export interface ModelChoiceRowProps {
  readonly model: ListedModel;
  readonly selected: boolean;
  readonly disabled: boolean;
  /** 置顶两组里没有来源组头，名字前带上来源名。 */
  readonly withSource?: boolean;
  readonly pins: ComposerModelPins | undefined;
  readonly reveal?: ((node: HTMLButtonElement | null) => void) | undefined;
  readonly onPick: (model: ListedModel) => void;
}

export function ModelChoiceRow(props: ModelChoiceRowProps) {
  const { model, pins } = props;
  const favorite = pins?.favorites.includes(model.id) === true;
  const choice = (
    <ActionButton
      emphasis="tool"
      block
      className={styles.row ?? ''}
      data-model-choice
      data-model-option={model.id}
      aria-pressed={props.selected}
      title={model.displayName}
      ref={props.reveal}
      disabled={props.disabled}
      onClick={() => props.onPick(model)}
    >
      <span>
        <span className={styles.name}>
          {props.withSource === true
            ? `${model.channelDisplayName} · ${model.displayName}`
            : model.displayName}
        </span>
        <small>{composerCapabilityLabel(model)}</small>
      </span>
      {props.selected ? <Check size={14} /> : null}
    </ActionButton>
  );
  if (pins === undefined) {
    return choice;
  }
  const label = favorite ? '取消收藏' : '收藏';
  return (
    <div className={styles.pinRow} data-model-row={model.id} data-favorite={favorite || undefined}>
      {choice}
      <Tooltip title={`${label}（Ctrl / ⌘ + D）`} mouseEnterDelay={0.3}>
        <button
          type="button"
          className={styles.star}
          aria-label={label}
          aria-pressed={favorite}
          aria-keyshortcuts="Control+D Meta+D"
          data-model-favorite={model.id}
          onClick={() => pins.onToggleFavorite(model.id)}
        >
          <Star size={14} aria-hidden="true" fill={favorite ? 'currentColor' : 'none'} />
        </button>
      </Tooltip>
    </div>
  );
}

/** 置顶两组（搜索时不分组，交回调用方照常按来源列）。 */
export function PinnedModelSections(props: {
  readonly models: readonly ListedModel[];
  readonly pins: ComposerModelPins | undefined;
  readonly searching: boolean;
  readonly isSelected: (model: ListedModel) => boolean;
  readonly disabled: boolean;
  readonly onPick: (model: ListedModel) => void;
}) {
  const { pins } = props;
  if (pins === undefined || props.searching) {
    return null;
  }
  const byId = new Map(props.models.map((model) => [model.id, model]));
  const favorites = pins.favorites.flatMap((id) => byId.get(id) ?? []);
  const recents = pins.recents
    .filter((id) => !pins.favorites.includes(id))
    .flatMap((id) => byId.get(id) ?? [])
    .slice(0, RECENT_MODEL_LIMIT);
  const section = (title: string, kind: string, rows: readonly ListedModel[]) =>
    rows.length === 0 ? null : (
      <section data-model-pinned={kind}>
        <h3>{title}</h3>
        {rows.map((model) => (
          <ModelChoiceRow
            key={model.id}
            model={model}
            withSource
            pins={pins}
            selected={props.isSelected(model)}
            disabled={props.disabled}
            onPick={props.onPick}
          />
        ))}
      </section>
    );
  return (
    <>
      {section('已收藏', 'favorites', favorites)}
      {section('最近使用', 'recents', recents)}
    </>
  );
}

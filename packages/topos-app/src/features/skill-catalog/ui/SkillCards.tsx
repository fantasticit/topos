import { Button } from 'antd';
import { Plus } from '@phosphor-icons/react';

import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { EmptyState } from '@/shared/ui/EmptyState.js';
import { RemoveControl } from '@/shared/ui/RemoveControl.js';
import type { AssetKind } from '../model/asset-types.js';
import { SkillAvatar } from './SkillAvatar.js';
import styles from './skill-cards.module.css';

export interface SkillCardsProps {
  readonly items: readonly ListedAsset[];
  readonly onOpen?: ((kind: AssetKind, name: string) => void) | undefined;
  readonly onUse?: ((name: string) => void) | undefined;
  readonly onRemove?: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined;
}

export function SkillCards(props: SkillCardsProps) {
  if (props.items.length === 0) {
    return (
      <div data-testid="asset-empty" data-asset-empty="skill">
        <EmptyState
          title="没有符合条件的技能"
          description="请调整搜索词或筛选条件；清除筛选后可查看全部技能。"
        />
      </div>
    );
  }
  return (
    <div className={styles.grid}>
      {props.items.map((item) => (
        <SkillCard key={item.name} item={item} {...props} />
      ))}
    </div>
  );
}

function SkillCard({ item, onOpen, onUse, onRemove }: SkillCardsProps & { item: ListedAsset }) {
  const label = item.displayName ?? item.name;
  return (
    <article
      className={styles.card}
      data-connector-card="true"
      data-connector-kind="skill"
      data-asset-id={item.name}
      data-asset-description={item.description}
    >
      <Button
        type="text"
        htmlType="button"
        className={styles.detail ?? ''}
        /*
         * **这颗按钮是整张卡，不是一颗按钮。** 标记给 `ui-material.css`：
         * 文本按钮那一档 hover 弱底不许落在它身上，否则指针扫过时整张卡变灰
         * （`rules/ux-design-principles.md` §2.3 与 `tokens.css` 的 `--card-hover-border`）。
         * 可点反馈由外层 `article` 的描边与投影表达。
         */
        data-card-surface="true"
        data-skill-detail={item.name}
        data-has-use={onUse !== undefined}
        aria-label={`查看${label}`}
        disabled={onOpen === undefined}
        onClick={() => onOpen?.('skill', item.name)}
      >
        <span className={styles.header}>
          <SkillAvatar name={label} identity={item.name} avatar={item.avatar} />
          <span className={styles.name}>{label}</span>
        </span>
        {item.description === undefined ? null : (
          <span className={styles.summary}>{item.description}</span>
        )}
      </Button>
      {onUse === undefined ? null : (
        <Button
          type="text"
          htmlType="button"
          className={styles.use ?? ''}
          aria-label={`使用${label}`}
          title={`使用${label}`}
          data-use-skill={item.name}
          onClick={() => onUse(item.name)}
        >
          <Plus size={18} aria-hidden="true" />
        </Button>
      )}
      {item.removable === true && onRemove !== undefined ? (
        <div className={styles.remove}>
          <RemoveControl
            id={item.name}
            label={`技能 ${label}`}
            scope="asset"
            message={
              item.origin === 'workspace'
                ? '删除后将移除当前工作区中的这份技能。若存在同名的用户级或内置版本，删除后会重新显示该版本。'
                : '删除后将从本机移除这份用户技能。若存在同名的内置版本，删除后会重新显示内置版本。'
            }
            onConfirm={() => onRemove('skill', item.name)}
          />
        </div>
      ) : null}
    </article>
  );
}

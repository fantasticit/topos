import {
  ChatCircleText,
  CheckCircle,
  DotsThree,
  FolderSimple,
  Package,
  Prohibit,
  Trash,
  User,
} from '@phosphor-icons/react';
import { Dropdown, type MenuProps } from 'antd';
import { useRef, useState, type KeyboardEvent, type ReactElement } from 'react';

import type { SkillSurfaceItem } from '../browser.js';
import { SkillAvatar } from './SkillAvatar.js';
import { isEnabled, labelOf, originOf, type SkillOrigin } from './skill-model.js';
import type { SkillSurfaceService } from './skill-surface-service.js';

const ORIGIN_LABEL: Readonly<Record<SkillOrigin, string>> = {
  builtin: '内置',
  user: '用户级',
  workspace: '工作区',
};
const ORIGIN_ICON: Readonly<Record<SkillOrigin, ReactElement>> = {
  builtin: <Package size={13} aria-hidden="true" />,
  user: <User size={13} aria-hidden="true" />,
  workspace: <FolderSimple size={13} aria-hidden="true" />,
};

export interface SkillActions {
  readonly onOpen: (item: SkillSurfaceItem) => void;
  readonly onUse: (item: SkillSurfaceItem) => void;
  readonly onToggle: (item: SkillSurfaceItem) => void;
  readonly onRemove: (item: SkillSurfaceItem) => void;
}

/** 「…」菜单：新建对话在顶部（已停用的技能无法被引用，不出现），删除仅用户级与工作区。 */
export function menuItemsOf(item: SkillSurfaceItem): NonNullable<MenuProps['items']> {
  const enabled = isEnabled(item);
  return [
    ...(enabled
      ? [{ key: 'use', icon: <ChatCircleText size={14} />, label: '用此技能新建对话' }]
      : []),
    {
      key: 'toggle',
      icon: enabled ? <Prohibit size={14} /> : <CheckCircle size={14} />,
      label: enabled ? '停用' : '启用',
    },
    ...(item.removable === true
      ? [
          { type: 'divider' as const },
          { key: 'delete', danger: true, icon: <Trash size={14} />, label: '删除' },
        ]
      : []),
  ];
}

export function SkillCard(
  props: {
    readonly item: SkillSurfaceItem;
    readonly workspaceId: string;
    readonly service: SkillSurfaceService;
  } & SkillActions,
) {
  const { item } = props;
  const label = labelOf(item);
  const origin = originOf(item);
  const enabled = isEnabled(item);
  const [menuOpen, setMenuOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  /*
   * 菜单开着时 Esc 只收起菜单：承载本界面的外层把没被认领的 Esc 当作「关闭界面」。
   * 菜单浮层经 portal 挂在 body，但 React 事件仍沿组件树冒泡到这里，所以在卡片上认领。
   */
  const claimEscape = (event: KeyboardEvent): void => {
    if (menuOpen && event.key === 'Escape') {
      event.stopPropagation();
      setMenuOpen(false);
      more.current?.focus();
    }
  };
  const run = (key: string): void => {
    if (key === 'use') {
      props.onUse(item);
    } else if (key === 'toggle') {
      props.onToggle(item);
    } else if (key === 'delete') {
      props.onRemove(item);
    }
  };
  return (
    <article
      data-wallpaper-surface
      className="skill-card"
      data-state={enabled ? undefined : 'off'}
      role="listitem"
      onKeyDown={claimEscape}
    >
      <button
        aria-label={`查看${label}`}
        className="skill-detail"
        type="button"
        onClick={() => props.onOpen(item)}
      >
        <SkillAvatar item={item} service={props.service} workspaceId={props.workspaceId} />
        <span className="skill-copy">
          <strong>{label}</strong>
          <span className="skill-description">{item.description ?? '这份技能暂未提供说明。'}</span>
          <span className="skill-meta">
            <span className="skill-origin">
              {ORIGIN_ICON[origin]}
              {ORIGIN_LABEL[origin]}
            </span>
            {enabled ? null : (
              <span className="skill-off">
                <Prohibit size={13} aria-hidden="true" />
                已停用
              </span>
            )}
          </span>
        </span>
      </button>
      <Dropdown
        trigger={['click']}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        menu={{ items: menuItemsOf(item), onClick: ({ key }) => run(key) }}
      >
        <button ref={more} className="skill-more" type="button" aria-label={`更多操作：${label}`}>
          <DotsThree size={18} weight="bold" aria-hidden="true" />
        </button>
      </Dropdown>
    </article>
  );
}

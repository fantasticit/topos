import { useEffect, useState } from 'react';

import type { SkillSurfaceItem } from '../browser.js';
import { isEnabled, labelOf, toneOf } from './skill-model.js';
import type { SkillSurfaceService } from './skill-surface-service.js';

/**
 * 技能头像：**自带图标一律用自带图标**，没有才用按名称哈希取色的首字母色块。
 * 停用态去色只是三重冗余之一（虚线边框与「已停用」文字才是判据）。
 */
export function SkillAvatar(props: {
  readonly item: SkillSurfaceItem;
  readonly workspaceId: string;
  readonly service: SkillSurfaceService;
}) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    let disposed = false;
    void props.service.avatar(props.workspaceId, props.item).then((value) => {
      if (!disposed) {
        setSource(value);
      }
    });
    return () => {
      disposed = true;
    };
  }, [props.item, props.service, props.workspaceId]);
  const dim = isEnabled(props.item) ? undefined : 'off';
  return source === undefined ? (
    <span
      className="skill-avatar"
      data-tone={toneOf(props.item.name)}
      data-state={dim}
      aria-hidden="true"
    >
      {labelOf(props.item).slice(0, 1).toLocaleUpperCase()}
    </span>
  ) : (
    <img className="skill-avatar skill-avatar-image" data-state={dim} src={source} alt="" />
  );
}

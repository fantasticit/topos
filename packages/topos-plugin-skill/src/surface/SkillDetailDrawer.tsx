import type { ComponentProps, ReactNode } from 'react';
import { AppDrawer } from '@topos/ui/shared/ui/AppOverlay.js';
import './skill-detail.overlay.css';

/** 本地与来源详情使用相同的尺寸、关闭位置和固定底栏。 */
export function SkillDetailDrawer(
  props: ComponentProps<typeof AppDrawer> & { status?: ReactNode },
) {
  const { status, footer, rootClassName, ...rest } = props;
  return (
    <AppDrawer
      {...rest}
      size="min(860px, 100vw)"
      rootClassName={`skill-detail-drawer skill-hub-drawer ${rootClassName ?? ''}`}
      closable={props.closable ?? { placement: 'end' }}
      footer={
        <div className="skill-detail-bar">
          <div className="skill-detail-status">{status}</div>
          <div className="skill-detail-actions">{footer}</div>
        </div>
      }
    />
  );
}

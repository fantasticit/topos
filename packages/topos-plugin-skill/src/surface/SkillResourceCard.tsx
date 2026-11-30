import type { ReactNode } from 'react';
import { BookOpen, Check, ChevronRight } from '@topos/ui/icons.js';

/** 所有来源共用结构，来源身份与状态仍由调用方提供。 */
export function SkillResourceCard(props: {
  title: string;
  description: string;
  icon?: ReactNode;
  category?: string | undefined;
  metadata: string;
  installed?: boolean;
  action?: string;
  onOpen(): void;
}) {
  return (
    <button
      type="button"
      className="skill-resource-card"
      data-wallpaper-surface
      onClick={props.onOpen}
    >
      <span className="skill-resource-heading">
        {props.icon ?? (
          <span className="skill-resource-mark">
            <BookOpen size={17} aria-hidden="true" />
          </span>
        )}
        <strong>{props.title}</strong>
        <span className="skill-resource-category">{props.category || '其他'}</span>
      </span>
      <span className="skill-resource-description">{props.description}</span>
      <span className="skill-resource-footer">
        <span className="skill-resource-meta">{props.metadata}</span>
        {props.installed ? (
          <span className="skill-resource-status">
            <Check size={14} aria-hidden="true" />
            已安装
          </span>
        ) : (
          <span className="skill-resource-action">
            {props.action ?? '查看详情'}
            <ChevronRight size={14} aria-hidden="true" />
          </span>
        )}
      </span>
    </button>
  );
}

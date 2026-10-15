import { SKILL_TAB_LABELS, type SkillTab, type SkillTabId } from './skill-model.js';

/** 分类页签：选中态是实底反色加粗，不只靠颜色。 */
export function SkillTabs(props: {
  readonly tabs: readonly SkillTab[];
  readonly active: SkillTabId;
  readonly onChange: (id: SkillTabId) => void;
}) {
  return (
    <nav className="skill-tabs" role="tablist" aria-label="技能分类">
      {props.tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          className="skill-tab"
          aria-selected={tab.id === props.active}
          onClick={() => props.onChange(tab.id)}
        >
          {SKILL_TAB_LABELS[tab.id]}
          <em>{tab.count}</em>
        </button>
      ))}
    </nav>
  );
}

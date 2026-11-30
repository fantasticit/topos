import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChartLine, FileText, Sparkles, Timer, ArrowRight } from '@topos/ui/icons.js';
import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { CollectionSearch } from '@topos/ui/shared/ui/CollectionSearch.js';
import { AUTOMATION_TEMPLATES, type AutomationTemplate } from '../model/automation-templates.js';
import styles from './automation-template-page.module.css';

const CATEGORY_ICONS = {
  热门推荐: Sparkles,
  金融投资: ChartLine,
  生活服务: Sparkles,
  学习办公: BookOpen,
};
/** 模板只预填草稿，执行与持久化仍由原编辑器确认。 */
export function AutomationTemplatePage(props: {
  readonly onBack: () => void;
  readonly onSelect: (template: AutomationTemplate) => void;
}) {
  const [query, setQuery] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const templates = AUTOMATION_TEMPLATES.filter((item) =>
    `${item.name} ${item.description} ${item.category}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  const categories = [...new Set(templates.map((item) => item.category))];
  return (
    <section
      className={styles.page}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          props.onBack();
        }
      }}
    >
      <div className={styles.backRow}>
        <BackButton onClick={props.onBack}>返回自动化</BackButton>
      </div>
      <header className={styles.header}>
        <Timer size={18} strokeWidth={1.75} />
        <h1 tabIndex={-1} ref={heading}>
          任务模板
        </h1>
        <CollectionSearch
          label="搜索任务模板"
          query={query}
          onQuery={setQuery}
          presentation="field"
        />
      </header>
      <div className={styles.content}>
        {categories.map((category) => (
          <section key={category} className={styles.group}>
            <h2>{category}</h2>
            <div className={styles.grid}>
              {templates
                .filter((item) => item.category === category)
                .map((item) => {
                  const Glyph = CATEGORY_ICONS[category] ?? FileText;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      data-automation-template={item.id}
                      data-wallpaper-surface
                      className={styles.card}
                      onClick={() => props.onSelect(item)}
                    >
                      <span className={styles.name}>
                        <span className={styles.icon}>
                          <Glyph size={13} strokeWidth={1.8} />
                        </span>
                        <strong>{item.name}</strong>
                      </span>
                      <span className={styles.description}>{item.description}</span>
                      <span className={styles.schedule}>
                        <Timer size={10} strokeWidth={1.8} />
                        {scheduleOf(item)}
                      </span>
                      <span className={styles.useTemplate}>
                        使用模板 <ArrowRight size={14} />
                      </span>
                    </button>
                  );
                })}
            </div>
          </section>
        ))}
        {templates.length === 0 ? <p role="status">没有符合条件的模板，请调整搜索条件。</p> : null}
      </div>
    </section>
  );
}
function scheduleOf({ draft }: AutomationTemplate): string {
  const time = `${String(draft.hour ?? '0').padStart(2, '0')}:${String(draft.minute ?? '0').padStart(2, '0')}`;
  if (draft.calendarUnit === 'weekly') {
    return `每周${['日', '一', '二', '三', '四', '五', '六'][draft.weekday ?? 0]} ${time}`;
  }
  return `每天 ${time}`;
}

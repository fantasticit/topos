import { ChevronRight } from '@topos/ui/icons.js';
import { SkillCatalogIcon } from './SkillCatalogIcon.js';
import type { LibraryItem } from './library-client.js';
import { CATEGORY_LABELS } from './library-client.js';

export function SkillCatalogCards(props: {
  readonly items: readonly LibraryItem[];
  readonly onSelect: (item: LibraryItem) => void;
  readonly publicCatalog: boolean;
  readonly sourceFilter: string;
}) {
  if (props.publicCatalog && !['all', 'local-catalog'].includes(props.sourceFilter)) {
    return null;
  }
  if (props.items.length === 0) {
    return props.publicCatalog && props.sourceFilter === 'local-catalog' ? (
      <p role="status">此范围暂无随附或导入的技能。</p>
    ) : null;
  }
  return (
    <section className="skill-hub-catalog">
      {props.publicCatalog ? <h3>随附和已导入</h3> : null}
      <div className="skill-hub-grid">
        {props.items.map((item) => (
          <button
            type="button"
            className="skill-resource-card"
            data-wallpaper-surface
            key={JSON.stringify(item.resource)}
            onClick={() => props.onSelect(item)}
          >
            <span className="skill-resource-heading">
              <SkillCatalogIcon item={item} />
              <strong>{item.displayName}</strong>
              {item.categories?.length ? (
                <span className="skill-resource-category">
                  {CATEGORY_LABELS[item.categories[0]!] ?? '其他'}
                </span>
              ) : null}
            </span>
            {item.description ? (
              <span className="skill-resource-description">{item.description}</span>
            ) : null}
            <span className="skill-resource-footer">
              <span className="skill-resource-meta">{sourceLabel(item)}</span>
              <ChevronRight size={15} strokeWidth={1.8} aria-hidden="true" />
            </span>
            {item.author !== undefined || item.version !== undefined || item.enabled === false ? (
              <span className="skill-resource-meta">
                {item.author === undefined ? null : <span>{item.author}</span>}
                {item.version === undefined ? null : <span>{item.version}</span>}
                {item.enabled === false ? <span>已停用</span> : null}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </section>
  );
}

function sourceLabel(item: LibraryItem) {
  if (item.resource.kind === 'catalog') {
    return item.source?.catalogTitle ?? '公开目录';
  }
  return { builtin: '随附', user: '全局', workspace: '工作区' }[item.resource.origin];
}

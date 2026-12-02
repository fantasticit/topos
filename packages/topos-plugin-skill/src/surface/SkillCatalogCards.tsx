import { SkillResourceCard } from './SkillResourceCard.js';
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
      {props.publicCatalog ? <h3>随附与已导入</h3> : null}
      <div className="skill-hub-grid">
        {props.items.map((item) => (
          <SkillResourceCard
            key={JSON.stringify(item.resource)}
            title={item.displayName}
            description={item.description || '打开说明，阅读技能内容与附带文件。'}
            icon={<SkillCatalogIcon item={item} />}
            category={CATEGORY_LABELS[item.categories?.[0] ?? ''] ?? '其他'}
            metadata={[
              sourceLabel(item),
              item.author,
              item.version,
              item.enabled === false ? '已停用' : undefined,
            ]
              .filter(Boolean)
              .join(' · ')}
            installed={item.resource.kind !== 'catalog'}
            onOpen={() => props.onSelect(item)}
          />
        ))}
      </div>
    </section>
  );
}

function sourceLabel(item: LibraryItem) {
  if (item.resource.kind === 'catalog') {
    return item.source?.catalogId === 'topos-builtin'
      ? '随附'
      : (item.source?.catalogTitle ?? '已导入');
  }
  return { builtin: '随附', user: '全局', workspace: '工作区' }[item.resource.origin];
}

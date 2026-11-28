import { useState } from 'react';
import { BookOpen, Code, Search, Timer, Palette, Shield, Package } from '@topos/ui/icons.js';
import type { LibraryItem } from './library-client.js';

const CATEGORY_ICONS = {
  knowledge: BookOpen,
  development: Code,
  research: Search,
  automation: Timer,
  creative: Palette,
  security: Shield,
  integration: Package,
};
/** 声明图像不可用时仍保留分类或名称标识。 */
export function SkillCatalogIcon({ item }: { readonly item: LibraryItem }) {
  const [failed, setFailed] = useState(false);
  const category = item.categories?.[0];
  const Glyph = CATEGORY_ICONS[category as keyof typeof CATEGORY_ICONS];
  const image = !failed && /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,/u.test(item.icon ?? '');
  let content = Glyph ? (
    <Glyph size={17} strokeWidth={1.75} />
  ) : (
    item.displayName.slice(0, 1).toLocaleUpperCase()
  );
  if (image) {
    content = <img src={item.icon} alt="" onError={() => setFailed(true)} />;
  }
  return (
    <span className="skill-resource-mark" aria-hidden="true">
      {content}
    </span>
  );
}

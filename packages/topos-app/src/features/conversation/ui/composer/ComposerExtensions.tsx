import { Button, Dropdown } from 'antd';
import { Sparkles } from 'lucide-react';
import type { MentionSection } from '@/features/mention-sources/index.js';
import type { Mention } from '@/shared/lib/mention.js';

/** 直接选择已连接来源的快捷能力，不创建没有候选的入口。 */
export function ComposerExtensions({
  sections = [],
  onOpen,
  onPick,
}: {
  sections?: readonly MentionSection[] | undefined;
  onOpen?: (() => void) | undefined;
  onPick: (mention: Mention) => void;
}) {
  const entries = sections.flatMap((section) =>
    section.mentionKind === undefined
      ? []
      : section.candidates.map((candidate) => ({
          kind: section.mentionKind!,
          id: candidate.id,
          label: candidate.label,
        })),
  );
  if (entries.length === 0) {
    return null;
  }
  return (
    <Dropdown
      trigger={['click']}
      onOpenChange={(open) => open && onOpen?.()}
      menu={{
        items: entries.map((entry, index) => ({ key: String(index), label: entry.label })),
        onClick: ({ key }) => {
          const entry = entries[Number(key)];
          if (entry) {
            onPick(entry);
          }
        },
      }}
    >
      <Button type="text" aria-label="快捷能力" icon={<Sparkles size={16} />} />
    </Dropdown>
  );
}

import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import {
  activityAnchorOf,
  useDisabledOwners,
  useLatestCards,
} from '@/features/conversation/ui/transcript/plugin-card-context.js';
import type { Presentation } from '@/shared/lib/presentation.js';

/**
 * 一张自带呈现描述的卡。命名空间插件的卡多带三样处境（焦点作不作数、插件停没停用、
 * 条目锚点），非命名空间的卡与接这一层之前逐字相同。
 */
export function PluginViewCard(props: { row: GuiRow; view: Presentation }) {
  const latest = useLatestCards();
  const disabled = useDisabledOwners();
  const owner = props.row.pluginOwner;
  if (owner === undefined) {
    return <PresentationCard view={props.view} />;
  }
  const newest = latest.get(owner);
  return (
    <PresentationCard
      view={props.view}
      focusHonored={newest === undefined || props.row.viewArrival === newest}
      ownerDisabled={disabled.has(owner)}
      anchorOf={(key) => activityAnchorOf(owner, key)}
      ownerPluginId={owner}
      {...(props.row.viewKey === undefined
        ? {}
        : { cardAnchor: activityAnchorOf(owner, props.row.viewKey) })}
    />
  );
}

import { type ConnectorDefinition } from '@/features/connectors/model/connector-types.js';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';

export function ConnectorProviderIcon(props: { definition: ConnectorDefinition; size: number }) {
  return (
    <ProviderIcon icon={props.definition.icon} provider={props.definition.id} size={props.size} />
  );
}

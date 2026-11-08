import type { ConnectorDefinition } from './types.js';

export function senderModeOf(
  definition: Pick<ConnectorDefinition, 'auth' | 'setup'>,
): 'authenticated-account' | 'allowlist' {
  return (
    definition.setup?.senderMode ??
    (definition.auth === 'qr' ? 'authenticated-account' : 'allowlist')
  );
}

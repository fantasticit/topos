import { createHash } from 'node:crypto';
import type { AutomationOwner } from './host-context.js';

interface PendingResult {
  sessionId: string;
  workspaceId: string;
  bindingId: string;
  inputId: string;
  status?: 'unavailable';
  output?: string;
  reason?: string;
}
function prefix(host: AutomationOwner): string {
  return `users/${host.userId}/connectors/results`;
}
export async function registerAutomationDelivery(
  host: AutomationOwner,
  result: PendingResult,
): Promise<void> {
  const id = createHash('sha256').update(result.inputId).digest('hex');
  await host.process.docs.write(`${prefix(host)}/${id}.json`, JSON.stringify(result));
}
export async function cancelAutomationDelivery(
  host: AutomationOwner,
  inputId: string,
): Promise<void> {
  const id = createHash('sha256').update(inputId).digest('hex');
  await host.process.docs.delete(`${prefix(host)}/${id}.json`);
}

import type { ContextPolicy, ExternalObservation } from './monitor.js';
import { contextReadingOf } from './monitor.js';

export function contextWarning(
  observation: ExternalObservation | undefined,
  policy: ContextPolicy | undefined,
): 'context' | 'estimate' | undefined {
  if (!observation || !policy?.enabled) {
    return undefined;
  }
  const reading = contextReadingOf(observation);
  const capacity = observation.capacity;
  if (
    !capacity ||
    capacity.value <= 0 ||
    capacity.generation !== observation.generation ||
    capacity.instructionId !== observation.instructionId
  ) {
    return undefined;
  }
  if (
    (reading.kind !== 'context' && reading.kind !== 'latest-input') ||
    reading.value === undefined ||
    reading.value / capacity.value < policy.warnRatio
  ) {
    return undefined;
  }
  return reading.kind === 'context' && !reading.estimated ? 'context' : 'estimate';
}

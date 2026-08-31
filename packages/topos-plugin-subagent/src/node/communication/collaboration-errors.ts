import { AssetControlError as HostError } from '../control-facts.js';

export function collaborationRejected(message: string): HostError {
  return new HostError('COLLABORATION_REJECTED', message, { rpcCode: -32_020 });
}

export function collaborationConflict(): HostError {
  return new HostError('COLLABORATION_CONFLICT', '同一消息标识对应了不同的协作消息。', {
    rpcCode: -32_021,
  });
}

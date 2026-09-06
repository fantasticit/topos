import {
  type MemoryProposalSummary,
  type MemoryProposalView,
} from '@/features/memory/model/memory-types.js';

/** 候选的操作由结构化字段决定；正文缺席不等于删除。 */
export function memoryProposalSummaryOf(proposal: MemoryProposalView): MemoryProposalSummary {
  switch (proposal.operation) {
    case 'add':
      return {
        operation: 'add',
        targetId: '',
        ...(proposal.suggested?.text === undefined ? {} : { text: proposal.suggested.text }),
        tags: proposal.suggested?.tags ?? [],
      };
    case 'update':
      return {
        operation: 'update',
        targetId: proposal.target?.id ?? '',
        ...(proposal.suggested?.text === undefined ? {} : { text: proposal.suggested.text }),
        tags: proposal.suggested?.tags ?? [],
      };
    case 'remove':
      return { operation: 'remove', targetId: proposal.target?.id ?? '', tags: [] };
  }
}

/** 与请求预算使用同一估算器。 */
export {
  ASCII_CHARS_PER_TOKEN,
  TOKENS_PER_WIDE_CHAR,
  MESSAGE_OVERHEAD_TOKENS,
  IMAGE_BLOCK_TOKENS,
  estimateContextTokens,
} from '@topos/core/extension';
export type { EstimatableMessage, TokenEstimate } from '@topos/core/extension';

import { randomSurfaceId } from './random-id.js';

/** 独立bundle各有自己的React计数器；跨保留root的可访问ID不能只靠模块内计数。 */
export function surfaceRootOptions(): { readonly identifierPrefix: string } {
  return { identifierPrefix: `surface-${randomSurfaceId()}-` };
}

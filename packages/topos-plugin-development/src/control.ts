import { checkouts } from './node/checkouts.js';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution } from '@topos/plugin-node-api';
import { exclusiveRepository } from './node/git-runner.js';
import { mutateRepository, repositoryStatus } from './node/repository.js';
import { safety } from './node/safety.js';
export const DEVELOPMENT_METHODS = [
  'checkout.create',
  'checkout.inspect',
  'checkout.acquire',
  'checkout.release-lease',
  'checkout.release',
  'repository.status',
  'repository.stage',
  'repository.unstage',
  'repository.commit',
  'savepoint.create',
  'savepoint.preview',
  'savepoint.restore',
] as const;
export const developmentControl = controlContribution(
  DEVELOPMENT_METHODS,
  async (context, method, params) => {
    const workspaceId = requiredString(params, 'workspaceId');
    if (method === 'repository.status') {
      return repositoryStatus(context, workspaceId);
    }
    if (!DEVELOPMENT_METHODS.includes(method as (typeof DEVELOPMENT_METHODS)[number])) {
      throw new ControlError('UNKNOWN_METHOD', '当前仓库操作不可用。');
    }
    return exclusiveRepository<unknown>(context, workspaceId, async () => {
      if (method.startsWith('checkout.')) {
        return checkouts(context, method, workspaceId, params);
      }
      return method.startsWith('savepoint.')
        ? safety(context, method, workspaceId, params)
        : mutateRepository(context, method, workspaceId, params);
    });
  },
  { dataScope: 'user' },
);

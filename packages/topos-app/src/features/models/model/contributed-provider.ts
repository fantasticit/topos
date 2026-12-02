import type { ModelProviderDeclaration } from '@topos/plugin-contract';

export interface ContributedProvider extends ModelProviderDeclaration {
  readonly available: boolean;
}

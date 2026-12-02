export {
  COMMAND_REJECTION_CODES,
  NO_PLUGIN_COMMANDS,
  failedReadAfter,
  type CommandRejectionCode,
  type PluginCommandListing,
  type PluginCommandsRead,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/plugin-command.js';
export {
  rejectionReasonOf,
  UNKNOWN_PLUGIN_TITLE,
  type RejectionParty,
  type RejectionPlacement,
  type ShownRejection,
} from '@/features/capabilities/model/command-rejection.js';

export type { PluginCatalogRow } from './plugin-catalog.js';
export { declaresConnection } from './plugin-catalog.js';

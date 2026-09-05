import type {
  UploadFile,
  UploadFilePath,
} from '@/features/conversation/model/composer/attachments.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import type { SandboxChoice } from '@/shared/lib/slash.js';
/** 输入区只接收自己消费的状态与操作。导航意图由应用装配解释。 */
export interface ComposerState {
  readonly workspaceId: string;
  readonly currentSessionId: string | null;
  readonly sandboxMode: SandboxChoice;
  readonly pendingSkill: string;
  readonly pendingPrompt: string;
  readonly composerSendShortcut: ComposerSendShortcut;
  readonly appShortcuts: { readonly stopGeneration: string };
}
export type ComposerAction =
  | { readonly type: 'workspace'; readonly workspaceId: string }
  | { readonly type: 'sandbox'; readonly sandboxMode: SandboxChoice }
  | { readonly type: 'compose-skill'; readonly skill: string }
  | {
      readonly type: 'compose-prompt';
      readonly text: string;
      readonly keepRoute?: true | undefined;
    }
  | { readonly type: 'composer-send-shortcut'; readonly shortcut: ComposerSendShortcut }
  | { readonly type: 'open-settings'; readonly pane?: 'appearance' | 'model' }
  | { readonly type: 'route'; readonly route: 'expert-skills' };
export interface ComposerUploads {
  readonly uploadFile: UploadFile;
  readonly uploadFilePath: UploadFilePath;
}

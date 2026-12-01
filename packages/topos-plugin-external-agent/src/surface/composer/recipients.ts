/**
 * 输入框扩展里「这一句交给哪一位、在哪个目录里干」那几格（本插件自己的状态，平台不认识）。
 */
export interface ComposerRecipient {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly unavailableReason?: string | undefined;
  readonly aliases?: readonly string[];
  readonly provider?: 'codex' | 'claude' | 'gemini' | 'antigravity' | undefined;
}

export interface ComposerRecipients {
  readonly status?: 'loading' | 'ready' | 'failed';
  readonly problem?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly projectLocked?: boolean;
  readonly initial?: ComposerRecipient | undefined;
  readonly options: readonly ComposerRecipient[];
  readonly project: string;
  readonly onProjectChange: (project: string) => void;
  readonly onOpen: () => void;
  readonly onConfigure: () => void;
}

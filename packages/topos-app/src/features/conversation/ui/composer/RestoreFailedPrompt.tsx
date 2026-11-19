import { Button } from '@topos/ui/controls.js';
import { ArrowCounterClockwise } from '@phosphor-icons/react';

export function RestoreFailedPrompt(props: {
  readonly prompt: string | undefined;
  readonly available: boolean;
  readonly onRestore: (text: string) => void;
}) {
  const prompt = props.prompt;
  if (prompt === undefined || !props.available) {
    return null;
  }
  return (
    <Button
      type="text"
      size="small"
      icon={<ArrowCounterClockwise size={14} />}
      onClick={() => props.onRestore(prompt)}
    >
      恢复上次指令
    </Button>
  );
}

export function canRestoreFailedPrompt(
  draft: string,
  uploadCount: number,
  locked: boolean,
): boolean {
  return !locked && uploadCount === 0 && draft.trim() === '';
}

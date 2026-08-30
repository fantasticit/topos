export interface UiMessageEditorInput {
  readonly text: string;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly editable?: boolean | undefined;
  readonly submitOnEnter?: boolean | undefined;
  readonly onChange: (text: string) => void;
  readonly onSubmit?: (() => void) | undefined;
  readonly onKey?: ((event: KeyboardEvent) => boolean) | undefined;
  readonly onReady?: (() => void) | undefined;
}

export interface UiMessageEditorHandle {
  update(input: UiMessageEditorInput): void;
  focus(): void;
  setText(text: string): void;
  dispose(): void;
}
export interface UiMessageEditor {
  mount(container: HTMLElement, input: UiMessageEditorInput): UiMessageEditorHandle;
}

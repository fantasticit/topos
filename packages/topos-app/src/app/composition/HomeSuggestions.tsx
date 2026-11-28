import { ActionButton } from '@topos/ui/v6.js';
import { useTaskRuntime } from '@/features/conversation/index.js';
import { useHomeSuggestions } from '@/features/preferences/index.js';
import { HOME_PROMPT_TEMPLATES } from './home-prompt-templates.js';
import styles from './launchpad-v6.module.css';

export function LaunchpadSuggestions() {
  const runtime = useTaskRuntime();
  const preference = useHomeSuggestions();
  if (preference.hidden) {
    return null;
  }
  const suggestions = HOME_PROMPT_TEMPLATES.slice(0, 4);
  return (
    <div className={styles.suggestions}>
      {suggestions.map(({ label, prompt, Icon }) => (
        <ActionButton
          icon={<Icon size={16} strokeWidth={2} />}
          emphasis="tool"
          key={label}
          title={prompt}
          onClick={() => runtime.prefill(prompt)}
        >
          {label}
        </ActionButton>
      ))}
    </div>
  );
}

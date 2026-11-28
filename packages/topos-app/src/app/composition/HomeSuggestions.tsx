import { useState } from 'react';
import { Shuffle, X } from 'lucide-react';
import { ActionButton } from '@topos/ui/v6.js';
import { useTaskRuntime } from '@/features/conversation/index.js';
import { useHomeSuggestions } from '@/features/preferences/index.js';
import { HOME_PROMPT_TEMPLATES } from './home-prompt-templates.js';
import styles from './launchpad-v6.module.css';

export function LaunchpadSuggestions() {
  const runtime = useTaskRuntime();
  const preference = useHomeSuggestions();
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  if (preference.hidden) {
    return null;
  }
  const suggestions = HOME_PROMPT_TEMPLATES.slice(offset, offset + 4);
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
      <div className={styles.suggestionActions}>
        <ActionButton
          emphasis="tool"
          icon={<Shuffle size={11} strokeWidth={2} />}
          onClick={() => setOffset((current) => (current + 4) % HOME_PROMPT_TEMPLATES.length)}
        >
          换一批
        </ActionButton>
        <ActionButton
          emphasis="tool"
          icon={<X size={11} strokeWidth={2} />}
          onClick={() => {
            try {
              preference.setHidden(true);
            } catch {
              setError('显示偏好未能保存，请检查本机存储权限后重试。');
            }
          }}
        >
          不再显示
        </ActionButton>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

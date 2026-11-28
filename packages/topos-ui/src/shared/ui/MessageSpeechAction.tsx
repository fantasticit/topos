import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { Square, Volume2 } from 'lucide-react';

/** 只在当前 WebView 提供真实语音合成时显示；离开消息即停止本次朗读。 */
export function MessageSpeechAction({ text }: { text: string | (() => string) }) {
  const [speaking, setSpeaking] = useState(false);
  const utterance = useRef<SpeechSynthesisUtterance | undefined>(undefined);
  useEffect(
    () => () => {
      if (utterance.current) {
        window.speechSynthesis?.cancel();
      }
    },
    [],
  );
  if (
    typeof window === 'undefined' ||
    !window.speechSynthesis ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return null;
  }
  return (
    <Button
      type="text"
      aria-label={speaking ? '停止朗读' : '朗读'}
      icon={speaking ? <Square size={14} /> : <Volume2 size={14} />}
      onClick={() => {
        window.speechSynthesis.cancel();
        if (speaking) {
          setSpeaking(false);
          return;
        }
        const next = new SpeechSynthesisUtterance(typeof text === 'function' ? text() : text);
        utterance.current = next;
        next.onend = next.onerror = () => setSpeaking(false);
        window.speechSynthesis.speak(next);
        setSpeaking(true);
      }}
    />
  );
}

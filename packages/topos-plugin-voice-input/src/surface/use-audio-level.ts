import { useEffect, useState } from 'react';

/** 只测量实际输入流，不接扬声器；没有采样能力时保持静态反馈。 */
export function useAudioLevels(stream: MediaStream | undefined) {
  const [levels, setLevels] = useState<readonly number[]>(() => Array(64).fill(0));
  useEffect(() => {
    if (!stream || typeof AudioContext === 'undefined') {
      setLevels(Array(64).fill(0));
      return;
    }
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    void context.resume().catch(() => undefined);
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    let last = 0;
    const sample = (time: number) => {
      if (time - last > 80) {
        analyser.getByteTimeDomainData(samples);
        const energy = samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0);
        const level = Math.min(1, Math.sqrt(energy / samples.length) * 5);
        setLevels((history) => [...history.slice(1), level]);
        last = time;
      }
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void context.close().catch(() => undefined);
    };
  }, [stream]);
  return levels;
}

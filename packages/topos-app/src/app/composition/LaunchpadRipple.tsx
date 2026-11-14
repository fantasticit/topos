import { useEffect, useRef } from 'react';

import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';

import { connectLaunchpadRipple } from './launchpad-ripple.js';
import styles from './launchpad-ripple.module.css';

export function LaunchpadRipple({ reduceMotion }: { reduceMotion?: boolean | undefined }) {
  const systemReducedMotion = usePrefersReducedMotion();
  const reducedMotion = reduceMotion === true || systemReducedMotion;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    return reducedMotion || !canvas ? undefined : connectLaunchpadRipple(canvas);
  }, [reducedMotion]);

  return reducedMotion ? null : (
    <canvas ref={canvasRef} className={styles.ripple} aria-hidden="true" data-launchpad-ripple />
  );
}

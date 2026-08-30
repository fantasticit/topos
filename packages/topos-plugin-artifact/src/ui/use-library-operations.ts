import { useEffect, useRef, useState } from 'react';
import type { LibraryRow } from './contracts.js';
import type { RetrievedPayload } from './AppLibrary.js';
import type { ArtifactExplanation } from './library-explain.js';
import { openLibraryRow } from './library-open.js';
type Preview = RetrievedPayload & { id: string; name: string; row: LibraryRow };
export function useLibraryOperations(handlers: {
  onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  onExplain?: ((id: string) => Promise<ArtifactExplanation | undefined>) | undefined;
  onReveal?: ((id: string) => Promise<void>) | undefined;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [explained, setExplained] = useState<ArtifactExplanation | null>(null);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);
  const report = (cause: unknown): void => {
    if (mounted.current) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return {
    preview,
    explained,
    error,
    open(item: LibraryRow): void {
      const request = ++generation.current;
      setError(undefined);
      void openLibraryRow(
        item,
        handlers,
        (value) => {
          if (generation.current === request) {
            setPreview(value === null ? null : { ...value, row: item });
          }
        },
        (value) => {
          if (generation.current === request) {
            setExplained(value);
          }
        },
      ).catch((cause: unknown) => {
        if (generation.current === request) {
          report(cause);
        }
      });
    },
    async reveal(id: string): Promise<void> {
      setError(undefined);
      try {
        await handlers.onReveal?.(id);
      } catch (cause) {
        report(cause);
      }
    },
    closePreview(): void {
      generation.current += 1;
      setPreview(null);
    },
    closeExplained(): void {
      generation.current += 1;
      setExplained(null);
    },
  };
}

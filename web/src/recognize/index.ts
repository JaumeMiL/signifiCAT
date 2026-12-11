import type { LandmarkSource } from '../capture/types';
import type { RecognizedGloss, Recognizer } from '../contracts';

/**
 * Lane A: replace the inside of createRecognizer with the real pipeline
 * (segment by pauses, POST /api/classify). Keep the signature.
 *
 * Until then this placeholder is driven by hand, so the conversation can be built and tested:
 *   window.__pontSign('MAL', 'MAL', 0.9)
 *   window.__pontEndUtterance()
 */
export function createRecognizer(_source: LandmarkSource | null): Recognizer {
  const glossListeners = new Set<(gloss: RecognizedGloss) => void>();
  const endListeners = new Set<() => void>();
  const hooks = window as unknown as {
    __pontSign?: (id: string, label?: string, confidence?: number) => void;
    __pontEndUtterance?: () => void;
  };

  return {
    start() {
      hooks.__pontSign = (id, label = id, confidence = 1) =>
        glossListeners.forEach((listener) => listener({ id, label, confidence }));
      hooks.__pontEndUtterance = () => endListeners.forEach((listener) => listener());
    },
    stop() {
      delete hooks.__pontSign;
      delete hooks.__pontEndUtterance;
    },
    onGloss(listener) {
      glossListeners.add(listener);
      return () => glossListeners.delete(listener);
    },
    onUtteranceEnd(listener) {
      endListeners.add(listener);
      return () => endListeners.delete(listener);
    },
  };
}

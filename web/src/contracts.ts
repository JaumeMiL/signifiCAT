/**
 * What the three lanes promise each other. Change these only by agreement:
 * every lane builds against them from the first minute, using the placeholders
 * in recognize/ and avatar/ until the real implementations land.
 */

export interface GlossToken {
  id: string;
  label: string;
}

export interface RecognizedGloss extends GlossToken {
  /** 0 to 1. The conversation asks for confirmation below its own threshold. */
  confidence: number;
}

/** Lane A provides it, lane C consumes it. */
export interface Recognizer {
  start(): void;
  stop(): void;
  onGloss(listener: (gloss: RecognizedGloss) => void): () => void;
  /** The signer has finished: hands at rest long enough to close the sentence. */
  onUtteranceEnd(listener: () => void): () => void;
}

/** Lane B provides it, lane C consumes it. */
export interface AvatarPlayer {
  /**
   * Signs the tokens in order and resolves when the avatar is back at rest.
   * A gloss without a sign is fingerspelled from its label, or skipped if that is not possible either.
   */
  play(
    tokens: GlossToken[],
    options?: {
      onToken?(index: number): void;
      /** Signing speed: 1 is the signer's own pace, 0.7 slower, 1.3 faster. */
      speed?: number;
    },
  ): Promise<void>;
  stop(): void;
  /** True when this gloss has its own sign, as opposed to being fingerspelled. */
  has(glossId: string): boolean;
  destroy(): void;
}

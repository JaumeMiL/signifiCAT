import type { AvatarPlayer, GlossToken } from '../contracts';
import './styles.css';

const PLACEHOLDER_MS = 900;

/**
 * Lane B: replace the inside of createAvatar with the real signing avatar
 * (clips from GET /api/clips, interpolation between signs, fingerspelling). Keep the signature.
 *
 * Until then this placeholder shows each gloss as text for a moment.
 */
export function createAvatar(container: HTMLElement): AvatarPlayer {
  const stage = document.createElement('div');
  stage.className = 'avatar-placeholder';
  stage.textContent = '·';
  container.append(stage);
  let run = 0;

  return {
    async play(tokens: GlossToken[], options) {
      const mine = ++run;
      for (let index = 0; index < tokens.length; index++) {
        if (mine !== run) return;
        options?.onToken?.(index);
        stage.textContent = tokens[index].label;
        await new Promise((resolve) => setTimeout(resolve, PLACEHOLDER_MS));
      }
      if (mine === run) stage.textContent = '·';
    },
    stop() {
      run++;
      stage.textContent = '·';
    },
    has() {
      return true;
    },
    destroy() {
      run++;
      stage.remove();
    },
  };
}

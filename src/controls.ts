import type { Key, KeyMap } from '@nathacks/slashvibe-react';
import type { Doom } from './doom';

// Doom's key codes (linuxdoom doomdef.h).
const DOOM_KEY = {
  up: 0xad,
  down: 0xaf,
  left: 0xac,
  right: 0xae,
  enter: 13,
  escape: 27,
  space: 32,
  rightCtrl: 0x80 + 0x1d,
  y: 'y'.charCodeAt(0),
};

type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

const ARROWS: Record<Direction, number> = {
  UP: DOOM_KEY.up,
  DOWN: DOOM_KEY.down,
  LEFT: DOOM_KEY.left,
  RIGHT: DOOM_KEY.right,
};

// ENTER fires in the game, selects in menus and answers "yes" to Doom's prompts.
const BUTTONS: Partial<Record<Key, number[]>> = {
  KEY2: [DOOM_KEY.enter, DOOM_KEY.rightCtrl, DOOM_KEY.y],
  KEY1: [DOOM_KEY.space],
  KEY3: [DOOM_KEY.escape],
};

// The controller can report the stick centered for an instant while it rolls from one side to another,
// or while a button is down: in the game a center only counts once it lasts this long with no button held.
const CENTER_DELAY_MS = 120;

/**
 * The joystick has five positions (center, up, down, left, right), never a diagonal. In the game:
 * - UP / DOWN walk forward / back,
 * - LEFT / RIGHT turn; rolled there from UP or DOWN, the walk goes on,
 * - back to the center stops everything.
 * Buttons only press their own keys: they never start or stop a move.
 * In menus the stick is plain arrow keys.
 */
export function createControls(doom: Pick<Doom, 'key' | 'inGame'>): KeyMap {
  let stick: Direction | null = null;
  let walkKey: number | null = null;
  let turnKey: number | null = null;
  let buttonsDown = 0;
  let centerTimer: ReturnType<typeof setTimeout> | undefined;

  // Swaps the key Doom holds for `next` (or none) and returns what it now holds.
  function swap(held: number | null, next: number | null): number | null {
    if (held === next) {
      return held;
    }

    if (held !== null) {
      doom.key(false, held);
    }

    if (next !== null) {
      doom.key(true, next);
    }

    return next;
  }

  function hold(walk: number | null, turn: number | null) {
    walkKey = swap(walkKey, walk);
    turnKey = swap(turnKey, turn);
  }

  function stopWhenCentered() {
    clearTimeout(centerTimer);

    centerTimer = setTimeout(() => {
      if (stick === null && buttonsDown === 0) {
        hold(null, null);
      }
    }, CENTER_DELAY_MS);
  }

  function push(direction: Direction) {
    stick = direction;
    clearTimeout(centerTimer);

    // In menus every push is a fresh key press, so the cursor moves on each one.
    if (!doom.inGame()) {
      hold(null, null);
    }

    const arrow = ARROWS[direction];

    if (direction === 'UP' || direction === 'DOWN') {
      hold(arrow, null);
    } else {
      hold(walkKey, arrow);
    }
  }

  function letGo(direction: Direction) {
    // Two arrows held on a keyboard (browser preview): only the last one pushed moves the stick.
    if (stick !== direction) {
      return;
    }

    stick = null;

    if (doom.inGame()) {
      stopWhenCentered();
    } else {
      hold(null, null);
    }
  }

  function button(codes: number[]) {
    return {
      onDown() {
        buttonsDown += 1;
        codes.forEach((code) => doom.key(true, code));
      },

      onUp() {
        buttonsDown = Math.max(0, buttonsDown - 1);
        codes.forEach((code) => doom.key(false, code));

        // A center reported while the button was down applies now.
        if (buttonsDown === 0 && stick === null) {
          stopWhenCentered();
        }
      },
    };
  }

  const map: KeyMap = {};

  for (const direction of Object.keys(ARROWS) as Direction[]) {
    map[direction] = { onDown: () => push(direction), onUp: () => letGo(direction) };
  }

  for (const [key, codes] of Object.entries(BUTTONS)) {
    map[key as Key] = button(codes);
  }

  return map;
}

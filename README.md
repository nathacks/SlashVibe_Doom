# DOOM for SlashVibe

id Software's [DOOM](https://github.com/id-software/doom) (linuxdoom-1.10) on the SlashVibe device,
drawn with [`@nathacks/slashvibe-react`](https://www.npmjs.com/package/@nathacks/slashvibe-react).

```
linuxdoom-1.10 + doom/i_slashvibe.c → wasm32 (src/doom.wasm) → 320×200 indexed frame → PNG → <img> → slashvibe-react → device
```

The C code runs as WebAssembly inside the plugin: `doom/i_slashvibe.c` replaces the X11, sound, network
and `main` files; `src/doom.ts` gives it a small in-memory WASI and ticks it 35 times a second.
wasm32 is on purpose: linuxdoom stores pointers in `int` and breaks on 64-bit.

## Controls

| Device    | DOOM                                     |
| --------- | ---------------------------------------- |
| joystick  | UP / DOWN walk, LEFT / RIGHT turn; menus |
| **ENTER** | fire; select in menus; "yes" in prompts  |
| **VOICE** | use (open doors, switches)               |
| **STOP**  | menu (Escape)                            |

The joystick sends one direction at a time: UP / DOWN walk, LEFT / RIGHT turn in place, and a new direction
replaces the previous one. Back in the center stops the move. Buttons never start or stop a move.

## Commands

```sh
bun install
bun run build:wasm   # rebuild src/doom.wasm (downloads DOOM source, wasi-sdk, Freedoom into .cache/)
bun run build        # dist/doom, a Bun executable (--engine=node for main.js)
bun run sync         # build and install into ~/.slashvibe/plugins/doom
bun test             # boots Doom, starts a game, renders a device frame
bun run smoke        # the built plugin draws frames as the app starts it
```

## Game data and licenses

The plugin ships [Freedoom](https://freedoom.github.io) phase 1 (`wad/freedoom1.wad`, BSD, see `wad/COPYING.txt`).
Set **Your own IWAD file** in the plugin settings to play your `doom.wad` / `doom2.wad`.
The DOOM source code is GPL-2.0, so this plugin is GPL-2.0 as well.

Not done: sound and music (silent), saves and settings are not kept between runs.

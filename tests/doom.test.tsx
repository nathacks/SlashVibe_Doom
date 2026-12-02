import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { type Key, KeyRouter } from '@nathacks/slashvibe-react';
import { createHeadlessHost, initRasterForDev, renderHeadless } from '@nathacks/slashvibe-react/dev';
import { createControls } from '../src/controls';
import { DoomScreen } from '../src/DoomScreen';
import { AUDIO_CHUNK_BYTES, AUDIO_RATE, createDoom, iwadName } from '../src/doom';

const TIC_MS = 1000 / 35;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('iwadName maps a WAD file to a name Doom recognises', () => {
  expect(iwadName('DOOM2.WAD')).toBe('doom2.wad');
  expect(iwadName('freedoom2.wad')).toBe('doom2.wad');
  expect(iwadName('freedoom1.wad')).toBe('doom.wad');
});

function recordControls() {
  const events: string[] = [];
  const state = { inGame: true };
  const keys = new KeyRouter();

  keys.register(
    createControls({
      key: (pressed, code) => events.push(`${pressed ? 'down' : 'up'} ${code}`),
      inGame: () => state.inGame,
    }),
  );

  const tap = (key: Key) => {
    keys.press(key);
    keys.release(key);
  };

  return { events, state, keys, tap };
}

const AFTER_GRACE_MS = 200;

// The device sends one stick position at a time: moving it releases the old direction, then pushes the new one.
function roll(keys: KeyRouter, from: Key, to: Key) {
  keys.release(from);
  keys.press(to);
}

test('letting go of the stick stops the walk and the turn', async () => {
  const { events, keys } = recordControls();

  keys.press('UP');
  roll(keys, 'UP', 'LEFT');
  keys.release('LEFT');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 173', 'up 173', 'down 172', 'up 172']);
});

test('rolling from a walk to the side stops the walk and turns in place', async () => {
  const { events, keys } = recordControls();

  keys.press('DOWN');
  roll(keys, 'DOWN', 'RIGHT');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 175', 'up 175', 'down 174']);

  roll(keys, 'RIGHT', 'DOWN');
  keys.release('DOWN');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 175', 'up 175', 'down 174', 'down 175', 'up 174', 'up 175']);
});

test('UP and DOWN swap the walk, a side push alone turns in place', async () => {
  const { events, keys, tap } = recordControls();

  keys.press('UP');
  roll(keys, 'UP', 'DOWN');
  keys.release('DOWN');
  await sleep(AFTER_GRACE_MS);
  tap('LEFT');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 173', 'up 173', 'down 175', 'up 175', 'down 172', 'up 172']);
});

test('turning in place, a push to UP walks and stops the turn', async () => {
  const { events, keys } = recordControls();

  keys.press('LEFT');
  roll(keys, 'LEFT', 'UP');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 172', 'down 173', 'up 172']);
});

test('a button never starts or stops a walk', async () => {
  const { events, keys, tap } = recordControls();

  keys.press('UP');
  tap('KEY1');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 173', 'down 32', 'up 32']);
});

test('a button never stops a turn, even if the controller centers the stick meanwhile', async () => {
  const { events, keys } = recordControls();

  keys.press('LEFT');
  keys.press('KEY2');
  keys.release('LEFT');
  await sleep(AFTER_GRACE_MS);
  keys.release('KEY2');
  keys.press('LEFT');
  await sleep(AFTER_GRACE_MS);

  expect(events).toEqual(['down 172', 'down 13', 'down 157', 'down 121', 'up 13', 'up 157', 'up 121']);

  keys.release('LEFT');
  await sleep(AFTER_GRACE_MS);

  expect(events.at(-1)).toBe('up 172');
});

test('in a menu the joystick is plain arrows, and a walk in progress stops', () => {
  const { events, state, tap } = recordControls();

  tap('UP');
  state.inGame = false;
  tap('UP');
  tap('UP');

  expect(events).toEqual(['down 173', 'up 173', 'down 173', 'up 173', 'down 173', 'up 173']);
});

test('Doom boots Freedoom, draws frames and reaches the device screen', async () => {
  const logs: string[] = [];
  const audio: Uint8Array[] = [];
  const doom = createDoom({
    wasm: readFileSync('src/doom.wasm'),
    wad: readFileSync('wad/freedoom1.wad'),
    wadName: 'freedoom1.wad',
    log: (message) => logs.push(message),
    audio: (pcm) => audio.push(pcm),
  });

  await initRasterForDev();
  const host = createHeadlessHost();
  const startedAt = performance.now();
  const screen = renderHeadless(<DoomScreen doom={doom} />, host);

  // Title, then ESC opens the menu and ENTER starts a new game.
  await sleep(TIC_MS * 40);
  const title = doom.frame();

  host.keys.press('KEY3');
  host.keys.release('KEY3');
  for (let press = 0; press < 3; press++) {
    await sleep(TIC_MS * 8);
    host.keys.press('KEY2');
    host.keys.release('KEY2');
  }
  await sleep(TIC_MS * 40);

  const jpeg = await screen.jpeg();
  writeFileSync(`${process.env.TMPDIR ?? '/tmp'}/doom-frame.jpg`, jpeg);
  doom.stop();
  const elapsedMs = performance.now() - startedAt;

  expect(doom.error()).toBeNull();
  expect(title).toStartWith('data:image/png;base64,');
  expect(doom.frame()).not.toBe(title);
  expect(logs.join('\n')).toContain('V_Init');

  // The menu keys play sounds. Audio never runs ahead of wall time (+40 ms lead), else the speaker lags more and more;
  // the new-game wipe blocks ~1 s and its backlog is dropped.
  const samples = audio.flatMap((pcm) => [...new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)]);
  expect((samples.length * 1000) / AUDIO_RATE).toBeLessThanOrEqual(elapsedMs + 60);
  expect(samples.length).toBeGreaterThan(AUDIO_RATE);
  expect(samples.some((sample) => sample !== 0)).toBe(true);
  expect(audio.every((pcm) => pcm.length % AUDIO_CHUNK_BYTES === 0)).toBe(true);
}, 30000);

test('E2M1 renders: its start puts the view on a wall vertex', async () => {
  const doom = createDoom({
    wasm: readFileSync('src/doom.wasm'),
    wad: readFileSync('wad/freedoom1.wad'),
    wadName: 'freedoom1.wad',
    log: () => {},
  });
  const tap = (code: number) => {
    doom.key(true, code);
    doom.key(false, code);
  };

  doom.start();
  await sleep(TIC_MS * 40);
  tap(27);
  for (let press = 0; press < 3; press++) {
    await sleep(TIC_MS * 8);
    tap(13);
  }
  await sleep(TIC_MS * 40);
  for (const character of 'idclev21') {
    tap(character.charCodeAt(0));
  }
  await sleep(TIC_MS * 40);
  doom.stop();

  expect(doom.error()).toBeNull();
  expect(doom.inGame()).toBeTrue();
}, 30000);

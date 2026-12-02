import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runPlugin } from '@nathacks/slashvibe-react/node';
import sv from 'slashvibe';
import { DoomScreen } from './DoomScreen';
import { AUDIO_CHUNK_BYTES, createDoom } from './doom';

function pluginDir(): string {
  const script = process.argv[1] ?? '';

  // A compiled Bun plugin runs from a virtual file system: its files sit next to the executable.
  const compiled = script.startsWith('/$bunfs/') || script.includes('~BUN');

  return compiled ? path.dirname(process.execPath) : path.dirname(script);
}

runPlugin(
  (host) => {
    const assets = path.join(pluginDir(), 'assets');
    const customWad = String(host.config.get('doom.wad') ?? '').trim();
    const wadPath = customWad || path.join(assets, 'freedoom1.wad');

    const doom = createDoom({
      wasm: readFileSync(path.join(assets, 'doom.wasm')),
      wad: readFileSync(wadPath),
      wadName: path.basename(wadPath),
      log: (message, level) => host.log(message, level),
      // Not host.playSpeaker: its 20 ms setInterval runs ~30% slow under the game loop, so audio lags and starves.
      audio: (pcm) => {
        if (!host.visible.get()) {
          return;
        }

        for (let offset = 0; offset < pcm.length; offset += AUDIO_CHUNK_BYTES) {
          sv.device.sendSpeaker(pcm.subarray(offset, offset + AUDIO_CHUNK_BYTES));
        }
      },
    });

    return { element: <DoomScreen doom={doom} />, stop: () => doom.stop() };
  },
  { fps: 30 },
);

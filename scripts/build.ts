import { cpSync } from 'node:fs';
import path from 'node:path';
import { buildPlugin } from '@nathacks/slashvibe-react/build';

// A self-contained Bun executable by default; --engine=node builds main.js for the user's Node instead.
const engineFlag = process.argv.find((argument) => argument.startsWith('--engine='));
const engine = engineFlag?.slice('--engine='.length) === 'node' ? 'node' : 'bun';

const plugins = await buildPlugin({
  name: 'doom',
  entry: 'src/plugin.tsx',
  manifest: 'manifest.json',
  engine,
});

for (const plugin of plugins) {
  const assets = path.join(plugin.dir, 'assets');

  cpSync('src/doom.wasm', path.join(assets, 'doom.wasm'));
  cpSync('wad/freedoom1.wad', path.join(assets, 'freedoom1.wad'));
  cpSync('wad/COPYING.txt', path.join(assets, 'FREEDOOM-COPYING.txt'));

  console.log(`built ${plugin.dir} (${engine}, ${plugin.target})`);
}

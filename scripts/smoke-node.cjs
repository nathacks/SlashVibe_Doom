const { spawn } = require('node:child_process');
const path = require('node:path');
const { startWsServer } = require('../../SlashVibe_APP/sdk/node/test/helpers/ws-server.js');

const PLUGIN_DIR = path.join(__dirname, '..', 'dist', 'doom');
const RUN_MS = 6000;
const MIN_FRAMES = 2;

const DISPLAY = {
  op: 'displayStarted',
  width: 480,
  height: 800,
  logicalWidth: 800,
  logicalHeight: 480,
  format: 'jpeg',
  maxFrameBytes: 524288,
  fps: 15,
};

function pluginCommand() {
  // The manifest says how the app starts the plugin: main.js under Node, or the Bun executable.
  const { entry } = require(path.join(PLUGIN_DIR, 'manifest.json'));
  const entryPath = path.join(PLUGIN_DIR, entry);

  if (entry.endsWith('.js')) {
    return ['node', entryPath];
  }

  return [entryPath];
}

async function main() {
  let frames = 0;
  let errors = '';

  const server = await startWsServer({
    onFrame(_connection, frame) {
      if (frame.kind === 'binary') {
        frames += 1;
        return;
      }

      const message = frame.json;

      if (message?.op === 'hello') {
        server.send({ op: 'helloAck', protocolVersion: 1, capabilities: ['display', 'input', 'mic', 'speaker', 'page', 'view'] });
      }

      if (message?.op === 'displayStart') {
        server.send(DISPLAY);
      }
    },
  });

  const [command, ...args] = pluginCommand();
  const child = spawn(command, args, {
    cwd: PLUGIN_DIR,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASHVIBE_PLUGIN_WS_URL: server.url, SLASHVIBE_PLUGIN_TOKEN: 'smoke' },
  });

  child.stderr.on('data', (chunk) => {
    errors += chunk;
  });

  setTimeout(() => {
    child.kill();

    const ok = frames >= MIN_FRAMES && !/\[error\]/.test(errors);
    const details = errors ? `\n${errors}` : '';

    console.log(`${ok ? 'ok' : 'FAILED'}: ${frames} frames in ${RUN_MS / 1000} s${details}`);
    process.exit(ok ? 0 : 1);
  }, RUN_MS);
}

main();

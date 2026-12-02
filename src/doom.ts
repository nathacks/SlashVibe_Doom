import { encodeIndexedPng } from './png';

export interface DoomOptions {
  wasm: Uint8Array<ArrayBuffer>;
  wad: Uint8Array;
  wadName: string;
  log: (message: string, level?: 'info' | 'warn' | 'error') => void;
  // Signed 16-bit little-endian mono PCM at AUDIO_RATE, whole AUDIO_CHUNK_BYTES chunks, one call per tic.
  audio?: (pcm: Uint8Array) => void;
}

export interface Doom {
  key(pressed: boolean, code: number): void;
  inGame(): boolean;
  start(): void;
  stop(): void;
  subscribe(listener: () => void): () => void;
  frame(): string | null;
  error(): string | null;
}

interface DoomExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  doom_init(): void;
  doom_tick(): void;
  doom_key(pressed: number, key: number): void;
  doom_in_game(): number;
  doom_screen(): number;
  doom_palette(): number;
  doom_frame(): number;
  doom_audio(count: number): number;
}

interface OpenFile {
  data: Uint8Array;
  position: number;
}

class DoomExit extends Error {
  constructor(readonly code: number) {
    super(`doom exited with code ${code}`);
  }
}

const SCREEN_WIDTH = 320;
const SCREEN_HEIGHT = 200;
const TIC_MS = 1000 / 35;
export const AUDIO_RATE = 32000;
// The device speaker takes 20 ms chunks; a partial one gets padded with silence.
const AUDIO_CHUNK_MS = 20;
const AUDIO_CHUNK_SAMPLES = (AUDIO_RATE * AUDIO_CHUNK_MS) / 1000;
export const AUDIO_CHUNK_BYTES = AUDIO_CHUNK_SAMPLES * 2;
const AUDIO_LEAD_CHUNKS = 2;
const MAX_AUDIO_CHUNKS = 5;

// The WAD names linuxdoom's IdentifyVersion looks for in its working directory.
const KNOWN_WADS = ['doom2f.wad', 'doom2.wad', 'plutonia.wad', 'tnt.wad', 'doomu.wad', 'doom.wad', 'doom1.wad'];

export function iwadName(fileName: string): string {
  const name = fileName.toLowerCase();

  if (KNOWN_WADS.includes(name)) {
    return name;
  }

  if (name === 'freedoom2.wad') {
    return 'doom2.wad';
  }

  return 'doom.wad';
}

export function createDoom(options: DoomOptions): Doom {
  const module = new WebAssembly.Module(options.wasm);
  const listeners = new Set<() => void>();

  let instance: DoomExports | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let lastFrame = -1;
  let frameUrl: string | null = null;
  let failure: string | null = null;
  let audioAt = 0;

  function notify() {
    for (const listener of listeners) {
      listener();
    }
  }

  function boot() {
    const wasi = createWasi({ [iwadName(options.wadName)]: options.wad }, options.log);
    const created = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi.imports });
    const exports = created.exports as unknown as DoomExports;

    wasi.bind(exports.memory);
    lastFrame = -1;
    instance = exports;

    exports._initialize();
    exports.doom_init();
  }

  function readFrame(exports: DoomExports) {
    const frameNumber = exports.doom_frame();

    if (frameNumber === lastFrame) {
      return;
    }

    lastFrame = frameNumber;

    const memory = new Uint8Array(exports.memory.buffer);
    const pixels = memory.subarray(exports.doom_screen(), exports.doom_screen() + SCREEN_WIDTH * SCREEN_HEIGHT);
    const palette = memory.subarray(exports.doom_palette(), exports.doom_palette() + 768);

    frameUrl = encodeIndexedPng(SCREEN_WIDTH, SCREEN_HEIGHT, pixels, palette);
    notify();
  }

  // Runs Doom until it returns; Quit from the menu restarts it, an error stops it.
  function guarded(step: () => void) {
    try {
      step();
    } catch (error) {
      instance = null;

      if (error instanceof DoomExit && error.code === 0) {
        guarded(boot);
        return;
      }

      failure = error instanceof Error ? error.message : String(error);
      options.log(`doom: ${failure}`, 'error');
      running = false;
      notify();
    }
  }

  // Mixes the 20 ms chunks wall time says are due: the speaker gets real time, whatever the timer jitter.
  function readAudio(exports: DoomExports) {
    if (!options.audio) {
      return;
    }

    const now = performance.now();
    let chunks = Math.floor((now - audioAt) / AUDIO_CHUNK_MS);

    // After a stall, drop the backlog instead of playing late from then on.
    if (chunks > MAX_AUDIO_CHUNKS) {
      chunks = MAX_AUDIO_CHUNKS;
      audioAt = now - chunks * AUDIO_CHUNK_MS;
    }

    if (chunks <= 0) {
      return;
    }

    audioAt += chunks * AUDIO_CHUNK_MS;

    const address = exports.doom_audio(chunks * AUDIO_CHUNK_SAMPLES);
    options.audio(new Uint8Array(exports.memory.buffer, address, chunks * AUDIO_CHUNK_BYTES).slice());
  }

  function scheduleTick() {
    // TryRunTics busy-waits for the next tic: wake just after its boundary so the event loop never spins.
    const untilNextTic = TIC_MS - (performance.now() % TIC_MS) + 1;
    timer = setTimeout(tick, untilNextTic);
  }

  function tick() {
    guarded(() => {
      if (!instance) {
        return;
      }

      instance.doom_tick();
      readAudio(instance);
      readFrame(instance);
    });

    if (running) {
      scheduleTick();
    }
  }

  return {
    key(pressed, code) {
      instance?.doom_key(pressed ? 1 : 0, code);
    },

    inGame: () => instance?.doom_in_game() === 1,

    start() {
      if (running || failure) {
        return;
      }

      running = true;
      audioAt = performance.now() - AUDIO_LEAD_CHUNKS * AUDIO_CHUNK_MS;

      if (!instance) {
        guarded(boot);
      }

      scheduleTick();
    },

    stop() {
      running = false;
      clearTimeout(timer);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    frame: () => frameUrl,
    error: () => failure,
  };
}

// A WASI preview 1 subset: what wasi-libc asks for to run linuxdoom with read-only files in memory.
const SUCCESS = 0;
const ERROR_ACCESS = 2;
const ERROR_BAD_FD = 8;
const ERROR_NOT_FOUND = 44;
const ERROR_NOT_SUPPORTED = 52;

const PREOPEN_FD = 3;
const FILETYPE_CHARACTER_DEVICE = 2;
const FILETYPE_DIRECTORY = 3;
const FILETYPE_REGULAR = 4;
const OPEN_CREATE = 1;
const OPEN_TRUNCATE = 8;
const ALL_RIGHTS = -1n;
const ENVIRONMENT = ['HOME=/'];

function createWasi(files: Record<string, Uint8Array>, log: DoomOptions['log']) {
  const openFiles = new Map<number, OpenFile>();
  const output: Record<number, string> = { 1: '', 2: '' };
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let memory: WebAssembly.Memory;
  let nextFd = PREOPEN_FD + 1;

  const view = () => new DataView(memory.buffer);
  const bytes = () => new Uint8Array(memory.buffer);
  const readString = (pointer: number, length: number) => decoder.decode(bytes().slice(pointer, pointer + length));

  function filePath(pointer: number, length: number): string {
    return readString(pointer, length).replace(/^(\.\/|\/)+/, '');
  }

  function writeStrings(strings: string[], pointersAt: number, bufferAt: number) {
    let offset = bufferAt;

    strings.forEach((text, index) => {
      const encoded = encoder.encode(`${text}\0`);

      view().setUint32(pointersAt + index * 4, offset, true);
      bytes().set(encoded, offset);
      offset += encoded.length;
    });

    return SUCCESS;
  }

  function writeFilestat(at: number, filetype: number, size: number) {
    bytes().fill(0, at, at + 64);
    view().setUint8(at + 16, filetype);
    view().setBigUint64(at + 24, 1n, true);
    view().setBigUint64(at + 32, BigInt(size), true);
  }

  function writeOutput(fd: number, text: string) {
    const lines = (output[fd] + text).split('\n');
    output[fd] = lines.pop() ?? '';

    for (const line of lines) {
      if (line.trim() !== '') {
        log(`doom: ${line}`, 'info');
      }
    }
  }

  const imports = {
    args_sizes_get(countAt: number, sizeAt: number) {
      view().setUint32(countAt, 0, true);
      view().setUint32(sizeAt, 0, true);
      return SUCCESS;
    },

    args_get: () => SUCCESS,

    environ_sizes_get(countAt: number, sizeAt: number) {
      const size = ENVIRONMENT.reduce((total, entry) => total + encoder.encode(entry).length + 1, 0);

      view().setUint32(countAt, ENVIRONMENT.length, true);
      view().setUint32(sizeAt, size, true);
      return SUCCESS;
    },

    environ_get: (pointersAt: number, bufferAt: number) => writeStrings(ENVIRONMENT, pointersAt, bufferAt),

    clock_time_get(clockId: number, _precision: bigint, timeAt: number) {
      const milliseconds = clockId === 0 ? Date.now() : performance.now();

      view().setBigUint64(timeAt, BigInt(Math.round(milliseconds * 1e6)), true);
      return SUCCESS;
    },

    fd_prestat_get(fd: number, at: number) {
      if (fd !== PREOPEN_FD) {
        return ERROR_BAD_FD;
      }

      view().setUint32(at, 0, true);
      view().setUint32(at + 4, 1, true);
      return SUCCESS;
    },

    fd_prestat_dir_name(fd: number, at: number) {
      if (fd !== PREOPEN_FD) {
        return ERROR_BAD_FD;
      }

      bytes()[at] = '/'.charCodeAt(0);
      return SUCCESS;
    },

    fd_fdstat_get(fd: number, at: number) {
      let filetype = FILETYPE_REGULAR;

      if (fd <= 2) {
        filetype = FILETYPE_CHARACTER_DEVICE;
      } else if (fd === PREOPEN_FD) {
        filetype = FILETYPE_DIRECTORY;
      } else if (!openFiles.has(fd)) {
        return ERROR_BAD_FD;
      }

      bytes().fill(0, at, at + 24);
      view().setUint8(at, filetype);
      view().setBigInt64(at + 8, ALL_RIGHTS, true);
      view().setBigInt64(at + 16, ALL_RIGHTS, true);
      return SUCCESS;
    },

    fd_fdstat_set_flags: () => SUCCESS,

    fd_filestat_get(fd: number, at: number) {
      const file = openFiles.get(fd);

      if (!file) {
        return ERROR_BAD_FD;
      }

      writeFilestat(at, FILETYPE_REGULAR, file.data.length);
      return SUCCESS;
    },

    path_filestat_get(_fd: number, _flags: number, pathAt: number, pathLength: number, at: number) {
      const data = files[filePath(pathAt, pathLength)];

      if (!data) {
        return ERROR_NOT_FOUND;
      }

      writeFilestat(at, FILETYPE_REGULAR, data.length);
      return SUCCESS;
    },

    path_open(
      _fd: number,
      _dirFlags: number,
      pathAt: number,
      pathLength: number,
      openFlags: number,
      _rights: bigint,
      _inheriting: bigint,
      _fdFlags: number,
      fdAt: number,
    ) {
      // Saves and settings are not kept: Doom then skips writing them.
      if (openFlags & (OPEN_CREATE | OPEN_TRUNCATE)) {
        return ERROR_ACCESS;
      }

      const data = files[filePath(pathAt, pathLength)];

      if (!data) {
        return ERROR_NOT_FOUND;
      }

      const fd = nextFd;
      nextFd += 1;
      openFiles.set(fd, { data, position: 0 });
      view().setUint32(fdAt, fd, true);
      return SUCCESS;
    },

    fd_read(fd: number, iovecsAt: number, iovecCount: number, readAt: number) {
      const file = openFiles.get(fd);

      if (!file) {
        return ERROR_BAD_FD;
      }

      let total = 0;

      for (let index = 0; index < iovecCount; index++) {
        const target = view().getUint32(iovecsAt + index * 8, true);
        const length = view().getUint32(iovecsAt + index * 8 + 4, true);
        const chunk = file.data.subarray(file.position, file.position + length);

        bytes().set(chunk, target);
        file.position += chunk.length;
        total += chunk.length;
      }

      view().setUint32(readAt, total, true);
      return SUCCESS;
    },

    fd_seek(fd: number, offset: bigint, whence: number, positionAt: number) {
      const file = openFiles.get(fd);

      if (!file) {
        return ERROR_BAD_FD;
      }

      const bases = [0, file.position, file.data.length];
      file.position = bases[whence] + Number(offset);
      view().setBigUint64(positionAt, BigInt(file.position), true);
      return SUCCESS;
    },

    fd_write(fd: number, iovecsAt: number, iovecCount: number, writtenAt: number) {
      if (fd !== 1 && fd !== 2) {
        return ERROR_BAD_FD;
      }

      let total = 0;

      for (let index = 0; index < iovecCount; index++) {
        const source = view().getUint32(iovecsAt + index * 8, true);
        const length = view().getUint32(iovecsAt + index * 8 + 4, true);

        writeOutput(fd, readString(source, length));
        total += length;
      }

      view().setUint32(writtenAt, total, true);
      return SUCCESS;
    },

    fd_close(fd: number) {
      openFiles.delete(fd);
      return SUCCESS;
    },

    path_create_directory: () => ERROR_NOT_SUPPORTED,

    proc_exit(code: number): never {
      throw new DoomExit(code);
    },
  };

  return {
    imports,
    bind(target: WebAssembly.Memory) {
      memory = target;
    },
  };
}

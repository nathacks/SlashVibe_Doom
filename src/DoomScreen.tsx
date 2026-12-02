import { Box, Text, useKeys } from '@nathacks/slashvibe-react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createControls } from './controls';
import type { Doom } from './doom';

export function DoomScreen({ doom }: { doom: Doom }) {
  const frame = useSyncExternalStore(doom.subscribe, doom.frame);
  const error = useSyncExternalStore(doom.subscribe, doom.error);

  const controls = useMemo(() => createControls(doom), [doom]);
  useKeys(controls);

  useEffect(() => {
    doom.start();
    return () => doom.stop();
  }, [doom]);

  return (
    <Box style={{ width: 800, height: 480, background: '#000', alignItems: 'center', justifyContent: 'center' }}>
      {error ? <Text style={{ color: '#f55', fontFamily: 'Geist', fontSize: 24, maxWidth: 720 }}>{error}</Text> : null}
      {!error && frame ? <img src={frame} width={640} height={480} alt="" /> : null}
    </Box>
  );
}

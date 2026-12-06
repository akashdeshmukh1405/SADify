import { extractAudioMetadata } from './audioMetadata';

self.onmessage = async (event: MessageEvent<File>) => {
  try {
    self.postMessage({ metadata: await extractAudioMetadata(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Unreadable audio.' });
  }
};

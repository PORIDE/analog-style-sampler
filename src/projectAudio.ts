// Save original encoded audio, not the larger decoded Web Audio buffer.
const fetchAudio = async (url: string) => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Audio request failed (${response.status})`);
    return await response.blob();
  } finally {
    window.clearTimeout(timeout);
  }
};

export async function encodeProjectAudio(url: string) {
  const blob = await fetchAudio(url);
  if (blob.size === 0) throw new Error('Empty audio');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Audio could not be encoded'));
    };
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(new Error('Audio encoding was cancelled'));
    reader.readAsDataURL(blob);
  });
}

export function readProjectAudio(embedded: string | null | undefined, original: string | null) {
  if (typeof embedded === 'string' && embedded.startsWith('data:')) return fetchAudio(embedded);
  // Earlier exports kept demo URLs but temporary blob URLs cannot be transferred.
  if (typeof original === 'string' && /^https?:\/\//i.test(original)) return fetchAudio(original);
  throw new Error('Audio is missing from the project');
}

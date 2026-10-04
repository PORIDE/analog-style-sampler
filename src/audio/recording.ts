const preferredMimeTypes = [
  'audio/webm;codecs=opus',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/webm',
];

// Use ideal values so mobile browsers can choose a supported microphone format
// instead of rejecting the whole getUserMedia request as over-constrained.
export const recordingAudioConstraints: MediaTrackConstraints = {
  channelCount: { ideal: 2 },
  sampleRate: { ideal: 48000 },
  echoCancellation: { ideal: false },
  noiseSuppression: { ideal: false },
  autoGainControl: { ideal: false },
};

export const createAudioRecorder = (stream: MediaStream, audioBitsPerSecond = 256000) => {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported by this browser.');
  }

  const supportedMimeType = typeof MediaRecorder.isTypeSupported === 'function'
    ? preferredMimeTypes.find((mimeType) => MediaRecorder.isTypeSupported(mimeType))
    : undefined;
  const options: MediaRecorderOptions = { audioBitsPerSecond };
  if (supportedMimeType) options.mimeType = supportedMimeType;

  const recorder = new MediaRecorder(stream, options);
  const mimeType = recorder.mimeType || supportedMimeType || 'audio/webm';
  const extension = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';

  return { recorder, mimeType, extension };
};

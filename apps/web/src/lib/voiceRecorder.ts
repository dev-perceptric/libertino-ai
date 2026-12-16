// Records one voice note with the microphone. Browser-only.

export const MAX_RECORDING_MS = 120_000;
export const NO_MIC = "Libertino can't use your microphone. Allow it in your browser settings.";

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

export const canRecord = (): boolean =>
  typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

export type Recording = { stop: () => Promise<Blob>; cancel: () => void };

export const startRecording = async (onAutoStop: () => void): Promise<Recording> => {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error(NO_MIC);
  }
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  });
  const finished = new Promise<Blob>((resolve) => {
    recorder.addEventListener('stop', () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
    }, { once: true });
  });
  const timer = window.setTimeout(onAutoStop, MAX_RECORDING_MS);
  recorder.start();
  const end = () => {
    window.clearTimeout(timer);
    if (recorder.state !== 'inactive') recorder.stop();
  };
  return {
    stop: async () => {
      end();
      return finished;
    },
    cancel: () => {
      end();
      chunks.length = 0;
    },
  };
};

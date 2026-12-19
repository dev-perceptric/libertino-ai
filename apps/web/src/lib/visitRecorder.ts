// Records a visit in parts of about 30 seconds. Each part is a complete audio file, handed over as soon as it
// ends, so the transcript can build while the visit goes on. Browser-only.

export const SEGMENT_MS = 30_000;
export const NO_MIC = "Libertino can't use your microphone. Allow it in your browser settings, then try again.";

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
const LEVEL_FFT_SIZE = 512;
const BYTE_MIDPOINT = 128;
// Speech rarely moves the signal past a quarter of full scale; this spreads it across the meter.
const LEVEL_GAIN = 4;

export const canRecordVisits = (): boolean =>
  typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

export type VisitRecorder = {
  pause(): void;
  resume(): void;
  // Ends the visit. Resolves once the last part has been handed over.
  stop(): Promise<void>;
};

export const startVisitRecorder = async (handlers: {
  onSegment: (audio: Blob) => void;
  onLevel: (level: number) => void;
}): Promise<VisitRecorder> => {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    throw new Error(NO_MIC);
  }
  const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));

  // A level meter, so the clinician can see the microphone hears the room.
  const audioContext = new AudioContext();
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = LEVEL_FFT_SIZE;
  audioContext.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  let frame = 0;
  const measure = () => {
    analyser.getByteTimeDomainData(samples);
    const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample - BYTE_MIDPOINT)), 0) / BYTE_MIDPOINT;
    handlers.onLevel(Math.min(1, peak * LEVEL_GAIN));
    frame = requestAnimationFrame(measure);
  };
  frame = requestAnimationFrame(measure);

  let current: MediaRecorder | null = null;
  let lastPart: Promise<void> = Promise.resolve();
  let timer = 0;

  // Starts a new part, and schedules its end.
  const startPart = () => {
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    lastPart = new Promise<void>((resolve) => {
      recorder.addEventListener(
        'stop',
        () => {
          const audio = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
          if (audio.size > 0) handlers.onSegment(audio);
          resolve();
        },
        { once: true },
      );
    });
    recorder.start();
    current = recorder;
    timer = window.setTimeout(() => {
      endPart();
      startPart();
    }, SEGMENT_MS);
  };

  const endPart = () => {
    window.clearTimeout(timer);
    if (current && current.state !== 'inactive') current.stop();
    current = null;
  };

  startPart();

  return {
    pause() {
      endPart();
    },
    resume() {
      if (!current) startPart();
    },
    async stop() {
      endPart();
      await lastPart;
      cancelAnimationFrame(frame);
      stream.getTracks().forEach((track) => track.stop());
      await audioContext.close();
    },
  };
};

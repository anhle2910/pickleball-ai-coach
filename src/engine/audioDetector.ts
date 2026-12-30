export interface AudioImpact {
  time: number;
  strength: number; // normalized 0..1
}

export interface AudioAnalysisResult {
  impacts: AudioImpact[];
  hasReliableAudio: boolean;
}

/**
 * Extracts sharp acoustic "pop" transients (1.2 kHz - 4.0 kHz) characteristic of a
 * plastic pickleball striking a paddle face, rejecting sustained speech, wind, or shoe squeaks.
 */
export async function extractAudioImpacts(file: File): Promise<AudioAnalysisResult> {
  if (typeof window === 'undefined') {
    return { impacts: [], hasReliableAudio: false };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { impacts: [], hasReliableAudio: false };
  }

  let decodeCtx: AudioContext | null = null;
  try {
    const arrayBuf = await file.arrayBuffer();
    decodeCtx = new AudioCtx();
    const decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0));

    const duration = decoded.duration;
    if (!duration || duration < 0.5) {
      return { impacts: [], hasReliableAudio: false };
    }

    const targetRate = 22050;
    const totalSamples = Math.max(1024, Math.floor(duration * targetRate));
    const offline = new OfflineAudioContext(1, totalSamples, targetRate);

    const src = offline.createBufferSource();
    src.buffer = decoded;

    // Bandpass around 2.3 kHz where pickleball paddle impact "pop" peaks sharply
    const bandpass = offline.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = 2350;
    bandpass.Q.value = 1.15;

    src.connect(bandpass);
    bandpass.connect(offline.destination);
    src.start(0);

    const filtered = await offline.startRendering();
    const pcm = filtered.getChannelData(0);

    // Compute 12ms RMS energy windows every 10ms
    const hop = Math.floor(targetRate * 0.01);
    const win = Math.floor(targetRate * 0.012);
    const numFrames = Math.floor((pcm.length - win) / hop);
    if (numFrames < 20) {
      return { impacts: [], hasReliableAudio: false };
    }

    const env = new Float32Array(numFrames);
    let maxEnv = 0;
    for (let i = 0; i < numFrames; i++) {
      const start = i * hop;
      let sumSq = 0;
      for (let j = 0; j < win; j++) {
        const v = pcm[start + j];
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / win);
      env[i] = rms;
      if (rms > maxEnv) maxEnv = rms;
    }

    // Silent / muted audio check
    if (maxEnv < 1e-4) {
      return { impacts: [], hasReliableAudio: false };
    }

    // Compare each 12ms window to local ±220ms median background noise + fast attack check
    const halfMedWin = 22; // 22 * 10ms = 220ms
    const crestScores = new Float32Array(numFrames);
    const scratch: number[] = [];

    for (let i = 2; i < numFrames - 2; i++) {
      scratch.length = 0;
      const lo = Math.max(0, i - halfMedWin);
      const hi = Math.min(numFrames - 1, i + halfMedWin);
      for (let k = lo; k <= hi; k++) {
        scratch.push(env[k]);
      }
      scratch.sort((a, b) => a - b);
      const localMed = scratch[Math.floor(scratch.length * 0.5)] + maxEnv * 0.012;

      // Require sharp transient rise (<25ms attack) and quick decay (not a long shoe squeak)
      const pre = Math.min(env[i - 1], env[i - 2]);
      const postAvg = (env[Math.min(numFrames - 1, i + 4)] + env[Math.min(numFrames - 1, i + 6)]) * 0.5;
      const attackRatio = env[i] / (pre + maxEnv * 0.01);
      const decayRatio = env[i] / (postAvg + maxEnv * 0.01);

      if (attackRatio >= 1.55 && decayRatio >= 1.35) {
        crestScores[i] = env[i] / localMed;
      }
    }

    // Peak picking with 0.34s NMS
    const minGapFrames = 34; // 0.34s
    const rawPeaks: Array<{ idx: number; score: number }> = [];
    for (let i = 2; i < numFrames - 2; i++) {
      const s = crestScores[i];
      if (
        s >= 3.1 &&
        s >= crestScores[i - 1] &&
        s >= crestScores[i + 1] &&
        s >= crestScores[i - 2] &&
        s >= crestScores[i + 2]
      ) {
        if (
          rawPeaks.length === 0 ||
          i - rawPeaks[rawPeaks.length - 1].idx >= minGapFrames
        ) {
          rawPeaks.push({ idx: i, score: s });
        } else if (s > rawPeaks[rawPeaks.length - 1].score) {
          rawPeaks[rawPeaks.length - 1] = { idx: i, score: s };
        }
      }
    }

    if (rawPeaks.length === 0) {
      return { impacts: [], hasReliableAudio: false };
    }

    const topScore = Math.max(...rawPeaks.map((p) => p.score), 3.5);
    const impacts: AudioImpact[] = rawPeaks.map((p) => ({
      time: Number(((p.idx * hop) / targetRate).toFixed(2)),
      strength: Math.min(1, Math.max(0.2, (p.score - 2.2) / Math.max(1.5, topScore - 2.2)))
    }));

    return {
      impacts,
      hasReliableAudio: impacts.length >= 1
    };
  } catch {
    return { impacts: [], hasReliableAudio: false };
  } finally {
    if (decodeCtx) {
      decodeCtx.close().catch(() => {});
    }
  }
}

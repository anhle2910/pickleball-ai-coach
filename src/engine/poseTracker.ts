import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark
} from '@mediapipe/tasks-vision';
import type {
  CourtZone,
  MatchFormat,
  PlayerProfile,
  PlayerTrackPoint
} from '../types/match';

export const PLAYER_COLORS = ['#84cc16', '#38bdf8', '#f59e0b', '#f472b6'];

export interface PoseObservation {
  headX: number;
  headY: number;
  torsoX: number;
  torsoY: number;
  footX: number;
  footY: number;
  torsoScale: number;
  depthScore: number;
  relRW: { x: number; y: number };
  relLW: { x: number; y: number };
  wristVisR: number;
  wristVisL: number;
  anatProjR: number; // >0 anatomical right side, <0 anatomical left side
  anatProjL: number;
  wristYNormR: number; // (wristY - shoulderY) / torsoScale (0 = shoulder, 1 = hip)
  wristYNormL: number;
  paddleDiffR: number;
  paddleDiffL: number;
  colorSig: number[]; // [shirtR, shirtG, shirtB, shortsR, shortsG, shortsB] in 0..1
  visibilityScore: number;
}

export interface TrackedPlayerFrame {
  time: number;
  headX: number;
  headY: number;
  torsoX: number;
  torsoY: number;
  footY: number;
  torsoScale: number;
  matched: boolean;
  obs: PoseObservation | null;
}

export interface TrackedPlayer {
  profile: PlayerProfile;
  frames: TrackedPlayerFrame[];
  nearCourtZoneBounds: { kitchenMaxY: number; transitionMaxY: number };
  farCourtZoneBounds: { kitchenMinY: number; transitionMinY: number };
}

export interface PoseTrackingOutput {
  durationSec: number;
  sampleTimes: number[];
  thumbnailsByFrame: Map<number, string>;
  players: TrackedPlayer[];
}

let cachedLandmarkerPromise: Promise<PoseLandmarker> | null = null;

async function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (!cachedLandmarkerPromise) {
    cachedLandmarkerPromise = (async () => {
      let vision;
      try {
        vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      } catch {
        vision = await FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm'
        );
      }

      const modelPath = '/mediapipe/pose_landmarker_full.task';
      try {
        return await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate: 'GPU'
          },
          runningMode: 'IMAGE',
          numPoses: 5,
          minPoseDetectionConfidence: 0.24,
          minPosePresenceConfidence: 0.24
        });
      } catch {
        return await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate: 'CPU'
          },
          runningMode: 'IMAGE',
          numPoses: 5,
          minPoseDetectionConfidence: 0.24,
          minPosePresenceConfidence: 0.24
        });
      }
    })();
  }
  return cachedLandmarkerPromise;
}

function samplePatchRGB(
  img: Uint8ClampedArray,
  w: number,
  h: number,
  nx: number,
  ny: number,
  radPx: number
): [number, number, number] {
  const cx = Math.round(nx * w);
  const cy = Math.round(ny * h);
  const r = Math.max(1, Math.round(radPx));
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let cnt = 0;
  for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) {
      const idx = (y * w + x) * 4;
      sr += img[idx];
      sg += img[idx + 1];
      sb += img[idx + 2];
      cnt++;
    }
  }
  if (cnt === 0) return [0.5, 0.5, 0.5];
  return [sr / (cnt * 255), sg / (cnt * 255), sb / (cnt * 255)];
}

function samplePatchDiff(
  cur: Uint8ClampedArray,
  prev: Uint8ClampedArray | null,
  w: number,
  h: number,
  nx: number,
  ny: number,
  radNorm: number
): number {
  if (!prev) return 0;
  const cx = Math.round(nx * w);
  const cy = Math.round(ny * h);
  const rx = Math.max(2, Math.round(radNorm * w));
  const ry = Math.max(2, Math.round(radNorm * h));
  let sum = 0;
  let cnt = 0;
  for (let y = Math.max(0, cy - ry); y <= Math.min(h - 1, cy + ry); y++) {
    for (let x = Math.max(0, cx - rx); x <= Math.min(w - 1, cx + rx); x++) {
      const idx = (y * w + x) * 4;
      const d =
        Math.abs(cur[idx] - prev[idx]) +
        Math.abs(cur[idx + 1] - prev[idx + 1]) +
        Math.abs(cur[idx + 2] - prev[idx + 2]);
      sum += d;
      cnt++;
    }
  }
  return cnt > 0 ? sum / (cnt * 255) : 0;
}

function buildObservationFromLandmarks(
  lms: NormalizedLandmark[],
  cropRect: { x: number; y: number; w: number; h: number },
  framePixels: Uint8ClampedArray,
  prevPixels: Uint8ClampedArray | null,
  fw: number,
  fh: number
): PoseObservation | null {
  const mapPt = (lm: NormalizedLandmark) => ({
    x: cropRect.x + lm.x * cropRect.w,
    y: cropRect.y + lm.y * cropRect.h,
    vis: lm.visibility ?? 0.5
  });

  const nose = mapPt(lms[0]);
  const lSh = mapPt(lms[11]);
  const rSh = mapPt(lms[12]);
  const lEl = mapPt(lms[13]);
  const rEl = mapPt(lms[14]);
  const lWr = mapPt(lms[15]);
  const rWr = mapPt(lms[16]);
  const lHip = mapPt(lms[23]);
  const rHip = mapPt(lms[24]);
  const lKnee = mapPt(lms[25]);
  const rKnee = mapPt(lms[26]);
  const lAnk = mapPt(lms[27]);
  const rAnk = mapPt(lms[28]);

  const coreVis = (lSh.vis + rSh.vis + lHip.vis + rHip.vis) * 0.25;
  if (coreVis < 0.28) return null;

  const midSh = { x: (lSh.x + rSh.x) * 0.5, y: (lSh.y + rSh.y) * 0.5 };
  const midHip = { x: (lHip.x + rHip.x) * 0.5, y: (lHip.y + rHip.y) * 0.5 };
  const torsoX = (midSh.x + midHip.x) * 0.5;
  const torsoY = (midSh.y + midHip.y) * 0.5;

  const torsoScale = Math.hypot(midHip.x - midSh.x, midHip.y - midSh.y);
  if (torsoScale < 0.026 || torsoScale > 0.48) return null;

  // Ground footprint estimation
  let footX = midHip.x;
  let footY = midHip.y + torsoScale * 1.65;
  if (lAnk.vis >= 0.28 && rAnk.vis >= 0.28) {
    footX = (lAnk.x + rAnk.x) * 0.5;
    footY = Math.max(lAnk.y, rAnk.y);
  } else if (lAnk.vis >= 0.32 || rAnk.vis >= 0.32) {
    const a = lAnk.vis >= rAnk.vis ? lAnk : rAnk;
    footX = (a.x + midHip.x) * 0.5;
    footY = a.y;
  } else if (lKnee.vis >= 0.3 && rKnee.vis >= 0.3) {
    const kneeY = Math.max(lKnee.y, rKnee.y);
    footY = kneeY + Math.max(torsoScale * 0.65, (kneeY - midHip.y) * 0.85);
  }
  footY = Math.min(0.99, Math.max(midHip.y + torsoScale * 0.8, footY));

  // Head anchor right above top of head
  const rawHeadX = nose.vis >= 0.3 ? nose.x : midSh.x;
  const rawHeadTopY =
    (nose.vis >= 0.3 ? Math.min(nose.y, midSh.y - torsoScale * 0.25) : midSh.y - torsoScale * 0.35) -
    torsoScale * 0.42;
  const headX = Math.min(0.95, Math.max(0.05, rawHeadX));
  const headY = Math.min(0.9, Math.max(0.04, rawHeadTopY));

  // Torso-normalized wrists (cancels body running/split-step translation!)
  const relRW = {
    x: (rWr.x - midSh.x) / torsoScale,
    y: (rWr.y - midSh.y) / torsoScale
  };
  const relLW = {
    x: (lWr.x - midSh.x) / torsoScale,
    y: (lWr.y - midSh.y) / torsoScale
  };

  // Anatomical shoulder vector (leftShoulder -> rightShoulder) for camera-invariant Forehand/Backhand
  const shDx = rSh.x - lSh.x;
  const shDy = rSh.y - lSh.y;
  const shLen = Math.max(0.01, Math.hypot(shDx, shDy));
  const shUx = shDx / shLen;
  const shUy = shDy / shLen;

  const anatProjR = ((rWr.x - midSh.x) * shUx + (rWr.y - midSh.y) * shUy) / torsoScale;
  const anatProjL = ((lWr.x - midSh.x) * shUx + (lWr.y - midSh.y) * shUy) / torsoScale;

  const wristYNormR = (rWr.y - midSh.y) / torsoScale;
  const wristYNormL = (lWr.y - midSh.y) / torsoScale;

  // Paddle-tip projected beyond wrist from elbow
  const padRX = rWr.x + 0.82 * (rWr.x - rEl.x);
  const padRY = rWr.y + 0.82 * (rWr.y - rEl.y);
  const padLX = lWr.x + 0.82 * (lWr.x - lEl.x);
  const padLY = lWr.y + 0.82 * (lWr.y - lEl.y);

  const torsoDiff = samplePatchDiff(
    framePixels,
    prevPixels,
    fw,
    fh,
    torsoX,
    torsoY,
    torsoScale * 0.35
  );
  const rawPadR = samplePatchDiff(
    framePixels,
    prevPixels,
    fw,
    fh,
    padRX,
    padRY,
    torsoScale * 0.45
  );
  const rawPadL = samplePatchDiff(
    framePixels,
    prevPixels,
    fw,
    fh,
    padLX,
    padLY,
    torsoScale * 0.45
  );

  const paddleDiffR = Math.max(0, rawPadR - torsoDiff * 0.65);
  const paddleDiffL = Math.max(0, rawPadL - torsoDiff * 0.65);

  const shirtRGB = samplePatchRGB(
    framePixels,
    fw,
    fh,
    torsoX,
    midSh.y + (midHip.y - midSh.y) * 0.42,
    Math.max(2, torsoScale * fw * 0.16)
  );
  const shortsRGB = samplePatchRGB(
    framePixels,
    fw,
    fh,
    midHip.x,
    midHip.y + torsoScale * 0.22,
    Math.max(2, torsoScale * fw * 0.14)
  );

  return {
    headX,
    headY,
    torsoX,
    torsoY,
    footX,
    footY,
    torsoScale,
    depthScore: footY + 0.85 * torsoScale,
    relRW,
    relLW,
    wristVisR: rWr.vis,
    wristVisL: lWr.vis,
    anatProjR,
    anatProjL,
    wristYNormR,
    wristYNormL,
    paddleDiffR,
    paddleDiffL,
    colorSig: [...shirtRGB, ...shortsRGB],
    visibilityScore: coreVis + 0.25 * (rWr.vis + lWr.vis)
  };
}

function deduplicatePoses(obsList: PoseObservation[]): PoseObservation[] {
  const sorted = [...obsList].sort((a, b) => b.visibilityScore - a.visibilityScore);
  const kept: PoseObservation[] = [];
  for (const cand of sorted) {
    const isDup = kept.some((k) => {
      const dist = Math.hypot(cand.torsoX - k.torsoX, cand.torsoY - k.torsoY);
      const minScale = Math.min(cand.torsoScale, k.torsoScale);
      return dist < Math.max(0.048, minScale * 0.72);
    });
    if (!isDup) kept.push(cand);
  }
  return kept;
}

function filterCenterCourtPoses(
  obsList: PoseObservation[],
  courtCenterX: number
): PoseObservation[] {
  return obsList.filter((o) => {
    if (o.footY < 0.16 || o.footY > 0.995) return false;
    // Perspective trapezoid: narrow at far baseline (~44% width), wide at near baseline (~86% width)
    const normDepth = Math.min(1, Math.max(0, (o.footY - 0.18) / 0.76));
    const halfWidth = 0.21 + 0.22 * normDepth;
    if (Math.abs(o.footX - courtCenterX) > halfWidth) return false;

    // Reject tiny background bystanders behind far fence
    const minExpectedTorso = 0.028 + 0.042 * normDepth;
    if (o.torsoScale < minExpectedTorso * 0.72) return false;

    return true;
  });
}

function colorDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / Math.max(1, a.length);
}

function computeTwoMeansSplit(values: number[]): number {
  if (values.length < 2) return 0.62;
  const sorted = [...values].sort((a, b) => a - b);
  let c1 = sorted[Math.floor(sorted.length * 0.25)];
  let c2 = sorted[Math.floor(sorted.length * 0.75)];
  if (Math.abs(c2 - c1) < 0.04) return (c1 + c2) * 0.5;

  for (let iter = 0; iter < 12; iter++) {
    let s1 = 0;
    let n1 = 0;
    let s2 = 0;
    let n2 = 0;
    for (const v of sorted) {
      if (Math.abs(v - c1) <= Math.abs(v - c2)) {
        s1 += v;
        n1++;
      } else {
        s2 += v;
        n2++;
      }
    }
    if (n1 > 0) c1 = s1 / n1;
    if (n2 > 0) c2 = s2 / n2;
  }
  return (c1 + c2) * 0.5;
}

interface ActiveTrackState {
  id: string;
  color: string;
  team: 'near' | 'far';
  torsoX: number;
  torsoY: number;
  vx: number;
  vy: number;
  headX: number;
  headY: number;
  footY: number;
  torsoScale: number;
  colorSig: number[];
  bestAvatarScore: number;
  avatarDataUrl?: string;
  frames: TrackedPlayerFrame[];
}

function cropAvatarFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  obs: PoseObservation
): string {
  const out = document.createElement('canvas');
  out.width = 64;
  out.height = 64;
  const ctx = out.getContext('2d');
  if (!ctx) return '';

  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const boxSize = Math.max(28, obs.torsoScale * sh * 1.65);
  const cx = obs.torsoX * sw;
  const cy = (obs.headY * 0.45 + obs.torsoY * 0.55) * sh;
  const sx = Math.max(0, Math.min(sw - boxSize, cx - boxSize * 0.5));
  const sy = Math.max(0, Math.min(sh - boxSize, cy - boxSize * 0.42));

  ctx.drawImage(sourceCanvas, sx, sy, boxSize, boxSize, 0, 0, 64, 64);
  return out.toDataURL('image/jpeg', 0.72);
}

function initTeamTracks(
  team: 'near' | 'far',
  count: 1 | 2,
  teamFrames: PoseObservation[][],
  idPrefixIdx: number
): ActiveTrackState[] {
  // Find earliest frame with `count` clear detections, or cluster early detections by X
  let seeds: PoseObservation[] = [];
  for (let f = 0; f < Math.min(teamFrames.length, 35); f++) {
    if (teamFrames[f].length >= count) {
      seeds = [...teamFrames[f]]
        .sort((a, b) => b.visibilityScore - a.visibilityScore)
        .slice(0, count);
      break;
    }
  }

  if (seeds.length < count) {
    const allObs = teamFrames.flat();
    if (allObs.length > 0) {
      const sortedX = [...allObs].sort((a, b) => a.torsoX - b.torsoX);
      if (count === 1) {
        seeds = [sortedX[Math.floor(sortedX.length * 0.5)]];
      } else {
        seeds = [
          sortedX[Math.floor(sortedX.length * 0.25)],
          sortedX[Math.floor(sortedX.length * 0.75)]
        ];
      }
    }
  }

  // Fallback default positions if a team was completely unseen
  const fallbackY = team === 'near' ? 0.68 : 0.34;
  while (seeds.length < count) {
    const isFirst = seeds.length === 0;
    const fx = count === 1 ? 0.5 : isFirst ? 0.38 : 0.62;
    seeds.push({
      headX: fx,
      headY: fallbackY - 0.14,
      torsoX: fx,
      torsoY: fallbackY - 0.06,
      footX: fx,
      footY: fallbackY + 0.08,
      torsoScale: team === 'near' ? 0.13 : 0.075,
      depthScore: fallbackY + 0.15,
      relRW: { x: 0.3, y: 0.4 },
      relLW: { x: -0.3, y: 0.4 },
      wristVisR: 0,
      wristVisL: 0,
      anatProjR: 0.2,
      anatProjL: -0.2,
      wristYNormR: 0.5,
      wristYNormL: 0.5,
      paddleDiffR: 0,
      paddleDiffL: 0,
      colorSig: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
      visibilityScore: 0
    });
  }

  seeds.sort((a, b) => a.torsoX - b.torsoX);

  return seeds.map((seed, idx) => {
    const globalIdx = idPrefixIdx + idx;
    return {
      id: `P${globalIdx + 1}`,
      color: PLAYER_COLORS[globalIdx % PLAYER_COLORS.length],
      team,
      torsoX: seed.torsoX,
      torsoY: seed.torsoY,
      vx: 0,
      vy: 0,
      headX: seed.headX,
      headY: seed.headY,
      footY: seed.footY,
      torsoScale: seed.torsoScale,
      colorSig: [...seed.colorSig],
      bestAvatarScore: 0,
      frames: []
    };
  });
}

function matchCost(track: ActiveTrackState, det: PoseObservation, dt: number): number {
  const predX = track.torsoX + track.vx * dt;
  const predY = track.torsoY + track.vy * dt;
  const posDist = Math.hypot(det.torsoX - predX, (det.torsoY - predY) * 1.25);
  const colDist = colorDistance(track.colorSig, det.colorSig);
  const scaleDist =
    Math.abs(det.torsoScale - track.torsoScale) / Math.max(0.04, track.torsoScale);
  return posDist + 0.32 * colDist + 0.16 * scaleDist;
}

function updateTrackWithObs(
  track: ActiveTrackState,
  det: PoseObservation | null,
  time: number,
  dt: number
) {
  if (det) {
    const rawVx = dt > 0.01 ? (det.torsoX - track.torsoX) / dt : 0;
    const rawVy = dt > 0.01 ? (det.torsoY - track.torsoY) / dt : 0;
    track.vx = 0.5 * track.vx + 0.5 * Math.max(-1.8, Math.min(1.8, rawVx));
    track.vy = 0.5 * track.vy + 0.5 * Math.max(-1.2, Math.min(1.2, rawVy));

    track.torsoX = 0.35 * track.torsoX + 0.65 * det.torsoX;
    track.torsoY = 0.35 * track.torsoY + 0.65 * det.torsoY;
    track.headX = 0.32 * track.headX + 0.68 * det.headX;
    track.headY = 0.32 * track.headY + 0.68 * det.headY;
    track.footY = 0.35 * track.footY + 0.65 * det.footY;
    track.torsoScale = 0.75 * track.torsoScale + 0.25 * det.torsoScale;

    for (let c = 0; c < track.colorSig.length; c++) {
      track.colorSig[c] = 0.85 * track.colorSig[c] + 0.15 * det.colorSig[c];
    }

    track.frames.push({
      time,
      headX: track.headX,
      headY: track.headY,
      torsoX: track.torsoX,
      torsoY: track.torsoY,
      footY: det.footY,
      torsoScale: det.torsoScale,
      matched: true,
      obs: det
    });
  } else {
    // Coast smoothly with damped velocity during brief occlusion
    track.vx *= 0.6;
    track.vy *= 0.6;
    track.torsoX = Math.min(0.92, Math.max(0.08, track.torsoX + track.vx * dt));
    track.torsoY = Math.min(0.92, Math.max(0.12, track.torsoY + track.vy * dt));
    track.headX = Math.min(0.92, Math.max(0.08, track.headX + track.vx * dt));
    track.headY = Math.min(0.88, Math.max(0.05, track.headY + track.vy * dt));

    track.frames.push({
      time,
      headX: track.headX,
      headY: track.headY,
      torsoX: track.torsoX,
      torsoY: track.torsoY,
      footY: track.footY,
      torsoScale: track.torsoScale,
      matched: false,
      obs: null
    });
  }
}

function associateTeamFrame(
  tracks: ActiveTrackState[],
  dets: PoseObservation[],
  time: number,
  dt: number
) {
  const MAX_GATE = 0.32;

  if (tracks.length === 1) {
    let best: PoseObservation | null = null;
    let bestCost = MAX_GATE;
    for (const d of dets) {
      const c = matchCost(tracks[0], d, dt);
      if (c < bestCost) {
        bestCost = c;
        best = d;
      }
    }
    updateTrackWithObs(tracks[0], best, time, dt);
    return;
  }

  // 2 tracks on this team (Doubles): optimal 2x2 Hungarian assignment!
  const [t0, t1] = tracks;
  if (dets.length === 0) {
    updateTrackWithObs(t0, null, time, dt);
    updateTrackWithObs(t1, null, time, dt);
    return;
  }

  if (dets.length === 1) {
    const d = dets[0];
    const c0 = matchCost(t0, d, dt);
    const c1 = matchCost(t1, d, dt);
    if (c0 <= c1 && c0 < MAX_GATE) {
      updateTrackWithObs(t0, d, time, dt);
      updateTrackWithObs(t1, null, time, dt);
    } else if (c1 < c0 && c1 < MAX_GATE) {
      updateTrackWithObs(t0, null, time, dt);
      updateTrackWithObs(t1, d, time, dt);
    } else {
      updateTrackWithObs(t0, null, time, dt);
      updateTrackWithObs(t1, null, time, dt);
    }
    return;
  }

  // Keep up to top 3 central/visible candidates and test all distinct pairs (i, j)
  const cands = [...dets]
    .sort((a, b) => b.visibilityScore - a.visibilityScore)
    .slice(0, 3);

  let bestD0: PoseObservation | null = null;
  let bestD1: PoseObservation | null = null;
  let bestTotal = Infinity;

  for (let i = 0; i < cands.length; i++) {
    for (let j = 0; j < cands.length; j++) {
      if (i === j) continue;
      const c0 = matchCost(t0, cands[i], dt);
      const c1 = matchCost(t1, cands[j], dt);
      const valid0 = c0 < MAX_GATE;
      const valid1 = c1 < MAX_GATE;
      const total = (valid0 ? c0 : MAX_GATE) + (valid1 ? c1 : MAX_GATE);
      if (total < bestTotal) {
        bestTotal = total;
        bestD0 = valid0 ? cands[i] : null;
        bestD1 = valid1 ? cands[j] : null;
      }
    }
  }

  updateTrackWithObs(t0, bestD0, time, dt);
  updateTrackWithObs(t1, bestD1, time, dt);
}

export function classifyPlayerZone(
  footY: number,
  team: 'near' | 'far',
  player: TrackedPlayer
): CourtZone {
  if (team === 'near') {
    if (footY <= player.nearCourtZoneBounds.kitchenMaxY) return 'Kitchen (NVZ)';
    if (footY <= player.nearCourtZoneBounds.transitionMaxY) return 'Transition';
    return 'Baseline';
  }
  if (footY >= player.farCourtZoneBounds.kitchenMinY) return 'Kitchen (NVZ)';
  if (footY >= player.farCourtZoneBounds.transitionMinY) return 'Transition';
  return 'Baseline';
}

export async function trackPlayersAndExtractKinematics(
  file: File,
  matchType: MatchFormat,
  onProgress?: (pct: number, stage: string) => void
): Promise<PoseTrackingOutput> {
  onProgress?.(6, 'Đang khởi tạo mô hình nhận diện chuyển động cơ thể (Pose AI)...');
  const landmarker = await getPoseLandmarker();

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Không thể đọc định dạng video này.'));
    });

    const durationSec = Math.max(1.5, video.duration || 10);
    // 8 FPS for up to 32s clips, scaling smoothly up to max 260 frames for very long clips
    const targetFps = durationSec <= 32 ? 8 : Math.max(4, 260 / durationSec);
    const numFrames = Math.min(260, Math.max(12, Math.round(durationSec * targetFps)));
    const step = durationSec / numFrames;

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;

    // Full-frame working canvas for pixel color & paddle-tip diff + avatar/thumbnails
    const fullCanvas = document.createElement('canvas');
    const fw = 384;
    const fh = Math.max(216, Math.round((384 * vh) / vw));
    fullCanvas.width = fw;
    fullCanvas.height = fh;
    const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
    if (!fullCtx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');

    // Crop 1: Center court full depth (excludes outermost left/right adjacent courts)
    const cropMain = { x: 0.06, y: 0.1, w: 0.88, h: 0.88 };
    const mainCanvas = document.createElement('canvas');
    mainCanvas.width = 512;
    mainCanvas.height = 384;
    const mainCtx = mainCanvas.getContext('2d');

    // Crop 2: Zoomed far-center court (>2x magnification for far-court players!)
    const cropFar = { x: 0.22, y: 0.1, w: 0.56, h: 0.48 };
    const farCanvas = document.createElement('canvas');
    farCanvas.width = 480;
    farCanvas.height = 320;
    const farCtx = farCanvas.getContext('2d');

    if (!mainCtx || !farCtx) throw new Error('Không thể khởi tạo bộ đệm xử lý khung hình.');

    const rawFramePoses: PoseObservation[][] = [];
    const sampleTimes: number[] = [];
    const thumbnailsByFrame = new Map<number, string>();
    const avatarSourceFrames = new Map<number, HTMLCanvasElement>();

    let prevPixels: Uint8ClampedArray | null = null;

    for (let i = 0; i < numFrames; i++) {
      const t = Math.min(durationSec - 0.04, i * step);
      video.currentTime = t;
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.onseeked = done;
        setTimeout(done, 240);
      });

      fullCtx.drawImage(video, 0, 0, fw, fh);
      const curPixels = fullCtx.getImageData(0, 0, fw, fh).data;

      mainCtx.drawImage(
        video,
        cropMain.x * vw,
        cropMain.y * vh,
        cropMain.w * vw,
        cropMain.h * vh,
        0,
        0,
        mainCanvas.width,
        mainCanvas.height
      );

      farCtx.drawImage(
        video,
        cropFar.x * vw,
        cropFar.y * vh,
        cropFar.w * vw,
        cropFar.h * vh,
        0,
        0,
        farCanvas.width,
        farCanvas.height
      );

      const resMain = landmarker.detect(mainCanvas);
      const resFar = landmarker.detect(farCanvas);

      const candidates: PoseObservation[] = [];
      for (const lms of resMain.landmarks || []) {
        const obs = buildObservationFromLandmarks(
          lms,
          cropMain,
          curPixels,
          prevPixels,
          fw,
          fh
        );
        if (obs) candidates.push(obs);
      }
      for (const lms of resFar.landmarks || []) {
        const obs = buildObservationFromLandmarks(
          lms,
          cropFar,
          curPixels,
          prevPixels,
          fw,
          fh
        );
        if (obs) candidates.push(obs);
      }

      rawFramePoses.push(deduplicatePoses(candidates));
      sampleTimes.push(Number(t.toFixed(2)));
      prevPixels = new Uint8ClampedArray(curPixels);

      // Save lightweight thumbnail buffer every 2nd frame for shot cards & player avatars
      if (i % 2 === 0 || i < 16) {
        thumbnailsByFrame.set(i, fullCanvas.toDataURL('image/jpeg', 0.62));
      }
      if (i < 24 && i % 3 === 0) {
        const snap = document.createElement('canvas');
        snap.width = fw;
        snap.height = fh;
        snap.getContext('2d')?.drawImage(fullCanvas, 0, 0);
        avatarSourceFrames.set(i, snap);
      }

      if (i % 4 === 0 || i === numFrames - 1) {
        onProgress?.(
          Math.round(12 + ((i + 1) / numFrames) * 68),
          `Đang theo dõi chuyển động người chơi (${i + 1}/${numFrames})...`
        );
      }
    }

    // Auto-calibrate horizontal center of main court (tolerates slight camera pan)
    const centralXs = rawFramePoses
      .flat()
      .filter((o) => o.footX >= 0.24 && o.footX <= 0.76)
      .map((o) => o.footX)
      .sort((a, b) => a - b);
    const courtCenterX =
      centralXs.length >= 6
        ? Math.min(0.57, Math.max(0.43, centralXs[Math.floor(centralXs.length * 0.5)]))
        : 0.5;

    const centerFramePoses = rawFramePoses.map((list) =>
      filterCenterCourtPoses(list, courtCenterX)
    );

    // Separate Far Team vs Near Team via 2-means clustering on perspective depthScore
    const allDepths = centerFramePoses.flat().map((o) => o.depthScore);
    const splitDepth =
      matchType === 'drills' ? -1 : computeTwoMeansSplit(allDepths);

    const nearFrames = centerFramePoses.map((list) =>
      matchType === 'drills' ? list : list.filter((o) => o.depthScore >= splitDepth)
    );
    const farFrames = centerFramePoses.map((list) =>
      matchType === 'drills' ? [] : list.filter((o) => o.depthScore < splitDepth)
    );

    const nearCount: 1 | 2 = matchType === 'doubles' ? 2 : 1;
    const farCount: 1 | 2 = matchType === 'doubles' ? 2 : 1;

    const nearTracks = initTeamTracks('near', nearCount, nearFrames, 0);
    const farTracks =
      matchType === 'drills'
        ? []
        : initTeamTracks('far', farCount, farFrames, nearTracks.length);

    // Track continuously frame-by-frame (poach-safe!)
    for (let i = 0; i < numFrames; i++) {
      const t = sampleTimes[i];
      const dt = i > 0 ? Math.max(0.04, t - sampleTimes[i - 1]) : step;
      associateTeamFrame(nearTracks, nearFrames[i], t, dt);
      if (farTracks.length > 0) {
        associateTeamFrame(farTracks, farFrames[i], t, dt);
      }

      const snap = avatarSourceFrames.get(i);
      if (snap) {
        for (const tr of [...nearTracks, ...farTracks]) {
          const fr = tr.frames[i];
          if (fr?.obs && fr.obs.visibilityScore > tr.bestAvatarScore) {
            tr.bestAvatarScore = fr.obs.visibilityScore;
            tr.avatarDataUrl = cropAvatarFromCanvas(snap, fr.obs);
          }
        }
      }
    }

    // Calibrate perspective court zone thresholds (Kitchen / Transition / Baseline) from observed footY distribution
    const nearFootYs = nearFrames
      .flat()
      .map((o) => o.footY)
      .sort((a, b) => a - b);
    const farFootYs = farFrames
      .flat()
      .map((o) => o.footY)
      .sort((a, b) => a - b);

    const netFootLineY =
      nearFootYs.length > 0 && farFootYs.length > 0
        ? (nearFootYs[0] + farFootYs[farFootYs.length - 1]) * 0.5
        : 0.5;

    const nearMaxBaseY =
      nearFootYs.length > 3
        ? Math.max(netFootLineY + 0.22, nearFootYs[Math.floor(nearFootYs.length * 0.92)])
        : 0.88;
    const farMinBaseY =
      farFootYs.length > 3
        ? Math.min(netFootLineY - 0.14, farFootYs[Math.floor(farFootYs.length * 0.08)])
        : 0.28;

    const nearSpan = Math.max(0.18, nearMaxBaseY - netFootLineY);
    const farSpan = Math.max(0.12, netFootLineY - farMinBaseY);

    const nearCourtZoneBounds = {
      kitchenMaxY: netFootLineY + nearSpan * 0.42,
      transitionMaxY: netFootLineY + nearSpan * 0.74
    };
    const farCourtZoneBounds = {
      kitchenMinY: netFootLineY - farSpan * 0.42,
      transitionMinY: netFootLineY - farSpan * 0.74
    };

    const allTracks = [...nearTracks, ...farTracks];
    const players: TrackedPlayer[] = allTracks.map((tr) => {
      const xs = tr.frames.map((f) => f.headX).sort((a, b) => a - b);
      const ys = tr.frames.map((f) => f.headY).sort((a, b) => a - b);
      const mid = Math.floor(xs.length * 0.5);

      return {
        profile: {
          id: tr.id,
          color: tr.color,
          team: tr.team,
          avatarDataUrl: tr.avatarDataUrl,
          anchorX: xs[mid] ?? tr.headX,
          anchorY: ys[mid] ?? tr.headY
        },
        frames: tr.frames,
        nearCourtZoneBounds,
        farCourtZoneBounds
      };
    });

    return {
      durationSec: Number(durationSec.toFixed(1)),
      sampleTimes,
      thumbnailsByFrame,
      players
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function interpolateHeadPosition(
  points: PlayerTrackPoint[],
  fallbackX: number,
  fallbackY: number,
  t: number
): { x: number; y: number } {
  if (!points || points.length === 0) {
    return { x: fallbackX, y: fallbackY };
  }
  if (t <= points[0].t) {
    return { x: points[0].x, y: points[0].y };
  }
  const last = points[points.length - 1];
  if (t >= last.t) {
    return { x: last.x, y: last.y };
  }

  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid;
  }

  const p0 = points[lo];
  const p1 = points[hi];
  const alpha = (t - p0.t) / Math.max(0.001, p1.t - p0.t);
  return {
    x: p0.x + (p1.x - p0.x) * alpha,
    y: p0.y + (p1.y - p0.y) * alpha
  };
}

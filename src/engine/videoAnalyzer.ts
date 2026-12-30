import type {
  CourtZone,
  ImprovementTip,
  MatchAnalysis,
  MatchFormat,
  MatchMetrics,
  PlayerProfile,
  PlayerTrackPoint,
  ShotEvent,
  ShotHand,
  ShotOutcome,
  ShotQuality,
  ShotType
} from '../types/match';
import { extractAudioImpacts, type AudioAnalysisResult } from './audioDetector';
import {
  interpolateHeadPosition,
  PLAYER_COLORS,
  trackCourtPlayersAndBall,
  type BallObs,
  type CourtTrackingOutput
} from './courtTracker';

export interface AnalyzeOptions {
  title: string;
  matchType: MatchFormat;
  players?: string[];
  geminiApiKey?: string;
  onProgress?: (pct: number, stage: string) => void;
}

export const STANDARD_SHOT_TYPES: ShotType[] = [
  'Serve',
  'Return',
  'Drive',
  'Drop',
  'Reset',
  'Dink',
  'Lob'
];

export const SHOT_DEFINITIONS: Record<ShotType, string> = {
  Serve:
    'Cú giao bóng bắt đầu một điểm, đánh từ sau vạch Baseline chéo sân sang ô đối phương.',
  Return:
    'Cú trả giao bóng đầu tiên sau khi bóng nảy, thường đánh sâu về cuối sân để có thời gian tiến lên lưới.',
  Drive:
    'Cú đánh thẳng, lực mạnh và tốc độ cao (nhanh, xoáy tới) nhằm gây áp lực hoặc dứt điểm.',
  Drop:
    'Cú bỏ nhỏ vòng cung mềm (thường là cú thứ 3 - 3rd Shot Drop) đưa bóng rơi vào khu vực Kitchen để trung hòa lợi thế lưới.',
  Reset:
    'Cú chặn mềm/giảm lực để hóa giải các pha bóng tấn công mạnh của đối thủ, đưa bóng rơi nhẹ vào Kitchen.',
  Dink:
    'Cú đánh nhẹ tầm thấp tại khu vực Kitchen (NVZ) qua mép lưới, giữ thế giằng co và chờ cơ hội.',
  Lob:
    'Cú lốp bóng cao qua đầu đối thủ đang áp sát lưới, buộc họ phải lùi về cuối sân.'
};

function emptyDistribution(): Record<ShotType, number> {
  return {
    Serve: 0,
    Return: 0,
    Drive: 0,
    Drop: 0,
    Reset: 0,
    Dink: 0,
    Lob: 0
  };
}

export function computeMetricsFromShots(
  shots: ShotEvent[],
  existingProfiles?: PlayerProfile[],
  existingTracks?: Record<string, PlayerTrackPoint[]>
): MatchMetrics {
  const dist = emptyDistribution();
  let kitchenCount = 0;
  let transitionCount = 0;
  let baselineCount = 0;
  let winnerCount = 0;
  let unforcedErrors = 0;
  let totalPace = 0;

  let rallyCount = shots.length > 0 ? 1 : 0;
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    if (i > 0 && s.timestampSec - shots[i - 1].timestampSec >= 2.8) {
      rallyCount++;
    }
    dist[s.shotType] = (dist[s.shotType] || 0) + 1;
    if (s.zone === 'Kitchen (NVZ)') kitchenCount++;
    else if (s.zone === 'Transition') transitionCount++;
    else baselineCount++;

    if (s.outcome === 'Winner') winnerCount++;
    if (s.outcome === 'Lỗi kỹ thuật') unforcedErrors++;
    totalPace += s.paceKmh;
  }

  const total = Math.max(shots.length, 1);
  const inPlayOrWinner = shots.filter((s) => s.outcome !== 'Lỗi kỹ thuật').length;
  const consistencyPct = Math.round((inPlayOrWinner / total) * 100);
  const kitchenControlPct = Math.round((kitchenCount / total) * 100);
  const avgRallyLength = Number((shots.length / Math.max(1, rallyCount)).toFixed(1));

  const kitchenPct = Math.round((kitchenCount / total) * 100);
  const transitionPct = Math.round((transitionCount / total) * 100);

  return {
    totalShots: shots.length,
    avgRallyLength,
    consistencyPct,
    kitchenControlPct,
    winnerCount,
    unforcedErrors,
    avgPaceKmh: Math.round(totalPace / total),
    zoneBreakdown: {
      kitchen: kitchenPct,
      transition: transitionPct,
      baseline: Math.max(0, 100 - kitchenPct - transitionPct)
    },
    shotDistribution: dist,
    ...(existingProfiles ? { playerProfiles: existingProfiles } : {}),
    ...(existingTracks ? { trackKeyframes: existingTracks } : {})
  };
}

function buildImprovements(
  metrics: MatchMetrics,
  matchType: MatchFormat
): ImprovementTip[] {
  const tips: ImprovementTip[] = [];

  if (metrics.kitchenControlPct < 45) {
    tips.push({
      id: 'tip-kitchen',
      category: 'Chiến thuật',
      priority: 'Cao',
      title: 'Tăng tỷ lệ tiến lên vạch Kitchen (NVZ)',
      observation: `Hiện chỉ ${metrics.kitchenControlPct}% số cú đánh diễn ra tại khu vực Kitchen. Việc đứng lùi ở Transition Zone khiến bạn dễ bị đối thủ đánh bóng xuống chân.`,
      drill:
        'Bài tập Drop + Split Step: Sau khi giao/trả giao bóng, tập thả bóng nhẹ vào ô Kitchen rồi bước nhanh lên vạch NVZ và dừng thế thủ.',
      targetMetric: 'Mục tiêu: ≥ 50% cú đánh tại Kitchen'
    });
  }

  if (metrics.unforcedErrors > metrics.winnerCount) {
    tips.push({
      id: 'tip-consistency',
      category: 'Kỹ thuật',
      priority: 'Cao',
      title: 'Giảm lỗi tự đánh hỏng (Unforced Errors)',
      observation: `Số lỗi kỹ thuật (${metrics.unforcedErrors}) đang cao hơn số điểm Winner (${metrics.winnerCount}), đặc biệt ở các pha tăng tốc.`,
      drill:
        'Bài tập 70% Power Target: Đánh 20 quả bóng liên tiếp qua lưới với lực 70% nhắm vào vùng sâu 1m cuối sân trước khi tăng tốc.',
      targetMetric: `Mục tiêu: Độ ổn định ≥ 85% (hiện tại ${metrics.consistencyPct}%)`
    });
  }

  if ((metrics.shotDistribution.Drop || 0) < Math.max(1, Math.floor(metrics.totalShots * 0.1))) {
    tips.push({
      id: 'tip-drop',
      category: 'Kỹ thuật',
      priority: 'Trung bình',
      title: 'Bổ sung cú Drop (3rd Shot Drop) để trung hòa lưới',
      observation:
        'Tần suất sử dụng cú Drop còn thấp; ưu tiên Drive mạnh khi đối thủ đã đứng sẵn ở lưới dễ bị phản công.',
      drill:
        'Bài tập Soft Hands Bucket: Đứng ở Baseline thả 30 quả bóng vòng cung cao qua lưới rơi gọn vào khu vực Kitchen đối phương.',
      targetMetric: 'Mục tiêu: ≥ 15% tổng số cú đánh'
    });
  }

  tips.push({
    id: 'tip-dink',
    category: 'Di chuyển',
    priority: 'Trung bình',
    title:
      matchType === 'doubles'
        ? 'Bọc lót đồng bộ khi đồng đội nhoài người cứu bóng'
        : 'Giữ trọng tâm thấp & thu hồi vị trí trung tâm',
    observation:
      matchType === 'doubles'
        ? 'Khi một người nhoài sang ô đồng đội (poach/cover middle), người còn lại cần dịch chuyển khép góc để không hở biên.'
        : 'Sau các pha cứu bóng biên, nhịp phục hồi về trục giữa cần nhanh hơn để chuẩn bị cú đánh tiếp theo.',
    drill:
      'Bài tập Figure-8 Dink & Shadow Footwork: Dink chéo sân 15 nhịp liên tục kết hợp bước trượt ngang giữ mặt vợt ở tầm ngực.',
    targetMetric: `Mục tiêu: Rally TB ≥ ${(metrics.avgRallyLength + 1.2).toFixed(1)} chạm`
  });

  return tips;
}

interface VerifiedBallPoint {
  frameIdx: number;
  time: number;
  x: number;
  y: number;
  vy: number; // <0 moving Near->Far, >0 moving Far->Near
}

/**
 * Links frame-by-frame ball candidates into verified moving ball trajectory segments
 * and finds direction reversals (Far apex = Far Team hit, Near apex = Near Team hit).
 */
function analyzeBallTrajectory(
  ballFrames: Array<BallObs[]>,
  sampleTimes: number[]
): {
  verifiedPoints: VerifiedBallPoint[];
  nearTurnBonus: Float32Array;
  farTurnBonus: Float32Array;
  turnBallX: Float32Array;
} {
  const n = sampleTimes.length;
  const nearTurnBonus = new Float32Array(n);
  const farTurnBonus = new Float32Array(n);
  const turnBallX = new Float32Array(n).fill(-1);
  const verifiedPoints: VerifiedBallPoint[] = [];

  for (let k = 1; k < n; k++) {
    const dt = Math.max(0.04, sampleTimes[k] - sampleTimes[k - 1]);
    const prevList = ballFrames[k - 1];
    const curList = ballFrames[k];
    if (prevList.length === 0 || curList.length === 0) continue;

    let bestPair: { cur: BallObs; prev: BallObs; dist: number } | null = null;
    for (const c of curList) {
      for (const p of prevList) {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        // Real ball flight step at ~10 FPS: moves at least 1.6% and at most 22% of frame
        if (d >= 0.016 && d <= 0.22) {
          if (!bestPair || d < bestPair.dist) {
            bestPair = { cur: c, prev: p, dist: d };
          }
        }
      }
    }

    if (bestPair) {
      const vy = (bestPair.cur.y - bestPair.prev.y) / dt;
      verifiedPoints.push({
        frameIdx: k,
        time: sampleTimes[k],
        x: bestPair.cur.x,
        y: bestPair.cur.y,
        vy
      });
    }
  }

  // Detect Y-velocity sign reversals between consecutive verified ball segments
  for (let i = 1; i < verifiedPoints.length; i++) {
    const p0 = verifiedPoints[i - 1];
    const p1 = verifiedPoints[i];
    const gap = p1.time - p0.time;
    if (gap > 0.75) continue;

    // Ball was flying Near -> Far (vy < -0.07) and now flies Far -> Near (vy > +0.07) => Far Team hit!
    if (p0.vy < -0.07 && p1.vy > 0.07) {
      const midK = Math.round((p0.frameIdx + p1.frameIdx) * 0.5);
      const bx = (p0.x + p1.x) * 0.5;
      for (let d = -1; d <= 1; d++) {
        const idx = midK + d;
        if (idx >= 0 && idx < n) {
          const w = d === 0 ? 1.15 : 0.75;
          if (w > farTurnBonus[idx]) {
            farTurnBonus[idx] = w;
            turnBallX[idx] = bx;
          }
        }
      }
    }

    // Ball was flying Far -> Near (vy > +0.07) and now flies Near -> Far (vy < -0.07) => Near Team hit!
    if (p0.vy > 0.07 && p1.vy < -0.07) {
      const midK = Math.round((p0.frameIdx + p1.frameIdx) * 0.5);
      const bx = (p0.x + p1.x) * 0.5;
      for (let d = -1; d <= 1; d++) {
        const idx = midK + d;
        if (idx >= 0 && idx < n) {
          const w = d === 0 ? 1.15 : 0.75;
          if (w > nearTurnBonus[idx]) {
            nearTurnBonus[idx] = w;
            turnBallX[idx] = bx;
          }
        }
      }
    }
  }

  return { verifiedPoints, nearTurnBonus, farTurnBonus, turnBallX };
}

/**
 * Standardizes a 1D impulse curve by its own robust [P40..P90] dynamic range so
 * small distant Far-Team silhouettes produce the exact same peak height as large Near-Team silhouettes.
 */
function standardizeSeries(raw: Float32Array): Float32Array {
  const n = raw.length;
  const out = new Float32Array(n);

  // First extract local temporal prominence (sharp spike over ±4-frame rolling baseline)
  const prom = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let bgSum = 0;
    let bgCnt = 0;
    for (let j = Math.max(0, k - 5); j <= Math.min(n - 1, k + 5); j++) {
      if (Math.abs(j - k) <= 1) continue;
      bgSum += raw[j];
      bgCnt++;
    }
    const localBase = bgCnt > 0 ? bgSum / bgCnt : 0;
    prom[k] = Math.max(0, raw[k] - localBase * 0.62);
  }

  const nonZero = Array.from(prom)
    .filter((v) => v > 1e-5)
    .sort((a, b) => a - b);
  if (nonZero.length < 4) return out;

  const p35 = nonZero[Math.floor(nonZero.length * 0.35)];
  const p90 = nonZero[Math.floor(nonZero.length * 0.9)];
  const scale = Math.max(0.008, p90 - p35);

  for (let k = 0; k < n; k++) {
    out[k] = Math.max(0, (prom[k] - p35 * 0.7) / scale);
  }
  return out;
}

function getThumbnailNearFrame(
  thumbnailsByFrame: Map<number, string>,
  k: number
): string | undefined {
  for (let d = 0; d <= 4; d++) {
    if (thumbnailsByFrame.has(k + d)) return thumbnailsByFrame.get(k + d);
    if (thumbnailsByFrame.has(k - d)) return thumbnailsByFrame.get(k - d);
  }
  return undefined;
}

interface SidePeakEvent {
  time: number;
  frameIdx: number;
  side: 'near' | 'far';
  score: number;
  playerIdx: number;
  strong: boolean;
}

function pickTeamPeaks(
  signal: Float32Array,
  sampleTimes: number[],
  side: 'near' | 'far',
  teamPlayerIndices: number[],
  playerStdSwings: Float32Array[],
  courtOut: CourtTrackingOutput,
  turnBallX: Float32Array,
  audioFlag: Uint8Array,
  minGate: number
): SidePeakEvent[] {
  const n = sampleTimes.length;
  const peaks: SidePeakEvent[] = [];
  const minSameSideGapSec = 0.62; // Same team cannot hit two shots < 0.62s apart

  for (let k = 1; k < n - 1; k++) {
    const s = signal[k];
    if (s < minGate) continue;
    if (s < signal[k - 1] || s < signal[k + 1]) continue;

    // Determine which tracked teammate actually swung / was at the ball
    let bestP = teamPlayerIndices[0] ?? 0;
    let bestPScore = -1;
    const bx = turnBallX[k];

    for (const pIdx of teamPlayerIndices) {
      let sw = playerStdSwings[pIdx][k];
      if (k > 0) sw = Math.max(sw, playerStdSwings[pIdx][k - 1] * 0.85);
      if (k + 1 < n) sw = Math.max(sw, playerStdSwings[pIdx][k + 1] * 0.85);

      // If ball turning point X is known, weight strongly toward the player right at the ball (even during poaching!)
      let ballProxBonus = 0;
      if (bx >= 0) {
        const distToBall = Math.abs(courtOut.players[pIdx].frames[k].cx - bx);
        ballProxBonus = Math.max(0, 1.1 - distToBall / 0.14);
      }

      const totalP = sw + ballProxBonus;
      if (totalP > bestPScore) {
        bestPScore = totalP;
        bestP = pIdx;
      }
    }

    const t = sampleTimes[k];
    const ev: SidePeakEvent = {
      time: t,
      frameIdx: k,
      side,
      score: s,
      playerIdx: bestP,
      strong: s >= 1.35 || audioFlag[k] === 1 || bx >= 0
    };

    if (peaks.length > 0 && t - peaks[peaks.length - 1].time < minSameSideGapSec) {
      if (ev.score > peaks[peaks.length - 1].score) {
        peaks[peaks.length - 1] = ev;
      }
    } else {
      peaks.push(ev);
    }
  }

  return peaks;
}

function classifyCourtShotType(
  zone: CourtZone,
  swingScore: number,
  verticalLift: number,
  shotInRallyIdx: number,
  rallyStartsFromBaseline: boolean,
  prevShotType: ShotType | null,
  medianSwing: number,
  hand: ShotHand
): { shotType: ShotType; paceKmh: number; note: string } {
  const ratio = swingScore / Math.max(0.65, medianSwing);
  let shotType: ShotType = 'Dink';

  if (shotInRallyIdx === 0 && rallyStartsFromBaseline && zone === 'Baseline') {
    shotType = 'Serve';
  } else if (
    shotInRallyIdx === 1 &&
    prevShotType === 'Serve' &&
    (zone === 'Baseline' || zone === 'Transition')
  ) {
    shotType = 'Return';
  } else if (verticalLift > 0.014 && ratio >= 0.85) {
    shotType = 'Lob';
  } else if (ratio >= 1.24 || (zone === 'Baseline' && ratio >= 1.04)) {
    shotType = 'Drive';
  } else if (zone === 'Kitchen (NVZ)') {
    shotType = prevShotType === 'Drive' && ratio < 1.05 ? 'Reset' : 'Dink';
  } else if (zone === 'Transition') {
    shotType = prevShotType === 'Drive' ? 'Reset' : 'Drop';
  } else {
    shotType = 'Drop';
  }

  const basePace: Record<ShotType, number> = {
    Serve: 62,
    Return: 56,
    Drive: 78,
    Drop: 36,
    Reset: 32,
    Dink: 28,
    Lob: 44
  };
  const paceKmh = Math.min(
    96,
    Math.max(22, Math.round(basePace[shotType] + (ratio - 1) * 15))
  );

  const hText = hand.toLowerCase();
  const noteMap: Record<ShotType, string> = {
    Serve: `Giao bóng ${hText} sâu về cuối sân mở đầu pha bóng.`,
    Return: `Trả giao bóng ${hText} sâu tạo thời gian tiến lên lưới.`,
    Drive: `Drive ${hText} tốc độ cao gây áp lực trực diện.`,
    Drop: `Bỏ nhỏ (Drop) ${hText} vòng cung mềm đưa bóng vào vùng Kitchen.`,
    Reset: `Chặn ${hText} giảm lực hóa giải bóng tấn công vào khu vực an toàn.`,
    Dink: `Dink ${hText} kiểm soát bóng thấp qua mép lưới tại vạch Kitchen.`,
    Lob: `Lốp bóng (Lob) ${hText} cao qua đầu đối thủ trên lưới.`
  };

  return { shotType, paceKmh, note: noteMap[shotType] };
}

function solveShotsFromCourtAndAudio(
  courtOut: CourtTrackingOutput,
  audio: AudioAnalysisResult,
  matchType: MatchFormat
): ShotEvent[] {
  const { players, sampleTimes, ballFrames, thumbnailsByFrame } = courtOut;
  const n = sampleTimes.length;
  if (n === 0 || players.length === 0) return [];

  // Standardize each player's raw swing series
  const playerRawSwings = players.map((p) => {
    const arr = new Float32Array(n);
    for (let k = 0; k < n; k++) arr[k] = p.frames[k].swingImpulse;
    return arr;
  });

  const nearIndices = players
    .map((p, i) => (p.profile.team === 'near' ? i : -1))
    .filter((i) => i >= 0);
  const farIndices = players
    .map((p, i) => (p.profile.team === 'far' ? i : -1))
    .filter((i) => i >= 0);

  // Standardize within each team so an idle partner isn't boosted above an active hitter,
  // while Far Team and Near Team are equalized in scale!
  const standardizeTeamPlayers = (teamIdxs: number[]): Float32Array[] => {
    const teamRawMax = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let mx = 0;
      for (const idx of teamIdxs) {
        if (playerRawSwings[idx][k] > mx) mx = playerRawSwings[idx][k];
      }
      teamRawMax[k] = mx;
    }
    const teamStd = standardizeSeries(teamRawMax);

    return teamIdxs.map((pIdx) => {
      const pOut = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const ratio =
          teamRawMax[k] > 1e-5 ? playerRawSwings[pIdx][k] / teamRawMax[k] : 0;
        pOut[k] = teamStd[k] * ratio;
      }
      return pOut;
    });
  };

  const playerStdSwings: Float32Array[] = new Array(players.length);
  const nearStdList = standardizeTeamPlayers(nearIndices);
  nearIndices.forEach((pIdx, i) => {
    playerStdSwings[pIdx] = nearStdList[i];
  });
  if (farIndices.length > 0) {
    const farStdList = standardizeTeamPlayers(farIndices);
    farIndices.forEach((pIdx, i) => {
      playerStdSwings[pIdx] = farStdList[i];
    });
  }

  const { verifiedPoints, nearTurnBonus, farTurnBonus, turnBallX } =
    analyzeBallTrajectory(ballFrames, sampleTimes);

  // Audio pop alignment
  const audioBonus = new Float32Array(n);
  const audioFlag = new Uint8Array(n);
  for (const imp of audio.impacts) {
    let bestK = 0;
    let bestD = Infinity;
    for (let k = 0; k < n; k++) {
      const d = Math.abs(sampleTimes[k] - imp.time);
      if (d < bestD) {
        bestD = d;
        bestK = k;
      }
    }
    if (bestD <= 0.14) {
      audioBonus[bestK] = Math.max(audioBonus[bestK], 0.95 * imp.strength + 0.35);
      audioFlag[bestK] = 1;
    }
  }

  // Live-rally envelope: boost frames during active ball flight or rhythmic exchange
  const nearSignal = new Float32Array(n);
  const farSignal = new Float32Array(n);

  for (let k = 0; k < n; k++) {
    let nearSw = 0;
    for (const i of nearIndices) nearSw = Math.max(nearSw, playerStdSwings[i][k]);
    let farSw = 0;
    for (const i of farIndices) farSw = Math.max(farSw, playerStdSwings[i][k]);

    nearSignal[k] =
      nearSw + nearTurnBonus[k] + (nearSw >= 0.35 ? audioBonus[k] : 0);
    farSignal[k] =
      farSw + farTurnBonus[k] + (farSw >= 0.35 ? audioBonus[k] : 0);
  }

  // Pick independent candidate peaks on Near Team and Far Team
  const minGate = 0.56;
  const nearPeaks = pickTeamPeaks(
    nearSignal,
    sampleTimes,
    'near',
    nearIndices,
    playerStdSwings,
    courtOut,
    turnBallX,
    audioFlag,
    minGate
  );
  const farPeaks =
    farIndices.length > 0
      ? pickTeamPeaks(
          farSignal,
          sampleTimes,
          'far',
          farIndices,
          playerStdSwings,
          courtOut,
          turnBallX,
          audioFlag,
          minGate
        )
      : [];

  let allEvents = [...nearPeaks, ...farPeaks].sort((a, b) => a.time - b.time);

  // Filter out isolated dead-ball walk twitches if verified ball flight exists elsewhere
  if (verifiedPoints.length >= 4) {
    allEvents = allEvents.filter((ev) => {
      const hasNearbyBall = verifiedPoints.some(
        (bp) => Math.abs(bp.time - ev.time) <= 2.2
      );
      return hasNearbyBall || ev.score >= 1.45;
    });
  }

  if (allEvents.length === 0) {
    return [];
  }

  // Segment into rallies by dead-ball gaps >= 2.8s
  const rallies: SidePeakEvent[][] = [];
  for (const ev of allEvents) {
    if (
      rallies.length === 0 ||
      ev.time - rallies[rallies.length - 1][rallies[rallies.length - 1].length - 1].time >= 2.8
    ) {
      rallies.push([ev]);
    } else {
      rallies[rallies.length - 1].push(ev);
    }
  }

  interface SelectedShotHit {
    ev: SidePeakEvent;
    shotInRallyIdx: number;
    isRallyEnd: boolean;
  }

  const selectedHits: SelectedShotHit[] = [];

  for (const rally of rallies) {
    if (matchType === 'drills') {
      rally.forEach((ev, idx) => {
        selectedHits.push({
          ev,
          shotInRallyIdx: idx,
          isRallyEnd: idx === rally.length - 1
        });
      });
      continue;
    }

    // Viterbi Dynamic Programming over strictly alternating Near <-> Far team peaks
    const m = rally.length;
    const dp = new Float64Array(m).fill(-1e9);
    const parent = new Int32Array(m).fill(-1);

    for (let i = 0; i < m; i++) {
      let skippedStrongBefore = 0;
      for (let s = 0; s < i; s++) {
        if (rally[s].strong && rally[i].time - rally[s].time > 0.35) {
          skippedStrongBefore++;
        }
      }
      dp[i] = rally[i].score - skippedStrongBefore * 0.85;

      for (let j = 0; j < i; j++) {
        if (rally[j].side === rally[i].side) continue;
        const dt = rally[i].time - rally[j].time;
        if (dt < 0.34 || dt > 2.65) continue;

        // Reward realistic Pickleball cross-net ball flight intervals (0.48s .. 1.75s)
        let flightReward = 0.22;
        if (dt >= 0.48 && dt <= 1.75) flightReward = 0.55;
        else if (dt > 1.75 && dt <= 2.35) flightReward = 0.28;

        let skippedBetween = 0;
        for (let s = j + 1; s < i; s++) {
          if (
            rally[s].strong &&
            rally[s].time - rally[j].time >= 0.38 &&
            rally[i].time - rally[s].time >= 0.38
          ) {
            skippedBetween++;
          }
        }

        const cand = dp[j] + rally[i].score + flightReward - skippedBetween * 0.8;
        if (cand > dp[i]) {
          dp[i] = cand;
          parent[i] = j;
        }
      }
    }

    let bestEnd = 0;
    let bestVal = -1e9;
    for (let i = 0; i < m; i++) {
      let skippedAfter = 0;
      for (let s = i + 1; s < m; s++) {
        if (rally[s].strong && rally[s].time - rally[i].time >= 0.38) {
          skippedAfter++;
        }
      }
      const val = dp[i] - skippedAfter * 0.85;
      if (val > bestVal) {
        bestVal = val;
        bestEnd = i;
      }
    }

    const chain: SidePeakEvent[] = [];
    let cur = bestEnd;
    while (cur >= 0) {
      chain.push(rally[cur]);
      cur = parent[cur];
    }
    chain.reverse();

    chain.forEach((ev, rIdx) => {
      selectedHits.push({
        ev,
        shotInRallyIdx: rIdx,
        isRallyEnd: rIdx === chain.length - 1
      });
    });
  }

  const hitScores = selectedHits.map((h) => h.ev.score).sort((a, b) => a - b);
  const medianSwing =
    hitScores.length > 0 ? hitScores[hitScores.length >> 1] : 1.0;

  const shots: ShotEvent[] = [];
  let rallyStartsFromBaseline = false;
  let prevShotType: ShotType | null = null;

  selectedHits.forEach((h, idx) => {
    const pTrack = players[h.ev.playerIdx];
    const pFrame = pTrack.frames[h.ev.frameIdx];

    if (h.shotInRallyIdx === 0) {
      rallyStartsFromBaseline = pFrame.zone === 'Baseline';
      prevShotType = null;
    }

    const { shotType, paceKmh, note } = classifyCourtShotType(
      pFrame.zone,
      h.ev.score,
      pFrame.verticalLift,
      h.shotInRallyIdx,
      rallyStartsFromBaseline,
      prevShotType,
      medianSwing,
      pFrame.hand
    );
    prevShotType = shotType;

    const ratio = h.ev.score / Math.max(0.65, medianSwing);
    let outcome: ShotOutcome = 'In Play';
    let quality: ShotQuality = 'Tốt';

    if (h.isRallyEnd) {
      outcome = ratio < 0.82 ? 'Lỗi kỹ thuật' : 'Winner';
      quality = outcome === 'Winner' ? 'Xuất sắc' : 'Cần chỉnh';
    } else if (ratio >= 1.15 || shotType === 'Drop' || shotType === 'Reset') {
      quality = 'Xuất sắc';
    } else if (ratio < 0.7) {
      quality = 'Cần chỉnh';
    }

    shots.push({
      id: `shot-${idx + 1}`,
      timestampSec: Number(h.ev.time.toFixed(1)),
      player: pTrack.profile.id,
      shotType,
      hand: pFrame.hand,
      quality,
      outcome,
      zone: pFrame.zone,
      paceKmh,
      note,
      hitX: Number(pFrame.headX.toFixed(3)),
      hitY: Number(pFrame.headY.toFixed(3)),
      thumbnailDataUrl: getThumbnailNearFrame(thumbnailsByFrame, h.ev.frameIdx)
    });
  });

  return shots;
}

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      resolve(res.split(',')[1] || '');
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu file video.'));
    reader.readAsDataURL(file);
  });
}

function buildAnnotatedReferenceFrame(
  baseThumbDataUrl: string | undefined,
  profiles: PlayerProfile[]
): Promise<string | null> {
  if (!baseThumbDataUrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0);
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      for (const p of profiles) {
        const x = p.anchorX * canvas.width;
        const y = Math.max(16, p.anchorY * canvas.height);
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.roundRect(x - 18, y - 12, 36, 20, 8);
        ctx.fill();
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = p.color;
        ctx.fillText(p.id, x, y + 3);
      }
      resolve(canvas.toDataURL('image/jpeg', 0.8).split(',')[1] || null);
    };
    img.onerror = () => resolve(null);
    img.src = baseThumbDataUrl;
  });
}

async function analyzeWithGeminiVision(
  file: File,
  courtOut: CourtTrackingOutput,
  profiles: PlayerProfile[],
  trackKeyframes: Record<string, PlayerTrackPoint[]>,
  options: AnalyzeOptions
): Promise<Omit<MatchAnalysis, 'ownerId' | 'ownerName' | 'createdAt'>> {
  const playerIds = profiles.map((p) => p.id);
  const firstThumb = courtOut.thumbnailsByFrame.get(0);
  const annotatedRefBase64 = await buildAnnotatedReferenceFrame(firstThumb, profiles);

  const parts: Array<Record<string, unknown>> = [
    {
      text: `Bạn là huấn luyện viên Pickleball chuyên nghiệp. Hãy xem toàn bộ video trận đấu "${options.title}" (thời lượng ${courtOut.durationSec}s, thể thức: ${options.matchType}).
Trong ảnh tham chiếu đính kèm, từng người chơi trên SÂN CHÍNH GIỮA đã được gắn mã định danh: ${playerIds.join(', ')}.
QUY TẮC BẮT BUỘC:
1. CHỈ phân tích trận đấu ở SÂN CHÍNH GIỮA, BỎ QUA hoàn toàn người ngồi ghế nghỉ và các sân bên cạnh.
2. Ghi nhận ĐẦY ĐỦ tất cả các cú chạm vợt trong từng pha bóng, theo dõi ĐÚNG TỪNG NGƯỜI (${playerIds.join(', ')}) kể cả khi một người nhoài sang ô đồng đội (poach) để đánh bóng.
3. Mỗi tình huống (rally) chỉ có tối đa 1 điểm kết thúc (Winner hoặc Lỗi kỹ thuật) ở cú đánh cuối cùng; các cú đánh trước đó là "In Play".
4. Phân loại đúng 1 trong 7 cú đánh chuẩn: Serve, Return, Drive, Drop, Reset, Dink, Lob và xác định "hand" là "Thuận tay" hoặc "Trái tay".
Trả về JSON thuần (không markdown):
{
  "overallScore": number (0-100),
  "summary": string (tiếng Việt, 2-3 câu đánh giá trận đấu),
  "shots": [
    {
      "timestampSec": number,
      "player": string (chọn đúng trong: ${playerIds.join(', ')}),
      "shotType": "Serve"|"Return"|"Drive"|"Drop"|"Reset"|"Dink"|"Lob",
      "hand": "Thuận tay"|"Trái tay",
      "quality": "Xuất sắc"|"Tốt"|"Cần chỉnh",
      "outcome": "Winner"|"In Play"|"Lỗi kỹ thuật",
      "zone": "Kitchen (NVZ)"|"Transition"|"Baseline",
      "paceKmh": number (20-100),
      "note": string (nhận xét kỹ thuật ngắn bằng tiếng Việt)
    }
  ],
  "improvements": [
    {
      "category": "Kỹ thuật"|"Chiến thuật"|"Di chuyển",
      "priority": "Cao"|"Trung bình",
      "title": string,
      "observation": string,
      "drill": string,
      "targetMetric": string
    }
  ]
}`
    }
  ];

  if (annotatedRefBase64) {
    parts.push({ text: 'Ảnh tham chiếu mã người chơi trên sân chính giữa:' });
    parts.push({
      inline_data: { mime_type: 'image/jpeg', data: annotatedRefBase64 }
    });
  }

  if (file.size <= 16 * 1024 * 1024) {
    const videoBase64 = await fileToBase64(file);
    parts.push({
      inline_data: {
        mime_type: file.type || 'video/mp4',
        data: videoBase64
      }
    });
  } else {
    const thumbEntries = Array.from(courtOut.thumbnailsByFrame.entries());
    const stride = Math.max(1, Math.floor(thumbEntries.length / 16));
    for (let i = 0; i < thumbEntries.length; i += stride) {
      const [fIdx, url] = thumbEntries[i];
      const b64 = url.split(',')[1];
      if (b64) {
        parts.push({ text: `Khung hình tại ${courtOut.sampleTimes[fIdx]}s:` });
        parts.push({ inline_data: { mime_type: 'image/jpeg', data: b64 } });
      }
    }
  }

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
      options.geminiApiKey || ''
    )}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2
        }
      })
    }
  );

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gemini Vision API lỗi (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const data = await resp.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(rawText);

  const shots: ShotEvent[] = (Array.isArray(parsed.shots) ? parsed.shots : []).map(
    (s: Partial<ShotEvent>, idx: number) => {
      const ts = Number(s.timestampSec ?? 0);
      const pid = playerIds.includes(String(s.player)) ? String(s.player) : playerIds[0];
      const prof = profiles.find((p) => p.id === pid) || profiles[0];
      const headPt = interpolateHeadPosition(
        trackKeyframes[pid] || [],
        prof.anchorX,
        prof.anchorY,
        ts
      );

      let nearestFrameIdx = 0;
      let bestDiff = Infinity;
      courtOut.sampleTimes.forEach((st, fIdx) => {
        const d = Math.abs(st - ts);
        if (d < bestDiff) {
          bestDiff = d;
          nearestFrameIdx = fIdx;
        }
      });

      return {
        id: `shot-${idx + 1}`,
        timestampSec: Number(ts.toFixed(1)),
        player: pid,
        shotType: STANDARD_SHOT_TYPES.includes(s.shotType as ShotType)
          ? (s.shotType as ShotType)
          : 'Dink',
        hand: s.hand === 'Trái tay' ? 'Trái tay' : 'Thuận tay',
        quality: (s.quality as ShotQuality) || 'Tốt',
        outcome: (s.outcome as ShotOutcome) || 'In Play',
        zone: (s.zone as CourtZone) || 'Kitchen (NVZ)',
        paceKmh: Number(s.paceKmh) || 48,
        note: s.note || 'Cú đánh đúng nhịp độ rally.',
        hitX: Number(headPt.x.toFixed(3)),
        hitY: Number(headPt.y.toFixed(3)),
        thumbnailDataUrl: getThumbnailNearFrame(
          courtOut.thumbnailsByFrame,
          nearestFrameIdx
        )
      };
    }
  );

  const metrics = computeMetricsFromShots(shots, profiles, trackKeyframes);
  const improvements: ImprovementTip[] = (
    Array.isArray(parsed.improvements) && parsed.improvements.length > 0
      ? parsed.improvements
      : buildImprovements(metrics, options.matchType)
  ).map((tip: Partial<ImprovementTip>, idx: number) => ({
    id: `tip-${idx + 1}`,
    category: tip.category || 'Kỹ thuật',
    priority: tip.priority || 'Cao',
    title: tip.title || 'Cải thiện kiểm soát bóng',
    observation: tip.observation || '',
    drill: tip.drill || '',
    targetMetric: tip.targetMetric || ''
  }));

  return {
    title: options.title,
    matchType: options.matchType,
    isPublic: true,
    durationSec: courtOut.durationSec,
    analysisMode: 'gemini-vision',
    players: playerIds,
    overallScore: Math.min(99, Math.max(40, Number(parsed.overallScore) || 80)),
    summary:
      parsed.summary ||
      'Trận đấu có nhịp độ rally tốt, cần tăng thêm các pha Drop để chiếm lĩnh vạch Kitchen.',
    metrics,
    shots,
    improvements
  };
}

export async function analyzePickleballVideo(
  file: File,
  options: AnalyzeOptions
): Promise<Omit<MatchAnalysis, 'ownerId' | 'ownerName' | 'createdAt'>> {
  options.onProgress?.(4, 'Đang tách âm thanh & nhận diện mặt sân chính giữa...');

  const [audioRes, courtOut] = await Promise.all([
    extractAudioImpacts(file),
    trackCourtPlayersAndBall(file, options.matchType, options.onProgress)
  ]);

  const profiles: PlayerProfile[] = courtOut.players.map((p) => p.profile);
  const trackKeyframes: Record<string, PlayerTrackPoint[]> = {};
  for (const p of courtOut.players) {
    trackKeyframes[p.profile.id] = p.frames.map((f) => ({
      t: Number(f.time.toFixed(2)),
      x: Number(f.headX.toFixed(3)),
      y: Number(f.headY.toFixed(3))
    }));
  }

  if (options.geminiApiKey && options.geminiApiKey.trim().length > 10) {
    options.onProgress?.(86, 'Đang phân tích sâu video bằng Gemini 2.5 Flash...');
    try {
      const result = await analyzeWithGeminiVision(
        file,
        courtOut,
        profiles,
        trackKeyframes,
        options
      );
      options.onProgress?.(100, 'Hoàn tất phân tích!');
      return result;
    } catch (err) {
      console.warn('Gemini Vision fallback to Court + Ball CV:', err);
    }
  }

  options.onProgress?.(90, 'Đang khớp quỹ đạo bóng & chuỗi cú đánh từng người...');
  const shots = solveShotsFromCourtAndAudio(courtOut, audioRes, options.matchType);

  let rallyCount = shots.length > 0 ? 1 : 0;
  for (let i = 1; i < shots.length; i++) {
    if (shots[i].timestampSec - shots[i - 1].timestampSec >= 2.8) rallyCount++;
  }

  const metrics = computeMetricsFromShots(shots, profiles, trackKeyframes);
  const overallScore = Math.min(
    96,
    Math.max(
      56,
      Math.round(metrics.consistencyPct * 0.55 + metrics.kitchenControlPct * 0.45 + 10)
    )
  );

  const playerIds = profiles.map((p) => p.id);
  const summary = `Phân tích ${rallyCount} tình huống (${shots.length} cú đánh) trong ${courtOut.durationSec} giây trên sân chính giữa: độ ổn định đạt ${metrics.consistencyPct}% (${metrics.winnerCount} Winner, ${metrics.unforcedErrors} lỗi kỹ thuật). Tỷ lệ kiểm soát khu vực Kitchen (NVZ) đạt ${metrics.kitchenControlPct}%, tốc độ bóng trung bình ${metrics.avgPaceKmh} km/h.`;

  options.onProgress?.(100, 'Hoàn tất phân tích!');

  return {
    title: options.title,
    matchType: options.matchType,
    isPublic: true,
    durationSec: courtOut.durationSec,
    analysisMode: 'motion-cv',
    players: playerIds,
    overallScore,
    summary,
    metrics,
    shots,
    improvements: buildImprovements(metrics, options.matchType)
  };
}

export function createDemoMatchAnalysis(): Omit<
  MatchAnalysis,
  'ownerId' | 'ownerName' | 'createdAt'
> {
  const profiles: PlayerProfile[] = [
    { id: 'P1', color: PLAYER_COLORS[0], team: 'near', anchorX: 0.32, anchorY: 0.5 },
    { id: 'P2', color: PLAYER_COLORS[1], team: 'near', anchorX: 0.52, anchorY: 0.41 },
    { id: 'P3', color: PLAYER_COLORS[2], team: 'far', anchorX: 0.45, anchorY: 0.22 },
    { id: 'P4', color: PLAYER_COLORS[3], team: 'far', anchorX: 0.53, anchorY: 0.22 }
  ];

  const trackKeyframes: Record<string, PlayerTrackPoint[]> = {
    P1: [
      { t: 0, x: 0.31, y: 0.54 },
      { t: 5, x: 0.34, y: 0.46 },
      { t: 11, x: 0.4, y: 0.43 },
      { t: 13.4, x: 0.5, y: 0.41 },
      { t: 15.5, x: 0.35, y: 0.46 }
    ],
    P2: [
      { t: 0, x: 0.53, y: 0.44 },
      { t: 8.2, x: 0.54, y: 0.41 },
      { t: 13.4, x: 0.61, y: 0.43 }
    ],
    P3: [
      { t: 0, x: 0.44, y: 0.22 },
      { t: 9.6, x: 0.45, y: 0.25 }
    ],
    P4: [
      { t: 0, x: 0.53, y: 0.22 },
      { t: 6.4, x: 0.52, y: 0.25 }
    ]
  };

  const demoShots: ShotEvent[] = [
    {
      id: 'shot-1',
      timestampSec: 1.5,
      player: 'P1',
      shotType: 'Serve',
      hand: 'Thuận tay',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Baseline',
      paceKmh: 68,
      hitX: 0.31,
      hitY: 0.53,
      note: 'Giao bóng thuận tay sâu về góc cuối sân, ép đối thủ trả bóng ngắn.'
    },
    {
      id: 'shot-2',
      timestampSec: 3.1,
      player: 'P3',
      shotType: 'Return',
      hand: 'Trái tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Baseline',
      paceKmh: 56,
      hitX: 0.44,
      hitY: 0.23,
      note: 'Trả giao bóng trái tay sâu, đủ thời gian dâng lên lưới.'
    },
    {
      id: 'shot-3',
      timestampSec: 4.8,
      player: 'P1',
      shotType: 'Drop',
      hand: 'Thuận tay',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Transition',
      paceKmh: 36,
      hitX: 0.34,
      hitY: 0.46,
      note: 'Cú Drop vòng cung mềm qua mép lưới vào ô Kitchen.'
    },
    {
      id: 'shot-4',
      timestampSec: 6.4,
      player: 'P4',
      shotType: 'Dink',
      hand: 'Trái tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 28,
      hitX: 0.52,
      hitY: 0.25,
      note: 'Dink trái tay chéo sân giữ bóng thấp.'
    },
    {
      id: 'shot-5',
      timestampSec: 8.2,
      player: 'P2',
      shotType: 'Dink',
      hand: 'Thuận tay',
      quality: 'Cần chỉnh',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 32,
      hitX: 0.54,
      hitY: 0.41,
      note: 'Dink hơi cao hơn mép lưới ~15cm, tạo cơ hội cho đối thủ tấn công.'
    },
    {
      id: 'shot-6',
      timestampSec: 9.6,
      player: 'P3',
      shotType: 'Drive',
      hand: 'Thuận tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 81,
      hitX: 0.45,
      hitY: 0.25,
      note: 'Drive thuận tay tốc độ cao nhắm vào khoảng giữa sân.'
    },
    {
      id: 'shot-7',
      timestampSec: 11.0,
      player: 'P1',
      shotType: 'Reset',
      hand: 'Trái tay',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Transition',
      paceKmh: 34,
      hitX: 0.4,
      hitY: 0.43,
      note: 'Chặn trái tay mềm hóa giải cú Drive mạnh thành bóng rơi sát lưới.'
    },
    {
      id: 'shot-8',
      timestampSec: 12.3,
      player: 'P4',
      shotType: 'Dink',
      hand: 'Thuận tay',
      quality: 'Cần chỉnh',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 30,
      hitX: 0.52,
      hitY: 0.25,
      note: 'Trả Dink hơi bổng sang phần sân phải.'
    },
    {
      id: 'shot-9',
      timestampSec: 13.4,
      player: 'P1',
      shotType: 'Drive',
      hand: 'Thuận tay',
      quality: 'Xuất sắc',
      outcome: 'Winner',
      zone: 'Kitchen (NVZ)',
      paceKmh: 76,
      hitX: 0.5,
      hitY: 0.41,
      note: 'P1 chủ động nhoài sang ô bên phải của P2 (poach) dứt điểm Drive Winner!'
    }
  ];

  const metrics = computeMetricsFromShots(demoShots, profiles, trackKeyframes);
  return {
    title: 'Tình huống Đôi Sân Giữa — P1 Poach Dứt Điểm (Mẫu)',
    matchType: 'doubles',
    isPublic: true,
    durationSec: 15.5,
    analysisMode: 'motion-cv',
    players: ['P1', 'P2', 'P3', 'P4'],
    overallScore: 86,
    summary:
      'Phân tích 1 tình huống (9 cú đánh) trên sân chính giữa: chuyển trạng thái mượt từ Baseline lên Kitchen nhờ cú Drop và Reset, kết thúc bằng pha P1 nhoài người sang ô đồng đội (poach) đánh Drive Winner.',
    metrics,
    shots: demoShots,
    improvements: buildImprovements(metrics, 'doubles')
  };
}

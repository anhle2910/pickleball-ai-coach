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
  classifyPlayerZone,
  interpolateHeadPosition,
  PLAYER_COLORS,
  trackPlayersAndExtractKinematics,
  type PoseTrackingOutput,
  type TrackedPlayer
} from './poseTracker';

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

interface PlayerFrameKinematics {
  rawSwing: number;
  normSwing: number;
  activeArm: 'right' | 'left';
  deltaY: number; // <0 upward lift, >0 downward smash/drive
  contactYNorm: number; // 0 = shoulder, 1 = hip
  hand: ShotHand;
  zone: CourtZone;
}

function computeAllPlayerKinematics(
  players: TrackedPlayer[],
  sampleTimes: number[]
): PlayerFrameKinematics[][] {
  const numFrames = sampleTimes.length;
  const rawKin: PlayerFrameKinematics[][] = players.map((player) => {
    const arr: PlayerFrameKinematics[] = [];

    for (let k = 0; k < numFrames; k++) {
      const cur = player.frames[k];
      const zone = classifyPlayerZone(cur.footY, player.profile.team, player);

      if (!cur.matched || !cur.obs) {
        arr.push({
          rawSwing: 0,
          normSwing: 0,
          activeArm: 'right',
          deltaY: 0,
          contactYNorm: 0.55,
          hand: 'Thuận tay',
          zone
        });
        continue;
      }

      // Find nearest valid observation within -2..-1 and +1..+2 frames
      let prevIdx = -1;
      for (let p = k - 1; p >= Math.max(0, k - 2); p--) {
        if (player.frames[p].matched && player.frames[p].obs) {
          prevIdx = p;
          break;
        }
      }
      let nextIdx = -1;
      for (let n = k + 1; n <= Math.min(numFrames - 1, k + 2); n++) {
        if (player.frames[n].matched && player.frames[n].obs) {
          nextIdx = n;
          break;
        }
      }

      const obs = cur.obs;
      let vR = 0;
      let vL = 0;
      let dyR = 0;
      let dyL = 0;

      if (prevIdx >= 0 && nextIdx >= 0) {
        const pObs = player.frames[prevIdx].obs!;
        const nObs = player.frames[nextIdx].obs!;
        const dt = Math.max(0.08, sampleTimes[nextIdx] - sampleTimes[prevIdx]);
        if (obs.wristVisR >= 0.24) {
          vR =
            (Math.hypot(obs.relRW.x - pObs.relRW.x, obs.relRW.y - pObs.relRW.y) +
              Math.hypot(nObs.relRW.x - obs.relRW.x, nObs.relRW.y - obs.relRW.y)) /
            dt;
          dyR = nObs.relRW.y - pObs.relRW.y;
        }
        if (obs.wristVisL >= 0.24) {
          vL =
            (Math.hypot(obs.relLW.x - pObs.relLW.x, obs.relLW.y - pObs.relLW.y) +
              Math.hypot(nObs.relLW.x - obs.relLW.x, nObs.relLW.y - obs.relLW.y)) /
            dt;
          dyL = nObs.relLW.y - pObs.relLW.y;
        }
      } else if (prevIdx >= 0) {
        const pObs = player.frames[prevIdx].obs!;
        const dt = Math.max(0.05, sampleTimes[k] - sampleTimes[prevIdx]);
        if (obs.wristVisR >= 0.24) {
          vR = Math.hypot(obs.relRW.x - pObs.relRW.x, obs.relRW.y - pObs.relRW.y) / dt;
          dyR = obs.relRW.y - pObs.relRW.y;
        }
        if (obs.wristVisL >= 0.24) {
          vL = Math.hypot(obs.relLW.x - pObs.relLW.x, obs.relLW.y - pObs.relLW.y) / dt;
          dyL = obs.relLW.y - pObs.relLW.y;
        }
      }

      const scoreR = vR + obs.paddleDiffR * 5.2;
      const scoreL = vL + obs.paddleDiffL * 5.2;
      const activeArm: 'right' | 'left' = scoreR >= scoreL * 0.88 ? 'right' : 'left';

      const vMax = Math.max(vR, vL);
      const vMin = Math.min(vR, vL);
      const wristsDist = Math.hypot(
        obs.relRW.x - obs.relLW.x,
        obs.relRW.y - obs.relLW.y
      );
      const isTwoHanded = wristsDist < 0.65;

      // Penalize symmetric two-arm running motion when wrists are far apart
      let symmetryFactor = 1.0;
      if (!isTwoHanded && vMax > 0.1 && vMin > 0.72 * vMax) {
        symmetryFactor = 0.52;
      }

      const activeRel = activeArm === 'right' ? obs.relRW : obs.relLW;
      const extension = Math.hypot(activeRel.x, activeRel.y - 0.35);
      const extBonus = Math.max(0, extension - 0.52) * 0.55;
      const paddlePeak = Math.max(obs.paddleDiffR, obs.paddleDiffL) * 6.0;

      const rawSwing = (vMax * symmetryFactor + paddlePeak + extBonus);

      // Camera-invariant anatomical Forehand vs Backhand:
      // Right-hand dominant: wrist on anatomical left side of midline (anatProjR < -0.06) or 2H-backhand -> Trái tay
      let hand: ShotHand = 'Thuận tay';
      if (activeArm === 'right') {
        if (obs.anatProjR < -0.06 || (isTwoHanded && obs.anatProjR < 0.08)) {
          hand = 'Trái tay';
        }
      } else {
        // Left-arm dominant swing
        if (obs.anatProjL > 0.06) {
          hand = 'Trái tay';
        }
      }

      arr.push({
        rawSwing,
        normSwing: 0,
        activeArm,
        deltaY: activeArm === 'right' ? dyR : dyL,
        contactYNorm: activeArm === 'right' ? obs.wristYNormR : obs.wristYNormL,
        hand,
        zone
      });
    }

    return arr;
  });

  // Compute global active scale so idle watching partners aren't artificially boosted
  const allNonZero = rawKin
    .flat()
    .map((x) => x.rawSwing)
    .filter((v) => v > 0.05)
    .sort((a, b) => a - b);
  const globalMed =
    allNonZero.length > 0 ? allNonZero[Math.floor(allNonZero.length * 0.5)] : 1.0;
  const globalQ80 =
    allNonZero.length > 0 ? allNonZero[Math.floor(allNonZero.length * 0.8)] : 2.2;
  const minScaleFloor = Math.max(0.55, (globalQ80 - globalMed) * 0.7);

  for (let p = 0; p < players.length; p++) {
    const vals = rawKin[p]
      .map((x) => x.rawSwing)
      .filter((v) => v > 0.02)
      .sort((a, b) => a - b);
    const med = vals.length > 0 ? vals[Math.floor(vals.length * 0.5)] : globalMed;
    const devs = vals.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    const mad =
      devs.length > 0 ? devs[Math.floor(devs.length * 0.5)] * 1.4826 : minScaleFloor;
    const denom = Math.max(mad, minScaleFloor);

    for (let k = 0; k < numFrames; k++) {
      rawKin[p][k].normSwing = Math.max(0, (rawKin[p][k].rawSwing - med * 0.75) / denom);
    }
  }

  return rawKin;
}

function getThumbnailNearFrame(
  thumbnailsByFrame: Map<number, string>,
  k: number
): string | undefined {
  for (let d = 0; d <= 3; d++) {
    if (thumbnailsByFrame.has(k + d)) return thumbnailsByFrame.get(k + d);
    if (thumbnailsByFrame.has(k - d)) return thumbnailsByFrame.get(k - d);
  }
  return undefined;
}

function classifyBiomechanicalShot(
  kin: PlayerFrameKinematics,
  shotInRallyIdx: number,
  rallyStartsFromBaseline: boolean,
  prevShotType: ShotType | null,
  medianHitSwing: number
): { shotType: ShotType; paceKmh: number; note: string } {
  const speedRatio = kin.normSwing / Math.max(0.8, medianHitSwing);
  let shotType: ShotType = 'Dink';

  if (shotInRallyIdx === 0 && rallyStartsFromBaseline && kin.zone === 'Baseline') {
    shotType = 'Serve';
  } else if (
    shotInRallyIdx === 1 &&
    prevShotType === 'Serve' &&
    (kin.zone === 'Baseline' || kin.zone === 'Transition')
  ) {
    shotType = 'Return';
  } else if (kin.deltaY < -0.42 && kin.contactYNorm <= 0.22) {
    shotType = 'Lob';
  } else if (speedRatio >= 1.28 || (kin.zone === 'Baseline' && speedRatio >= 1.08)) {
    shotType = 'Drive';
  } else if (kin.zone === 'Kitchen (NVZ)') {
    if (prevShotType === 'Drive' && speedRatio < 1.05) {
      shotType = 'Reset';
    } else {
      shotType = 'Dink';
    }
  } else if (kin.zone === 'Transition') {
    if (prevShotType === 'Drive') {
      shotType = 'Reset';
    } else {
      shotType = kin.deltaY < -0.08 ? 'Drop' : 'Reset';
    }
  } else {
    // Baseline after return
    shotType = kin.deltaY < -0.28 && kin.contactYNorm <= 0.35 ? 'Lob' : 'Drop';
  }

  const basePace: Record<ShotType, number> = {
    Serve: 62,
    Return: 56,
    Drive: 78,
    Drop: 36,
    Reset: 32,
    Dink: 27,
    Lob: 44
  };
  const paceKmh = Math.min(
    98,
    Math.max(22, Math.round(basePace[shotType] + (speedRatio - 1) * 16))
  );

  const handLabel = kin.hand.toLowerCase();
  const noteMap: Record<ShotType, string> = {
    Serve: `Giao bóng ${handLabel} sâu về cuối sân mở đầu tình huống.`,
    Return: `Trả giao bóng ${handLabel} sâu tạo thời gian dâng lên lưới.`,
    Drive: `Drive ${handLabel} tốc độ cao tạo áp lực trực diện.`,
    Drop: `Bỏ nhỏ (Drop) ${handLabel} vòng cung mềm đưa bóng vào vùng Kitchen.`,
    Reset: `Chặn ${handLabel} giảm lực hóa giải bóng tấn công vào khu vực an toàn.`,
    Dink: `Dink ${handLabel} kiểm soát bóng thấp qua mép lưới tại vạch Kitchen.`,
    Lob: `Lốp bóng (Lob) ${handLabel} cao qua tầm với đối thủ trên lưới.`
  };

  return { shotType, paceKmh, note: noteMap[shotType] };
}

interface CandidateHit {
  time: number;
  frameIdx: number;
  nearScore: number;
  farScore: number;
  nearBestPlayerIdx: number;
  farBestPlayerIdx: number;
  hasAudioPop: boolean;
}

function solveShotsFromPoseAndAudio(
  poseOut: PoseTrackingOutput,
  audio: AudioAnalysisResult,
  matchType: MatchFormat
): ShotEvent[] {
  const { players, sampleTimes, thumbnailsByFrame } = poseOut;
  const numFrames = sampleTimes.length;
  if (numFrames === 0 || players.length === 0) return [];

  const kin = computeAllPlayerKinematics(players, sampleTimes);

  const nearIndices = players
    .map((p, idx) => (p.profile.team === 'near' ? idx : -1))
    .filter((i) => i >= 0);
  const farIndices = players
    .map((p, idx) => (p.profile.team === 'far' ? idx : -1))
    .filter((i) => i >= 0);

  // Audio bonus per frame (±0.13s tolerance)
  const audioBonus = new Float32Array(numFrames);
  const audioFlag = new Uint8Array(numFrames);
  for (const imp of audio.impacts) {
    let bestK = 0;
    let bestDist = Infinity;
    for (let k = 0; k < numFrames; k++) {
      const d = Math.abs(sampleTimes[k] - imp.time);
      if (d < bestDist) {
        bestDist = d;
        bestK = k;
      }
    }
    if (bestDist <= 0.16) {
      audioBonus[bestK] = Math.max(audioBonus[bestK], 1.35 * imp.strength + 0.55);
      audioFlag[bestK] = 1;
    }
  }

  // Team swing score at each frame (looking at ±1 frame local max for exact audio alignment)
  const getBestOnTeam = (teamIdxs: number[], k: number) => {
    let bestScore = 0;
    let bestP = teamIdxs[0] ?? 0;
    for (const pIdx of teamIdxs) {
      let localSwing = kin[pIdx][k].normSwing;
      if (k > 0) localSwing = Math.max(localSwing, kin[pIdx][k - 1].normSwing * 0.88);
      if (k + 1 < numFrames) {
        localSwing = Math.max(localSwing, kin[pIdx][k + 1].normSwing * 0.88);
      }
      if (localSwing > bestScore) {
        bestScore = localSwing;
        bestP = pIdx;
      }
    }
    return { bestScore, bestP };
  };

  // Build candidate moments from either verified audio pops (with active center-court pose) or strong pose swing peaks
  const frameCombined = new Float32Array(numFrames);
  const nearTeamArr: Array<{ bestScore: number; bestP: number }> = [];
  const farTeamArr: Array<{ bestScore: number; bestP: number }> = [];

  for (let k = 0; k < numFrames; k++) {
    const nearRes = getBestOnTeam(nearIndices, k);
    const farRes =
      farIndices.length > 0 ? getBestOnTeam(farIndices, k) : { bestScore: 0, bestP: 0 };
    nearTeamArr.push(nearRes);
    farTeamArr.push(farRes);

    const maxPose = Math.max(nearRes.bestScore, farRes.bestScore);
    // Gate out adjacent-court audio pops when NO center-court player is moving their paddle arm!
    const gatedAudio = maxPose >= 0.42 ? audioBonus[k] : 0;
    frameCombined[k] = maxPose + gatedAudio;
  }

  const candidates: CandidateHit[] = [];
  const minPeakGate = audio.hasReliableAudio ? 1.05 : 0.92;

  for (let k = 1; k < numFrames - 1; k++) {
    const s = frameCombined[k];
    const isLocalMax = s >= frameCombined[k - 1] && s >= frameCombined[k + 1];
    if (!isLocalMax && audioFlag[k] === 0) continue;
    if (s < minPeakGate) continue;

    const t = sampleTimes[k];
    const cand: CandidateHit = {
      time: t,
      frameIdx: k,
      nearScore:
        nearTeamArr[k].bestScore +
        (nearTeamArr[k].bestScore >= 0.38 ? audioBonus[k] : 0),
      farScore:
        farTeamArr[k].bestScore +
        (farTeamArr[k].bestScore >= 0.38 ? audioBonus[k] : 0),
      nearBestPlayerIdx: nearTeamArr[k].bestP,
      farBestPlayerIdx: farTeamArr[k].bestP,
      hasAudioPop: audioFlag[k] === 1 && Math.max(nearTeamArr[k].bestScore, farTeamArr[k].bestScore) >= 0.42
    };

    if (candidates.length > 0 && t - candidates[candidates.length - 1].time < 0.34) {
      const prev = candidates[candidates.length - 1];
      if (
        Math.max(cand.nearScore, cand.farScore) >
        Math.max(prev.nearScore, prev.farScore)
      ) {
        candidates[candidates.length - 1] = cand;
      }
    } else {
      candidates.push(cand);
    }
  }

  // Fallback only if zero candidates passed threshold: take single strongest frame
  if (candidates.length === 0) {
    let bestK = 0;
    for (let k = 1; k < numFrames; k++) {
      if (frameCombined[k] > frameCombined[bestK]) bestK = k;
    }
    candidates.push({
      time: sampleTimes[bestK],
      frameIdx: bestK,
      nearScore: nearTeamArr[bestK].bestScore,
      farScore: farTeamArr[bestK].bestScore,
      nearBestPlayerIdx: nearTeamArr[bestK].bestP,
      farBestPlayerIdx: farTeamArr[bestK].bestP,
      hasAudioPop: false
    });
  }

  // Segment candidates into distinct rallies separated by dead-ball gaps >= 2.75s
  const rallies: CandidateHit[][] = [];
  for (const c of candidates) {
    if (
      rallies.length === 0 ||
      c.time - rallies[rallies.length - 1][rallies[rallies.length - 1].length - 1].time >= 2.75
    ) {
      rallies.push([c]);
    } else {
      rallies[rallies.length - 1].push(c);
    }
  }

  interface ChosenHit {
    cand: CandidateHit;
    side: 'near' | 'far';
    playerIdx: number;
    shotInRallyIdx: number;
    isRallyEnd: boolean;
  }

  const chosenHits: ChosenHit[] = [];

  for (const rally of rallies) {
    if (matchType === 'drills') {
      rally.forEach((c, idx) => {
        chosenHits.push({
          cand: c,
          side: 'near',
          playerIdx: c.nearBestPlayerIdx,
          shotInRallyIdx: idx,
          isRallyEnd: idx === rally.length - 1
        });
      });
      continue;
    }

    // Viterbi Dynamic Programming for globally optimal Near <-> Far alternating rally sequence!
    const m = rally.length;
    const dpNear = new Float64Array(m).fill(-1e9);
    const dpFar = new Float64Array(m).fill(-1e9);
    const parentNear = new Int32Array(m).fill(-1);
    const parentFar = new Int32Array(m).fill(-1);

    const strongHitFlags = rally.map(
      (c) => c.hasAudioPop || Math.max(c.nearScore, c.farScore) >= 1.85
    );

    for (let i = 0; i < m; i++) {
      // Allow starting rally at i (penalize skipping earlier strong hits)
      let skippedBefore = 0;
      for (let s = 0; s < i; s++) {
        if (strongHitFlags[s]) skippedBefore++;
      }
      if (rally[i].nearScore >= 0.45) {
        dpNear[i] = rally[i].nearScore - skippedBefore * 1.15;
      }
      if (rally[i].farScore >= 0.45) {
        dpFar[i] = rally[i].farScore - skippedBefore * 1.15;
      }

      for (let j = 0; j < i; j++) {
        const dt = rally[i].time - rally[j].time;
        if (dt < 0.36 || dt > 2.65) continue;

        let flightBonus = 0.1;
        if (dt >= 0.52 && dt <= 1.75) flightBonus = 0.42;
        else if (dt > 1.75 && dt <= 2.35) flightBonus = 0.18;

        let skippedBetween = 0;
        for (let s = j + 1; s < i; s++) {
          if (strongHitFlags[s]) skippedBetween++;
        }
        const skipPenalty = skippedBetween * 1.1;

        // Far(j) -> Near(i)
        if (rally[i].nearScore >= 0.38 && dpFar[j] > -1e8) {
          const candScore = dpFar[j] + rally[i].nearScore + flightBonus - skipPenalty;
          if (candScore > dpNear[i]) {
            dpNear[i] = candScore;
            parentNear[i] = j;
          }
        }

        // Near(j) -> Far(i)
        if (rally[i].farScore >= 0.38 && dpNear[j] > -1e8) {
          const candScore = dpNear[j] + rally[i].farScore + flightBonus - skipPenalty;
          if (candScore > dpFar[i]) {
            dpFar[i] = candScore;
            parentFar[i] = j;
          }
        }
      }
    }

    // Find best ending state (penalizing trailing skipped strong hits)
    let bestEndIdx = 0;
    let bestEndSide: 'near' | 'far' =
      rally[0].nearScore >= rally[0].farScore ? 'near' : 'far';
    let bestTotal = -1e9;

    for (let i = 0; i < m; i++) {
      let skippedAfter = 0;
      for (let s = i + 1; s < m; s++) {
        if (strongHitFlags[s]) skippedAfter++;
      }
      const nVal = dpNear[i] - skippedAfter * 1.15;
      if (nVal > bestTotal) {
        bestTotal = nVal;
        bestEndIdx = i;
        bestEndSide = 'near';
      }
      const fVal = dpFar[i] - skippedAfter * 1.15;
      if (fVal > bestTotal) {
        bestTotal = fVal;
        bestEndIdx = i;
        bestEndSide = 'far';
      }
    }

    const seq: Array<{ idx: number; side: 'near' | 'far' }> = [];
    let curIdx = bestEndIdx;
    let curSide: 'near' | 'far' = bestEndSide;
    while (curIdx >= 0) {
      seq.push({ idx: curIdx, side: curSide });
      const nextIdx = curSide === 'near' ? parentNear[curIdx] : parentFar[curIdx];
      curSide = curSide === 'near' ? 'far' : 'near';
      curIdx = nextIdx;
    }
    seq.reverse();

    seq.forEach((stepItem, rIdx) => {
      const c = rally[stepItem.idx];
      const pIdx =
        stepItem.side === 'near' ? c.nearBestPlayerIdx : c.farBestPlayerIdx;
      chosenHits.push({
        cand: c,
        side: stepItem.side,
        playerIdx: pIdx,
        shotInRallyIdx: rIdx,
        isRallyEnd: rIdx === seq.length - 1
      });
    });
  }

  // Median swing across chosen hits for relative shot-type pace scaling
  const swingVals = chosenHits
    .map((h) => kin[h.playerIdx][h.cand.frameIdx].normSwing)
    .sort((a, b) => a - b);
  const medianHitSwing =
    swingVals.length > 0 ? swingVals[Math.floor(swingVals.length * 0.5)] : 1.2;

  const shots: ShotEvent[] = [];
  let rallyStartsFromBaseline = false;
  let prevShotType: ShotType | null = null;

  chosenHits.forEach((h, idx) => {
    const pKin = kin[h.playerIdx][h.cand.frameIdx];
    const pTrack = players[h.playerIdx];
    const pFrame = pTrack.frames[h.cand.frameIdx];

    if (h.shotInRallyIdx === 0) {
      rallyStartsFromBaseline = pKin.zone === 'Baseline';
      prevShotType = null;
    }

    const { shotType, paceKmh, note } = classifyBiomechanicalShot(
      pKin,
      h.shotInRallyIdx,
      rallyStartsFromBaseline,
      prevShotType,
      medianHitSwing
    );
    prevShotType = shotType;

    let outcome: ShotOutcome = 'In Play';
    let quality: ShotQuality = 'Tốt';
    const ratio = pKin.normSwing / Math.max(0.8, medianHitSwing);

    if (h.isRallyEnd) {
      outcome = ratio < 0.78 ? 'Lỗi kỹ thuật' : 'Winner';
      quality = outcome === 'Winner' ? 'Xuất sắc' : 'Cần chỉnh';
    } else if (ratio >= 1.12 || shotType === 'Drop' || shotType === 'Reset') {
      quality = 'Xuất sắc';
    } else if (ratio < 0.65) {
      quality = 'Cần chỉnh';
    }

    shots.push({
      id: `shot-${idx + 1}`,
      timestampSec: Number(h.cand.time.toFixed(1)),
      player: pTrack.profile.id,
      shotType,
      hand: pKin.hand,
      quality,
      outcome,
      zone: pKin.zone,
      paceKmh,
      note,
      hitX: Number(pFrame.headX.toFixed(3)),
      hitY: Number(pFrame.headY.toFixed(3)),
      thumbnailDataUrl: getThumbnailNearFrame(thumbnailsByFrame, h.cand.frameIdx)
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
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      for (const p of profiles) {
        const x = p.anchorX * canvas.width;
        const y = Math.max(20, p.anchorY * canvas.height);
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.roundRect(x - 22, y - 14, 44, 24, 10);
        ctx.fill();
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = p.color;
        ctx.fillText(p.id, x, y + 4);
      }
      resolve(canvas.toDataURL('image/jpeg', 0.8).split(',')[1] || null);
    };
    img.onerror = () => resolve(null);
    img.src = baseThumbDataUrl;
  });
}

async function analyzeWithGeminiVision(
  file: File,
  poseOut: PoseTrackingOutput,
  profiles: PlayerProfile[],
  trackKeyframes: Record<string, PlayerTrackPoint[]>,
  options: AnalyzeOptions
): Promise<Omit<MatchAnalysis, 'ownerId' | 'ownerName' | 'createdAt'>> {
  const playerIds = profiles.map((p) => p.id);
  const firstThumb = poseOut.thumbnailsByFrame.get(0);
  const annotatedRefBase64 = await buildAnnotatedReferenceFrame(firstThumb, profiles);

  const parts: Array<Record<string, unknown>> = [
    {
      text: `Bạn là huấn luyện viên Pickleball chuyên nghiệp. Hãy xem video trận đấu "${options.title}" (thời lượng ${poseOut.durationSec}s, thể thức: ${options.matchType}).
Trong ảnh tham chiếu đính kèm, từng người chơi trên SÂN CHÍNH GIỮA đã được đánh dấu mã định danh ngay trên đầu gồm: ${playerIds.join(', ')}.
QUY TẮC BẮT BUỘC:
1. CHỈ phân tích trận đấu ở SÂN CHÍNH GIỮA, BỎ QUA hoàn toàn người và bóng ở các sân bên cạnh.
2. Theo dõi ĐÚNG TỪNG NGƯỜI (${playerIds.join(', ')}) theo ngoại hình/trang phục trong suốt pha bóng — lưu ý một người có thể nhoài sang phần sân của đồng đội (poach) để đánh bóng, phải gán đúng cho người thực sự chạm vợt vào bóng.
3. Mỗi tình huống (rally) chỉ có tối đa 1 điểm kết thúc (Winner hoặc Lỗi kỹ thuật) ở cú đánh cuối cùng; các cú đánh trước đó trong rally là "In Play".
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

  // Send native inline video if <= 15 MB, otherwise dense sampled frames
  if (file.size <= 15 * 1024 * 1024) {
    const videoBase64 = await fileToBase64(file);
    parts.push({
      inline_data: {
        mime_type: file.type || 'video/mp4',
        data: videoBase64
      }
    });
  } else {
    const thumbEntries = Array.from(poseOut.thumbnailsByFrame.entries());
    const stride = Math.max(1, Math.floor(thumbEntries.length / 14));
    for (let i = 0; i < thumbEntries.length; i += stride) {
      const [fIdx, url] = thumbEntries[i];
      const b64 = url.split(',')[1];
      if (b64) {
        parts.push({ text: `Khung hình tại ${poseOut.sampleTimes[fIdx]}s:` });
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
      poseOut.sampleTimes.forEach((st, fIdx) => {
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
          poseOut.thumbnailsByFrame,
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
    durationSec: poseOut.durationSec,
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
  options.onProgress?.(4, 'Đang tách âm thanh va chạm vợt & khởi tạo Pose AI...');

  const [audioRes, poseOut] = await Promise.all([
    extractAudioImpacts(file),
    trackPlayersAndExtractKinematics(file, options.matchType, options.onProgress)
  ]);

  const profiles: PlayerProfile[] = poseOut.players.map((p) => p.profile);
  const trackKeyframes: Record<string, PlayerTrackPoint[]> = {};
  for (const p of poseOut.players) {
    trackKeyframes[p.profile.id] = p.frames.map((f) => ({
      t: Number(f.time.toFixed(2)),
      x: Number(f.headX.toFixed(3)),
      y: Number(f.headY.toFixed(3))
    }));
  }

  if (options.geminiApiKey && options.geminiApiKey.trim().length > 10) {
    options.onProgress?.(85, 'Đang phân tích video đa phương thức bằng Gemini 2.5 Flash...');
    try {
      const result = await analyzeWithGeminiVision(
        file,
        poseOut,
        profiles,
        trackKeyframes,
        options
      );
      options.onProgress?.(100, 'Hoàn tất phân tích!');
      return result;
    } catch (err) {
      console.warn('Gemini Vision fallback to Pose + Audio CV:', err);
    }
  }

  options.onProgress?.(88, 'Đang giải bài toán chuỗi cú đánh & gán đúng người chạm bóng...');
  const shots = solveShotsFromPoseAndAudio(poseOut, audioRes, options.matchType);

  let rallyCount = shots.length > 0 ? 1 : 0;
  for (let i = 1; i < shots.length; i++) {
    if (shots[i].timestampSec - shots[i - 1].timestampSec >= 2.8) rallyCount++;
  }

  const metrics = computeMetricsFromShots(shots, profiles, trackKeyframes);
  const overallScore = Math.min(
    96,
    Math.max(
      54,
      Math.round(metrics.consistencyPct * 0.55 + metrics.kitchenControlPct * 0.45 + 10)
    )
  );

  const playerIds = profiles.map((p) => p.id);
  const summary = `Phân tích ${rallyCount} tình huống (${shots.length} cú đánh) trong ${poseOut.durationSec} giây trên sân chính giữa: độ ổn định đạt ${metrics.consistencyPct}% (${metrics.winnerCount} Winner, ${metrics.unforcedErrors} lỗi kỹ thuật). Tỷ lệ kiểm soát khu vực Kitchen (NVZ) đạt ${metrics.kitchenControlPct}%, tốc độ bóng trung bình ${metrics.avgPaceKmh} km/h.`;

  options.onProgress?.(100, 'Hoàn tất phân tích!');

  return {
    title: options.title,
    matchType: options.matchType,
    isPublic: true,
    durationSec: poseOut.durationSec,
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
    { id: 'P1', color: PLAYER_COLORS[0], team: 'near', anchorX: 0.34, anchorY: 0.56 },
    { id: 'P2', color: PLAYER_COLORS[1], team: 'near', anchorX: 0.68, anchorY: 0.56 },
    { id: 'P3', color: PLAYER_COLORS[2], team: 'far', anchorX: 0.37, anchorY: 0.24 },
    { id: 'P4', color: PLAYER_COLORS[3], team: 'far', anchorX: 0.63, anchorY: 0.24 }
  ];

  const trackKeyframes: Record<string, PlayerTrackPoint[]> = {
    P1: [
      { t: 0, x: 0.32, y: 0.62 },
      { t: 5, x: 0.35, y: 0.54 },
      { t: 11, x: 0.42, y: 0.5 },
      { t: 13.4, x: 0.57, y: 0.48 }, // P1 poaches into P2's right side!
      { t: 16, x: 0.36, y: 0.54 }
    ],
    P2: [
      { t: 0, x: 0.68, y: 0.56 },
      { t: 8.2, x: 0.66, y: 0.5 },
      { t: 13.4, x: 0.74, y: 0.52 }
    ],
    P3: [
      { t: 0, x: 0.36, y: 0.24 },
      { t: 9.6, x: 0.4, y: 0.28 }
    ],
    P4: [
      { t: 0, x: 0.63, y: 0.24 },
      { t: 6.4, x: 0.61, y: 0.28 }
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
      hitX: 0.33,
      hitY: 0.6,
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
      hitX: 0.37,
      hitY: 0.25,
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
      hitX: 0.35,
      hitY: 0.54,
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
      hitX: 0.61,
      hitY: 0.28,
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
      hitX: 0.66,
      hitY: 0.5,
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
      hitX: 0.4,
      hitY: 0.28,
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
      hitX: 0.42,
      hitY: 0.5,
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
      hitX: 0.6,
      hitY: 0.28,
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
      hitX: 0.57,
      hitY: 0.48,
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

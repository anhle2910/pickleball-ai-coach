import type {
  CourtZone,
  ImprovementTip,
  MatchAnalysis,
  MatchFormat,
  MatchMetrics,
  ShotEvent,
  ShotHand,
  ShotOutcome,
  ShotQuality,
  ShotType
} from '../types/match';

export interface CourtPositionMap {
  nearLeft: string;
  nearRight: string;
  farLeft: string;
  farRight: string;
}

export interface AnalyzeOptions {
  title: string;
  matchType: MatchFormat;
  players: string[];
  courtMap?: CourtPositionMap;
  geminiApiKey?: string;
  onProgress?: (pct: number, stage: string) => void;
}

interface FrameSample {
  timestampSec: number;
  motionTotal: number;
  kitchenEnergy: number;
  transitionEnergy: number;
  baselineEnergy: number;
  quadrantEnergy: {
    nearLeft: number;
    nearRight: number;
    farLeft: number;
    farRight: number;
  };
  forehandEnergy: number;
  backhandEnergy: number;
  dataUrl: string;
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
  Serve: 'Cú giao bóng bắt đầu một điểm, đánh từ sau vạch Baseline chéo sân sang ô đối phương.',
  Return: 'Cú trả giao bóng đầu tiên sau khi bóng nảy, thường đánh sâu về cuối sân để có thời gian tiến lên lưới.',
  Drive: 'Cú đánh thẳng, lực mạnh và tốc độ cao (nhanh, xoáy tới) nhằm gây áp lực hoặc dứt điểm.',
  Drop: 'Cú bỏ nhỏ vòng cung mềm (thường là cú thứ 3 - 3rd Shot Drop) đưa bóng rơi vào khu vực Kitchen để trung hòa lợi thế lưới.',
  Reset: 'Cú chặn mềm/giảm lực để hóa giải các pha bóng tấn công mạnh của đối thủ, đưa bóng rơi nhẹ vào Kitchen.',
  Dink: 'Cú đánh nhẹ tầm thấp tại khu vực Kitchen (NVZ) qua mép lưới, giữ thế giằng co và chờ cơ hội.',
  Lob: 'Cú lốp bóng cao qua đầu đối thủ đang áp sát lưới, buộc họ phải lùi về cuối sân.'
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

export function computeMetricsFromShots(shots: ShotEvent[]): MatchMetrics {
  const dist = emptyDistribution();
  let kitchenCount = 0;
  let transitionCount = 0;
  let baselineCount = 0;
  let winnerCount = 0;
  let unforcedErrors = 0;
  let totalPace = 0;

  for (const s of shots) {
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

  // Estimate rally count from Serve / Reset gaps
  const serveCount = Math.max(dist.Serve, Math.ceil(total / 5));
  const avgRallyLength = Number((total / serveCount).toFixed(1));

  return {
    totalShots: shots.length,
    avgRallyLength,
    consistencyPct,
    kitchenControlPct,
    winnerCount,
    unforcedErrors,
    avgPaceKmh: Math.round(totalPace / total),
    zoneBreakdown: {
      kitchen: Math.round((kitchenCount / total) * 100),
      transition: Math.round((transitionCount / total) * 100),
      baseline: Math.max(
        0,
        100 -
          Math.round((kitchenCount / total) * 100) -
          Math.round((transitionCount / total) * 100)
      )
    },
    shotDistribution: dist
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
      drill: 'Bài tập 3rd Shot Drop + Split Step: Sau khi giao/trả giao bóng, tập thả bóng nhẹ vào ô Kitchen rồi bước nhanh lên vạch NVZ và dừng thế thủ.',
      targetMetric: 'Mục tiêu: ≥ 50% cú đánh tại Kitchen'
    });
  }

  if (metrics.unforcedErrors > metrics.winnerCount) {
    tips.push({
      id: 'tip-consistency',
      category: 'Kỹ thuật',
      priority: 'Cao',
      title: 'Giảm lỗi tự đánh hỏng (Unforced Errors)',
      observation: `Số lỗi kỹ thuật (${metrics.unforcedErrors}) đang cao hơn số điểm Winner (${metrics.winnerCount}), đặc biệt ở các pha Drive tốc độ cao.`,
      drill: 'Bài tập 70% Power Target: Đánh 20 quả bóng liên tiếp qua lưới với lực 70% nhắm vào vùng sâu 1m cuối sân trước khi tăng tốc.',
      targetMetric: `Mục tiêu: Độ ổn định ≥ 85% (hiện tại ${metrics.consistencyPct}%)`
    });
  }

  if ((metrics.shotDistribution.Drop || 0) < Math.max(2, Math.floor(metrics.totalShots * 0.1))) {
    tips.push({
      id: 'tip-drop',
      category: 'Kỹ thuật',
      priority: 'Trung bình',
      title: 'Bổ sung cú Drop (3rd Shot Drop) để trung hòa lưới',
      observation: 'Tần suất sử dụng cú Drop còn thấp; bạn đang ưu tiên Drive mạnh khi đối thủ đã đứng sẵn ở lưới.',
      drill: 'Bài tập Soft Hands Bucket: Đứng ở Baseline thả 30 quả bóng vòng cung cao qua lưới rơi gọn vào khu vực Kitchen đối phương.',
      targetMetric: 'Mục tiêu: ≥ 15% tổng số cú đánh'
    });
  }

  tips.push({
    id: 'tip-dink',
    category: 'Di chuyển',
    priority: 'Trung bình',
    title:
      matchType === 'doubles'
        ? 'Di chuyển đồng bộ cùng đồng đội khi Dink chéo sân'
        : 'Giữ trọng tâm thấp & thu hồi vị trí trung tâm',
    observation:
      matchType === 'doubles'
        ? 'Trong các pha Dink kéo dài, khoảng trống giữa hai người chơi dễ bị đối thủ khai thác bằng cú Speed-up.'
        : 'Sau các pha cứu bóng biên, nhịp phục hồi về trục giữa hơi chậm khiến cú đánh kế tiếp bị với.',
    drill: 'Bài tập Figure-8 Dink & Shadow Footwork: Dink chéo sân 15 nhịp liên tục kết hợp bước trượt ngang giữ mặt vợt ở tầm ngực.',
    targetMetric: `Mục tiêu: Rally TB ≥ ${(metrics.avgRallyLength + 1.2).toFixed(1)} chạm`
  });

  return tips;
}

async function extractVideoSamples(
  file: File,
  onProgress?: (pct: number, stage: string) => void
): Promise<{ durationSec: number; samples: FrameSample[] }> {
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

    const durationSec = Math.max(2, video.duration || 10);
    const maxSamples = Math.min(48, Math.max(12, Math.round(durationSec * 1.5)));
    const step = durationSec / maxSamples;

    const canvas = document.createElement('canvas');
    const w = 192;
    const h = 108;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 320;
    thumbCanvas.height = 180;
    const thumbCtx = thumbCanvas.getContext('2d');

    let prevData: Uint8ClampedArray | null = null;
    const samples: FrameSample[] = [];

    for (let i = 0; i < maxSamples; i++) {
      const t = Math.min(durationSec - 0.1, i * step);
      video.currentTime = t;
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.onseeked = done;
        setTimeout(done, 250);
      });

      ctx.drawImage(video, 0, 0, w, h);
      const frame = ctx.getImageData(0, 0, w, h).data;

      let motionTotal = 0;
      let kitchenEnergy = 0;
      let transitionEnergy = 0;
      let baselineEnergy = 0;
      let nearLeft = 0;
      let nearRight = 0;
      let farLeft = 0;
      let farRight = 0;
      let forehandEnergy = 0;
      let backhandEnergy = 0;

      if (prevData) {
        // Perspective trapezoid ROI focused strictly on the center court
        // Far end of court is narrower in frame than near end, cutting out adjacent courts
        const minY = Math.floor(h * 0.16);
        const maxY = Math.ceil(h * 0.94);
        const midX = w * 0.5;

        for (let y = minY; y < maxY; y++) {
          const tY = (y - minY) / Math.max(1, maxY - minY);
          const halfWidth = w * (0.17 + 0.11 * tY);
          const minX = Math.floor(midX - halfWidth);
          const maxX = Math.ceil(midX + halfWidth);
          const leftCenter = (minX + midX) * 0.5;
          const rightCenter = (midX + maxX) * 0.5;

          for (let x = minX; x < maxX; x += 2) {
            const idx = (y * w + x) * 4;
            const diff =
              Math.abs(frame[idx] - prevData[idx]) +
              Math.abs(frame[idx + 1] - prevData[idx + 1]) +
              Math.abs(frame[idx + 2] - prevData[idx + 2]);
            if (diff > 45) {
              motionTotal += diff;

              // Perspective zone mapping for rear-court camera:
              // Center band around the net is Kitchen (NVZ)
              if (y >= h * 0.36 && y < h * 0.62) {
                kitchenEnergy += diff;
              } else if (
                (y >= h * 0.25 && y < h * 0.36) ||
                (y >= h * 0.62 && y < h * 0.78)
              ) {
                transitionEnergy += diff;
              } else {
                baselineEnergy += diff;
              }

              if (y >= h * 0.5) {
                if (x < midX) {
                  nearLeft += diff;
                  if (x >= leftCenter) forehandEnergy += diff;
                  else backhandEnergy += diff;
                } else {
                  nearRight += diff;
                  if (x >= rightCenter) forehandEnergy += diff;
                  else backhandEnergy += diff;
                }
              } else {
                if (x < midX) {
                  farLeft += diff;
                  if (x < leftCenter) forehandEnergy += diff;
                  else backhandEnergy += diff;
                } else {
                  farRight += diff;
                  if (x < rightCenter) forehandEnergy += diff;
                  else backhandEnergy += diff;
                }
              }
            }
          }
        }
      }

      prevData = new Uint8ClampedArray(frame);

      let dataUrl = '';
      if (thumbCtx) {
        thumbCtx.drawImage(video, 0, 0, thumbCanvas.width, thumbCanvas.height);
        dataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);
      }

      samples.push({
        timestampSec: Number(t.toFixed(1)),
        motionTotal,
        kitchenEnergy,
        transitionEnergy,
        baselineEnergy,
        quadrantEnergy: { nearLeft, nearRight, farLeft, farRight },
        forehandEnergy,
        backhandEnergy,
        dataUrl
      });

      onProgress?.(
        Math.round(15 + ((i + 1) / maxSamples) * 65),
        `Đang quét khung hình ${i + 1}/${maxSamples}...`
      );
    }

    return { durationSec: Number(durationSec.toFixed(1)), samples };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function resolvePlayerByQuadrant(
  sample: FrameSample,
  shotInRallyIdx: number,
  prevSide: 'near' | 'far' | null,
  options: AnalyzeOptions
): { player: string; side: 'near' | 'far' } {
  const { courtMap, matchType, players } = options;
  const nearLeftLabel = courtMap?.nearLeft || 'Gần - Trái';
  const nearRightLabel = courtMap?.nearRight || 'Gần - Phải';
  const farLeftLabel = courtMap?.farLeft || 'Xa - Trái';
  const farRightLabel = courtMap?.farRight || 'Xa - Phải';

  const q = sample.quadrantEnergy;
  const nearTotal = q.nearLeft + q.nearRight;
  const farTotal = q.farLeft + q.farRight;

  if (matchType === 'drills') {
    return { player: players[0] || 'Người tập', side: 'near' };
  }

  // Enforce across-the-net alternation inside a rally unless one side is >2.4x stronger
  let activeSide: 'near' | 'far' = nearTotal >= farTotal ? 'near' : 'far';
  if (shotInRallyIdx > 0 && prevSide) {
    const expectedSide: 'near' | 'far' = prevSide === 'near' ? 'far' : 'near';
    const expectedEnergy = expectedSide === 'near' ? nearTotal : farTotal;
    const otherEnergy = expectedSide === 'near' ? farTotal : nearTotal;
    if (otherEnergy <= expectedEnergy * 2.4) {
      activeSide = expectedSide;
    }
  }

  if (matchType === 'singles') {
    return {
      player: activeSide === 'near' ? players[0] || 'Sân gần' : players[1] || 'Sân xa',
      side: activeSide
    };
  }

  if (activeSide === 'near') {
    return {
      player: q.nearLeft >= q.nearRight ? nearLeftLabel : nearRightLabel,
      side: 'near'
    };
  }

  return {
    player: q.farLeft >= q.farRight ? farLeftLabel : farRightLabel,
    side: 'far'
  };
}

function classifySampleToShot(
  sample: FrameSample,
  idx: number,
  shotInRallyIdx: number,
  isRallyEnd: boolean,
  prevSide: 'near' | 'far' | null,
  options: AnalyzeOptions,
  avgMotion: number
): { shot: ShotEvent; side: 'near' | 'far' } {
  const { player, side } = resolvePlayerByQuadrant(
    sample,
    shotInRallyIdx,
    prevSide,
    options
  );
  const ratio = sample.motionTotal / Math.max(avgMotion, 1);

  let zone: CourtZone = 'Transition';
  if (
    sample.kitchenEnergy >= sample.transitionEnergy &&
    sample.kitchenEnergy >= sample.baselineEnergy
  ) {
    zone = 'Kitchen (NVZ)';
  } else if (sample.baselineEnergy >= sample.transitionEnergy) {
    zone = 'Baseline';
  }

  let shotType: ShotType = 'Dink';
  if (shotInRallyIdx === 0) {
    shotType = 'Serve';
    zone = 'Baseline';
  } else if (shotInRallyIdx === 1) {
    shotType = 'Return';
    zone = 'Baseline';
  } else if (zone === 'Kitchen (NVZ)') {
    shotType = ratio > 1.35 ? 'Drive' : 'Dink';
  } else if (zone === 'Transition') {
    shotType = ratio > 1.25 ? 'Reset' : 'Drop';
  } else {
    shotType = ratio > 1.28 ? 'Drive' : 'Lob';
  }

  const hand: ShotHand =
    sample.forehandEnergy >= sample.backhandEnergy ? 'Thuận tay' : 'Trái tay';

  const paceKmh = Math.min(
    98,
    Math.max(24, Math.round(32 + ratio * 28 + (shotType === 'Drive' ? 14 : 0)))
  );

  // Only the final shot of a rally can end the point (Winner or Lỗi kỹ thuật)
  let outcome: ShotOutcome = 'In Play';
  let quality: ShotQuality = 'Tốt';
  if (isRallyEnd) {
    outcome = ratio < 0.85 ? 'Lỗi kỹ thuật' : 'Winner';
    quality = outcome === 'Winner' ? 'Xuất sắc' : 'Cần chỉnh';
  } else if (ratio > 1.15) {
    quality = 'Xuất sắc';
  } else if (ratio < 0.72) {
    quality = 'Cần chỉnh';
  }

  const noteMap: Record<ShotType, string> = {
    Serve: 'Giao bóng sâu về cuối sân, tạo áp lực ngay nhịp đầu.',
    Return: 'Trả giao bóng sâu, có đủ thời gian dâng lên khu vực giữa sân.',
    Drive: 'Cú đánh thẳng tốc độ cao nhắm vào khoảng trống giữa hai đối thủ.',
    Drop: 'Cú bỏ nhỏ vòng cung đưa bóng rơi mềm vào khu vực Kitchen.',
    Reset: 'Hóa giải bóng mạnh thành cú chặn mềm rơi vào khu vực an toàn.',
    Dink: 'Nhịp Dink kiểm soát thấp qua mép lưới, giữ thế cân bằng.',
    Lob: 'Lốp bóng cao qua đầu đối thủ đang áp sát lưới.'
  };

  return {
    shot: {
      id: `shot-${idx + 1}`,
      timestampSec: sample.timestampSec,
      player,
      shotType,
      hand,
      quality,
      outcome,
      zone,
      paceKmh,
      note: noteMap[shotType],
      thumbnailDataUrl: sample.dataUrl
    },
    side
  };
}

async function analyzeWithGeminiVision(
  samples: FrameSample[],
  durationSec: number,
  options: AnalyzeOptions
): Promise<Omit<MatchAnalysis, 'ownerId' | 'ownerName' | 'createdAt'>> {
  const keyFrames = samples.filter((_, i) => i % Math.max(1, Math.floor(samples.length / 10)) === 0).slice(0, 10);

  const parts: Array<Record<string, unknown>> = [
    {
      text: `Bạn là huấn luyện viên Pickleball chuyên nghiệp. Hãy phân tích các khung hình trích xuất từ clip trận đấu "${options.title}" (thời lượng ${durationSec}s, thể thức: ${options.matchType}, người chơi: ${options.players.join(', ')}${
        options.courtMap
          ? `, sơ đồ vị trí trên khung hình: Sân gần trái = ${options.courtMap.nearLeft}, Sân gần phải = ${options.courtMap.nearRight}, Sân xa trái = ${options.courtMap.farLeft}, Sân xa phải = ${options.courtMap.farRight}`
          : ''
      }).
QUY TẮC BẮT BUỘC:
1. CHỈ tập trung phân tích trận đấu ở SÂN CHÍNH GIỮA khung hình, BỎ QUA hoàn toàn người chơi và bóng ở các sân bên cạnh (rìa trái/phải).
2. Mỗi tình huống (rally) chỉ có tối đa 1 điểm kết thúc (Winner hoặc Lỗi kỹ thuật) ở cú đánh cuối cùng của tình huống đó; các cú đánh ở giữa rally phải là "In Play".
3. Nếu clip chỉ là 1 tình huống (1 rally), chỉ ghi nhận đúng 1 tình huống (1 Serve mở đầu, không tách thành nhiều tình huống giả).
4. Phân loại đúng 1 trong 7 cú đánh chuẩn: Serve, Return, Drive, Drop, Reset, Dink, Lob và xác định rõ "hand" là "Thuận tay" (Forehand) hay "Trái tay" (Backhand).
Trả về JSON thuần (không markdown) theo đúng schema:
{
  "overallScore": number (0-100),
  "summary": string (tiếng Việt, 2-3 câu đánh giá trận đấu),
  "shots": [
    {
      "timestampSec": number,
      "player": string (chọn trong: ${options.players.join(', ')}),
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

  for (const kf of keyFrames) {
    const base64 = kf.dataUrl.split(',')[1];
    if (base64) {
      parts.push({ text: `Khung hình tại ${kf.timestampSec}s:` });
      parts.push({
        inline_data: {
          mime_type: 'image/jpeg',
          data: base64
        }
      });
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
          temperature: 0.3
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
      const nearestSample = samples.reduce((best, cur) =>
        Math.abs(cur.timestampSec - (s.timestampSec || 0)) <
        Math.abs(best.timestampSec - (s.timestampSec || 0))
          ? cur
          : best
      );
      return {
        id: `shot-${idx + 1}`,
        timestampSec: Number(s.timestampSec ?? nearestSample.timestampSec),
        player: s.player || options.players[0] || 'Tôi',
        shotType: STANDARD_SHOT_TYPES.includes(s.shotType as ShotType)
          ? (s.shotType as ShotType)
          : 'Dink',
        hand: s.hand === 'Trái tay' ? 'Trái tay' : 'Thuận tay',
        quality: (s.quality as ShotQuality) || 'Tốt',
        outcome: (s.outcome as ShotOutcome) || 'In Play',
        zone: (s.zone as CourtZone) || 'Kitchen (NVZ)',
        paceKmh: Number(s.paceKmh) || 48,
        note: s.note || 'Cú đánh đúng nhịp độ rally.',
        thumbnailDataUrl: nearestSample.dataUrl
      };
    }
  );

  const metrics = computeMetricsFromShots(shots);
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
    durationSec,
    analysisMode: 'gemini-vision',
    players: options.players,
    overallScore: Math.min(99, Math.max(40, Number(parsed.overallScore) || 78)),
    summary:
      parsed.summary ||
      'Trận đấu có nhịp độ rally tốt, cần tăng thêm các pha 3rd Shot Drop để chiếm lĩnh vạch Kitchen.',
    metrics,
    shots,
    improvements
  };
}

export async function analyzePickleballVideo(
  file: File,
  options: AnalyzeOptions
): Promise<Omit<MatchAnalysis, 'ownerId' | 'ownerName' | 'createdAt'>> {
  options.onProgress?.(5, 'Đang tải và giải mã video...');
  const { durationSec, samples } = await extractVideoSamples(file, options.onProgress);

  if (options.geminiApiKey && options.geminiApiKey.trim().length > 10) {
    options.onProgress?.(85, 'Đang phân tích sâu bằng Gemini Vision AI...');
    try {
      const result = await analyzeWithGeminiVision(samples, durationSec, options);
      options.onProgress?.(100, 'Hoàn tất phân tích!');
      return result;
    } catch (err) {
      console.warn('Gemini Vision fallback to Motion CV:', err);
    }
  }

  options.onProgress?.(88, 'Đang tổng hợp thông số cú đánh & chiến thuật...');
  const nonZeroMotions = samples.slice(1).map((s) => s.motionTotal);
  const avgMotion =
    nonZeroMotions.reduce((a, b) => a + b, 0) / Math.max(nonZeroMotions.length, 1);

  // Pick local peaks separated by at least 1.2s with stronger noise gate
  const peaks: FrameSample[] = [];
  for (let i = 1; i < samples.length; i++) {
    const cur = samples[i];
    const prev = samples[i - 1];
    const next = samples[i + 1];
    const isLocalPeak =
      cur.motionTotal >= prev.motionTotal * 0.95 &&
      (!next || cur.motionTotal >= next.motionTotal * 0.95) &&
      cur.motionTotal > avgMotion * 0.72;

    if (
      isLocalPeak &&
      (peaks.length === 0 || cur.timestampSec - peaks[peaks.length - 1].timestampSec >= 1.2)
    ) {
      peaks.push(cur);
    }
  }

  // Ensure at least 4 representative shots for short clips
  if (peaks.length < 4) {
    const stride = Math.max(1, Math.floor(samples.length / 5));
    for (let i = 1; i < samples.length && peaks.length < 6; i += stride) {
      if (!peaks.some((p) => Math.abs(p.timestampSec - samples[i].timestampSec) < 0.9)) {
        peaks.push(samples[i]);
      }
    }
    peaks.sort((a, b) => a.timestampSec - b.timestampSec);
  }

  const selectedPeaks = peaks.slice(0, 24);
  let shotInRallyIdx = 0;
  let rallyCount = selectedPeaks.length > 0 ? 1 : 0;
  let prevSide: 'near' | 'far' | null = null;

  const shots = selectedPeaks.map((sample, idx) => {
    const prev = idx > 0 ? selectedPeaks[idx - 1] : null;
    const next = idx < selectedPeaks.length - 1 ? selectedPeaks[idx + 1] : null;

    if (prev && sample.timestampSec - prev.timestampSec >= 3.2) {
      shotInRallyIdx = 0;
      prevSide = null;
      rallyCount++;
    }

    const isRallyEnd = !next || next.timestampSec - sample.timestampSec >= 3.2;
    const { shot, side } = classifySampleToShot(
      sample,
      idx,
      shotInRallyIdx,
      isRallyEnd,
      prevSide,
      options,
      avgMotion
    );
    prevSide = side;
    shotInRallyIdx++;
    return shot;
  });

  const metrics = computeMetricsFromShots(shots);
  const overallScore = Math.min(
    96,
    Math.max(
      52,
      Math.round(metrics.consistencyPct * 0.55 + metrics.kitchenControlPct * 0.45 + 12)
    )
  );

  const summary = `Phân tích ${rallyCount} tình huống (${shots.length} cú đánh) trong ${durationSec} giây tại sân chính giữa: độ ổn định đạt ${metrics.consistencyPct}% với ${metrics.winnerCount} điểm Winner và ${metrics.unforcedErrors} lỗi tự đánh hỏng. Tỷ lệ kiểm soát khu vực Kitchen (NVZ) đạt ${metrics.kitchenControlPct}%, tốc độ bóng trung bình ${metrics.avgPaceKmh} km/h.`;

  options.onProgress?.(100, 'Hoàn tất phân tích!');

  return {
    title: options.title,
    matchType: options.matchType,
    isPublic: true,
    durationSec,
    analysisMode: 'motion-cv',
    players: options.players,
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
  const players = ['Tôi', 'Minh', 'Hùng', 'Lan'];
  const demoShots: ShotEvent[] = [
    {
      id: 'shot-1',
      timestampSec: 1.5,
      player: 'Tôi',
      shotType: 'Serve',
      hand: 'Thuận tay',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Baseline',
      paceKmh: 68,
      note: 'Giao bóng sâu về góc trái cuối sân, ép đối thủ trả bóng ngắn.'
    },
    {
      id: 'shot-2',
      timestampSec: 3.1,
      player: 'Hùng',
      shotType: 'Return',
      hand: 'Trái tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Baseline',
      paceKmh: 56,
      note: 'Trả giao bóng trái tay tương đối sâu, đủ thời gian dâng lên lưới.'
    },
    {
      id: 'shot-3',
      timestampSec: 4.8,
      player: 'Tôi',
      shotType: 'Drop',
      hand: 'Thuận tay',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Transition',
      paceKmh: 36,
      note: 'Cú Drop (3rd Shot Drop) vòng cung mềm qua mép lưới vào ô Kitchen.'
    },
    {
      id: 'shot-4',
      timestampSec: 6.4,
      player: 'Lan',
      shotType: 'Dink',
      hand: 'Trái tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 28,
      note: 'Dink trái tay chéo sân giữ bóng thấp, không cho cơ hội tấn công.'
    },
    {
      id: 'shot-5',
      timestampSec: 8.2,
      player: 'Minh',
      shotType: 'Dink',
      hand: 'Thuận tay',
      quality: 'Cần chỉnh',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 32,
      note: 'Bóng hơi cao hơn mép lưới ~15cm, tạo cơ hội cho đối thủ tấn công.'
    },
    {
      id: 'shot-6',
      timestampSec: 9.6,
      player: 'Hùng',
      shotType: 'Drive',
      hand: 'Thuận tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 81,
      note: 'Drive thuận tay tốc độ cao nhắm vào hông phải người chơi.'
    },
    {
      id: 'shot-7',
      timestampSec: 11.0,
      player: 'Tôi',
      shotType: 'Reset',
      hand: 'Trái tay',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Transition',
      paceKmh: 34,
      note: 'Chặn trái tay mềm hóa giải cú Drive mạnh thành bóng rơi sát lưới.'
    },
    {
      id: 'shot-8',
      timestampSec: 13.4,
      player: 'Tôi',
      shotType: 'Drive',
      hand: 'Thuận tay',
      quality: 'Xuất sắc',
      outcome: 'Winner',
      zone: 'Kitchen (NVZ)',
      paceKmh: 76,
      note: 'Bắt bóng nhanh thuận tay dứt điểm vào khoảng trống giữa hai đối thủ!'
    },
    {
      id: 'shot-9',
      timestampSec: 17.5,
      player: 'Minh',
      shotType: 'Serve',
      hand: 'Thuận tay',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Baseline',
      paceKmh: 62,
      note: 'Giao bóng ổn định vào giữa ô.'
    },
    {
      id: 'shot-10',
      timestampSec: 19.8,
      player: 'Lan',
      shotType: 'Lob',
      hand: 'Trái tay',
      quality: 'Cần chỉnh',
      outcome: 'Lỗi kỹ thuật',
      zone: 'Baseline',
      paceKmh: 58,
      note: 'Lốp bóng trái tay hơi dư lực khi chưa kịp hạ trọng tâm, bóng ra ngoài biên cuối.'
    }
  ];

  const metrics = computeMetricsFromShots(demoShots);
  return {
    title: 'Trận Đôi Chiều Thứ 7 — Sân Thảo Điền (Mẫu)',
    matchType: 'doubles',
    isPublic: true,
    durationSec: 22.0,
    analysisMode: 'motion-cv',
    players,
    overallScore: 84,
    summary:
      'Trận đấu đôi có nhịp độ cao với khả năng chuyển trạng thái tốt từ Baseline lên Kitchen nhờ các pha 3rd Shot Drop và Reset. Điểm cần cải thiện là giảm độ cao của các cú Dink trung tính để hạn chế đối thủ Speed-up.',
    metrics,
    shots: demoShots,
    improvements: buildImprovements(metrics, 'doubles')
  };
}

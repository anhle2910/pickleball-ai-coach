import type {
  CourtZone,
  ImprovementTip,
  MatchAnalysis,
  MatchFormat,
  MatchMetrics,
  ShotEvent,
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
  dataUrl: string;
}

const ALL_SHOT_TYPES: ShotType[] = [
  'Serve',
  'Return',
  '3rd Shot Drop',
  'Dink',
  'Drive',
  'Volley',
  'Reset',
  'Lob'
];

function emptyDistribution(): Record<ShotType, number> {
  return {
    Serve: 0,
    Return: 0,
    '3rd Shot Drop': 0,
    Dink: 0,
    Drive: 0,
    Volley: 0,
    Reset: 0,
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

  if ((metrics.shotDistribution['3rd Shot Drop'] || 0) < Math.max(2, Math.floor(metrics.totalShots * 0.1))) {
    tips.push({
      id: 'tip-drop',
      category: 'Kỹ thuật',
      priority: 'Trung bình',
      title: 'Bổ sung cú 3rd Shot Drop để trung hòa lưới',
      observation: 'Tần suất sử dụng 3rd Shot Drop còn thấp; bạn đang ưu tiên Drive mạnh khi đối thủ đã đứng sẵn ở lưới.',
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

      if (prevData) {
        // Focus strictly on the center court ROI to ignore adjacent courts and background
        const minX = Math.floor(w * 0.18);
        const maxX = Math.ceil(w * 0.82);
        const minY = Math.floor(h * 0.14);
        const maxY = Math.ceil(h * 0.96);

        for (let y = minY; y < maxY; y++) {
          for (let x = minX; x < maxX; x += 2) {
            const idx = (y * w + x) * 4;
            const diff =
              Math.abs(frame[idx] - prevData[idx]) +
              Math.abs(frame[idx + 1] - prevData[idx + 1]) +
              Math.abs(frame[idx + 2] - prevData[idx + 2]);
            if (diff > 36) {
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
                if (x < w * 0.5) nearLeft += diff;
                else nearRight += diff;
              } else {
                if (x < w * 0.5) farLeft += diff;
                else farRight += diff;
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
  idx: number,
  options: AnalyzeOptions
): string {
  const { courtMap, matchType, players } = options;
  if (!courtMap) {
    return players[idx % players.length] || 'Tôi';
  }

  const q = sample.quadrantEnergy;
  if (matchType === 'drills') {
    return courtMap.nearLeft || players[0] || 'Tôi';
  }

  if (matchType === 'singles') {
    const nearEnergy = q.nearLeft + q.nearRight;
    const farEnergy = q.farLeft + q.farRight;
    return nearEnergy >= farEnergy
      ? courtMap.nearLeft || players[0] || 'Tôi'
      : courtMap.farLeft || players[1] || 'Đối thủ';
  }

  const entries: Array<[keyof CourtPositionMap, number]> = [
    ['nearLeft', q.nearLeft],
    ['nearRight', q.nearRight],
    ['farLeft', q.farLeft],
    ['farRight', q.farRight]
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const topKey = entries[0][0];
  return courtMap[topKey] || players[idx % players.length] || 'Tôi';
}

function classifySampleToShot(
  sample: FrameSample,
  idx: number,
  shotInRallyIdx: number,
  isRallyEnd: boolean,
  options: AnalyzeOptions,
  avgMotion: number
): ShotEvent {
  const player = resolvePlayerByQuadrant(sample, idx, options);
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
    shotType = ratio > 1.35 ? 'Volley' : 'Dink';
  } else if (zone === 'Transition') {
    shotType = ratio > 1.25 ? 'Reset' : '3rd Shot Drop';
  } else {
    shotType = ratio > 1.3 ? 'Drive' : 'Lob';
  }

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
    '3rd Shot Drop': 'Cú bỏ nhỏ vòng cung đưa bóng rơi mềm vào khu vực Kitchen.',
    Dink: 'Nhịp Dink kiểm soát thấp qua mép lưới, giữ thế cân bằng.',
    Drive: 'Cú đánh thẳng tốc độ cao nhắm vào khoảng trống giữa hai đối thủ.',
    Volley: 'Bắt vô-lê nhanh trên không tại vạch Kitchen.',
    Reset: 'Hóa giải bóng mạnh thành cú chặn mềm rơi vào khu vực an toàn.',
    Lob: 'Lốp bóng cao qua đầu đối thủ đang áp sát lưới.'
  };

  return {
    id: `shot-${idx + 1}`,
    timestampSec: sample.timestampSec,
    player,
    shotType,
    quality,
    outcome,
    zone,
    paceKmh,
    note: noteMap[shotType],
    thumbnailDataUrl: sample.dataUrl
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
Trả về JSON thuần (không markdown) theo đúng schema:
{
  "overallScore": number (0-100),
  "summary": string (tiếng Việt, 2-3 câu đánh giá trận đấu),
  "shots": [
    {
      "timestampSec": number,
      "player": string (chọn trong: ${options.players.join(', ')}),
      "shotType": "Serve"|"Return"|"3rd Shot Drop"|"Dink"|"Drive"|"Volley"|"Reset"|"Lob",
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
        shotType: ALL_SHOT_TYPES.includes(s.shotType as ShotType)
          ? (s.shotType as ShotType)
          : 'Dink',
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

  // Pick local peaks separated by at least 1.2s
  const peaks: FrameSample[] = [];
  for (let i = 1; i < samples.length; i++) {
    const cur = samples[i];
    const prev = samples[i - 1];
    const next = samples[i + 1];
    const isLocalPeak =
      cur.motionTotal >= prev.motionTotal * 0.95 &&
      (!next || cur.motionTotal >= next.motionTotal * 0.95) &&
      cur.motionTotal > avgMotion * 0.55;

    if (
      isLocalPeak &&
      (peaks.length === 0 || cur.timestampSec - peaks[peaks.length - 1].timestampSec >= 1.2)
    ) {
      peaks.push(cur);
    }
  }

  // Ensure at least 6 representative shots for short clips
  if (peaks.length < 6) {
    const stride = Math.max(1, Math.floor(samples.length / 6));
    for (let i = 1; i < samples.length && peaks.length < 8; i += stride) {
      if (!peaks.some((p) => Math.abs(p.timestampSec - samples[i].timestampSec) < 0.8)) {
        peaks.push(samples[i]);
      }
    }
    peaks.sort((a, b) => a.timestampSec - b.timestampSec);
  }

  const selectedPeaks = peaks.slice(0, 24);
  let shotInRallyIdx = 0;
  let rallyCount = selectedPeaks.length > 0 ? 1 : 0;

  const shots = selectedPeaks.map((sample, idx) => {
    const prev = idx > 0 ? selectedPeaks[idx - 1] : null;
    const next = idx < selectedPeaks.length - 1 ? selectedPeaks[idx + 1] : null;

    if (prev && sample.timestampSec - prev.timestampSec >= 3.2) {
      shotInRallyIdx = 0;
      rallyCount++;
    }

    const isRallyEnd = !next || next.timestampSec - sample.timestampSec >= 3.2;
    const shot = classifySampleToShot(
      sample,
      idx,
      shotInRallyIdx,
      isRallyEnd,
      options,
      avgMotion
    );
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
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Baseline',
      paceKmh: 56,
      note: 'Trả giao bóng tương đối sâu, đủ thời gian dâng lên lưới.'
    },
    {
      id: 'shot-3',
      timestampSec: 4.8,
      player: 'Tôi',
      shotType: '3rd Shot Drop',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Transition',
      paceKmh: 36,
      note: 'Bỏ nhỏ vòng cung mềm qua mép lưới vào ô Kitchen.'
    },
    {
      id: 'shot-4',
      timestampSec: 6.4,
      player: 'Lan',
      shotType: 'Dink',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 28,
      note: 'Dink chéo sân giữ bóng thấp, không cho cơ hội tấn công.'
    },
    {
      id: 'shot-5',
      timestampSec: 8.2,
      player: 'Minh',
      shotType: 'Dink',
      quality: 'Cần chỉnh',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 32,
      note: 'Bóng hơi cao hơn mép lưới ~15cm, tạo cơ hội cho đối thủ Speed-up.'
    },
    {
      id: 'shot-6',
      timestampSec: 9.6,
      player: 'Hùng',
      shotType: 'Drive',
      quality: 'Tốt',
      outcome: 'In Play',
      zone: 'Kitchen (NVZ)',
      paceKmh: 81,
      note: 'Tăng tốc bất ngờ nhắm vào hông phải người chơi.'
    },
    {
      id: 'shot-7',
      timestampSec: 11.0,
      player: 'Tôi',
      shotType: 'Reset',
      quality: 'Xuất sắc',
      outcome: 'In Play',
      zone: 'Transition',
      paceKmh: 34,
      note: 'Thả lỏng cổ tay hóa giải cú Drive mạnh thành bóng rơi sát lưới.'
    },
    {
      id: 'shot-8',
      timestampSec: 13.4,
      player: 'Tôi',
      shotType: 'Volley',
      quality: 'Xuất sắc',
      outcome: 'Winner',
      zone: 'Kitchen (NVZ)',
      paceKmh: 76,
      note: 'Bắt vô-lê dứt điểm vào khoảng trống giữa hai đối thủ!'
    },
    {
      id: 'shot-9',
      timestampSec: 17.5,
      player: 'Minh',
      shotType: 'Serve',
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
      shotType: 'Drive',
      quality: 'Cần chỉnh',
      outcome: 'Lỗi kỹ thuật',
      zone: 'Baseline',
      paceKmh: 86,
      note: 'Đánh bóng quá lực khi chưa kịp hạ trọng tâm, bóng ra ngoài biên cuối.'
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

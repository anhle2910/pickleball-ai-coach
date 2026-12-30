import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Sparkles, Clock } from 'lucide-react';
import type {
  MatchFormat,
  PlayerProfile,
  PlayerTrackPoint,
  ShotEvent
} from '../types/match';
import { interpolateHeadPosition, PLAYER_COLORS } from '../engine/poseTracker';

interface VideoStageProps {
  videoUrl: string | null;
  durationSec: number;
  shots: ShotEvent[];
  players: string[];
  matchType: MatchFormat;
  playerProfiles?: PlayerProfile[];
  trackKeyframes?: Record<string, PlayerTrackPoint[]>;
  activeShotId: string | null;
  onSelectShot: (shot: ShotEvent) => void;
  seekToSec: number | null;
}

function shortOverlayLabel(rawName: string, index: number): string {
  const trimmed = rawName.trim();
  if (
    !trimmed ||
    trimmed.includes('Gần') ||
    trimmed.includes('Xa') ||
    trimmed.includes('Trái') ||
    trimmed.includes('Phải') ||
    trimmed.includes('Sân')
  ) {
    return `P${index + 1}`;
  }
  return trimmed;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  videoUrl,
  durationSec,
  shots,
  players,
  matchType,
  playerProfiles,
  trackKeyframes,
  activeShotId,
  onSelectShot,
  seekToSec
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [videoAspect, setVideoAspect] = useState<number>(16 / 9);
  const [manualPopup, setManualPopup] = useState<{
    player: string;
    shotType: string;
    outcome: string;
    expiresAt: number;
  } | null>(null);

  // Smooth 60 FPS clock sync while video is playing
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      if (videoRef.current) {
        setCurrentTime(videoRef.current.currentTime);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  useEffect(() => {
    if (seekToSec !== null) {
      setCurrentTime(seekToSec);
      if (videoRef.current) {
        videoRef.current.currentTime = seekToSec;
      }
    }
  }, [seekToSec]);

  // Auto-clear manual popup when clicked while paused
  useEffect(() => {
    if (!manualPopup) return;
    const remaining = Math.max(50, manualPopup.expiresAt - Date.now());
    const timer = setTimeout(() => setManualPopup(null), remaining);
    return () => clearTimeout(timer);
  }, [manualPopup]);

  const activeShot =
    shots.find((s) => s.id === activeShotId) ||
    shots.find((s) => Math.abs(s.timestampSec - currentTime) < 0.8) ||
    shots[0] ||
    null;

  const resolvedProfiles: Array<PlayerProfile & { displayLabel: string }> = useMemo(() => {
    if (playerProfiles && playerProfiles.length > 0) {
      return playerProfiles.map((p, idx) => ({
        ...p,
        displayLabel: shortOverlayLabel(p.id, idx)
      }));
    }

    const fallbackAnchors =
      matchType === 'drills'
        ? [{ x: 0.5, y: 0.56, team: 'near' as const }]
        : matchType === 'singles'
          ? [
              { x: 0.5, y: 0.58, team: 'near' as const },
              { x: 0.5, y: 0.25, team: 'far' as const }
            ]
          : [
              { x: 0.34, y: 0.58, team: 'near' as const },
              { x: 0.66, y: 0.58, team: 'near' as const },
              { x: 0.37, y: 0.25, team: 'far' as const },
              { x: 0.63, y: 0.25, team: 'far' as const }
            ];

    return fallbackAnchors.map((anc, idx) => {
      const rawId = players[idx] || `P${idx + 1}`;
      return {
        id: rawId,
        displayLabel: shortOverlayLabel(rawId, idx),
        color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
        team: anc.team,
        anchorX: anc.x,
        anchorY: anc.y
      };
    });
  }, [playerProfiles, players, matchType]);

  const effectiveTime =
    !videoUrl && currentTime === 0 && activeShot
      ? activeShot.timestampSec
      : currentTime;

  const getPlayerShotCount = (playerId: string) => {
    return shots.filter(
      (s) => s.player === playerId && s.timestampSec <= effectiveTime + 0.08
    ).length;
  };

  // Find active popping shot for a player within [-0.05s, +0.92s] window
  const getActiveShotPopup = (playerId: string) => {
    if (!isPlaying && manualPopup && manualPopup.player === playerId) {
      return {
        text: manualPopup.shotType.toUpperCase(),
        outcome: manualPopup.outcome,
        progress: 0.35
      };
    }

    let latest: ShotEvent | null = null;
    for (const s of shots) {
      if (s.player !== playerId) continue;
      const dt = effectiveTime - s.timestampSec;
      if (dt >= -0.05 && dt <= 0.92) {
        if (!latest || s.timestampSec >= latest.timestampSec) {
          latest = s;
        }
      }
    }

    if (!latest) return null;
    const dt = effectiveTime - latest.timestampSec;
    const progress = Math.min(1, Math.max(0, (dt + 0.05) / 0.97));
    return {
      text: latest.shotType.toUpperCase(),
      outcome: latest.outcome,
      progress
    };
  };

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play().catch(() => {});
      setIsPlaying(true);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  const triggerManualShotSelect = (shot: ShotEvent) => {
    onSelectShot(shot);
    setCurrentTime(shot.timestampSec);
    if (videoRef.current) {
      videoRef.current.currentTime = shot.timestampSec;
    }
    setManualPopup({
      player: shot.player,
      shotType: shot.shotType,
      outcome: shot.outcome,
      expiresAt: Date.now() + 1050
    });
  };

  const markerColor = (shot: ShotEvent) => {
    if (shot.outcome === 'Winner') return 'bg-lime-400 ring-lime-200';
    if (shot.outcome === 'Lỗi kỹ thuật') return 'bg-rose-500 ring-rose-200';
    return 'bg-emerald-400 ring-emerald-200';
  };

  return (
    <div className="overflow-hidden rounded-2xl bg-slate-900 text-white shadow-lg border border-slate-800">
      <div className="bg-slate-950 flex items-center justify-center overflow-hidden">
        <div
          className="relative w-full mx-auto overflow-hidden"
          style={{
            aspectRatio: `${videoAspect}`,
            maxHeight: '72vh',
            maxWidth: `calc(72vh * ${videoAspect})`
          }}
        >
          {videoUrl ? (
            <video
              ref={videoRef}
              src={videoUrl}
              controls
              playsInline
              onLoadedMetadata={(e) => {
                const vw = e.currentTarget.videoWidth;
                const vh = e.currentTarget.videoHeight;
                if (vw > 0 && vh > 0) {
                  setVideoAspect(vw / vh);
                }
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onSeeked={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="block h-full w-full object-contain"
            />
          ) : (
            <div className="relative h-full w-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950">
              {activeShot?.thumbnailDataUrl ? (
                <img
                  src={activeShot.thumbnailDataUrl}
                  alt={activeShot.shotType}
                  className="absolute inset-0 h-full w-full object-cover opacity-45"
                />
              ) : null}
              <div className="relative z-10 max-w-md space-y-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-300 border border-emerald-500/30">
                  <Sparkles className="h-3.5 w-3.5" />
                  Chế độ xem thông số đã lưu
                </span>
                <p className="text-sm text-slate-300">
                  Bấm vào từng mốc cú đánh trên thanh timeline để xem hiệu ứng popup cú đánh và số đếm từng người.
                </p>
              </div>
            </div>
          )}

          {/* Dynamic Per-Person Head Counter + Shot Callout Popup */}
          {resolvedProfiles.map((prof) => {
            const pts = trackKeyframes?.[prof.id] || [];
            let pos = interpolateHeadPosition(
              pts,
              prof.anchorX,
              prof.anchorY,
              effectiveTime
            );

            // If viewing a specific shot without dense track keyframes, snap to recorded hitX/hitY
            if (
              pts.length === 0 &&
              activeShot &&
              activeShot.player === prof.id &&
              activeShot.hitX !== undefined &&
              activeShot.hitY !== undefined &&
              Math.abs(effectiveTime - activeShot.timestampSec) < 0.9
            ) {
              pos = { x: activeShot.hitX, y: activeShot.hitY };
            }

            const count = getPlayerShotCount(prof.id);
            const popup = getActiveShotPopup(prof.id);
            const isPopping = Boolean(popup);

            // Compute smooth popup float & fade
            let popupOpacity = 0;
            let popupLiftPx = 0;
            let popupScale = 1;
            if (popup) {
              const p = popup.progress;
              if (p < 0.18) {
                const u = p / 0.18;
                popupOpacity = u;
                popupScale = 0.65 + 0.5 * u;
                popupLiftPx = -6 * u;
              } else if (p < 0.68) {
                popupOpacity = 1;
                popupScale = 1.15 - ((p - 0.18) / 0.5) * 0.15;
                popupLiftPx = -6 - ((p - 0.18) / 0.5) * 14;
              } else {
                const u = (p - 0.68) / 0.32;
                popupOpacity = Math.max(0, 1 - u);
                popupScale = 0.96;
                popupLiftPx = -20 - u * 14;
              }
            }

            const leftPct = Math.min(94, Math.max(6, pos.x * 100));
            const topPct = Math.min(86, Math.max(7, pos.y * 100));

            return (
              <div
                key={prof.id}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`
                }}
                className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
              >
                {/* Popping Shot Type Text (e.g. DINK, DRIVE, DROP...) */}
                {popup && (
                  <div
                    style={{
                      opacity: popupOpacity,
                      transform: `translateY(${popupLiftPx}px) scale(${popupScale})`
                    }}
                    className={`mb-1 whitespace-nowrap rounded-lg px-2.5 py-0.5 text-xs sm:text-sm font-black tracking-wider uppercase shadow-lg border ${
                      popup.outcome === 'Winner'
                        ? 'bg-lime-400 text-slate-950 border-white'
                        : popup.outcome === 'Lỗi kỹ thuật'
                          ? 'bg-rose-500 text-white border-rose-200'
                          : 'bg-slate-950/90 text-lime-300 border-lime-400/70'
                    }`}
                  >
                    {popup.text}
                  </div>
                )}

                {/* Head Badge: Player Short ID + Live Shot Counter */}
                <div
                  style={{
                    borderColor: isPopping ? '#ffffff' : prof.color
                  }}
                  className={`flex items-center gap-1.5 rounded-full border-2 px-2 py-0.5 text-xs font-bold backdrop-blur-md shadow-md transition-transform duration-150 ${
                    isPopping
                      ? 'bg-lime-400 text-slate-950 scale-115'
                      : 'bg-slate-950/80 text-white'
                  }`}
                >
                  <span
                    style={{
                      backgroundColor: isPopping ? '#0f172a' : prof.color,
                      color: isPopping ? '#bef264' : '#0f172a'
                    }}
                    className="inline-flex items-center justify-center rounded-full px-1.5 py-0.2 text-[10px] font-black leading-tight"
                  >
                    {prof.displayLabel}
                  </span>
                  <span className="min-w-[14px] text-center text-xs font-black tabular-nums">
                    {count}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Shot Timeline */}
      <div className="border-t border-slate-800 bg-slate-900/95 px-4 py-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-3">
            {videoUrl && (
              <button
                type="button"
                onClick={togglePlay}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 transition"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {isPlaying ? 'Tạm dừng' : 'Phát clip'}
              </button>
            )}
            {videoUrl && (
              <button
                type="button"
                onClick={() => {
                  setManualPopup(null);
                  if (videoRef.current) {
                    videoRef.current.currentTime = 0;
                    setCurrentTime(0);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 transition"
              >
                <RotateCcw className="h-3 w-3" />
                Đầu clip
              </button>
            )}
            <span className="inline-flex items-center gap-1 text-slate-300 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-emerald-400" />
              {effectiveTime.toFixed(1)}s / {durationSec.toFixed(1)}s
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-lime-400" /> Winner
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> In Play
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-500" /> Lỗi kỹ thuật
            </span>
          </div>
        </div>

        <div className="relative h-7 rounded-lg bg-slate-950 border border-slate-800 px-2 flex items-center">
          <div className="h-1 w-full rounded-full bg-slate-800 relative">
            <div
              className="h-1 rounded-full bg-emerald-500"
              style={{
                width: `${Math.min(100, (effectiveTime / Math.max(durationSec, 1)) * 100)}%`
              }}
            />
          </div>
          {shots.map((shot) => {
            const leftPct = Math.min(
              98,
              Math.max(2, (shot.timestampSec / Math.max(durationSec, 1)) * 100)
            );
            const isSelected = shot.id === activeShot?.id;
            return (
              <button
                key={shot.id}
                type="button"
                title={`${shot.timestampSec}s · ${shot.player} · ${shot.shotType}`}
                onClick={() => triggerManualShotSelect(shot)}
                style={{ left: `${leftPct}%` }}
                className={`absolute -translate-x-1/2 h-3.5 w-3.5 rounded-full ring-2 transition-transform hover:scale-125 ${markerColor(
                  shot
                )} ${isSelected ? 'scale-125 ring-white' : ''}`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};

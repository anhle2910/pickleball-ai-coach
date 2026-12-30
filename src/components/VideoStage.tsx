import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Sparkles, Clock, Eye, EyeOff } from 'lucide-react';
import type {
  MatchFormat,
  PlayerProfile,
  PlayerTrackPoint,
  ShotEvent
} from '../types/match';
import { interpolateHeadPosition, PLAYER_COLORS } from '../engine/courtTracker';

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
  const [showOverlay, setShowOverlay] = useState(true);
  const [manualPopup, setManualPopup] = useState<{
    player: string;
    shotType: string;
    outcome: string;
    expiresAt: number;
  } | null>(null);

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

  const resolvedProfiles: PlayerProfile[] = useMemo(() => {
    if (playerProfiles && playerProfiles.length > 0) {
      return playerProfiles;
    }

    const fallbackAnchors =
      matchType === 'drills'
        ? [{ x: 0.48, y: 0.5, team: 'near' as const }]
        : matchType === 'singles'
          ? [
              { x: 0.48, y: 0.52, team: 'near' as const },
              { x: 0.48, y: 0.23, team: 'far' as const }
            ]
          : [
              { x: 0.32, y: 0.5, team: 'near' as const },
              { x: 0.53, y: 0.42, team: 'near' as const },
              { x: 0.44, y: 0.22, team: 'far' as const },
              { x: 0.53, y: 0.22, team: 'far' as const }
            ];

    return fallbackAnchors.map((anc, idx) => ({
      id: players[idx] || `P${idx + 1}`,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
      team: anc.team,
      anchorX: anc.x,
      anchorY: anc.y
    }));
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

  const getActiveShotPopup = (playerId: string) => {
    if (!isPlaying && manualPopup && manualPopup.player === playerId) {
      return {
        text: manualPopup.shotType.toUpperCase(),
        outcome: manualPopup.outcome,
        progress: 0.32
      };
    }

    let latest: ShotEvent | null = null;
    for (const s of shots) {
      if (s.player !== playerId) continue;
      const dt = effectiveTime - s.timestampSec;
      if (dt >= -0.04 && dt <= 0.78) {
        if (!latest || s.timestampSec >= latest.timestampSec) {
          latest = s;
        }
      }
    }

    if (!latest) return null;
    const dt = effectiveTime - latest.timestampSec;
    const progress = Math.min(1, Math.max(0, (dt + 0.04) / 0.82));
    return {
      text: latest.shotType.toUpperCase(),
      outcome: latest.outcome,
      progress
    };
  };

  // Compute non-overlapping micro-badge coordinates right above each player's head
  const positionedOverlays = resolvedProfiles.map((prof) => {
    const pts = trackKeyframes?.[prof.id] || [];
    let pos = interpolateHeadPosition(pts, prof.anchorX, prof.anchorY, effectiveTime);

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

    return {
      prof,
      x: Math.min(0.94, Math.max(0.06, pos.x)),
      y: Math.min(0.88, Math.max(0.08, pos.y))
    };
  });

  // Gently separate micro-badges horizontally if two players stand shoulder-to-shoulder
  for (let i = 0; i < positionedOverlays.length; i++) {
    for (let j = i + 1; j < positionedOverlays.length; j++) {
      const a = positionedOverlays[i];
      const b = positionedOverlays[j];
      if (Math.abs(a.y - b.y) < 0.075 && Math.abs(a.x - b.x) < 0.075) {
        const mid = (a.x + b.x) * 0.5;
        if (a.x <= b.x) {
          a.x = Math.max(0.05, mid - 0.04);
          b.x = Math.min(0.95, mid + 0.04);
        } else {
          b.x = Math.max(0.05, mid - 0.04);
          a.x = Math.min(0.95, mid + 0.04);
        }
      }
    }
  }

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
      expiresAt: Date.now() + 950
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
                <p className="text-xs sm:text-sm text-slate-300">
                  Bấm vào từng mốc cú đánh trên thanh timeline để xem hiệu ứng popup cú đánh và số đếm từng người.
                </p>
              </div>
            </div>
          )}

          {/* Ultra-compact Over-Head Micro-Counters + Outlined Floating Shot Text */}
          {showOverlay &&
            positionedOverlays.map(({ prof, x, y }) => {
              const count = getPlayerShotCount(prof.id);
              const popup = getActiveShotPopup(prof.id);
              const isPopping = Boolean(popup);

              let popupOpacity = 0;
              let popupLiftPx = 0;
              let popupScale = 1;
              if (popup) {
                const p = popup.progress;
                if (p < 0.2) {
                  const u = p / 0.2;
                  popupOpacity = u;
                  popupScale = 0.7 + 0.42 * u;
                  popupLiftPx = -3 * u;
                } else if (p < 0.65) {
                  popupOpacity = 1;
                  popupScale = 1.12 - ((p - 0.2) / 0.45) * 0.12;
                  popupLiftPx = -3 - ((p - 0.2) / 0.45) * 9;
                } else {
                  const u = (p - 0.65) / 0.35;
                  popupOpacity = Math.max(0, 1 - u);
                  popupScale = 0.96;
                  popupLiftPx = -12 - u * 10;
                }
              }

              return (
                <div
                  key={prof.id}
                  style={{
                    left: `${x * 100}%`,
                    top: `${y * 100}%`
                  }}
                  className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full flex flex-col items-center"
                >
                  {/* Boxless Outlined Floating Shot Callout (DINK, DRIVE, DROP...) */}
                  {popup && (
                    <span
                      style={{
                        opacity: popupOpacity,
                        transform: `translateY(${popupLiftPx}px) scale(${popupScale})`,
                        color:
                          popup.outcome === 'Winner'
                            ? '#bef264'
                            : popup.outcome === 'Lỗi kỹ thuật'
                              ? '#fda4af'
                              : prof.color,
                        textShadow:
                          '0 1px 3px rgba(0,0,0,0.98), 0 0 6px rgba(0,0,0,0.9)'
                      }}
                      className="mb-0.5 whitespace-nowrap text-[10px] sm:text-xs font-black tracking-wider uppercase leading-none"
                    >
                      {popup.text}
                    </span>
                  )}

                  {/* Tiny Micro-Counter Capsule: Color Dot + Shot Count (never blocks players or court) */}
                  <div
                    style={{
                      borderColor: isPopping ? prof.color : 'rgba(255,255,255,0.28)'
                    }}
                    className={`flex items-center gap-1 rounded-full border px-1.5 py-[1px] backdrop-blur-xs transition-transform duration-150 ${
                      isPopping
                        ? 'bg-slate-950/95 scale-110'
                        : 'bg-slate-950/60'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: prof.color }}
                      className="h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full shrink-0"
                    />
                    <span className="text-[9px] sm:text-[11px] font-extrabold leading-tight text-white tabular-nums">
                      {count}
                    </span>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Interactive Shot Timeline */}
      <div className="border-t border-slate-800 bg-slate-900/95 px-3 sm:px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            {videoUrl && (
              <button
                type="button"
                onClick={togglePlay}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 transition"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {isPlaying ? 'Tạm dừng' : 'Phát'}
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
            <button
              type="button"
              onClick={() => setShowOverlay((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 transition"
            >
              {showOverlay ? (
                <EyeOff className="h-3 w-3 text-slate-400" />
              ) : (
                <Eye className="h-3 w-3 text-emerald-400" />
              )}
              {showOverlay ? 'Ẩn số đếm' : 'Hiện số đếm'}
            </button>
            <span className="inline-flex items-center gap-1 text-slate-300 tabular-nums">
              <Clock className="h-3.5 w-3.5 text-emerald-400" />
              {effectiveTime.toFixed(1)}s / {durationSec.toFixed(1)}s ({shots.length} cú)
            </span>
          </div>

          {/* Compact Color Legend matching the 4 micro-dots */}
          <div className="flex items-center gap-2.5 text-[11px]">
            {resolvedProfiles.map((p) => (
              <span key={p.id} className="inline-flex items-center gap-1 text-slate-300 font-semibold">
                <span
                  style={{ backgroundColor: p.color }}
                  className="h-2 w-2 rounded-full"
                />
                {p.id}
              </span>
            ))}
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
                className={`absolute -translate-x-1/2 h-3 w-3 sm:h-3.5 sm:w-3.5 rounded-full ring-2 transition-transform hover:scale-125 ${markerColor(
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

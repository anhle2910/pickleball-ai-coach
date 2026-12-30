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

  const isPlayerHittingNow = (playerId: string) => {
    return shots.some((s) => {
      if (s.player !== playerId) return false;
      const dt = effectiveTime - s.timestampSec;
      return dt >= -0.05 && dt <= 0.45;
    });
  };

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
      x: Math.min(0.95, Math.max(0.05, pos.x)),
      y: Math.min(0.88, Math.max(0.06, pos.y))
    };
  });

  // Separate micro-dots slightly if two players are right next to each other
  for (let i = 0; i < positionedOverlays.length; i++) {
    for (let j = i + 1; j < positionedOverlays.length; j++) {
      const a = positionedOverlays[i];
      const b = positionedOverlays[j];
      if (Math.abs(a.y - b.y) < 0.06 && Math.abs(a.x - b.x) < 0.055) {
        const mid = (a.x + b.x) * 0.5;
        if (a.x <= b.x) {
          a.x = Math.max(0.04, mid - 0.03);
          b.x = Math.min(0.96, mid + 0.03);
        } else {
          b.x = Math.max(0.04, mid - 0.03);
          a.x = Math.min(0.96, mid + 0.03);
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

  const handleMarkerClick = (shot: ShotEvent) => {
    onSelectShot(shot);
    setCurrentTime(shot.timestampSec);
    if (videoRef.current) {
      videoRef.current.currentTime = shot.timestampSec;
    }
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
                  alt={activeShot.player}
                  className="absolute inset-0 h-full w-full object-cover opacity-45"
                />
              ) : null}
              <div className="relative z-10 max-w-md space-y-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-300 border border-emerald-500/30">
                  <Sparkles className="h-3.5 w-3.5" />
                  Chế độ xem thông số đã lưu
                </span>
                <p className="text-xs sm:text-sm text-slate-300">
                  Bấm vào từng mốc trên thanh timeline để xem số cú đánh tích lũy của từng người.
                </p>
              </div>
            </div>
          )}

          {/* Ultra-minimal Over-Head Counter (dot + number only, no box/popup clutter) */}
          {showOverlay &&
            positionedOverlays.map(({ prof, x, y }) => {
              const count = getPlayerShotCount(prof.id);
              const hitting = isPlayerHittingNow(prof.id);

              return (
                <div
                  key={prof.id}
                  style={{
                    left: `${x * 100}%`,
                    top: `${y * 100}%`,
                    textShadow: '0 1px 3px rgba(0,0,0,0.98), 0 0 4px rgba(0,0,0,0.9)'
                  }}
                  className={`pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full flex items-center gap-1 rounded-full px-1 py-0 transition-transform duration-150 ${
                    hitting ? 'scale-125 bg-slate-950/75' : 'bg-slate-950/35'
                  }`}
                >
                  <span
                    style={{ backgroundColor: prof.color }}
                    className="h-1.5 w-1.5 rounded-full shrink-0"
                  />
                  <span
                    style={{ color: hitting ? prof.color : '#ffffff' }}
                    className="text-[10px] sm:text-xs font-black leading-none tabular-nums"
                  >
                    {count}
                  </span>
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
                title={`${shot.timestampSec}s · ${shot.player}`}
                onClick={() => handleMarkerClick(shot)}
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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Sparkles, Clock } from 'lucide-react';
import type { MatchFormat, ShotEvent } from '../types/match';
import type { CourtPositionMap } from '../engine/videoAnalyzer';

interface VideoStageProps {
  videoUrl: string | null;
  durationSec: number;
  shots: ShotEvent[];
  players: string[];
  matchType: MatchFormat;
  courtMap?: CourtPositionMap;
  activeShotId: string | null;
  onSelectShot: (shot: ShotEvent) => void;
  seekToSec: number | null;
}

interface PlayerOverlaySlot {
  key: string;
  name: string;
  positionClass: string;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  videoUrl,
  durationSec,
  shots,
  players,
  matchType,
  courtMap,
  activeShotId,
  onSelectShot,
  seekToSec
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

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
    shots.find((s) => Math.abs(s.timestampSec - currentTime) < 1.0) ||
    shots[0] ||
    null;

  const overlaySlots: PlayerOverlaySlot[] = useMemo(() => {
    const nearLeft = courtMap?.nearLeft?.trim() || players[0] || 'Gần - Trái';
    const nearRight = courtMap?.nearRight?.trim() || players[1] || 'Gần - Phải';
    const farLeft =
      courtMap?.farLeft?.trim() ||
      (matchType === 'singles' ? players[1] || 'Sân xa' : players[2] || 'Xa - Trái');
    const farRight = courtMap?.farRight?.trim() || players[3] || 'Xa - Phải';

    if (matchType === 'drills') {
      return [
        {
          key: 'nearLeft',
          name: nearLeft,
          positionClass: 'bottom-[28%] left-1/2 -translate-x-1/2'
        }
      ];
    }

    if (matchType === 'singles') {
      return [
        {
          key: 'farLeft',
          name: farLeft,
          positionClass: 'top-[12%] left-1/2 -translate-x-1/2'
        },
        {
          key: 'nearLeft',
          name: nearLeft,
          positionClass: 'bottom-[28%] left-1/2 -translate-x-1/2'
        }
      ];
    }

    return [
      {
        key: 'farLeft',
        name: farLeft,
        positionClass: 'top-[12%] left-[26%] -translate-x-1/2'
      },
      {
        key: 'farRight',
        name: farRight,
        positionClass: 'top-[12%] right-[26%] translate-x-1/2'
      },
      {
        key: 'nearLeft',
        name: nearLeft,
        positionClass: 'bottom-[28%] left-[24%] -translate-x-1/2'
      },
      {
        key: 'nearRight',
        name: nearRight,
        positionClass: 'bottom-[28%] right-[24%] translate-x-1/2'
      }
    ];
  }, [courtMap, matchType, players]);

  const getPlayerShotCount = (playerName: string) => {
    if (!videoUrl && currentTime === 0) {
      return shots.filter((s) => s.player === playerName).length;
    }
    return shots.filter(
      (s) => s.player === playerName && s.timestampSec <= currentTime + 0.15
    ).length;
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
      <div className="relative aspect-video bg-slate-950 flex items-center justify-center">
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            controls
            playsInline
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="relative h-full w-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950">
            {activeShot?.thumbnailDataUrl ? (
              <img
                src={activeShot.thumbnailDataUrl}
                alt={activeShot.shotType}
                className="absolute inset-0 h-full w-full object-cover opacity-40"
              />
            ) : null}
            <div className="relative z-10 max-w-md space-y-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-300 border border-emerald-500/30">
                <Sparkles className="h-3.5 w-3.5" />
                Chế độ xem thông số đã lưu
              </span>
              <p className="text-sm text-slate-300">
                Bấm vào từng mốc cú đánh bên dưới để xem số cú đánh tích lũy và khung hình của từng người.
              </p>
            </div>
          </div>
        )}

        {/* Per-player Name + Live Shot Count Overlays */}
        {overlaySlots.map((slot) => {
          const count = getPlayerShotCount(slot.name);
          const isHittingNow =
            activeShot?.player === slot.name &&
            (!videoUrl || Math.abs(activeShot.timestampSec - currentTime) < 1.2);
          return (
            <div
              key={slot.key}
              className={`pointer-events-none absolute z-20 ${slot.positionClass} flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold backdrop-blur-md transition-all shadow-md ${
                isHittingNow
                  ? 'bg-lime-400 text-slate-950 ring-2 ring-white scale-105'
                  : 'bg-slate-950/75 text-white border border-white/20'
              }`}
            >
              <span className="truncate max-w-[90px]">{slot.name}</span>
              <span
                className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-extrabold ${
                  isHittingNow
                    ? 'bg-slate-950 text-lime-300'
                    : 'bg-emerald-500 text-slate-950'
                }`}
              >
                {count}
              </span>
            </div>
          );
        })}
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
            <span className="inline-flex items-center gap-1 text-slate-300">
              <Clock className="h-3.5 w-3.5 text-emerald-400" />
              {currentTime.toFixed(1)}s / {durationSec.toFixed(1)}s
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
              className="h-1 rounded-full bg-emerald-500 transition-all"
              style={{
                width: `${Math.min(100, (currentTime / Math.max(durationSec, 1)) * 100)}%`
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
                onClick={() => handleMarkerClick(shot)}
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

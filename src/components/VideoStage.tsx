import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Sparkles, Clock } from 'lucide-react';
import type { ShotEvent } from '../types/match';

interface VideoStageProps {
  videoUrl: string | null;
  durationSec: number;
  shots: ShotEvent[];
  activeShotId: string | null;
  onSelectShot: (shot: ShotEvent) => void;
  seekToSec: number | null;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  videoUrl,
  durationSec,
  shots,
  activeShotId,
  onSelectShot,
  seekToSec
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (seekToSec !== null && videoRef.current) {
      videoRef.current.currentTime = seekToSec;
      setCurrentTime(seekToSec);
    }
  }, [seekToSec]);

  const activeShot =
    shots.find((s) => s.id === activeShotId) ||
    shots.find((s) => Math.abs(s.timestampSec - currentTime) < 1.0) ||
    shots[0] ||
    null;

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
    if (videoRef.current) {
      videoRef.current.currentTime = shot.timestampSec;
      setCurrentTime(shot.timestampSec);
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
                Video gốc được xử lý trực tiếp trên thiết bị khi phân tích. Bạn vẫn có thể bấm
                vào từng mốc cú đánh bên dưới để xem chi tiết kỹ thuật và khung hình trích xuất.
              </p>
            </div>
          </div>
        )}

        {activeShot && (
          <div className="pointer-events-none absolute left-4 top-4 z-20 flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-slate-950/85 px-2.5 py-1 text-xs font-semibold text-lime-300 backdrop-blur border border-white/10">
              {activeShot.player} · {activeShot.shotType} ({activeShot.hand || 'Thuận tay'})
            </span>
            <span className="rounded-lg bg-slate-950/85 px-2.5 py-1 text-xs text-slate-200 backdrop-blur border border-white/10">
              {activeShot.paceKmh} km/h · {activeShot.zone}
            </span>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-medium backdrop-blur ${
                activeShot.outcome === 'Winner'
                  ? 'bg-lime-500/90 text-slate-950'
                  : activeShot.outcome === 'Lỗi kỹ thuật'
                    ? 'bg-rose-500/90 text-white'
                    : 'bg-emerald-600/90 text-white'
              }`}
            >
              {activeShot.outcome}
            </span>
          </div>
        )}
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

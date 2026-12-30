import React, { useMemo, useState } from 'react';
import {
  Award,
  Activity,
  Target,
  Zap,
  AlertTriangle,
  TrendingUp,
  CheckCircle2,
  Filter,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Users
} from 'lucide-react';
import type { MatchAnalysis, ShotEvent, ShotHand, ShotType } from '../types/match';
import { SHOT_DEFINITIONS, STANDARD_SHOT_TYPES } from '../engine/videoAnalyzer';

interface MatchDashboardProps {
  match: MatchAnalysis;
  activeShotId: string | null;
  onSelectShot: (shot: ShotEvent) => void;
  onUpdateShotPlayer?: (shotId: string, newPlayer: string) => void;
  onUpdateShotHand?: (shotId: string, newHand: ShotHand) => void;
  onUpdateShotType?: (shotId: string, newType: ShotType) => void;
}

export const MatchDashboard: React.FC<MatchDashboardProps> = ({
  match,
  activeShotId,
  onSelectShot,
  onUpdateShotPlayer,
  onUpdateShotHand,
  onUpdateShotType
}) => {
  const [playerFilter, setPlayerFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [showDefinitions, setShowDefinitions] = useState(false);

  const filteredShots = useMemo(() => {
    return match.shots.filter((s) => {
      if (playerFilter !== 'ALL' && s.player !== playerFilter) return false;
      if (typeFilter !== 'ALL' && s.shotType !== typeFilter) return false;
      return true;
    });
  }, [match.shots, playerFilter, typeFilter]);

  const shotTypesPresent = useMemo(() => {
    return STANDARD_SHOT_TYPES.map((t) => [t, match.metrics.shotDistribution[t] || 0] as const)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [match.metrics.shotDistribution]);

  const maxShotCount = Math.max(1, ...shotTypesPresent.map(([, c]) => c));

  const playerStats = useMemo(() => {
    const names = Array.from(
      new Set([...match.players, ...match.shots.map((s) => s.player)])
    );

    return names.map((name) => {
      const pShots = match.shots.filter((s) => s.player === name);
      const total = pShots.length;
      const forehand = pShots.filter((s) => (s.hand || 'Thuận tay') === 'Thuận tay').length;
      const backhand = total - forehand;
      const winners = pShots.filter((s) => s.outcome === 'Winner').length;
      const errors = pShots.filter((s) => s.outcome === 'Lỗi kỹ thuật').length;

      const byType: Record<ShotType, number> = {
        Serve: 0,
        Return: 0,
        Drive: 0,
        Drop: 0,
        Reset: 0,
        Dink: 0,
        Lob: 0
      };
      for (const s of pShots) {
        if (byType[s.shotType] !== undefined) {
          byType[s.shotType]++;
        }
      }

      return {
        name,
        total,
        forehand,
        backhand,
        forehandPct: total > 0 ? Math.round((forehand / total) * 100) : 0,
        winners,
        errors,
        byType
      };
    });
  }, [match.players, match.shots]);

  return (
    <div className="space-y-6">
      {/* Executive Score & Summary */}
      <div className="rounded-2xl bg-white p-5 sm:p-6 shadow-sm border border-slate-200 flex flex-col md:flex-row md:items-center gap-6">
        <div className="flex items-center gap-4 shrink-0">
          <div className="relative flex h-24 w-24 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md">
            <div className="text-center">
              <div className="text-3xl font-extrabold leading-none">{match.overallScore}</div>
              <div className="mt-1 text-[11px] font-medium uppercase tracking-wider text-emerald-100">
                Điểm trận
              </div>
            </div>
          </div>
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
              <Award className="h-3.5 w-3.5" />
              {match.overallScore >= 85
                ? 'Phong độ ấn tượng'
                : match.overallScore >= 70
                  ? 'Thi đấu ổn định'
                  : 'Cần củng cố nền tảng'}
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-slate-900">{match.title}</h2>
            <p className="text-xs text-slate-500">
              Người chơi: {match.players.join(', ')} · {match.shots.length} cú đánh được ghi nhận
            </p>
          </div>
        </div>
        <div className="md:border-l md:border-slate-200 md:pl-6 flex-1">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Đánh giá tổng quan trận đấu
          </h3>
          <p className="text-sm leading-relaxed text-slate-700">{match.summary}</p>
        </div>
      </div>

      {/* 6 Core KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Độ ổn định</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {match.metrics.consistencyPct}%
          </div>
          <div className="text-[11px] text-slate-400">Bóng qua lưới hợp lệ</div>
        </div>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Kiểm soát Kitchen</span>
            <Target className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {match.metrics.kitchenControlPct}%
          </div>
          <div className="text-[11px] text-slate-400">Cú đánh tại vùng NVZ</div>
        </div>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Rally TB</span>
            <Activity className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {match.metrics.avgRallyLength}
          </div>
          <div className="text-[11px] text-slate-400">Chạm / tình huống</div>
        </div>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Điểm Winner</span>
            <TrendingUp className="h-4 w-4 text-lime-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">
            {match.metrics.winnerCount}
          </div>
          <div className="text-[11px] text-slate-400">Pha dứt điểm trực tiếp</div>
        </div>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Lỗi tự hỏng</span>
            <AlertTriangle className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-600">
            {match.metrics.unforcedErrors}
          </div>
          <div className="text-[11px] text-slate-400">Unforced errors</div>
        </div>

        <div className="rounded-xl bg-white p-4 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Tốc độ TB</span>
            <Zap className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {match.metrics.avgPaceKmh} <span className="text-sm font-normal">km/h</span>
          </div>
          <div className="text-[11px] text-slate-400">Lực bóng ước tính</div>
        </div>
      </div>

      {/* Per-Player Shot & Forehand/Backhand Breakdown */}
      <div className="rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-600" />
              Thống kê từng người chơi (7 cú đánh &amp; Thuận tay / Trái tay)
            </h3>
            <p className="text-xs text-slate-500">
              Tổng hợp số lần sử dụng Serve, Return, Drive, Drop, Reset, Dink, Lob và tỷ lệ Thuận tay / Trái tay
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowDefinitions((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition self-start"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Định nghĩa 7 cú đánh chuẩn
            {showDefinitions ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {showDefinitions && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 rounded-xl bg-slate-50 p-3.5 border border-slate-200">
            {STANDARD_SHOT_TYPES.map((type) => (
              <div key={type} className="rounded-lg bg-white p-2.5 border border-slate-200">
                <div className="text-xs font-bold text-emerald-700">{type}</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                  {SHOT_DEFINITIONS[type]}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-3 font-semibold">Người chơi</th>
                <th className="py-2.5 px-2 font-semibold text-center">Tổng</th>
                <th className="py-2.5 px-3 font-semibold min-w-[160px]">Thuận tay / Trái tay</th>
                {STANDARD_SHOT_TYPES.map((t) => (
                  <th key={t} className="py-2.5 px-2 font-semibold text-center">
                    {t}
                  </th>
                ))}
                <th className="py-2.5 pl-2 font-semibold text-center">W / Lỗi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {playerStats.map((p, idx) => {
                const prof = match.metrics.playerProfiles?.find((pr) => pr.id === p.name);
                const badgeColor = prof?.color || ['#84cc16', '#38bdf8', '#f59e0b', '#f472b6'][idx % 4];
                return (
                  <tr key={p.name} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3 font-bold text-slate-900 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {prof?.avatarDataUrl ? (
                          <img
                            src={prof.avatarDataUrl}
                            alt={p.name}
                            style={{ borderColor: badgeColor }}
                            className="h-8 w-8 rounded-full object-cover border-2 shrink-0"
                          />
                        ) : (
                          <span
                            style={{ backgroundColor: badgeColor }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black text-slate-950 shrink-0"
                          >
                            {p.name}
                          </span>
                        )}
                        <span>{p.name}</span>
                      </div>
                    </td>
                  <td className="py-3 px-2 text-center font-semibold text-slate-700">
                    {p.total}
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-semibold text-emerald-700">
                        Thuận: {p.forehand}
                      </span>
                      <span className="font-semibold text-sky-700">
                        Trái: {p.backhand}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-sky-100 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${p.forehandPct}%` }}
                      />
                      <div
                        className="h-full bg-sky-500"
                        style={{ width: `${p.total > 0 ? 100 - p.forehandPct : 0}%` }}
                      />
                    </div>
                  </td>
                  {STANDARD_SHOT_TYPES.map((t) => (
                    <td
                      key={t}
                      className={`py-3 px-2 text-center font-medium ${
                        p.byType[t] > 0 ? 'text-slate-900 font-bold' : 'text-slate-300'
                      }`}
                    >
                      {p.byType[t]}
                    </td>
                  ))}
                    <td className="py-3 pl-2 text-center whitespace-nowrap">
                      <span className="text-emerald-700 font-bold">{p.winners}</span>
                      <span className="text-slate-400"> / </span>
                      <span className="text-rose-600 font-bold">{p.errors}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shot Distribution & Court Zone Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white p-5 border border-slate-200 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900 mb-4">
            Phân bổ 7 loại cú đánh toàn trận
          </h3>
          <div className="space-y-3">
            {shotTypesPresent.map(([type, count]) => (
              <div key={type} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-slate-700">{type}</span>
                  <span className="text-slate-500">
                    {count} cú ({Math.round((count / Math.max(match.shots.length, 1)) * 100)}%)
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-lime-500"
                    style={{ width: `${(count / maxShotCount) * 100}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-white p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900 mb-1">
              Bản đồ phân vùng vị trí đánh bóng
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Tỷ lệ cú đánh theo 3 khu vực chiến thuật trên sân chính giữa
            </p>
          </div>

          <div className="rounded-xl border-2 border-emerald-700 overflow-hidden bg-emerald-800 text-white">
            <div className="bg-emerald-900/80 py-1.5 text-center text-[11px] font-semibold tracking-widest uppercase border-b-2 border-dashed border-white/60">
              Lưới (Net)
            </div>
            <div className="grid grid-cols-1 divide-y divide-white/25">
              <div className="p-3.5 bg-lime-500/25 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-lime-200">Kitchen (NVZ)</div>
                  <div className="text-[11px] text-emerald-100">Vùng kiểm soát &amp; Dink / Reset</div>
                </div>
                <div className="text-xl font-extrabold text-lime-300">
                  {match.metrics.zoneBreakdown.kitchen}%
                </div>
              </div>
              <div className="p-3.5 bg-emerald-700/60 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-white">Transition Zone</div>
                  <div className="text-[11px] text-emerald-100">Vùng chuyển tiếp &amp; Drop / Reset</div>
                </div>
                <div className="text-xl font-extrabold">
                  {match.metrics.zoneBreakdown.transition}%
                </div>
              </div>
              <div className="p-3.5 bg-emerald-900/70 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-emerald-200">Baseline</div>
                  <div className="text-[11px] text-emerald-100">Vạch cuối sân &amp; Serve / Return / Drive / Lob</div>
                </div>
                <div className="text-xl font-extrabold">
                  {match.metrics.zoneBreakdown.baseline}%
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Shot-by-Shot Table */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Chi tiết từng cú đánh ({filteredShots.length})
            </h3>
            <p className="text-xs text-slate-500">
              Bấm vào một dòng để tua video đến đúng thời điểm cú đánh đó (có thể chỉnh lại người chơi, loại cú, thuận/trái tay)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Filter className="h-4 w-4 text-slate-400" />
            <select
              value={playerFilter}
              onChange={(e) => setPlayerFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">Tất cả người chơi</option>
              {match.players.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">Tất cả loại cú đánh</option>
              {STANDARD_SHOT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
          {filteredShots.map((shot) => {
            const isSelected = shot.id === activeShotId;
            return (
              <div
                key={shot.id}
                onClick={() => onSelectShot(shot)}
                className={`p-4 flex flex-col sm:flex-row sm:items-center gap-3 cursor-pointer transition ${
                  isSelected ? 'bg-emerald-50/90' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-3 shrink-0">
                  <span className="w-14 text-center rounded-lg bg-slate-900 px-2 py-1 text-xs font-mono font-semibold text-lime-300">
                    {shot.timestampSec.toFixed(1)}s
                  </span>
                  {shot.thumbnailDataUrl ? (
                    <img
                      src={shot.thumbnailDataUrl}
                      alt={shot.shotType}
                      className="h-11 w-18 rounded-md object-cover border border-slate-200"
                    />
                  ) : null}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {onUpdateShotType ? (
                      <select
                        value={shot.shotType}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          onUpdateShotType(shot.id, e.target.value as ShotType)
                        }
                        className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-bold text-slate-900"
                      >
                        {STANDARD_SHOT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-sm font-bold text-slate-900">
                        {shot.shotType}
                      </span>
                    )}

                    {onUpdateShotHand ? (
                      <select
                        value={shot.hand || 'Thuận tay'}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          onUpdateShotHand(shot.id, e.target.value as ShotHand)
                        }
                        className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${
                          (shot.hand || 'Thuận tay') === 'Thuận tay'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-sky-200 bg-sky-50 text-sky-800'
                        }`}
                      >
                        <option value="Thuận tay">Thuận tay</option>
                        <option value="Trái tay">Trái tay</option>
                      </select>
                    ) : (
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                          (shot.hand || 'Thuận tay') === 'Thuận tay'
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-sky-50 text-sky-800'
                        }`}
                      >
                        {shot.hand || 'Thuận tay'}
                      </span>
                    )}

                    {onUpdateShotPlayer ? (
                      <select
                        value={shot.player}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onUpdateShotPlayer(shot.id, e.target.value)}
                        className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700"
                      >
                        {match.players.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {shot.player}
                      </span>
                    )}

                    <span className="text-xs text-slate-500">
                      {shot.zone} · {shot.paceKmh} km/h
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{shot.note}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      shot.quality === 'Xuất sắc'
                        ? 'bg-emerald-100 text-emerald-800'
                        : shot.quality === 'Tốt'
                          ? 'bg-sky-100 text-sky-800'
                          : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {shot.quality}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      shot.outcome === 'Winner'
                        ? 'bg-lime-200 text-slate-900'
                        : shot.outcome === 'Lỗi kỹ thuật'
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {shot.outcome}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Personalized Improvements & Drills */}
      <div className="rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 shadow-sm">
        <div className="mb-4">
          <h3 className="text-base font-bold text-slate-900">
            Đề xuất cải thiện &amp; Bài tập cá nhân hóa
          </h3>
          <p className="text-xs text-slate-500">
            Ưu tiên khắc phục dựa trên thông số thực tế từ trận đấu của bạn
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {match.improvements.map((tip) => (
            <div
              key={tip.id}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  {tip.category}
                </span>
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    tip.priority === 'Cao'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  Ưu tiên: {tip.priority}
                </span>
              </div>
              <h4 className="text-sm font-bold text-slate-900">{tip.title}</h4>
              <p className="text-xs text-slate-600 leading-relaxed">{tip.observation}</p>
              <div className="rounded-lg bg-white p-3 border border-slate-200 text-xs text-slate-700">
                <span className="font-semibold text-emerald-700">Bài tập gợi ý: </span>
                {tip.drill}
              </div>
              <div className="text-[11px] font-semibold text-teal-700">{tip.targetMetric}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

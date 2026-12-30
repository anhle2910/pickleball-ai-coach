import React from 'react';
import { X, Trash2, Share2, Calendar, Award } from 'lucide-react';
import type { MatchAnalysis } from '../types/match';

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  matches: MatchAnalysis[];
  onSelectMatch: (match: MatchAnalysis) => void;
  onDeleteMatch: (id: string) => void;
  onCopyShareLink: (id: string) => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  onClose,
  matches,
  onSelectMatch,
  onDeleteMatch,
  onCopyShareLink
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs">
      <div className="h-full w-full max-w-md bg-white shadow-2xl flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Lịch sử trận đấu đã lưu</h2>
            <p className="text-xs text-slate-500">
              Xem lại thông số hoặc chia sẻ link cho bạn bè
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {matches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center">
              <p className="text-sm font-medium text-slate-700">Chưa có trận đấu nào được lưu</p>
              <p className="mt-1 text-xs text-slate-500">
                Upload clip Pickleball và bấm &ldquo;Lưu kết quả&rdquo; để theo dõi tiến bộ qua từng buổi chơi.
              </p>
            </div>
          ) : (
            matches.map((m) => (
              <div
                key={m.id}
                className="rounded-xl border border-slate-200 p-4 hover:border-emerald-400 transition bg-white shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMatch(m);
                      onClose();
                    }}
                    className="text-left flex-1"
                  >
                    <div className="font-bold text-sm text-slate-900 hover:text-emerald-700">
                      {m.title}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Award className="h-3.5 w-3.5 text-emerald-600" />
                        {m.overallScore} điểm
                      </span>
                      <span>· {m.shots.length} cú đánh</span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {new Date(m.createdAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>
                  </button>

                  {m.id && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        title="Sao chép link chia sẻ"
                        onClick={() => onCopyShareLink(m.id!)}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                      >
                        <Share2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Xóa trận đấu"
                        onClick={() => onDeleteMatch(m.id!)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

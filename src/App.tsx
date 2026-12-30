import React, { useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  where
} from 'firebase/firestore';
import {
  Upload,
  Sparkles,
  History,
  Share2,
  Save,
  LogIn,
  LogOut,
  Settings,
  PlayCircle,
  ExternalLink,
  Check
} from 'lucide-react';
import {
  auth,
  db,
  getStandaloneAuthUrl,
  googleProvider,
  handleFirestoreError,
  OperationType,
  redirectLocalhostIfNeeded
} from './firebase';
import {
  analyzePickleballVideo,
  computeMetricsFromShots,
  createDemoMatchAnalysis
} from './engine/videoAnalyzer';
import type {
  MatchAnalysis,
  MatchFormat,
  ShotEvent,
  ShotHand,
  ShotType
} from './types/match';
import { VideoStage } from './components/VideoStage';
import { MatchDashboard } from './components/MatchDashboard';
import { HistoryDrawer } from './components/HistoryDrawer';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authPopupError, setAuthPopupError] = useState<boolean>(false);
  const [savedMatches, setSavedMatches] = useState<MatchAnalysis[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [matchTitle, setMatchTitle] = useState('Trận Pickleball mới');
  const [matchFormat, setMatchFormat] = useState<MatchFormat>('doubles');

  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [showSettings, setShowSettings] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [currentMatch, setCurrentMatch] = useState<MatchAnalysis | null>(null);
  const [activeShotId, setActiveShotId] = useState<string | null>(null);
  const [seekToSec, setSeekToSec] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    redirectLocalhostIfNeeded();
  }, []);

  // Load shared match from ?match=ID
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedId = params.get('match');
    if (!sharedId) return;

    (async () => {
      try {
        const snap = await getDoc(doc(db, 'matches', sharedId));
        if (snap.exists()) {
          const data = snap.data() as MatchAnalysis;
          setCurrentMatch({ ...data, id: snap.id });
        } else {
          setErrorMsg('Không tìm thấy trận đấu được chia sẻ hoặc liên kết không hợp lệ.');
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `matches/${sharedId}`);
      }
    })();
  }, []);

  // Auth listener + scoped Firestore listener
  useEffect(() => {
    let unsubMatches: (() => void) | null = null;
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setUser(u);
      unsubMatches?.();
      unsubMatches = null;
      if (!u) {
        setSavedMatches([]);
        return;
      }
      const q = query(
        collection(db, 'matches'),
        where('ownerId', '==', u.uid),
        orderBy('createdAt', 'desc')
      );
      unsubMatches = onSnapshot(
        q,
        (snap) => {
          const list: MatchAnalysis[] = snap.docs.map((d) => ({
            ...(d.data() as MatchAnalysis),
            id: d.id
          }));
          setSavedMatches(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'matches')
      );
    });

    return () => {
      unsubAuth();
      unsubMatches?.();
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3200);
  };

  const handleSignIn = async (): Promise<User | null> => {
    setAuthPopupError(false);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain' ||
        window.self !== window.top
      ) {
        setAuthPopupError(true);
      } else {
        setErrorMsg('Đăng nhập không thành công. Vui lòng thử lại.');
      }
      return null;
    }
  };

  const handleFileChange = (file: File | null) => {
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const nextUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setVideoUrl(nextUrl);
    const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 120);
    setMatchTitle(cleanName || 'Trận Pickleball mới');
    setErrorMsg(null);
  };

  const handleAnalyze = async () => {
    if (!selectedFile) {
      setErrorMsg('Vui lòng chọn một clip Pickleball (.mp4, .mov, .webm) trước.');
      return;
    }
    setErrorMsg(null);
    setIsAnalyzing(true);
    setProgressPct(5);
    setProgressStage('Đang khởi tạo bộ phân tích...');

    try {
      const analyzed = await analyzePickleballVideo(selectedFile, {
        title: matchTitle.trim().slice(0, 140) || 'Trận Pickleball',
        matchType: matchFormat,
        geminiApiKey: geminiApiKey.trim() || undefined,
        onProgress: (pct, stage) => {
          setProgressPct(pct);
          setProgressStage(stage);
        }
      });

      const fullMatch: MatchAnalysis = {
        ...analyzed,
        ownerId: user?.uid || '',
        ownerName: user?.displayName || 'Người chơi',
        createdAt: new Date().toISOString()
      };
      setCurrentMatch(fullMatch);
      setActiveShotId(fullMatch.shots[0]?.id || null);
      showToast('Phân tích clip hoàn tất!');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Có lỗi xảy ra khi phân tích video.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleLoadDemo = () => {
    const demo = createDemoMatchAnalysis();
    setVideoUrl(null);
    setSelectedFile(null);
    setCurrentMatch({
      ...demo,
      ownerId: user?.uid || '',
      ownerName: user?.displayName || 'Người chơi',
      createdAt: new Date().toISOString()
    });
    setActiveShotId(demo.shots[0]?.id || null);
    showToast('Đã tải trận đấu mẫu để bạn trải nghiệm!');
  };

  const handleSaveMatch = async () => {
    if (!currentMatch) return;
    setIsSaving(true);
    setErrorMsg(null);

    try {
      let activeUser = auth.currentUser;
      if (!activeUser) {
        activeUser = await handleSignIn();
        if (!activeUser) {
          setIsSaving(false);
          return;
        }
      }

      // Downsample trackKeyframes and strip large thumbnails if needed to stay well within 1MB Firestore doc limit
      let sanitizedMetrics = currentMatch.metrics;
      if (sanitizedMetrics.trackKeyframes) {
        const compactTracks: typeof sanitizedMetrics.trackKeyframes = {};
        for (const [pid, pts] of Object.entries(sanitizedMetrics.trackKeyframes)) {
          compactTracks[pid] = pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1);
        }
        sanitizedMetrics = { ...sanitizedMetrics, trackKeyframes: compactTracks };
      }

      const rawShots = currentMatch.shots;
      const estimatedSize = JSON.stringify({
        ...currentMatch,
        metrics: sanitizedMetrics
      }).length;
      const sanitizedShots =
        estimatedSize > 620000
          ? rawShots.map(({ thumbnailDataUrl: _omit, ...rest }) => rest)
          : rawShots;

      const payload: MatchAnalysis = {
        ...currentMatch,
        title: currentMatch.title.slice(0, 140),
        ownerId: activeUser.uid,
        ownerName: (activeUser.displayName || 'Người chơi').slice(0, 100),
        metrics: sanitizedMetrics,
        shots: sanitizedShots,
        createdAt: new Date().toISOString()
      };

      const docRef = await addDoc(collection(db, 'matches'), payload);
      setCurrentMatch({ ...payload, id: docRef.id });
      showToast('Đã lưu kết quả phân tích!');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'matches');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteMatch = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'matches', id));
      if (currentMatch?.id === id) {
        setCurrentMatch(null);
      }
      showToast('Đã xóa trận đấu.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `matches/${id}`);
    }
  };

  const handleCopyShareLink = async (id: string) => {
    const shareUrl = `${window.location.origin}/?match=${encodeURIComponent(id)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Đã sao chép link chia sẻ cho bạn bè!');
    } catch {
      showToast(shareUrl);
    }
  };

  const handleSelectShot = (shot: ShotEvent) => {
    setActiveShotId(shot.id);
    setSeekToSec(shot.timestampSec);
  };

  const handleUpdateShotPlayer = (shotId: string, newPlayer: string) => {
    if (!currentMatch) return;
    setCurrentMatch({
      ...currentMatch,
      shots: currentMatch.shots.map((s) =>
        s.id === shotId ? { ...s, player: newPlayer } : s
      )
    });
  };

  const handleUpdateShotHand = (shotId: string, newHand: ShotHand) => {
    if (!currentMatch) return;
    setCurrentMatch({
      ...currentMatch,
      shots: currentMatch.shots.map((s) =>
        s.id === shotId ? { ...s, hand: newHand } : s
      )
    });
  };

  const handleUpdateShotType = (shotId: string, newType: ShotType) => {
    if (!currentMatch) return;
    const nextShots = currentMatch.shots.map((s) =>
      s.id === shotId ? { ...s, shotType: newType } : s
    );
    setCurrentMatch({
      ...currentMatch,
      shots: nextShots,
      metrics: computeMetricsFromShots(
        nextShots,
        currentMatch.metrics.playerProfiles,
        currentMatch.metrics.trackKeyframes
      )
    });
  };

  const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 min-h-14 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-600 to-lime-500 text-white text-xs sm:text-sm font-black shadow-xs">
              PB
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 truncate">
                Pickleball AI Coach
              </h1>
              <p className="hidden sm:block text-[11px] text-slate-500 mt-0.5 truncate">
                Phân tích cú đánh · Thông số trận · Đề xuất cải thiện
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cấu hình AI</span>
            </button>

            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <History className="h-3.5 w-3.5 text-emerald-600" />
              <span>Lịch sử ({savedMatches.length})</span>
            </button>

            {user ? (
              <div className="flex items-center gap-1.5">
                <span className="hidden md:inline text-xs font-medium text-slate-600">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => signOut(auth)}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 shadow-xs whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Đăng nhập</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
        {(authPopupError || (isEmbedded && !user)) && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
            <span>
              Trình duyệt nhúng có thể chặn cửa sổ đăng nhập Google. Bạn có thể mở trực tiếp
              trong tab trình duyệt mới để đăng nhập và lưu trận đấu.
            </span>
            <a
              href={getStandaloneAuthUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-500"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open in Browser to Sign In
            </a>
          </div>
        )}

        {toastMsg && (
          <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
            <Check className="h-4 w-4 text-lime-400" />
            {toastMsg}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            {errorMsg}
          </div>
        )}

        {showSettings && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Tùy chọn AI Vision (Không bắt buộc)
              </h2>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="text-xs text-slate-500 hover:text-slate-800"
              >
                Đóng
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Mặc định ứng dụng tự động phân tích chuyển động từng khung hình ngay trên trình
              duyệt. Nếu bạn có Gemini API Key, nhập vào bên dưới để bật chế độ nhận diện tư thế &amp;
              cú đánh nâng cao bằng Gemini Vision.
            </p>
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              placeholder="Nhập Gemini API Key (tùy chọn, chỉ lưu tạm trong phiên làm việc)"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs focus:border-emerald-500 focus:outline-none"
            />
          </div>
        )}

        {/* Upload & Match Setup Panel */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6">
              <label className="group flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-emerald-300 bg-emerald-50/40 p-6 text-center cursor-pointer hover:bg-emerald-50 transition">
                <Upload className="h-9 w-9 text-emerald-600 mb-2 group-hover:scale-110 transition-transform" />
                <span className="text-sm font-bold text-slate-900">
                  {selectedFile ? selectedFile.name : 'Chọn hoặc kéo thả clip Pickleball vào đây'}
                </span>
                <span className="mt-1 text-xs text-slate-500">
                  Hỗ trợ MP4, MOV, WebM · Phân tích từng cú đánh &amp; đề xuất cải thiện
                </span>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            <div className="lg:col-span-6 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tên trận đấu / buổi tập
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={matchTitle}
                    onChange={(e) => setMatchTitle(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Thể thức
                  </label>
                  <select
                    value={matchFormat}
                    onChange={(e) => setMatchFormat(e.target.value as MatchFormat)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="doubles">Đánh đôi (Doubles)</option>
                    <option value="singles">Đánh đơn (Singles)</option>
                    <option value="drills">Luyện tập (Drills)</option>
                  </select>
                </div>
              </div>

              <p className="text-xs text-slate-500">
                App tự động nhận diện người chơi ở 4 góc sân chính giữa (bỏ qua các sân bên cạnh) và đếm số cú đánh trực tiếp trên clip.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={handleAnalyze}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60 shadow-sm transition"
                >
                  <Sparkles className="h-4 w-4" />
                  {isAnalyzing ? 'Đang phân tích...' : 'Phân tích clip ngay'}
                </button>

                <button
                  type="button"
                  onClick={handleLoadDemo}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  <PlayCircle className="h-4 w-4 text-emerald-600" />
                  Xem trận mẫu
                </button>
              </div>

              {isAnalyzing && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-[11px] font-medium text-emerald-700">
                    <span>{progressStage}</span>
                    <span>{progressPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Results Section */}
        {currentMatch && (
          <section className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-slate-900">
                Kết quả phân tích trận đấu
              </h2>
              <div className="flex items-center gap-2">
                {currentMatch.id ? (
                  <button
                    type="button"
                    onClick={() => handleCopyShareLink(currentMatch.id!)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Share2 className="h-3.5 w-3.5 text-lime-400" />
                    Chia sẻ cho bạn bè
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleSaveMatch}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {isSaving ? 'Đang lưu...' : 'Lưu kết quả'}
                  </button>
                )}
              </div>
            </div>

            <VideoStage
              videoUrl={videoUrl}
              durationSec={currentMatch.durationSec}
              shots={currentMatch.shots}
              players={currentMatch.players}
              matchType={currentMatch.matchType}
              playerProfiles={currentMatch.metrics.playerProfiles}
              trackKeyframes={currentMatch.metrics.trackKeyframes}
              activeShotId={activeShotId}
              onSelectShot={handleSelectShot}
              seekToSec={seekToSec}
            />

            <MatchDashboard
              match={currentMatch}
              activeShotId={activeShotId}
              onSelectShot={handleSelectShot}
              onUpdateShotPlayer={handleUpdateShotPlayer}
              onUpdateShotHand={handleUpdateShotHand}
              onUpdateShotType={handleUpdateShotType}
            />
          </section>
        )}
      </main>

      <HistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        matches={savedMatches}
        onSelectMatch={(m) => {
          setVideoUrl(null);
          setCurrentMatch(m);
          setActiveShotId(m.shots[0]?.id || null);
        }}
        onDeleteMatch={handleDeleteMatch}
        onCopyShareLink={handleCopyShareLink}
      />
    </div>
  );
}

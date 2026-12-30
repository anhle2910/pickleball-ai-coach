export type MatchFormat = 'singles' | 'doubles' | 'drills';

export type ShotType =
  | 'Serve'
  | 'Return'
  | 'Drive'
  | 'Drop'
  | 'Reset'
  | 'Dink'
  | 'Lob';

export type ShotHand = 'Thuận tay' | 'Trái tay';
export type ShotQuality = 'Xuất sắc' | 'Tốt' | 'Cần chỉnh';
export type ShotOutcome = 'Winner' | 'In Play' | 'Lỗi kỹ thuật';
export type CourtZone = 'Kitchen (NVZ)' | 'Transition' | 'Baseline';

export interface PlayerTrackPoint {
  t: number;
  x: number;
  y: number;
}

export interface PlayerProfile {
  id: string;
  color: string;
  team: 'near' | 'far';
  avatarDataUrl?: string;
  anchorX: number;
  anchorY: number;
}

export interface ShotEvent {
  id: string;
  timestampSec: number;
  player: string;
  shotType: ShotType;
  hand: ShotHand;
  quality: ShotQuality;
  outcome: ShotOutcome;
  zone: CourtZone;
  paceKmh: number;
  note: string;
  hitX?: number;
  hitY?: number;
  thumbnailDataUrl?: string;
}

export interface ImprovementTip {
  id: string;
  category: 'Kỹ thuật' | 'Chiến thuật' | 'Di chuyển';
  priority: 'Cao' | 'Trung bình';
  title: string;
  observation: string;
  drill: string;
  targetMetric: string;
}

export interface MatchMetrics {
  totalShots: number;
  avgRallyLength: number;
  consistencyPct: number;
  kitchenControlPct: number;
  winnerCount: number;
  unforcedErrors: number;
  avgPaceKmh: number;
  zoneBreakdown: {
    kitchen: number;
    transition: number;
    baseline: number;
  };
  shotDistribution: Record<ShotType, number>;
  playerProfiles?: PlayerProfile[];
  trackKeyframes?: Record<string, PlayerTrackPoint[]>;
}

export interface MatchAnalysis {
  id?: string;
  ownerId: string;
  ownerName: string;
  title: string;
  matchType: MatchFormat;
  isPublic: boolean;
  durationSec: number;
  analysisMode: 'motion-cv' | 'gemini-vision';
  players: string[];
  overallScore: number;
  summary: string;
  metrics: MatchMetrics;
  shots: ShotEvent[];
  improvements: ImprovementTip[];
  createdAt: string;
}

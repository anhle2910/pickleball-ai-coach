import type {
  CourtZone,
  MatchFormat,
  PlayerProfile,
  PlayerTrackPoint,
  ShotHand
} from '../types/match';

export const PLAYER_COLORS = ['#84cc16', '#38bdf8', '#f59e0b', '#f472b6'];

export interface CourtGeometry {
  farBaseY: number;
  nearBaseY: number;
  farLeftX: number;
  farRightX: number;
  nearLeftX: number;
  nearRightX: number;
  netY: number;
  farKitchenY: number;
  nearKitchenY: number;
  farTransitionY: number;
  nearTransitionY: number;
}

export interface PlayerBlobObs {
  cx: number;
  topY: number;
  bottomY: number;
  width: number;
  height: number;
  leftWingMotion: number;
  rightWingMotion: number;
  upperMotion: number;
  legMotion: number;
  colorSig: number[]; // [upperR, upperG, upperB, lowerR, lowerG, lowerB]
  areaScore: number;
}

export interface BallObs {
  x: number;
  y: number;
  motion: number;
}

export interface TrackedCourtPlayerFrame {
  time: number;
  headX: number;
  headY: number;
  cx: number;
  footY: number;
  matched: boolean;
  swingImpulse: number;
  hand: ShotHand;
  zone: CourtZone;
  verticalLift: number; // >0 upward motion in upper body
}

export interface TrackedCourtPlayer {
  profile: PlayerProfile;
  frames: TrackedCourtPlayerFrame[];
}

export interface CourtTrackingOutput {
  durationSec: number;
  sampleTimes: number[];
  geometry: CourtGeometry;
  players: TrackedCourtPlayer[];
  ballFrames: Array<BallObs[]>;
  thumbnailsByFrame: Map<number, string>;
}

/**
 * Projective 3D depth-to-screen-Y mapping along a perspective court trapezoid.
 * u = 0 is Far Baseline, u = 0.5 is Net, u = 1.0 is Near Baseline.
 */
function projectCourtY(
  u: number,
  farY: number,
  nearY: number,
  farW: number,
  nearW: number
): number {
  const num = (1 - u) * nearW * farY + u * farW * nearY;
  const den = Math.max(1e-4, (1 - u) * nearW + u * farW);
  return num / den;
}

export function getInnerCourtBoundsAtY(
  geo: CourtGeometry,
  y: number
): { leftX: number; rightX: number; width: number } {
  const spanY = Math.max(0.1, geo.nearBaseY - geo.farBaseY);
  const t = (y - geo.farBaseY) / spanY;
  const leftX = geo.farLeftX + (geo.nearLeftX - geo.farLeftX) * t;
  const rightX = geo.farRightX + (geo.nearRightX - geo.farRightX) * t;
  return {
    leftX,
    rightX,
    width: Math.max(0.08, rightX - leftX)
  };
}

function isInsidePlayableCenterCourt(geo: CourtGeometry, x: number, y: number): boolean {
  const farW = geo.farRightX - geo.farLeftX;
  const nearW = geo.nearRightX - geo.nearLeftX;
  const minPlayY = Math.max(0.08, geo.farBaseY - farW * 0.52);
  const maxPlayY = Math.min(0.98, geo.nearBaseY + nearW * 0.36);
  if (y < minPlayY || y > maxPlayY) return false;

  const { leftX, rightX, width } = getInnerCourtBoundsAtY(geo, y);
  // Allow 18% court-width apron margin outside sidelines for wide shots, cutting off benches & adjacent courts
  const margin = width * 0.18;
  return x >= leftX - margin && x <= rightX + margin;
}

function calibrateCenterCourtFromBackground(
  bg: Uint8Array,
  w: number,
  h: number
): CourtGeometry {
  // Sample inner court floor RGB around the central region (ignoring bright white court lines)
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  for (let py = Math.floor(h * 0.32); py <= Math.floor(h * 0.68); py += 2) {
    for (let px = Math.floor(w * 0.41); px <= Math.floor(w * 0.55); px += 2) {
      const idx = (py * w + px) * 3;
      const r = bg[idx];
      const g = bg[idx + 1];
      const b = bg[idx + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      // Skip bright white lines or very dark net shadow
      if (maxC > 195 && maxC - minC < 38) continue;
      if (maxC < 28) continue;
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);

  const courtR = rs[Math.floor(rs.length * 0.5)] ?? 95;
  const courtG = gs[Math.floor(gs.length * 0.5)] ?? 110;
  const courtB = bs[Math.floor(bs.length * 0.5)] ?? 135;

  const matchesCourtColor = (px: number, py: number) => {
    const idx = (py * w + px) * 3;
    const r = bg[idx];
    const g = bg[idx + 1];
    const b = bg[idx + 2];
    // White court line also counts as part of court interior
    if (r > 175 && g > 175 && b > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 45) {
      return true;
    }
    const dist = Math.abs(r - courtR) + Math.abs(g - courtG) + Math.abs(b - courtB);
    return dist < 74;
  };

  // Scan rows to find left/right edges of the painted inner court
  const validRows: Array<{ yNorm: number; leftNorm: number; rightNorm: number }> = [];
  const centerPx = Math.floor(w * 0.48);

  for (let py = Math.floor(h * 0.18); py <= Math.floor(h * 0.88); py += 2) {
    // Verify center strip has court color
    let centerHits = 0;
    for (let dx = -8; dx <= 8; dx += 2) {
      if (matchesCourtColor(centerPx + dx, py)) centerHits++;
    }
    if (centerHits < 4) continue;

    let leftPx = centerPx;
    let gap = 0;
    for (let x = centerPx; x >= Math.floor(w * 0.08); x--) {
      if (matchesCourtColor(x, py)) {
        leftPx = x;
        gap = 0;
      } else {
        gap++;
        if (gap > 5) break;
      }
    }

    let rightPx = centerPx;
    gap = 0;
    for (let x = centerPx; x <= Math.floor(w * 0.92); x++) {
      if (matchesCourtColor(x, py)) {
        rightPx = x;
        gap = 0;
      } else {
        gap++;
        if (gap > 5) break;
      }
    }

    const leftNorm = leftPx / w;
    const rightNorm = rightPx / w;
    const span = rightNorm - leftNorm;
    if (span >= 0.12 && span <= 0.76) {
      validRows.push({ yNorm: py / h, leftNorm, rightNorm });
    }
  }

  let farBaseY = 0.27;
  let nearBaseY = 0.78;
  let farLeftX = 0.38;
  let farRightX = 0.58;
  let nearLeftX = 0.21;
  let nearRightX = 0.73;

  if (validRows.length >= 10) {
    const topSlice = validRows.slice(0, Math.max(3, Math.floor(validRows.length * 0.2)));
    const botSlice = validRows.slice(Math.floor(validRows.length * 0.8));

    const avg = <T,>(arr: T[], fn: (v: T) => number) =>
      arr.reduce((s, x) => s + fn(x), 0) / Math.max(1, arr.length);

    const topY = avg(topSlice, (r) => r.yNorm);
    const botY = avg(botSlice, (r) => r.yNorm);
    const topL = avg(topSlice, (r) => r.leftNorm);
    const topR = avg(topSlice, (r) => r.rightNorm);
    const botL = avg(botSlice, (r) => r.leftNorm);
    const botR = avg(botSlice, (r) => r.rightNorm);

    // Sanity check perspective widening (near court wider than far court)
    if (botY - topY >= 0.25 && botR - botL > (topR - topL) * 1.15) {
      const rawFarY = validRows[0].yNorm;
      const rawNearY = validRows[validRows.length - 1].yNorm;
      const slopeL = (botL - topL) / (botY - topY);
      const slopeR = (botR - topR) / (botY - topY);

      farBaseY = Math.min(0.38, Math.max(0.16, rawFarY));
      nearBaseY = Math.min(0.92, Math.max(0.62, rawNearY));
      farLeftX = Math.min(0.45, Math.max(0.22, topL + slopeL * (farBaseY - topY)));
      farRightX = Math.max(0.55, Math.min(0.78, topR + slopeR * (farBaseY - topY)));
      nearLeftX = Math.min(0.36, Math.max(0.08, topL + slopeL * (nearBaseY - topY)));
      nearRightX = Math.max(0.64, Math.min(0.92, topR + slopeR * (nearBaseY - topY)));
    }
  }

  const farW = Math.max(0.12, farRightX - farLeftX);
  const nearW = Math.max(0.28, nearRightX - nearLeftX);

  // Exact 3D projective cross-ratio coordinates for Pickleball 44ft court (NVZ = 7ft each side of net)
  const netY = projectCourtY(0.5, farBaseY, nearBaseY, farW, nearW);
  const farKitchenY = projectCourtY(0.5 - 7 / 44, farBaseY, nearBaseY, farW, nearW);
  const nearKitchenY = projectCourtY(0.5 + 7 / 44, farBaseY, nearBaseY, farW, nearW);
  const farTransitionY = projectCourtY(0.16, farBaseY, nearBaseY, farW, nearW);
  const nearTransitionY = projectCourtY(0.84, farBaseY, nearBaseY, farW, nearW);

  return {
    farBaseY,
    nearBaseY,
    farLeftX,
    farRightX,
    nearLeftX,
    nearRightX,
    netY,
    farKitchenY,
    nearKitchenY,
    farTransitionY,
    nearTransitionY
  };
}

function sampleRGBSignature(
  rgb: Uint8ClampedArray,
  w: number,
  h: number,
  cxNorm: number,
  topYNorm: number,
  bottomYNorm: number,
  widthNorm: number
): number[] {
  const x0 = Math.max(0, Math.floor((cxNorm - widthNorm * 0.25) * w));
  const x1 = Math.min(w - 1, Math.ceil((cxNorm + widthNorm * 0.25) * w));
  const midYNorm = topYNorm + (bottomYNorm - topYNorm) * 0.48;

  const avgBox = (ya: number, yb: number): [number, number, number] => {
    const y0 = Math.max(0, Math.floor(ya * h));
    const y1 = Math.min(h - 1, Math.ceil(yb * h));
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let n = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = (y * w + x) * 4;
        sr += rgb[idx];
        sg += rgb[idx + 1];
        sb += rgb[idx + 2];
        n++;
      }
    }
    if (n === 0) return [0.5, 0.5, 0.5];
    return [sr / (n * 255), sg / (n * 255), sb / (n * 255)];
  };

  const shirt = avgBox(topYNorm + (bottomYNorm - topYNorm) * 0.14, midYNorm);
  const shorts = avgBox(midYNorm, topYNorm + (bottomYNorm - topYNorm) * 0.76);
  return [...shirt, ...shorts];
}

function sampleRegionMotion(
  motGrid: Float32Array,
  gw: number,
  gh: number,
  x0Norm: number,
  x1Norm: number,
  y0Norm: number,
  y1Norm: number
): number {
  const gx0 = Math.max(0, Math.floor(x0Norm * gw));
  const gx1 = Math.min(gw - 1, Math.ceil(x1Norm * gw));
  const gy0 = Math.max(0, Math.floor(y0Norm * gh));
  const gy1 = Math.min(gh - 1, Math.ceil(y1Norm * gh));
  let sum = 0;
  let cnt = 0;
  for (let y = gy0; y <= gy1; y++) {
    for (let x = gx0; x <= gx1; x++) {
      sum += motGrid[y * gw + x];
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : 0;
}

function extractFrameBlobsAndBall(
  curRGBA: Uint8ClampedArray,
  prevRGBA: Uint8ClampedArray | null,
  bgRGB: Uint8Array,
  w: number,
  h: number,
  geo: CourtGeometry,
  aspectRatio: number
): { players: PlayerBlobObs[]; balls: BallObs[] } {
  // 2x2 pooled grid (e.g. 192 x 108) for sub-millisecond connected components
  const gw = w >> 1;
  const gh = h >> 1;
  const fgMask = new Uint8Array(gw * gh);
  const motGrid = new Float32Array(gw * gh);
  const brightGrid = new Float32Array(gw * gh);

  for (let gy = 1; gy < gh - 1; gy++) {
    const yNorm = (gy + 0.5) / gh;
    for (let gx = 1; gx < gw - 1; gx++) {
      const xNorm = (gx + 0.5) / gw;
      if (!isInsidePlayableCenterCourt(geo, xNorm, yNorm)) continue;

      let fgSum = 0;
      let motSum = 0;
      let brSum = 0;

      for (let dy = 0; dy < 2; dy++) {
        const py = gy * 2 + dy;
        for (let dx = 0; dx < 2; dx++) {
          const px = gx * 2 + dx;
          const idx4 = (py * w + px) * 4;
          const idx3 = (py * w + px) * 3;

          const r = curRGBA[idx4];
          const g = curRGBA[idx4 + 1];
          const b = curRGBA[idx4 + 2];

          fgSum +=
            Math.abs(r - bgRGB[idx3]) +
            Math.abs(g - bgRGB[idx3 + 1]) +
            Math.abs(b - bgRGB[idx3 + 2]);

          brSum += r + g + b - (bgRGB[idx3] + bgRGB[idx3 + 1] + bgRGB[idx3 + 2]);

          if (prevRGBA) {
            motSum +=
              Math.abs(r - prevRGBA[idx4]) +
              Math.abs(g - prevRGBA[idx4 + 1]) +
              Math.abs(b - prevRGBA[idx4 + 2]);
          }
        }
      }

      const cellIdx = gy * gw + gx;
      const avgFg = fgSum * 0.25;
      const avgMot = motSum * 0.25;
      motGrid[cellIdx] = avgMot / 255;
      brightGrid[cellIdx] = brSum * 0.25;

      if (avgFg >= 42 || avgMot >= 38) {
        fgMask[cellIdx] = 1;
      }
    }
  }

  // BFS Connected Components (8-connectivity)
  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);

  interface RawComp {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    area: number;
    sumX: number;
    sumY: number;
    sumMot: number;
    sumBright: number;
  }

  const rawComps: RawComp[] = [];

  for (let gy = 1; gy < gh - 1; gy++) {
    for (let gx = 1; gx < gw - 1; gx++) {
      const start = gy * gw + gx;
      if (!fgMask[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;

      let minX = gx;
      let maxX = gx;
      let minY = gy;
      let maxY = gy;
      let area = 0;
      let sumX = 0;
      let sumY = 0;
      let sumMot = 0;
      let sumBright = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cy = Math.floor(cur / gw);
        const cx = cur - cy * gw;

        area++;
        sumX += cx;
        sumY += cy;
        sumMot += motGrid[cur];
        sumBright += brightGrid[cur];

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let ny = cy - 1; ny <= cy + 1; ny++) {
          if (ny <= 0 || ny >= gh - 1) continue;
          for (let nx = cx - 1; nx <= cx + 1; nx++) {
            if (nx <= 0 || nx >= gw - 1) continue;
            const nIdx = ny * gw + nx;
            if (fgMask[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      rawComps.push({
        minX,
        maxX,
        minY,
        maxY,
        area,
        sumX,
        sumY,
        sumMot,
        sumBright
      });
    }
  }

  const balls: BallObs[] = [];
  const personFragments: Array<{
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    area: number;
  }> = [];

  for (const c of rawComps) {
    const cxNorm = (c.sumX / c.area + 0.5) / gw;
    const cyNorm = (c.sumY / c.area + 0.5) / gh;
    const wNorm = (c.maxX - c.minX + 1) / gw;
    const hNorm = (c.maxY - c.minY + 1) / gh;
    const avgMot = c.sumMot / c.area;
    const avgBright = c.sumBright / c.area;

    // Small, bright, fast-moving isolated spot -> Pickleball candidate!
    if (
      c.area >= 1 &&
      c.area <= 9 &&
      wNorm <= 0.035 &&
      hNorm <= 0.048 &&
      avgMot >= 0.14 &&
      avgBright >= 18
    ) {
      balls.push({ x: cxNorm, y: cyNorm, motion: avgMot });
      continue;
    }

    if (c.area >= 3) {
      personFragments.push({
        x0: c.minX / gw,
        x1: (c.maxX + 1) / gw,
        y0: c.minY / gh,
        y1: (c.maxY + 1) / gh,
        area: c.area
      });
    }
  }

  // Merge vertically aligned body fragments (e.g., shirt + legs when shorts match court color)
  personFragments.sort((a, b) => a.y0 - b.y0);
  const mergedBoxes: typeof personFragments = [];

  for (const frag of personFragments) {
    const fragCx = (frag.x0 + frag.x1) * 0.5;
    const courtAtY = getInnerCourtBoundsAtY(geo, frag.y1);
    const expW = courtAtY.width * 0.14;
    const expH = courtAtY.width * 0.25 * aspectRatio;

    let merged = false;
    for (const box of mergedBoxes) {
      const boxCx = (box.x0 + box.x1) * 0.5;
      const vertGap = Math.max(0, Math.max(frag.y0 - box.y1, box.y0 - frag.y1));
      const newH = Math.max(box.y1, frag.y1) - Math.min(box.y0, frag.y0);

      if (
        Math.abs(fragCx - boxCx) <= expW * 0.65 &&
        vertGap <= expH * 0.52 &&
        newH <= expH * 1.65
      ) {
        box.x0 = Math.min(box.x0, frag.x0);
        box.x1 = Math.max(box.x1, frag.x1);
        box.y0 = Math.min(box.y0, frag.y0);
        box.y1 = Math.max(box.y1, frag.y1);
        box.area += frag.area;
        merged = true;
        break;
      }
    }
    if (!merged) {
      mergedBoxes.push({ ...frag });
    }
  }

  const players: PlayerBlobObs[] = [];

  for (const box of mergedBoxes) {
    const footY = box.y1;
    const courtAtY = getInnerCourtBoundsAtY(geo, footY);
    const expW = Math.max(0.025, courtAtY.width * 0.135);
    const expH = Math.max(0.038, courtAtY.width * 0.24 * aspectRatio);

    const bw = box.x1 - box.x0;
    const bh = box.y1 - box.y0;

    // Filter out tiny noise specks or court-line glare strips
    if (bh < expH * 0.36 || box.area < Math.max(4, expW * gw * expH * gh * 0.16)) {
      continue;
    }

    // Split wide touching-teammate blobs (when P1 poaches right next to P2)
    const subBoxes =
      bw > expW * 1.85
        ? [
            { x0: box.x0, x1: (box.x0 + box.x1) * 0.5, y0: box.y0, y1: box.y1, area: box.area * 0.5 },
            { x0: (box.x0 + box.x1) * 0.5, x1: box.x1, y0: box.y0, y1: box.y1, area: box.area * 0.5 }
          ]
        : [box];

    for (const sb of subBoxes) {
      const cx = (sb.x0 + sb.x1) * 0.5;
      const topY = sb.y0;
      const bottomY = sb.y1;
      const sbW = Math.max(expW * 0.75, sb.x1 - sb.x0);
      const sbH = Math.max(expH * 0.75, bottomY - topY);

      // Measure motion in Left Wing, Right Wing, Upper Body, and Legs (tighter box to avoid teammate overlap)
      const wingTop = Math.max(0.02, topY - sbH * 0.14);
      const wingBot = Math.min(0.98, topY + sbH * 0.65);

      const leftWingMotion = sampleRegionMotion(
        motGrid,
        gw,
        gh,
        cx - sbW * 0.92,
        cx - sbW * 0.15,
        wingTop,
        wingBot
      );
      const rightWingMotion = sampleRegionMotion(
        motGrid,
        gw,
        gh,
        cx + sbW * 0.15,
        cx + sbW * 0.92,
        wingTop,
        wingBot
      );
      const upperMotion = sampleRegionMotion(
        motGrid,
        gw,
        gh,
        cx - sbW * 0.38,
        cx + sbW * 0.38,
        Math.max(0.02, topY - sbH * 0.18),
        topY + sbH * 0.45
      );
      const legMotion = sampleRegionMotion(
        motGrid,
        gw,
        gh,
        cx - sbW * 0.38,
        cx + sbW * 0.38,
        topY + sbH * 0.65,
        bottomY
      );

      const colorSig = sampleRGBSignature(
        curRGBA,
        w,
        h,
        cx,
        topY,
        bottomY,
        sbW
      );

      players.push({
        cx,
        topY,
        bottomY,
        width: sbW,
        height: sbH,
        leftWingMotion,
        rightWingMotion,
        upperMotion,
        legMotion,
        colorSig,
        areaScore: sb.area
      });
    }
  }

  return { players, balls };
}

interface TrackState {
  id: string;
  color: string;
  team: 'near' | 'far';
  cx: number;
  topY: number;
  footY: number;
  vx: number;
  vy: number;
  colorSig: number[];
  bestArea: number;
  avatarDataUrl?: string;
  frames: TrackedCourtPlayerFrame[];
}

function colorDist(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    s += Math.abs(a[i] - b[i]);
  }
  return s / Math.max(1, a.length);
}

function classifyCourtZoneFromGeo(
  footY: number,
  team: 'near' | 'far',
  geo: CourtGeometry
): CourtZone {
  if (team === 'near') {
    if (footY <= geo.nearKitchenY + 0.045) return 'Kitchen (NVZ)';
    if (footY <= geo.nearTransitionY) return 'Transition';
    return 'Baseline';
  }
  if (footY >= geo.farKitchenY - 0.03) return 'Kitchen (NVZ)';
  if (footY >= geo.farTransitionY) return 'Transition';
  return 'Baseline';
}

function cropPlayerAvatar(
  canvas: HTMLCanvasElement,
  obs: PlayerBlobObs
): string {
  const out = document.createElement('canvas');
  out.width = 64;
  out.height = 64;
  const ctx = out.getContext('2d');
  if (!ctx) return '';

  const sw = canvas.width;
  const sh = canvas.height;
  const boxPx = Math.max(22, obs.height * sh * 0.95);
  const cxPx = obs.cx * sw;
  const cyPx = (obs.topY + obs.height * 0.38) * sh;
  const sx = Math.max(0, Math.min(sw - boxPx, cxPx - boxPx * 0.5));
  const sy = Math.max(0, Math.min(sh - boxPx, cyPx - boxPx * 0.5));

  ctx.drawImage(canvas, sx, sy, boxPx, boxPx, 0, 0, 64, 64);
  return out.toDataURL('image/jpeg', 0.74);
}

function initTeamSeeds(
  team: 'near' | 'far',
  count: 1 | 2,
  allFramesObs: PlayerBlobObs[][],
  geo: CourtGeometry,
  startIdx: number
): TrackState[] {
  let seeds: PlayerBlobObs[] = [];

  for (let f = 0; f < Math.min(40, allFramesObs.length); f++) {
    if (allFramesObs[f].length >= count) {
      const sorted = [...allFramesObs[f]].sort((a, b) => b.areaScore - a.areaScore);
      if (count === 1) {
        seeds = [sorted[0]];
        break;
      }
      // Pick 2 well-separated blobs
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          if (Math.abs(sorted[i].cx - sorted[j].cx) >= 0.045) {
            seeds = [sorted[i], sorted[j]];
            break;
          }
        }
        if (seeds.length === 2) break;
      }
      if (seeds.length === 2) break;
    }
  }

  if (seeds.length < count) {
    const flat = allFramesObs.flat().sort((a, b) => a.cx - b.cx);
    if (flat.length >= 2 && count === 2) {
      seeds = [
        flat[Math.floor(flat.length * 0.25)],
        flat[Math.floor(flat.length * 0.75)]
      ];
    } else if (flat.length >= 1) {
      seeds = [flat[Math.floor(flat.length * 0.5)]];
    }
  }

  const defaultFootY =
    team === 'near'
      ? (geo.nearKitchenY + geo.nearBaseY) * 0.5
      : (geo.farKitchenY + geo.farBaseY) * 0.5;
  const bounds = getInnerCourtBoundsAtY(geo, defaultFootY);

  while (seeds.length < count) {
    const frac = count === 1 ? 0.5 : seeds.length === 0 ? 0.28 : 0.72;
    const fx = bounds.leftX + bounds.width * frac;
    const fh = team === 'near' ? 0.14 : 0.075;
    seeds.push({
      cx: fx,
      topY: defaultFootY - fh,
      bottomY: defaultFootY,
      width: fh * 0.5,
      height: fh,
      leftWingMotion: 0,
      rightWingMotion: 0,
      upperMotion: 0,
      legMotion: 0,
      colorSig: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
      areaScore: 0
    });
  }

  seeds.sort((a, b) => a.cx - b.cx);

  return seeds.map((s, idx) => {
    const gIdx = startIdx + idx;
    return {
      id: `P${gIdx + 1}`,
      color: PLAYER_COLORS[gIdx % PLAYER_COLORS.length],
      team,
      cx: s.cx,
      topY: s.topY,
      footY: s.bottomY,
      vx: 0,
      vy: 0,
      colorSig: [...s.colorSig],
      bestArea: 0,
      frames: []
    };
  });
}

function blobMatchCost(tr: TrackState, d: PlayerBlobObs, dt: number): number {
  const predX = tr.cx + tr.vx * dt;
  const predFootY = tr.footY + tr.vy * dt;
  const posDist = Math.hypot(d.cx - predX, (d.bottomY - predFootY) * 1.15);
  const cDist = colorDist(tr.colorSig, d.colorSig);
  return posDist + 0.25 * cDist;
}

function stepTrack(
  tr: TrackState,
  det: PlayerBlobObs | null,
  time: number,
  dt: number,
  geo: CourtGeometry
) {
  if (det) {
    const prevTopY = tr.topY;
    const rawVx = dt > 0.01 ? (det.cx - tr.cx) / dt : 0;
    const rawVy = dt > 0.01 ? (det.bottomY - tr.footY) / dt : 0;

    tr.vx = 0.45 * tr.vx + 0.55 * Math.max(-1.6, Math.min(1.6, rawVx));
    tr.vy = 0.45 * tr.vy + 0.55 * Math.max(-1.2, Math.min(1.2, rawVy));

    tr.cx = 0.3 * tr.cx + 0.7 * det.cx;
    tr.topY = 0.32 * tr.topY + 0.68 * det.topY;
    tr.footY = 0.32 * tr.footY + 0.68 * det.bottomY;

    for (let c = 0; c < tr.colorSig.length; c++) {
      tr.colorSig[c] = 0.86 * tr.colorSig[c] + 0.14 * det.colorSig[c];
    }

    // Arm/paddle wing impulse minus walking leg motion and whole-body running translation
    const maxWing = Math.max(det.leftWingMotion, det.rightWingMotion);
    const bodySpeed = Math.hypot(tr.vx, tr.vy);
    const swingImpulse = Math.max(
      0,
      maxWing * 1.45 + det.upperMotion * 0.55 - det.legMotion * 0.55 - bodySpeed * 0.08
    );

    // Near Team faces net (away from camera): rightWing (+x) is Forehand (Thuận tay), leftWing (-x) is Backhand (Trái tay)
    // Far Team faces camera: leftWing (-x) is Forehand (Thuận tay), rightWing (+x) is Backhand (Trái tay)
    let hand: ShotHand = 'Thuận tay';
    if (tr.team === 'near') {
      hand = det.rightWingMotion >= det.leftWingMotion * 0.9 ? 'Thuận tay' : 'Trái tay';
    } else {
      hand = det.leftWingMotion >= det.rightWingMotion * 0.9 ? 'Thuận tay' : 'Trái tay';
    }

    const verticalLift = prevTopY - det.topY; // >0 when reaching upward (Lob/Overhead)

    tr.frames.push({
      time,
      headX: tr.cx,
      headY: Math.max(0.04, tr.topY - Math.max(0.014, det.height * 0.14)),
      cx: tr.cx,
      footY: tr.footY,
      matched: true,
      swingImpulse,
      hand,
      zone: classifyCourtZoneFromGeo(tr.footY, tr.team, geo),
      verticalLift
    });
  } else {
    tr.vx *= 0.55;
    tr.vy *= 0.55;
    tr.cx = Math.min(0.92, Math.max(0.08, tr.cx + tr.vx * dt));
    tr.footY = Math.min(0.95, Math.max(0.14, tr.footY + tr.vy * dt));
    tr.topY = Math.min(0.88, Math.max(0.06, tr.topY + tr.vy * dt));

    const lastZone =
      tr.frames.length > 0
        ? tr.frames[tr.frames.length - 1].zone
        : classifyCourtZoneFromGeo(tr.footY, tr.team, geo);

    tr.frames.push({
      time,
      headX: tr.cx,
      headY: Math.max(0.04, tr.topY - 0.016),
      cx: tr.cx,
      footY: tr.footY,
      matched: false,
      swingImpulse: 0,
      hand: 'Thuận tay',
      zone: lastZone,
      verticalLift: 0
    });
  }
}

function associateTeamBlobs(
  tracks: TrackState[],
  dets: PlayerBlobObs[],
  time: number,
  dt: number,
  geo: CourtGeometry
) {
  const MAX_DIST_GATE = 0.24;

  if (tracks.length === 1) {
    let best: PlayerBlobObs | null = null;
    let bestC = MAX_DIST_GATE;
    for (const d of dets) {
      const c = blobMatchCost(tracks[0], d, dt);
      if (c < bestC) {
        bestC = c;
        best = d;
      }
    }
    stepTrack(tracks[0], best, time, dt, geo);
    return;
  }

  const [t0, t1] = tracks;
  if (dets.length === 0) {
    stepTrack(t0, null, time, dt, geo);
    stepTrack(t1, null, time, dt, geo);
    return;
  }

  if (dets.length === 1) {
    const d = dets[0];
    const c0 = blobMatchCost(t0, d, dt);
    const c1 = blobMatchCost(t1, d, dt);
    if (c0 <= c1 && c0 < MAX_DIST_GATE) {
      stepTrack(t0, d, time, dt, geo);
      stepTrack(t1, null, time, dt, geo);
    } else if (c1 < c0 && c1 < MAX_DIST_GATE) {
      stepTrack(t0, null, time, dt, geo);
      stepTrack(t1, d, time, dt, geo);
    } else {
      stepTrack(t0, null, time, dt, geo);
      stepTrack(t1, null, time, dt, geo);
    }
    return;
  }

  // Optimal 2x2 assignment across top 4 largest blobs on that side of net (poach-safe!)
  const cands = [...dets].sort((a, b) => b.areaScore - a.areaScore).slice(0, 4);
  let best0: PlayerBlobObs | null = null;
  let best1: PlayerBlobObs | null = null;
  let bestSum = Infinity;

  for (let i = 0; i < cands.length; i++) {
    for (let j = 0; j < cands.length; j++) {
      if (i === j) continue;
      const c0 = blobMatchCost(t0, cands[i], dt);
      const c1 = blobMatchCost(t1, cands[j], dt);
      const ok0 = c0 < MAX_DIST_GATE;
      const ok1 = c1 < MAX_DIST_GATE;
      const sum = (ok0 ? c0 : MAX_DIST_GATE) + (ok1 ? c1 : MAX_DIST_GATE);
      if (sum < bestSum) {
        bestSum = sum;
        best0 = ok0 ? cands[i] : null;
        best1 = ok1 ? cands[j] : null;
      }
    }
  }

  stepTrack(t0, best0, time, dt, geo);
  stepTrack(t1, best1, time, dt, geo);
}

async function seekVideoCleanly(video: HTMLVideoElement, t: number): Promise<void> {
  if (Math.abs(video.currentTime - t) < 0.012 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 900);
    video.addEventListener('seeked', finish, { once: true });
    video.currentTime = t;
  });
}

export async function trackCourtPlayersAndBall(
  file: File,
  matchType: MatchFormat,
  onProgress?: (pct: number, stage: string) => void
): Promise<CourtTrackingOutput> {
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

    const durationSec = Math.max(1.5, video.duration || 10);
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const aspectRatio = vw / Math.max(1, vh);

    const w = 384;
    const h = Math.max(216, Math.round((384 * vh) / vw) & ~1);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');

    // Pass 1: Sample 21 keyframes to build exact Temporal Median Background of the empty court
    onProgress?.(8, 'Đang nhận diện mặt sân chính giữa & vạch lưới...');
    const bgSamplesCount = 21;
    const bgFrames: Uint8Array[] = [];
    for (let s = 0; s < bgSamplesCount; s++) {
      const t = Math.min(
        durationSec - 0.05,
        ((s + 0.5) / bgSamplesCount) * durationSec
      );
      await seekVideoCleanly(video, t);
      ctx.drawImage(video, 0, 0, w, h);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const rgb = new Uint8Array(w * h * 3);
      for (let p = 0, j = 0; p < rgba.length; p += 4, j += 3) {
        rgb[j] = rgba[p];
        rgb[j + 1] = rgba[p + 1];
        rgb[j + 2] = rgba[p + 2];
      }
      bgFrames.push(rgb);
    }

    const bgRGB = new Uint8Array(w * h * 3);
    const colBuf = new Uint8Array(bgSamplesCount);
    const midIdx = bgSamplesCount >> 1;
    for (let j = 0; j < bgRGB.length; j++) {
      for (let s = 0; s < bgSamplesCount; s++) {
        colBuf[s] = bgFrames[s][j];
      }
      colBuf.sort();
      bgRGB[j] = colBuf[midIdx];
    }

    const geometry = calibrateCenterCourtFromBackground(bgRGB, w, h);

    // Pass 2: High-rate 10 FPS sequential scan for player silhouettes, paddle swings, and flying ball
    const targetFps = durationSec <= 38 ? 10 : Math.max(6, 360 / durationSec);
    const numFrames = Math.min(380, Math.max(15, Math.round(durationSec * targetFps)));
    const step = durationSec / numFrames;

    const sampleTimes: number[] = [];
    const nearObsPerFrame: PlayerBlobObs[][] = [];
    const farObsPerFrame: PlayerBlobObs[][] = [];
    const ballFrames: Array<BallObs[]> = [];
    const thumbnailsByFrame = new Map<number, string>();
    const avatarSnaps = new Map<number, HTMLCanvasElement>();

    let prevRGBA: Uint8ClampedArray | null = null;

    for (let i = 0; i < numFrames; i++) {
      const t = Math.min(durationSec - 0.03, i * step);
      await seekVideoCleanly(video, t);
      ctx.drawImage(video, 0, 0, w, h);
      const curRGBA = ctx.getImageData(0, 0, w, h).data;

      const { players: frameBlobs, balls } = extractFrameBlobsAndBall(
        curRGBA,
        prevRGBA,
        bgRGB,
        w,
        h,
        geometry,
        aspectRatio
      );

      // Separate Near Team vs Far Team strictly by feet (bottomY) relative to netY
      const netFootSplit = geometry.netY + 0.015;
      if (matchType === 'drills') {
        nearObsPerFrame.push(frameBlobs);
        farObsPerFrame.push([]);
      } else {
        nearObsPerFrame.push(frameBlobs.filter((b) => b.bottomY > netFootSplit));
        farObsPerFrame.push(frameBlobs.filter((b) => b.bottomY <= netFootSplit));
      }

      ballFrames.push(balls);
      sampleTimes.push(Number(t.toFixed(2)));
      prevRGBA = new Uint8ClampedArray(curRGBA);

      if (i % 3 === 0) {
        thumbnailsByFrame.set(i, canvas.toDataURL('image/jpeg', 0.62));
      }
      if (i < 36 && i % 4 === 0) {
        const snap = document.createElement('canvas');
        snap.width = w;
        snap.height = h;
        snap.getContext('2d')?.drawImage(canvas, 0, 0);
        avatarSnaps.set(i, snap);
      }

      if (i % 8 === 0 || i === numFrames - 1) {
        onProgress?.(
          Math.round(16 + ((i + 1) / numFrames) * 68),
          `Đang theo dõi bóng & người chơi sân giữa (${i + 1}/${numFrames})...`
        );
      }
    }

    const nearCount: 1 | 2 = matchType === 'doubles' ? 2 : 1;
    const farCount: 1 | 2 = matchType === 'doubles' ? 2 : 1;

    const nearTracks = initTeamSeeds(
      'near',
      nearCount,
      nearObsPerFrame,
      geometry,
      0
    );
    const farTracks =
      matchType === 'drills'
        ? []
        : initTeamSeeds(
            'far',
            farCount,
            farObsPerFrame,
            geometry,
            nearTracks.length
          );

    for (let i = 0; i < numFrames; i++) {
      const t = sampleTimes[i];
      const dt = i > 0 ? Math.max(0.03, t - sampleTimes[i - 1]) : step;
      associateTeamBlobs(nearTracks, nearObsPerFrame[i], t, dt, geometry);
      if (farTracks.length > 0) {
        associateTeamBlobs(farTracks, farObsPerFrame[i], t, dt, geometry);
      }

      const snap = avatarSnaps.get(i);
      if (snap) {
        for (const tr of [...nearTracks, ...farTracks]) {
          const obsList =
            tr.team === 'near' ? nearObsPerFrame[i] : farObsPerFrame[i];
          const fr = tr.frames[i];
          if (fr.matched) {
            const matchedObs = obsList.reduce<PlayerBlobObs | null>(
              (best, cur) =>
                !best || Math.abs(cur.cx - fr.cx) < Math.abs(best.cx - fr.cx)
                  ? cur
                  : best,
              null
            );
            if (matchedObs && matchedObs.areaScore > tr.bestArea) {
              tr.bestArea = matchedObs.areaScore;
              tr.avatarDataUrl = cropPlayerAvatar(snap, matchedObs);
            }
          }
        }
      }
    }

    const allTracks = [...nearTracks, ...farTracks];
    const players: TrackedCourtPlayer[] = allTracks.map((tr) => {
      const xs = tr.frames.map((f) => f.headX).sort((a, b) => a - b);
      const ys = tr.frames.map((f) => f.headY).sort((a, b) => a - b);
      const mid = xs.length >> 1;

      return {
        profile: {
          id: tr.id,
          color: tr.color,
          team: tr.team,
          avatarDataUrl: tr.avatarDataUrl,
          anchorX: xs[mid] ?? tr.cx,
          anchorY: ys[mid] ?? tr.topY
        },
        frames: tr.frames
      };
    });

    return {
      durationSec: Number(durationSec.toFixed(1)),
      sampleTimes,
      geometry,
      players,
      ballFrames,
      thumbnailsByFrame
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function interpolateHeadPosition(
  points: PlayerTrackPoint[],
  fallbackX: number,
  fallbackY: number,
  t: number
): { x: number; y: number } {
  if (!points || points.length === 0) {
    return { x: fallbackX, y: fallbackY };
  }
  if (t <= points[0].t) {
    return { x: points[0].x, y: points[0].y };
  }
  const last = points[points.length - 1];
  if (t >= last.t) {
    return { x: last.x, y: last.y };
  }

  let lo = 0;
  let hi = points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid;
  }

  const p0 = points[lo];
  const p1 = points[hi];
  const alpha = (t - p0.t) / Math.max(0.001, p1.t - p0.t);
  return {
    x: p0.x + (p1.x - p0.x) * alpha,
    y: p0.y + (p1.y - p0.y) * alpha
  };
}

import type {
  BuildingBlock,
  CheckpointGate,
  CircuitSpec,
  IntersectionState,
  TrackSample,
  Vec2,
} from '../types.ts';

function normalizeAngle(a: number): number {
  let res = a;
  while (res > Math.PI) res -= Math.PI * 2;
  while (res < -Math.PI) res += Math.PI * 2;
  return res;
}

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

export class BuiltTrack {
  readonly spec: CircuitSpec;
  readonly samples: TrackSample[];
  readonly totalLength: number;
  readonly sampleStep: number;
  readonly checkpoints: CheckpointGate[];
  readonly intersections: IntersectionState[];
  readonly buildings: BuildingBlock[];
  readonly bounds: { minX: number; minY: number; maxX: number; maxY: number };

  constructor(spec: CircuitSpec) {
    this.spec = spec;
    this.sampleStep = 16;

    const densePoints = this.buildFilletedLoop(spec.waypoints, spec.cornerRadius);
    const { samples, totalLength } = this.resampleUniform(densePoints, this.sampleStep);
    this.samples = samples;
    this.totalLength = totalLength;

    this.checkpoints = this.buildCheckpoints(spec.checkpointCount);
    this.intersections = spec.crossStreets.map((cs) => {
      const sp = this.sampleAt(cs.trackS);
      return {
        id: cs.id,
        trackS: cs.trackS,
        center: { x: sp.x, y: sp.y },
        tangent: { x: sp.tx, y: sp.ty },
        normal: { x: sp.nx, y: sp.ny },
        halfWidth: cs.halfWidth,
        extent: cs.extent,
        phaseOffset: cs.phaseOffset,
        signalState: 'main_green',
      };
    });

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const s of this.samples) {
      if (s.x < minX) minX = s.x;
      if (s.y < minY) minY = s.y;
      if (s.x > maxX) maxX = s.x;
      if (s.y > maxY) maxY = s.y;
    }
    this.bounds = {
      minX: minX - 700,
      minY: minY - 700,
      maxX: maxX + 700,
      maxY: maxY + 700,
    };

    this.buildings = this.generateBuildings();
  }

  private buildFilletedLoop(waypoints: Vec2[], radius: number): Vec2[] {
    const n = waypoints.length;
    const pts: Vec2[] = [];

    for (let i = 0; i < n; i++) {
      const prev = waypoints[(i - 1 + n) % n];
      const curr = waypoints[i];
      const next = waypoints[(i + 1) % n];

      const inDx = curr.x - prev.x;
      const inDy = curr.y - prev.y;
      const outDx = next.x - curr.x;
      const outDy = next.y - curr.y;

      const inLen = Math.hypot(inDx, inDy);
      const outLen = Math.hypot(outDx, outDy);

      const ux = inDx / inLen;
      const uy = inDy / inLen;
      const vx = outDx / outLen;
      const vy = outDy / outLen;

      const dot = Math.max(-0.999, Math.min(0.999, -ux * vx - uy * vy));
      const interiorAngle = Math.acos(dot);
      const halfAngle = interiorAngle * 0.5;
      const tanHalf = Math.tan(halfAngle);

      if (Math.abs(ux * vy - uy * vx) < 0.02 || tanHalf < 0.01) {
        pts.push({ x: curr.x, y: curr.y });
        continue;
      }

      const maxTrim = Math.min(inLen * 0.42, outLen * 0.42);
      const trim = Math.min(radius / tanHalf, maxTrim);
      const actualRadius = trim * tanHalf;

      const t1x = curr.x - ux * trim;
      const t1y = curr.y - uy * trim;
      const t2x = curr.x + vx * trim;
      const t2y = curr.y + vy * trim;

      const cross = ux * vy - uy * vx; // > 0 means right-hand turn in screen coords (y down)
      const sign = cross > 0 ? 1 : -1;

      // Center of fillet circle sits perpendicular to incoming tangent at T1
      const perpX = -uy * sign;
      const perpY = ux * sign;
      const cx = t1x + perpX * actualRadius;
      const cy = t1y + perpY * actualRadius;

      const startAngle = Math.atan2(t1y - cy, t1x - cx);
      const endAngle = Math.atan2(t2y - cy, t2x - cx);
      let sweep = normalizeAngle(endAngle - startAngle);
      if (sign > 0 && sweep < 0) sweep += Math.PI * 2;
      if (sign < 0 && sweep > 0) sweep -= Math.PI * 2;

      const arcSteps = Math.max(8, Math.ceil((Math.abs(sweep) * actualRadius) / 14));
      for (let step = 0; step <= arcSteps; step++) {
        const a = startAngle + (sweep * step) / arcSteps;
        pts.push({
          x: cx + Math.cos(a) * actualRadius,
          y: cy + Math.sin(a) * actualRadius,
        });
      }
    }

    return pts;
  }

  private resampleUniform(
    poly: Vec2[],
    step: number
  ): { samples: TrackSample[]; totalLength: number } {
    const cumLen: number[] = [0];
    const m = poly.length;
    for (let i = 0; i < m; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % m];
      cumLen.push(cumLen[i] + Math.hypot(b.x - a.x, b.y - a.y));
    }
    const totalLength = cumLen[m];
    const count = Math.max(40, Math.round(totalLength / step));
    const actualStep = totalLength / count;

    const rawPts: Vec2[] = [];
    let segIdx = 0;
    for (let i = 0; i < count; i++) {
      const targetS = i * actualStep;
      while (segIdx < m - 1 && cumLen[segIdx + 1] < targetS) {
        segIdx++;
      }
      const segStart = cumLen[segIdx];
      const segEnd = cumLen[segIdx + 1];
      const segLen = Math.max(1e-5, segEnd - segStart);
      const t = (targetS - segStart) / segLen;
      const a = poly[segIdx];
      const b = poly[(segIdx + 1) % m];
      rawPts.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      });
    }

    const samples: TrackSample[] = [];
    for (let i = 0; i < count; i++) {
      const prev = rawPts[(i - 1 + count) % count];
      const curr = rawPts[i];
      const next = rawPts[(i + 1) % count];

      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.max(1e-5, Math.hypot(dx, dy));
      const tx = dx / len;
      const ty = dy / len;
      const nx = -ty;
      const ny = tx;
      const angle = Math.atan2(ty, tx);

      const a1 = Math.atan2(curr.y - prev.y, curr.x - prev.x);
      const a2 = Math.atan2(next.y - curr.y, next.x - curr.x);
      const curvature = normalizeAngle(a2 - a1) / actualStep;

      samples.push({
        s: i * actualStep,
        x: curr.x,
        y: curr.y,
        tx,
        ty,
        nx,
        ny,
        angle,
        curvature,
      });
    }

    return { samples, totalLength };
  }

  private buildCheckpoints(count: number): CheckpointGate[] {
    const gates: CheckpointGate[] = [];
    // Checkpoint 0..count-2 are around the loop; final checkpoint of each lap is the Start/Finish gate at s = 0
    for (let i = 1; i <= count; i++) {
      const isFinishLine = i === count;
      const s = isFinishLine ? 0 : (this.totalLength * i) / count;
      const sp = this.sampleAt(s);
      gates.push({
        index: i - 1,
        s,
        center: { x: sp.x, y: sp.y },
        tangent: { x: sp.tx, y: sp.ty },
        normal: { x: sp.nx, y: sp.ny },
        halfWidth: this.spec.roadHalfWidth + 6,
        isFinishLine,
      });
    }
    return gates;
  }

  wrapS(s: number): number {
    const len = this.totalLength;
    let r = s % len;
    if (r < 0) r += len;
    return r;
  }

  sampleAt(s: number): TrackSample {
    const ws = this.wrapS(s);
    const n = this.samples.length;
    const exactIdx = (ws / this.totalLength) * n;
    const i0 = Math.floor(exactIdx) % n;
    const i1 = (i0 + 1) % n;
    const t = exactIdx - Math.floor(exactIdx);
    const a = this.samples[i0];
    const b = this.samples[i1];

    const tx = a.tx + (b.tx - a.tx) * t;
    const ty = a.ty + (b.ty - a.ty) * t;
    const tLen = Math.max(1e-5, Math.hypot(tx, ty));
    const utx = tx / tLen;
    const uty = ty / tLen;

    return {
      s: ws,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      tx: utx,
      ty: uty,
      nx: -uty,
      ny: utx,
      angle: Math.atan2(uty, utx),
      curvature: a.curvature + (b.curvature - a.curvature) * t,
    };
  }

  findClosest(
    x: number,
    y: number,
    hintS?: number
  ): {
    s: number;
    lateralOffset: number;
    dist: number;
    sample: TrackSample;
  } {
    const n = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintS !== undefined) {
      const centerIdx = Math.floor((this.wrapS(hintS) / this.totalLength) * n) % n;
      const window = 26;
      for (let offset = -window; offset <= window; offset++) {
        const idx = (centerIdx + offset + n) % n;
        const sp = this.samples[idx];
        const dSq = (x - sp.x) ** 2 + (y - sp.y) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }

    if (bestDistSq > (this.spec.roadHalfWidth * 2.5) ** 2) {
      bestDistSq = Infinity;
      for (let i = 0; i < n; i++) {
        const sp = this.samples[i];
        const dSq = (x - sp.x) ** 2 + (y - sp.y) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }

    // Sub-sample projection refinement using bestIdx and neighbors
    const prevIdx = (bestIdx - 1 + n) % n;
    const nextIdx = (bestIdx + 1) % n;
    const spCurr = this.samples[bestIdx];
    const spNext = this.samples[nextIdx];
    const spPrev = this.samples[prevIdx];

    const segStep = this.totalLength / n;
    const dNext = distToSegmentSq(x, y, spCurr.x, spCurr.y, spNext.x, spNext.y);
    const dPrev = distToSegmentSq(x, y, spPrev.x, spPrev.y, spCurr.x, spCurr.y);

    let refinedS = spCurr.s;
    if (dNext <= dPrev) {
      const dx = spNext.x - spCurr.x;
      const dy = spNext.y - spCurr.y;
      const lenSq = Math.max(1e-5, dx * dx + dy * dy);
      const t = Math.max(0, Math.min(1, ((x - spCurr.x) * dx + (y - spCurr.y) * dy) / lenSq));
      refinedS = this.wrapS(spCurr.s + t * segStep);
    } else {
      const dx = spCurr.x - spPrev.x;
      const dy = spCurr.y - spPrev.y;
      const lenSq = Math.max(1e-5, dx * dx + dy * dy);
      const t = Math.max(0, Math.min(1, ((x - spPrev.x) * dx + (y - spPrev.y) * dy) / lenSq));
      refinedS = this.wrapS(spPrev.s + t * segStep);
    }

    const sample = this.sampleAt(refinedS);
    const rx = x - sample.x;
    const ry = y - sample.y;
    const lateralOffset = rx * sample.nx + ry * sample.ny;
    return {
      s: refinedS,
      lateralOffset,
      dist: Math.hypot(rx, ry),
      sample,
    };
  }

  isInsideCrossStreet(x: number, y: number): boolean {
    for (const inter of this.intersections) {
      const rx = x - inter.center.x;
      const ry = y - inter.center.y;
      // Perpendicular axis is inter.normal, along-street width is inter.tangent
      const alongCross = rx * inter.normal.x + ry * inter.normal.y;
      const acrossCross = rx * inter.tangent.x + ry * inter.tangent.y;
      if (Math.abs(alongCross) <= inter.extent && Math.abs(acrossCross) <= inter.halfWidth) {
        return true;
      }
    }
    return false;
  }

  updateIntersections(raceTime: number): void {
    // 11s traffic light cycle: 5.0s main green, 1.2s main yellow, 3.8s cross green, 1.0s cross yellow
    const cycle = 11.0;
    for (const inter of this.intersections) {
      const t = (raceTime + inter.phaseOffset) % cycle;
      if (t < 5.0) {
        inter.signalState = 'main_green';
      } else if (t < 6.2) {
        inter.signalState = 'main_yellow';
      } else if (t < 10.0) {
        inter.signalState = 'cross_green';
      } else {
        inter.signalState = 'cross_yellow';
      }
    }
  }

  private minDistanceToRoads(px: number, py: number): number {
    let minD = Infinity;
    for (let i = 0; i < this.samples.length; i += 2) {
      const sp = this.samples[i];
      const d = Math.hypot(px - sp.x, py - sp.y) - this.spec.roadHalfWidth;
      if (d < minD) minD = d;
    }
    for (const inter of this.intersections) {
      const rx = px - inter.center.x;
      const ry = py - inter.center.y;
      const alongCross = Math.abs(rx * inter.normal.x + ry * inter.normal.y);
      const acrossCross = Math.abs(rx * inter.tangent.x + ry * inter.tangent.y);
      if (alongCross <= inter.extent + 40) {
        const d = acrossCross - inter.halfWidth;
        if (d < minD) minD = d;
      }
    }
    return minD;
  }

  private isRectClearOfRoads(x: number, y: number, w: number, h: number, clearance: number): boolean {
    const checkPts: Vec2[] = [
      { x, y },
      { x: x + w, y },
      { x, y: y + h },
      { x: x + w, y: y + h },
      { x: x + w * 0.5, y: y + h * 0.5 },
      { x: x + w * 0.5, y },
      { x: x + w * 0.5, y: y + h },
      { x, y: y + h * 0.5 },
      { x: x + w, y: y + h * 0.5 },
    ];
    for (const pt of checkPts) {
      if (this.minDistanceToRoads(pt.x, pt.y) < clearance) {
        return false;
      }
    }
    return true;
  }

  private generateBuildings(): BuildingBlock[] {
    const rand = seededRand(
      this.spec.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
    );
    const blocks: BuildingBlock[] = [];
    const cellSize = 230;
    const clearance = 38; // sidewalk width + curb buffer

    for (let gx = this.bounds.minX; gx < this.bounds.maxX; gx += cellSize) {
      for (let gy = this.bounds.minY; gy < this.bounds.maxY; gy += cellSize) {
        if (rand() < 0.14) continue; // occasional open plaza

        const padX = 16 + rand() * 18;
        const padY = 16 + rand() * 18;
        const bw = cellSize - padX * 2 - rand() * 24;
        const bh = cellSize - padY * 2 - rand() * 24;
        const bx = gx + padX;
        const by = gy + padY;

        if (!this.isRectClearOfRoads(bx, by, bw, bh, clearance)) {
          // Try smaller corner infill building
          const sw = 105;
          const sh = 105;
          const sx = gx + (cellSize - sw) * 0.5;
          const sy = gy + (cellSize - sh) * 0.5;
          if (!this.isRectClearOfRoads(sx, sy, sw, sh, clearance)) {
            continue;
          }
          blocks.push(this.makeBuilding(sx, sy, sw, sh, rand));
          continue;
        }

        blocks.push(this.makeBuilding(bx, by, bw, bh, rand));
      }
    }

    return blocks;
  }

  private makeBuilding(
    x: number,
    y: number,
    w: number,
    h: number,
    rand: () => number
  ): BuildingBlock {
    const pal = this.spec.palette;
    const roll = rand();
    let style: BuildingBlock['style'] = 'block';
    let height = 75 + rand() * 95;

    if (this.spec.theme === 'harbor' && roll < 0.45) {
      style = 'warehouse';
      height = 52 + rand() * 44;
    } else if (roll > 0.72) {
      style = 'tower';
      height = 145 + rand() * 135;
    } else if (roll > 0.52) {
      style = 'neonHub';
      height = 95 + rand() * 90;
    }

    const hasNeon = style === 'neonHub' || (style === 'tower' && rand() < 0.5);

    return {
      x,
      y,
      w,
      h,
      height,
      style,
      roofColor: pal.buildingRoof,
      wallColor: rand() < 0.5 ? pal.buildingDark : pal.buildingMid,
      windowColor: pal.windowLit,
      neonColor: hasNeon
        ? rand() < 0.5
          ? pal.neonPrimary
          : pal.neonSecondary
        : undefined,
      hasHelipad: style === 'tower' && w > 125 && h > 125 && rand() < 0.45,
      seed: Math.floor(rand() * 10000),
    };
  }
}

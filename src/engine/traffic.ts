import type { TrafficCar, TrafficKind } from '../types.ts';
import { BuiltTrack } from './track.ts';

const LANE_OFFSETS_FWD = [30, 78];
const LANE_OFFSETS_REV = [-30, -78];

const SEDAN_COLORS = ['#94a3b8', '#475569', '#64748b', '#7f1d1d', '#1e3a5f', '#365314', '#cbd5e1'];
const VAN_COLORS = ['#e2e8f0', '#0f766e', '#d97706', '#334155'];
const SPORTS_COLORS = ['#f97316', '#10b981', '#ec4899', '#38bdf8', '#f8fafc'];
const TRUCK_COLORS = ['#b91c1c', '#1d4ed8', '#3f3f46', '#0f766e', '#ca8a04'];

function normalizeAngle(a: number): number {
  let res = a;
  while (res > Math.PI) res -= Math.PI * 2;
  while (res < -Math.PI) res += Math.PI * 2;
  return res;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export class TrafficManager {
  cars: TrafficCar[] = [];
  private nextId = 1;
  private track: BuiltTrack;

  constructor(track: BuiltTrack) {
    this.track = track;
    this.spawnInitialTraffic();
  }

  private createSpecForKind(kind: TrafficKind): {
    length: number;
    width: number;
    height: number;
    baseSpeed: number;
    bodyColor: string;
    accentColor: string;
  } {
    switch (kind) {
      case 'taxi':
        return {
          length: 44,
          width: 21,
          height: 15,
          baseSpeed: 225 + Math.random() * 45,
          bodyColor: '#facc15',
          accentColor: '#111827',
        };
      case 'van':
        return {
          length: 52,
          width: 23,
          height: 21,
          baseSpeed: 165 + Math.random() * 40,
          bodyColor: pick(VAN_COLORS),
          accentColor: '#1e293b',
        };
      case 'sports':
        return {
          length: 45,
          width: 22,
          height: 13,
          baseSpeed: 260 + Math.random() * 50,
          bodyColor: pick(SPORTS_COLORS),
          accentColor: '#0f172a',
        };
      case 'truck':
        return {
          length: 76,
          width: 26,
          height: 26,
          baseSpeed: 135 + Math.random() * 32,
          bodyColor: pick(TRUCK_COLORS),
          accentColor: '#cbd5e1',
        };
      case 'sedan':
      default:
        return {
          length: 43,
          width: 21,
          height: 15,
          baseSpeed: 190 + Math.random() * 45,
          bodyColor: pick(SEDAN_COLORS),
          accentColor: '#1e293b',
        };
    }
  }

  private pickKind(isHarbor: boolean): TrafficKind {
    const r = Math.random();
    if (isHarbor) {
      if (r < 0.28) return 'truck';
      if (r < 0.48) return 'van';
      if (r < 0.63) return 'taxi';
      if (r < 0.78) return 'sports';
      return 'sedan';
    }
    if (r < 0.14) return 'truck';
    if (r < 0.30) return 'van';
    if (r < 0.50) return 'taxi';
    if (r < 0.66) return 'sports';
    return 'sedan';
  }

  private spawnInitialTraffic(): void {
    const isHarbor = this.track.spec.theme === 'harbor';
    const count = this.track.spec.trafficCount;
    const len = this.track.totalLength;

    for (let i = 0; i < count; i++) {
      // Keep starting grid zone (s in [len - 180, 320]) clear of forward cars right behind/in front of player bumper
      let s = ((i + 0.5) / count) * len + (Math.random() - 0.5) * 90;
      s = this.track.wrapS(s);
      const direction: 1 | -1 = i % 2 === 0 ? 1 : -1;

      if (direction === 1 && (s < 340 || s > len - 180)) {
        s = this.track.wrapS(s + 420);
      }

      const lanes = direction === 1 ? LANE_OFFSETS_FWD : LANE_OFFSETS_REV;
      const lane = lanes[i % lanes.length];
      const kind = this.pickKind(isHarbor);
      const spec = this.createSpecForKind(kind);
      const sample = this.track.sampleAt(s);

      const x = sample.x + sample.nx * lane;
      const y = sample.y + sample.ny * lane;
      const angle = direction === 1 ? sample.angle : normalizeAngle(sample.angle + Math.PI);

      this.cars.push({
        id: this.nextId++,
        kind,
        mode: 'loop',
        s,
        lateral: lane,
        targetLateral: lane,
        direction,
        intersectionIndex: -1,
        crossPos: 0,
        crossDir: 1,
        crossLaneOffset: 0,
        x,
        y,
        angle,
        speed: spec.baseSpeed,
        baseSpeed: spec.baseSpeed,
        vx: Math.cos(angle) * spec.baseSpeed,
        vy: Math.sin(angle) * spec.baseSpeed,
        length: spec.length,
        width: spec.width,
        height: spec.height,
        bodyColor: spec.bodyColor,
        accentColor: spec.accentColor,
        laneChangeTimer: 2 + Math.random() * 5,
        blinkerDir: 0,
        stunTimer: 0,
        braking: false,
        nearMissCooldown: 0,
        wasInNearMissZone: false,
      });
    }

    // Spawn perpendicular cross-street traffic
    const perStreet = this.track.spec.crossTrafficPerStreet;
    this.track.intersections.forEach((inter, interIdx) => {
      for (let j = 0; j < perStreet; j++) {
        const crossDir: 1 | -1 = j % 2 === 0 ? 1 : -1;
        const laneOffset = crossDir === 1 ? 26 : -26;
        // Spread cars along cross-street outside the intersection initially
        const side = j % 2 === 0 ? -1 : 1;
        const crossPos = side * (this.track.spec.roadHalfWidth + 130 + j * 95);
        const kind = this.pickKind(isHarbor);
        const spec = this.createSpecForKind(kind);

        const x =
          inter.center.x + inter.normal.x * crossPos + inter.tangent.x * laneOffset;
        const y =
          inter.center.y + inter.normal.y * crossPos + inter.tangent.y * laneOffset;
        const angle = Math.atan2(inter.normal.y * crossDir, inter.normal.x * crossDir);

        this.cars.push({
          id: this.nextId++,
          kind,
          mode: 'cross',
          s: inter.trackS,
          lateral: 0,
          targetLateral: 0,
          direction: 1,
          intersectionIndex: interIdx,
          crossPos,
          crossDir,
          crossLaneOffset: laneOffset,
          x,
          y,
          angle,
          speed: spec.baseSpeed * 0.85,
          baseSpeed: spec.baseSpeed * 0.85,
          vx: Math.cos(angle) * spec.baseSpeed * 0.85,
          vy: Math.sin(angle) * spec.baseSpeed * 0.85,
          length: spec.length,
          width: spec.width,
          height: spec.height,
          bodyColor: spec.bodyColor,
          accentColor: spec.accentColor,
          laneChangeTimer: 99,
          blinkerDir: 0,
          stunTimer: 0,
          braking: false,
          nearMissCooldown: 0,
          wasInNearMissZone: false,
        });
      }
    });
  }

  private forwardGapS(fromS: number, toS: number, dir: 1 | -1): number {
    const len = this.track.totalLength;
    let diff = (toS - fromS) * dir;
    if (diff < -len * 0.5) diff += len;
    if (diff > len * 0.5) diff -= len;
    return diff;
  }

  update(dt: number): void {
    const len = this.track.totalLength;
    const roadHalf = this.track.spec.roadHalfWidth;

    for (const car of this.cars) {
      if (car.nearMissCooldown > 0) {
        car.nearMissCooldown = Math.max(0, car.nearMissCooldown - dt);
      }

      if (car.stunTimer > 0) {
        car.stunTimer = Math.max(0, car.stunTimer - dt);
        car.x += car.vx * dt;
        car.y += car.vy * dt;
        car.vx *= Math.exp(-3.2 * dt);
        car.vy *= Math.exp(-3.2 * dt);
        car.speed = Math.hypot(car.vx, car.vy);

        if (car.stunTimer === 0 && car.mode === 'loop') {
          const closest = this.track.findClosest(car.x, car.y, car.s);
          car.s = closest.s;
          car.lateral = Math.max(-roadHalf + 18, Math.min(roadHalf - 18, closest.lateralOffset));
          car.targetLateral =
            car.direction === 1
              ? Math.abs(car.lateral - 30) < Math.abs(car.lateral - 78)
                ? 30
                : 78
              : Math.abs(car.lateral + 30) < Math.abs(car.lateral + 78)
                ? -30
                : -78;
        }
        continue;
      }

      if (car.mode === 'loop') {
        this.updateLoopCar(car, dt, len, roadHalf);
      } else {
        this.updateCrossCar(car, dt, roadHalf);
      }
    }
  }

  private updateLoopCar(car: TrafficCar, dt: number, totalLen: number, roadHalf: number): void {
    let desiredSpeed = car.baseSpeed;
    car.braking = false;

    // 1. Check car ahead in same direction & similar lateral lane
    let blockedByAhead = false;
    let minGap = 9999;
    let aheadSpeed = car.baseSpeed;

    for (const other of this.cars) {
      if (other.id === car.id || other.mode !== 'loop') continue;
      if (other.direction !== car.direction) continue;
      if (Math.abs(other.lateral - car.targetLateral) > 26) continue;

      const gap = this.forwardGapS(car.s, other.s, car.direction);
      const safeDist = (car.length + other.length) * 0.5 + 34;
      if (gap > 0 && gap < 165 && gap < minGap) {
        minGap = gap;
        aheadSpeed = other.speed;
        if (gap < safeDist + 50) {
          blockedByAhead = true;
        }
      }
    }

    if (blockedByAhead) {
      const safeDist = car.length + 34;
      if (minGap < safeDist) {
        desiredSpeed = Math.min(desiredSpeed, Math.max(0, aheadSpeed * 0.4));
        car.braking = true;
      } else {
        desiredSpeed = Math.min(desiredSpeed, aheadSpeed * 0.95);
      }
    }

    // 2. Check upcoming red/yellow traffic light
    for (const inter of this.track.intersections) {
      if (inter.signalState === 'cross_green' || inter.signalState === 'cross_yellow') {
        const gapToInter = this.forwardGapS(car.s, inter.trackS, car.direction);
        const stopLine = inter.halfWidth + car.length * 0.65 + 16;
        if (gapToInter > stopLine - 10 && gapToInter < stopLine + 145) {
          desiredSpeed = 0;
          car.braking = true;
        }
      }
    }

    // 3. Occasional lane changing when blocked or timer expires
    car.laneChangeTimer -= dt;
    if ((blockedByAhead && minGap < 120 && car.laneChangeTimer < 2.0) || car.laneChangeTimer <= 0) {
      const lanes = car.direction === 1 ? LANE_OFFSETS_FWD : LANE_OFFSETS_REV;
      const otherLane = Math.abs(car.targetLateral - lanes[0]) < 5 ? lanes[1] : lanes[0];

      // Check if other lane is clear
      let laneClear = true;
      for (const other of this.cars) {
        if (other.id === car.id || other.mode !== 'loop') continue;
        if (Math.abs(other.lateral - otherLane) < 26) {
          const absGap = Math.abs(this.forwardGapS(car.s, other.s, car.direction));
          if (absGap < 95) {
            laneClear = false;
            break;
          }
        }
      }

      if (laneClear) {
        car.blinkerDir = otherLane > car.targetLateral ? 1 : -1;
        car.targetLateral = otherLane;
      }
      car.laneChangeTimer = 3.2 + Math.random() * 5.0;
    }

    // Smooth speed & lateral offset
    const accelRate = desiredSpeed < car.speed ? 340 : 180;
    if (car.speed < desiredSpeed) {
      car.speed = Math.min(desiredSpeed, car.speed + accelRate * dt);
    } else {
      car.speed = Math.max(desiredSpeed, car.speed - accelRate * dt);
    }

    const latDiff = car.targetLateral - car.lateral;
    if (Math.abs(latDiff) < 1.2) {
      car.lateral = car.targetLateral;
      car.blinkerDir = 0;
    } else {
      const latStep = Math.sign(latDiff) * Math.min(Math.abs(latDiff), 62 * dt);
      car.lateral += latStep;
    }

    // Clamp to asphalt
    car.lateral = Math.max(-roadHalf + 18, Math.min(roadHalf - 18, car.lateral));

    car.s = (car.s + car.direction * car.speed * dt + totalLen) % totalLen;
    const sp = this.track.sampleAt(car.s);
    const prevX = car.x;
    const prevY = car.y;
    car.x = sp.x + sp.nx * car.lateral;
    car.y = sp.y + sp.ny * car.lateral;

    const targetAngle = car.direction === 1 ? sp.angle : normalizeAngle(sp.angle + Math.PI);
    const laneSteerOffset = Math.max(-0.22, Math.min(0.22, latDiff * 0.005 * car.direction));
    const desiredAngle = normalizeAngle(targetAngle + laneSteerOffset);
    const angDiff = normalizeAngle(desiredAngle - car.angle);
    car.angle = normalizeAngle(car.angle + angDiff * Math.min(1, 9 * dt));

    car.vx = (car.x - prevX) / Math.max(dt, 1e-4);
    car.vy = (car.y - prevY) / Math.max(dt, 1e-4);
  }

  private updateCrossCar(car: TrafficCar, dt: number, roadHalf: number): void {
    const inter = this.track.intersections[car.intersectionIndex];
    if (!inter) return;

    let desiredSpeed = car.baseSpeed;
    car.braking = false;

    const distToCenter = car.crossPos * -car.crossDir; // positive when approaching center
    const stopDist = roadHalf + car.length * 0.55 + 14;

    if (inter.signalState === 'main_green' || inter.signalState === 'main_yellow') {
      if (distToCenter > stopDist - 12 && distToCenter < stopDist + 130) {
        desiredSpeed = 0;
        car.braking = true;
      }
    }

    // Check cross car ahead on same cross street & lane
    for (const other of this.cars) {
      if (
        other.id === car.id ||
        other.mode !== 'cross' ||
        other.intersectionIndex !== car.intersectionIndex ||
        other.crossDir !== car.crossDir
      ) {
        continue;
      }
      const gap = (other.crossPos - car.crossPos) * car.crossDir;
      if (gap > 0 && gap < car.length + 55) {
        desiredSpeed = Math.min(desiredSpeed, other.speed * 0.5);
        car.braking = true;
      }
    }

    const rate = desiredSpeed < car.speed ? 320 : 170;
    if (car.speed < desiredSpeed) {
      car.speed = Math.min(desiredSpeed, car.speed + rate * dt);
    } else {
      car.speed = Math.max(desiredSpeed, car.speed - rate * dt);
    }

    car.crossPos += car.crossDir * car.speed * dt;
    if (car.crossPos > inter.extent) {
      car.crossPos = -inter.extent;
    } else if (car.crossPos < -inter.extent) {
      car.crossPos = inter.extent;
    }

    car.x =
      inter.center.x +
      inter.normal.x * car.crossPos +
      inter.tangent.x * car.crossLaneOffset;
    car.y =
      inter.center.y +
      inter.normal.y * car.crossPos +
      inter.tangent.y * car.crossLaneOffset;
    car.angle = Math.atan2(inter.normal.y * car.crossDir, inter.normal.x * car.crossDir);
    car.vx = Math.cos(car.angle) * car.speed;
    car.vy = Math.sin(car.angle) * car.speed;
  }
}

import type {
  BuildingBlock,
  CameraState,
  CarSpec,
  FloatingText,
  InputState,
  Particle,
  PlayerState,
  SkidMark,
  TrafficCar,
} from '../types.ts';
import { BuiltTrack } from './track.ts';

export interface OBBOverlap {
  hit: boolean;
  nx: number;
  ny: number;
  penetration: number;
  clearance: number; // positive distance between boxes when not overlapping
}

export function normalizeAngle(a: number): number {
  let res = a;
  while (res > Math.PI) res -= Math.PI * 2;
  while (res < -Math.PI) res += Math.PI * 2;
  return res;
}

function getOBBCorners(
  cx: number,
  cy: number,
  angle: number,
  halfLen: number,
  halfWid: number
): [number, number][] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const fx = cos * halfLen;
  const fy = sin * halfLen;
  const rx = -sin * halfWid;
  const ry = cos * halfWid;
  return [
    [cx + fx + rx, cy + fy + ry],
    [cx + fx - rx, cy + fy - ry],
    [cx - fx - rx, cy - fy - ry],
    [cx - fx + rx, cy - fy + ry],
  ];
}

export function testOBB(
  ax: number,
  ay: number,
  aAngle: number,
  aLen: number,
  aWid: number,
  bx: number,
  by: number,
  bAngle: number,
  bLen: number,
  bWid: number
): OBBOverlap {
  const aCorners = getOBBCorners(ax, ay, aAngle, aLen * 0.48, aWid * 0.46);
  const bCorners = getOBBCorners(bx, by, bAngle, bLen * 0.48, bWid * 0.46);

  const axes: [number, number][] = [
    [Math.cos(aAngle), Math.sin(aAngle)],
    [-Math.sin(aAngle), Math.cos(aAngle)],
    [Math.cos(bAngle), Math.sin(bAngle)],
    [-Math.sin(bAngle), Math.cos(bAngle)],
  ];

  let minOverlap = Infinity;
  let maxGap = -Infinity;
  let bestAxisX = 1;
  let bestAxisY = 0;

  for (const [ux, uy] of axes) {
    let aMin = Infinity;
    let aMax = -Infinity;
    for (const [px, py] of aCorners) {
      const proj = px * ux + py * uy;
      if (proj < aMin) aMin = proj;
      if (proj > aMax) aMax = proj;
    }

    let bMin = Infinity;
    let bMax = -Infinity;
    for (const [px, py] of bCorners) {
      const proj = px * ux + py * uy;
      if (proj < bMin) bMin = proj;
      if (proj > bMax) bMax = proj;
    }

    const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
    if (overlap < 0) {
      const gap = -overlap;
      if (gap > maxGap) maxGap = gap;
    } else if (overlap < minOverlap) {
      minOverlap = overlap;
      bestAxisX = ux;
      bestAxisY = uy;
    }
  }

  if (maxGap > 0) {
    return { hit: false, nx: 0, ny: 0, penetration: 0, clearance: maxGap };
  }

  // Ensure normal points from B toward A (push A out of B)
  const dx = ax - bx;
  const dy = ay - by;
  if (dx * bestAxisX + dy * bestAxisY < 0) {
    bestAxisX = -bestAxisX;
    bestAxisY = -bestAxisY;
  }

  return {
    hit: true,
    nx: bestAxisX,
    ny: bestAxisY,
    penetration: minOverlap,
    clearance: 0,
  };
}

export interface PhysicsCallbacks {
  onNearMiss: (combo: number, points: number, worldX: number, worldY: number) => void;
  onCollision: (impactSpeed: number, worldX: number, worldY: number) => void;
  onCheckpoint: (isLapComplete: boolean, isRaceComplete: boolean, gateX: number, gateY: number) => void;
}

export function createInitialPlayer(track: BuiltTrack, _car: CarSpec): PlayerState {
  // Start slightly behind Finish Gate (s = 0) at s = totalLength - 95, facing forward in right lane
  const startS = track.wrapS(track.totalLength - 95);
  const sp = track.sampleAt(startS);
  const startLat = 48;

  return {
    x: sp.x + sp.nx * startLat,
    y: sp.y + sp.ny * startLat,
    vx: 0,
    vy: 0,
    angle: sp.angle,
    angularVel: 0,
    steerInput: 0,
    steerAngle: 0,
    speed: 0,
    lateralSpeed: 0,
    drifting: false,
    driftIntensity: 0,
    nitro: 55,
    nitroActive: false,
    collisionCooldown: 0,
    offRoad: false,
    nearMissCombo: 0,
    comboTimer: 0,
    maxCombo: 0,
    totalNearMisses: 0,
    totalCollisions: 0,
    score: 0,
    trackS: startS,
    lap: 1,
    nextCheckpointIndex: 0,
    passedCheckpointsInLap: 0,
    totalCheckpointsCleared: 0,
  };
}

export function stepPlayerPhysics(
  player: PlayerState,
  car: CarSpec,
  input: InputState,
  track: BuiltTrack,
  traffic: TrafficCar[],
  camera: CameraState,
  skids: SkidMark[],
  particles: Particle[],
  popups: FloatingText[],
  dt: number,
  callbacks: PhysicsCallbacks
): void {
  if (player.collisionCooldown > 0) {
    player.collisionCooldown = Math.max(0, player.collisionCooldown - dt);
  }

  if (player.comboTimer > 0) {
    player.comboTimer = Math.max(0, player.comboTimer - dt);
    if (player.comboTimer === 0) {
      player.nearMissCombo = 0;
    }
  }

  const targetSteer = (input.steerRight ? 1 : 0) - (input.steerLeft ? 1 : 0);
  player.steerInput += (targetSteer - player.steerInput) * Math.min(1, 16 * dt);
  player.steerAngle = player.steerInput * 0.42;

  // Nitro activation
  if (input.nitro && player.nitro > 2) {
    player.nitroActive = true;
    player.nitro = Math.max(0, player.nitro - car.nitroDrain * dt);
    if (player.nitro <= 0.5) player.nitroActive = false;
  } else {
    player.nitroActive = false;
    // Gentle passive nitro trickle at high speed
    if (player.speed > car.maxSpeed * 0.72) {
      player.nitro = Math.min(100, player.nitro + 1.8 * car.nitroGainScale * dt);
    }
  }

  // Decompose velocity into car's local forward & right axes
  const fx = Math.cos(player.angle);
  const fy = Math.sin(player.angle);
  const rx = -fy;
  const ry = fx;

  let vFwd = player.vx * fx + player.vy * fy;
  let vLat = player.vx * rx + player.vy * ry;

  // Drift state
  const wantDrift = input.drift && vFwd > 140;
  player.drifting = wantDrift && Math.abs(player.steerInput) > 0.12;

  // Target speed & acceleration (auto-accelerate!)
  const offRoadPenalty = player.offRoad ? 0.68 : 1.0;
  const driftSpeedPenalty = wantDrift ? (Math.abs(player.steerInput) > 0.15 ? 0.84 : 0.65) : 1.0;
  const nitroBonus = player.nitroActive ? car.nitroSpeedBonus : 0;
  const targetMax = (car.maxSpeed + nitroBonus) * offRoadPenalty * driftSpeedPenalty;
  const accelMult = player.nitroActive ? 1.85 : 1.0;

  if (vFwd < targetMax) {
    vFwd = Math.min(targetMax, vFwd + car.accel * accelMult * dt);
  } else {
    const decel = wantDrift ? 320 : 190;
    vFwd = Math.max(targetMax, vFwd - decel * dt);
  }

  // Steering angular velocity scaled by forward speed
  const speedNorm = Math.min(1, Math.max(0.18, Math.abs(vFwd) / 280));
  const driftSteerBoost = wantDrift ? 1.32 : 1.0;
  const targetAngVel = player.steerInput * car.handling * driftSteerBoost * speedNorm;
  player.angularVel += (targetAngVel - player.angularVel) * Math.min(1, 14 * dt);
  player.angle = normalizeAngle(player.angle + player.angularVel * dt);

  // Lateral grip damping (drifting lets rear slide cleanly!)
  const grip = wantDrift ? car.driftGrip : car.normalGrip;
  vLat *= Math.exp(-grip * dt);

  // Reconstruct world velocity along updated car orientation
  const nfx = Math.cos(player.angle);
  const nfy = Math.sin(player.angle);
  const nrx = -nfy;
  const nry = nfx;

  player.vx = nfx * vFwd + nrx * vLat;
  player.vy = nfy * vFwd + nry * vLat;
  player.speed = vFwd;
  player.lateralSpeed = vLat;
  player.driftIntensity = Math.min(1, Math.abs(vLat) / 145);

  const prevX = player.x;
  const prevY = player.y;
  player.x += player.vx * dt;
  player.y += player.vy * dt;

  // Drift skid marks & smoke & nitro charge
  if (player.driftIntensity > 0.32 || player.drifting) {
    const rearOffset = -car.length * 0.36;
    const wheelHalf = car.width * 0.38;
    const lx1 = prevX + nfx * rearOffset - nrx * wheelHalf;
    const ly1 = prevY + nfy * rearOffset - nry * wheelHalf;
    const lx2 = player.x + nfx * rearOffset - nrx * wheelHalf;
    const ly2 = player.y + nfy * rearOffset - nry * wheelHalf;

    const rx1 = prevX + nfx * rearOffset + nrx * wheelHalf;
    const ry1 = prevY + nfy * rearOffset + nry * wheelHalf;
    const rx2 = player.x + nfx * rearOffset + nrx * wheelHalf;
    const ry2 = player.y + nfy * rearOffset + nry * wheelHalf;

    const alpha = Math.min(0.55, 0.22 + player.driftIntensity * 0.35);
    skids.push({ x1: lx1, y1: ly1, x2: lx2, y2: ly2, alpha, width: 3.5 });
    skids.push({ x1: rx1, y1: ry1, x2: rx2, y2: ry2, alpha, width: 3.5 });
    if (skids.length > 360) skids.splice(0, skids.length - 360);

    if (Math.random() < 0.75) {
      particles.push({
        x: lx2 + (Math.random() - 0.5) * 6,
        y: ly2 + (Math.random() - 0.5) * 6,
        vx: -player.vx * 0.08 + (Math.random() - 0.5) * 35,
        vy: -player.vy * 0.08 + (Math.random() - 0.5) * 35,
        z: 3,
        vz: 18 + Math.random() * 14,
        size: 5 + Math.random() * 5,
        life: 0.42,
        maxLife: 0.42,
        color: '#cbd5e1',
        kind: 'smoke',
      });
    }

    if (player.speed > 230 && player.driftIntensity > 0.36) {
      player.nitro = Math.min(100, player.nitro + 7.5 * car.nitroGainScale * dt);
      player.score += Math.round(35 * dt);
    }
  }

  // Nitro exhaust flames
  if (player.nitroActive) {
    for (let e = -1; e <= 1; e += 2) {
      const ex = player.x - nfx * (car.length * 0.5) + nrx * (e * car.width * 0.22);
      const ey = player.y - nfy * (car.length * 0.5) + nry * (e * car.width * 0.22);
      particles.push({
        x: ex,
        y: ey,
        vx: -nfx * (150 + Math.random() * 90) + (Math.random() - 0.5) * 30,
        vy: -nfy * (150 + Math.random() * 90) + (Math.random() - 0.5) * 30,
        z: 6,
        vz: 5,
        size: 4.5 + Math.random() * 4,
        life: 0.16,
        maxLife: 0.16,
        color: Math.random() < 0.45 ? '#38bdf8' : '#fb923c',
        kind: 'flame',
      });
    }
  }

  // Track proximity, sidewalk curb guard, & building collisions
  const prevS = player.trackS;
  const closest = track.findClosest(player.x, player.y, prevS);
  player.trackS = closest.s;

  const inCross = track.isInsideCrossStreet(player.x, player.y);
  const curbLimit = track.spec.roadHalfWidth + 14;
  player.offRoad = !inCross && Math.abs(closest.lateralOffset) > curbLimit;

  // Soft outer sidewalk barrier so player never drives off the city map
  const maxOuterWall = track.spec.roadHalfWidth + 32;
  if (!inCross && Math.abs(closest.lateralOffset) > maxOuterWall) {
    const sign = Math.sign(closest.lateralOffset);
    const excess = Math.abs(closest.lateralOffset) - maxOuterWall;
    player.x -= closest.sample.nx * sign * excess;
    player.y -= closest.sample.ny * sign * excess;

    // Project velocity back along track wall
    const vn = player.vx * closest.sample.nx + player.vy * closest.sample.ny;
    if (vn * sign > 0) {
      player.vx -= closest.sample.nx * vn * 1.25;
      player.vy -= closest.sample.ny * vn * 1.25;
      player.vx *= 0.86;
      player.vy *= 0.86;
      camera.shake = Math.max(camera.shake, 4.5);
    }
  }

  // Building AABB safety collision (for cross-street edges)
  resolveBuildingCollisions(player, car.width * 0.52, track.buildings, camera);

  // Traffic Collisions & Near-Miss Weaving
  for (const tCar of traffic) {
    const res = testOBB(
      player.x,
      player.y,
      player.angle,
      car.length,
      car.width,
      tCar.x,
      tCar.y,
      tCar.angle,
      tCar.length,
      tCar.width
    );

    if (res.hit) {
      // Cancel pending near-miss on this car
      tCar.wasInNearMissZone = false;
      tCar.nearMissCooldown = 1.2;

      // Separate player & traffic car
      const push = res.penetration + 2;
      player.x += res.nx * push * 0.72;
      player.y += res.ny * push * 0.72;
      tCar.x -= res.nx * push * 0.28;
      tCar.y -= res.ny * push * 0.28;

      if (player.collisionCooldown <= 0) {
        const relVx = player.vx - tCar.vx;
        const relVy = player.vy - tCar.vy;
        const impact = Math.abs(relVx * res.nx + relVy * res.ny);

        // Bounce impulse & pure-flow speed drop
        const bounce = Math.max(115, impact * 0.55);
        player.vx = player.vx * 0.56 + res.nx * bounce;
        player.vy = player.vy * 0.56 + res.ny * bounce;
        player.speed = Math.max(85, player.speed * 0.56);

        tCar.stunTimer = 0.75;
        tCar.vx = tCar.vx * 0.4 - res.nx * Math.min(220, impact * 0.45);
        tCar.vy = tCar.vy * 0.4 - res.ny * Math.min(220, impact * 0.45);

        player.collisionCooldown = 0.28;
        player.nearMissCombo = 0;
        player.comboTimer = 0;
        player.totalCollisions += 1;
        camera.shake = Math.min(14, 5 + impact * 0.02);

        const hitX = (player.x + tCar.x) * 0.5;
        const hitY = (player.y + tCar.y) * 0.5;

        for (let s = 0; s < 14; s++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 90 + Math.random() * 220;
          particles.push({
            x: hitX,
            y: hitY,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            z: 8,
            vz: 45 + Math.random() * 70,
            size: 2.5 + Math.random() * 2.5,
            life: 0.3 + Math.random() * 0.2,
            maxLife: 0.45,
            color: Math.random() < 0.5 ? '#fde047' : '#fb923c',
            kind: 'spark',
          });
        }

        popups.push({
          x: hitX,
          y: hitY,
          text: 'SCRAPE!',
          color: '#fb7185',
          life: 0.65,
          maxLife: 0.65,
          scale: 0.95,
        });

        callbacks.onCollision(impact, hitX, hitY);
      }
    } else if (res.clearance < 26 && player.speed > 235 && tCar.nearMissCooldown <= 0) {
      tCar.wasInNearMissZone = true;
    } else if (tCar.wasInNearMissZone) {
      tCar.wasInNearMissZone = false;
      tCar.nearMissCooldown = 1.4;

      if (player.speed > 225) {
        player.nearMissCombo = Math.min(10, player.nearMissCombo + 1);
        player.comboTimer = 3.2;
        if (player.nearMissCombo > player.maxCombo) {
          player.maxCombo = player.nearMissCombo;
        }
        player.totalNearMisses += 1;

        const points = 120 * player.nearMissCombo;
        player.score += points;
        player.nitro = Math.min(100, player.nitro + 12 * car.nitroGainScale);

        const mx = (player.x + tCar.x) * 0.5;
        const my = (player.y + tCar.y) * 0.5;
        popups.push({
          x: mx,
          y: my,
          text: player.nearMissCombo > 1 ? `NEAR MISS x${player.nearMissCombo}!` : 'NEAR MISS!',
          subtext: `+${points}  +NITRO`,
          color: '#38bdf8',
          life: 0.95,
          maxLife: 0.95,
          scale: 1 + Math.min(0.35, player.nearMissCombo * 0.04),
        });

        callbacks.onNearMiss(player.nearMissCombo, points, mx, my);
      }
    }
  }

  // Distance score tick
  if (player.speed > 150) {
    player.score += Math.round((player.speed * dt) / 14);
  }

  // Checkpoint detection
  const gate = track.checkpoints[player.nextCheckpointIndex];
  if (gate) {
    const len = track.totalLength;
    const dPrev = forwardArcDelta(prevS, gate.s, len);
    const dCurr = forwardArcDelta(player.trackS, gate.s, len);
    // Crossed gate when delta flips from small positive to <= 0 (or wrapped across 0)
    const crossed =
      (dPrev >= 0 && dPrev < 280 && (dCurr <= 0 || dCurr > len - 280)) ||
      Math.hypot(player.x - gate.center.x, player.y - gate.center.y) < gate.halfWidth * 0.85 &&
        Math.abs(
          (player.x - gate.center.x) * gate.tangent.x +
            (player.y - gate.center.y) * gate.tangent.y
        ) < 42;

    if (crossed) {
      const wasLastInLap = player.nextCheckpointIndex === track.checkpoints.length - 1;
      player.nextCheckpointIndex = (player.nextCheckpointIndex + 1) % track.checkpoints.length;
      player.passedCheckpointsInLap += 1;
      player.totalCheckpointsCleared += 1;
      player.score += 300;

      let raceComplete = false;
      if (wasLastInLap) {
        if (player.lap >= track.spec.laps) {
          raceComplete = true;
        } else {
          player.lap += 1;
          player.passedCheckpointsInLap = 0;
        }
      }

      callbacks.onCheckpoint(wasLastInLap, raceComplete, gate.center.x, gate.center.y);
    }
  }

  // Car-aligned rotating camera update
  // Target world rotation places car heading UP (screen -Y corresponds to world +angle)
  const targetCamAngle = player.angle;
  const angDiff = normalizeAngle(targetCamAngle - camera.angle);
  camera.angle = normalizeAngle(camera.angle + angDiff * Math.min(1, 6.2 * dt));

  camera.x += (player.x - camera.x) * Math.min(1, 14 * dt);
  camera.y += (player.y - camera.y) * Math.min(1, 14 * dt);

  const targetZoom = player.nitroActive ? 0.90 : 0.98 - Math.min(0.06, (player.speed / 700) * 0.06);
  camera.zoom += (targetZoom - camera.zoom) * Math.min(1, 4.5 * dt);
  camera.shake = Math.max(0, camera.shake - 22 * dt);
}

function forwardArcDelta(fromS: number, targetS: number, totalLength: number): number {
  let d = targetS - fromS;
  if (d < 0) d += totalLength;
  return d;
}

function resolveBuildingCollisions(
  player: PlayerState,
  radius: number,
  buildings: BuildingBlock[],
  camera: CameraState
): void {
  for (const b of buildings) {
    if (
      player.x + radius < b.x ||
      player.x - radius > b.x + b.w ||
      player.y + radius < b.y ||
      player.y - radius > b.y + b.h
    ) {
      continue;
    }

    const cx = Math.max(b.x, Math.min(b.x + b.w, player.x));
    const cy = Math.max(b.y, Math.min(b.y + b.h, player.y));
    const dx = player.x - cx;
    const dy = player.y - cy;
    const dist = Math.hypot(dx, dy);

    if (dist < radius && dist > 1e-4) {
      const nx = dx / dist;
      const ny = dy / dist;
      const pen = radius - dist;
      player.x += nx * pen;
      player.y += ny * pen;
      const vn = player.vx * nx + player.vy * ny;
      if (vn < 0) {
        player.vx -= nx * vn * 1.4;
        player.vy -= ny * vn * 1.4;
        player.vx *= 0.72;
        player.vy *= 0.72;
        camera.shake = Math.max(camera.shake, 5.5);
      }
    }
  }
}

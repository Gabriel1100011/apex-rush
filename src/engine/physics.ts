import type {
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

export const PLAYER_LANE_CENTERS = [-78, -30, 30, 78] as const;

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
  // Start slightly behind Finish Gate (s = 0) in Lane 2 (+30, inner forward lane)
  const startS = track.wrapS(track.totalLength - 95);
  const sp = track.sampleAt(startS);
  const startLane = 2;
  const startLat = PLAYER_LANE_CENTERS[startLane];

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
    laneIndex: startLane,
    prevLaneIndex: startLane,
    currentLateral: startLat,
    targetLateral: startLat,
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

  // Consume discrete lane switch requests (magnet-rail steering: lane switch only!)
  if (input.laneDeltaQueue !== 0) {
    const nextLane = Math.max(
      0,
      Math.min(PLAYER_LANE_CENTERS.length - 1, player.laneIndex + input.laneDeltaQueue)
    );
    if (nextLane !== player.laneIndex) {
      player.prevLaneIndex = player.laneIndex;
      player.laneIndex = nextLane;
      player.targetLateral = PLAYER_LANE_CENTERS[nextLane];
    }
    input.laneDeltaQueue = 0;
  }

  // Nitro activation
  if (input.nitro && player.nitro > 2) {
    player.nitroActive = true;
    player.nitro = Math.max(0, player.nitro - car.nitroDrain * dt);
    if (player.nitro <= 0.5) player.nitroActive = false;
  } else {
    player.nitroActive = false;
    if (player.speed > car.maxSpeed * 0.72) {
      player.nitro = Math.min(100, player.nitro + 1.8 * car.nitroGainScale * dt);
    }
  }

  // Forward speed along the magnetic lane
  const braking = input.drift;
  const nitroBonus = player.nitroActive ? car.nitroSpeedBonus : 0;
  const targetMax = braking ? 165 : car.maxSpeed + nitroBonus;
  const accelMult = player.nitroActive ? 1.85 : 1.0;

  if (player.speed < targetMax) {
    player.speed = Math.min(targetMax, player.speed + car.accel * accelMult * dt);
  } else {
    const decel = braking ? 520 : 210;
    player.speed = Math.max(targetMax, player.speed - decel * dt);
  }

  // Advance along track centerline arc-length s
  const prevS = player.trackS;
  player.trackS = track.wrapS(player.trackS + player.speed * dt);
  const sp = track.sampleAt(player.trackS);

  // Magnetic pull toward target lane center
  const prevLateral = player.currentLateral;
  const latDiff = player.targetLateral - player.currentLateral;
  const snapRate = 11 + car.handling * 2.2;
  const maxStep = (320 + car.handling * 45) * dt;
  const expStep = latDiff * Math.min(1, snapRate * dt);
  const clampedStep =
    Math.abs(expStep) > maxStep ? Math.sign(expStep) * maxStep : expStep;

  if (Math.abs(latDiff) < 0.8) {
    player.currentLateral = player.targetLateral;
  } else {
    player.currentLateral += clampedStep;
  }

  player.lateralSpeed = (player.currentLateral - prevLateral) / Math.max(dt, 1e-4);
  player.steerInput = Math.max(-1, Math.min(1, latDiff / 36));
  player.steerAngle = player.steerInput * 0.42;
  player.offRoad = false;

  const prevX = player.x;
  const prevY = player.y;
  player.x = sp.x + sp.nx * player.currentLateral;
  player.y = sp.y + sp.ny * player.currentLateral;

  player.vx = (player.x - prevX) / Math.max(dt, 1e-4);
  player.vy = (player.y - prevY) / Math.max(dt, 1e-4);

  // Visual car yaw: nose tilts smoothly into lane switches + slight power-slide on sharp bends
  const laneTilt = Math.max(-0.42, Math.min(0.42, latDiff * 0.0095));
  const cornerSlip = Math.max(-0.26, Math.min(0.26, sp.curvature * player.speed * 0.14));
  const desiredAngle = normalizeAngle(sp.angle + laneTilt + cornerSlip);
  const angDelta = normalizeAngle(desiredAngle - player.angle);
  player.angle = normalizeAngle(player.angle + angDelta * Math.min(1, 18 * dt));

  const isSwitching = Math.abs(latDiff) > 4;
  const cornerDrift = Math.abs(cornerSlip) > 0.12 && player.speed > 260;
  player.drifting = (braking && player.speed > 185) || cornerDrift || (isSwitching && player.speed > 360);
  player.driftIntensity = Math.min(
    1,
    Math.max(
      Math.abs(cornerSlip) * 3.2,
      Math.abs(player.lateralSpeed) / 340,
      braking && player.speed > 175 ? 0.55 : 0
    )
  );

  // Tire skid marks & smoke on snappy switches / corner slides / braking
  const nfx = Math.cos(player.angle);
  const nfy = Math.sin(player.angle);
  const nrx = -nfy;
  const nry = nfx;

  if (player.driftIntensity > 0.34) {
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

    const alpha = Math.min(0.5, 0.18 + player.driftIntensity * 0.3);
    skids.push({ x1: lx1, y1: ly1, x2: lx2, y2: ly2, alpha, width: 3.2 });
    skids.push({ x1: rx1, y1: ry1, x2: rx2, y2: ry2, alpha, width: 3.2 });
    if (skids.length > 360) skids.splice(0, skids.length - 360);

    if (Math.random() < 0.55) {
      particles.push({
        x: lx2 + (Math.random() - 0.5) * 6,
        y: ly2 + (Math.random() - 0.5) * 6,
        vx: -player.vx * 0.08 + (Math.random() - 0.5) * 30,
        vy: -player.vy * 0.08 + (Math.random() - 0.5) * 30,
        z: 3,
        vz: 16 + Math.random() * 12,
        size: 4.5 + Math.random() * 4.5,
        life: 0.38,
        maxLife: 0.38,
        color: '#cbd5e1',
        kind: 'smoke',
      });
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
      tCar.wasInNearMissZone = false;
      tCar.nearMissCooldown = 1.2;

      // If sideswiping mid-lane switch, bounce magnet back to previous lane
      if (Math.abs(player.targetLateral - player.currentLateral) > 10 && player.laneIndex !== player.prevLaneIndex) {
        player.laneIndex = player.prevLaneIndex;
        player.targetLateral = PLAYER_LANE_CENTERS[player.laneIndex];
      } else {
        // Push slightly back along lane rail so player doesn't clip through traffic
        player.trackS = track.wrapS(player.trackS - Math.max(10, res.penetration + 3));
        const pushSp = track.sampleAt(player.trackS);
        player.x = pushSp.x + pushSp.nx * player.currentLateral;
        player.y = pushSp.y + pushSp.ny * player.currentLateral;
      }

      if (player.collisionCooldown <= 0) {
        const relVx = player.vx - tCar.vx;
        const relVy = player.vy - tCar.vy;
        const impact = Math.abs(relVx * res.nx + relVy * res.ny);

        player.speed = Math.max(85, Math.min(player.speed * 0.48, Math.max(110, tCar.speed * 0.85)));
        tCar.stunTimer = 0.6;
        tCar.vx = tCar.vx * 0.5 - res.nx * Math.min(180, impact * 0.35);
        tCar.vy = tCar.vy * 0.5 - res.ny * Math.min(180, impact * 0.35);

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
    } else if (res.clearance < 27 && player.speed > 225 && tCar.nearMissCooldown <= 0) {
      tCar.wasInNearMissZone = true;
    } else if (tCar.wasInNearMissZone) {
      tCar.wasInNearMissZone = false;
      tCar.nearMissCooldown = 1.4;

      if (player.speed > 215) {
        player.nearMissCombo = Math.min(10, player.nearMissCombo + 1);
        player.comboTimer = 3.4;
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

  // Distance score tick (oncoming lanes earn 1.5x weave bonus!)
  if (player.speed > 150) {
    const oncomingMult = player.laneIndex < 2 ? 1.5 : 1.0;
    player.score += Math.round(((player.speed * dt) / 14) * oncomingMult);
  }

  // Checkpoint detection
  const gate = track.checkpoints[player.nextCheckpointIndex];
  if (gate) {
    const len = track.totalLength;
    const dPrev = forwardArcDelta(prevS, gate.s, len);
    const dCurr = forwardArcDelta(player.trackS, gate.s, len);
    const crossed =
      (dPrev >= 0 && dPrev < 280 && (dCurr <= 0 || dCurr > len - 280)) ||
      (Math.hypot(player.x - gate.center.x, player.y - gate.center.y) < gate.halfWidth * 0.85 &&
        Math.abs(
          (player.x - gate.center.x) * gate.tangent.x +
            (player.y - gate.center.y) * gate.tangent.y
        ) < 42);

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

  // Track-aligned rotating camera (keeps street heading steady UP while car snaps across lanes)
  const targetCamAngle = sp.angle;
  const angDiff = normalizeAngle(targetCamAngle - camera.angle);
  camera.angle = normalizeAngle(camera.angle + angDiff * Math.min(1, 6.8 * dt));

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

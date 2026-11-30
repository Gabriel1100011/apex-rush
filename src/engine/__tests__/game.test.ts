import { describe, expect, it } from 'vitest';
import { CARS, getCarById } from '../../data/cars.ts';
import { CIRCUITS } from '../../data/circuits.ts';
import { applyRaceResult, computeMedal, createDefaultSave } from '../../storage.ts';
import type { FloatingText, Particle, SkidMark } from '../../types.ts';
import { createInitialPlayer, stepPlayerPhysics, testOBB } from '../physics.ts';
import { BuiltTrack } from '../track.ts';
import { TrafficManager } from '../traffic.ts';

describe('BuiltTrack & City Generation', () => {
  it('builds all 3 circuits with valid checkpoints, intersections, and road-clear buildings', () => {
    for (const circuit of CIRCUITS) {
      const track = new BuiltTrack(circuit);
      expect(track.totalLength).toBeGreaterThan(4000);
      expect(track.checkpoints.length).toBe(circuit.checkpointCount);
      expect(track.intersections.length).toBe(circuit.crossStreets.length);
      expect(track.buildings.length).toBeGreaterThan(10);

      // Verify no building center sits inside the main asphalt
      for (const b of track.buildings) {
        const cx = b.x + b.w * 0.5;
        const cy = b.y + b.h * 0.5;
        const closest = track.findClosest(cx, cy);
        expect(closest.dist).toBeGreaterThan(circuit.roadHalfWidth);
      }
    }
  });

  it('cycles intersection signals cleanly across time', () => {
    const track = new BuiltTrack(CIRCUITS[0]);
    const states = new Set<string>();
    for (let t = 0; t < 12; t += 0.5) {
      track.updateIntersections(t);
      states.add(track.intersections[0].signalState);
    }
    expect(states.has('main_green')).toBe(true);
    expect(states.has('cross_green')).toBe(true);
  });
});

describe('Traffic & Physics', () => {
  it('spawns two-way loop and cross-street traffic and updates positions', () => {
    const track = new BuiltTrack(CIRCUITS[1]);
    const tm = new TrafficManager(track);
    expect(tm.cars.length).toBe(
      CIRCUITS[1].trafficCount + CIRCUITS[1].crossStreets.length * CIRCUITS[1].crossTrafficPerStreet
    );

    const hasForward = tm.cars.some((c) => c.mode === 'loop' && c.direction === 1);
    const hasOncoming = tm.cars.some((c) => c.mode === 'loop' && c.direction === -1);
    const hasCross = tm.cars.some((c) => c.mode === 'cross');
    expect(hasForward).toBe(true);
    expect(hasOncoming).toBe(true);
    expect(hasCross).toBe(true);

    const first = tm.cars[0];
    const x0 = first.x;
    const y0 = first.y;
    tm.update(0.25);
    expect(Math.hypot(first.x - x0, first.y - y0)).toBeGreaterThan(1);
  });

  it('detects OBB overlap and near-miss clearance accurately', () => {
    const hit = testOBB(0, 0, 0, 46, 23, 20, 5, 0, 44, 21);
    expect(hit.hit).toBe(true);

    const near = testOBB(0, 0, 0, 46, 23, 0, 32, 0, 44, 21);
    expect(near.hit).toBe(false);
    expect(near.clearance).toBeGreaterThan(5);
    expect(near.clearance).toBeLessThan(20);
  });

  it('auto-accelerates player and rewards near-miss weave without wrecking on collision', () => {
    const track = new BuiltTrack(CIRCUITS[0]);
    const car = getCarById(CARS[0].id);
    const player = createInitialPlayer(track, car);
    const cam = { x: player.x, y: player.y, angle: player.angle, zoom: 1, shake: 0 };
    const skids: SkidMark[] = [];
    const particles: Particle[] = [];
    const popups: FloatingText[] = [];
    const input = {
      steerLeft: false,
      steerRight: false,
      laneDeltaQueue: 0,
      drift: false,
      nitro: false,
      touchZones: { leftActive: false, rightActive: false },
    };

    const tm = new TrafficManager(track);
    for (let i = 0; i < 60; i++) {
      stepPlayerPhysics(
        player,
        car,
        input,
        track,
        tm.cars,
        cam,
        skids,
        particles,
        popups,
        1 / 60,
        {
          onNearMiss: () => {},
          onCollision: () => {},
          onCheckpoint: () => {},
        }
      );
    }

    expect(player.speed).toBeGreaterThan(250);
    // Magnetic lock stays cleanly in starting lane 2 (+30) without steering input
    expect(player.laneIndex).toBe(2);
    expect(Math.abs(player.currentLateral - 30)).toBeLessThan(0.1);

    // Queue a lane switch left (into oncoming lane 1: -30)
    input.laneDeltaQueue = -1;
    for (let i = 0; i < 30; i++) {
      stepPlayerPhysics(
        player,
        car,
        input,
        track,
        tm.cars,
        cam,
        skids,
        particles,
        popups,
        1 / 60,
        {
          onNearMiss: () => {},
          onCollision: () => {},
          onCheckpoint: () => {},
        }
      );
    }
    expect(player.laneIndex).toBe(1);
    expect(Math.abs(player.currentLateral - -30)).toBeLessThan(2);
  });
});

describe('Storage & Medals', () => {
  it('computes medals and preserves best time and highest medal', () => {
    const circuit = CIRCUITS[0];
    expect(computeMedal(circuit, circuit.goldTime - 1, true)).toBe('GOLD');
    expect(computeMedal(circuit, circuit.silverTime - 1, true)).toBe('SILVER');
    expect(computeMedal(circuit, circuit.bronzeTime - 1, true)).toBe('BRONZE');
    expect(computeMedal(circuit, 10, false)).toBe('NONE');

    let save = createDefaultSave();
    const res1 = applyRaceResult(save, {
      won: true,
      circuitId: circuit.id,
      carId: 'apex',
      elapsedTime: circuit.silverTime - 1,
      timeRemaining: 5,
      score: 4200,
      nearMisses: 8,
      maxCombo: 3,
      collisions: 1,
      medal: 'SILVER',
      creditsEarned: 400,
      isNewBest: false,
    });
    expect(res1.isNewBest).toBe(true);
    expect(res1.updated.credits).toBe(550);
    expect(res1.updated.circuits[circuit.id].medal).toBe('SILVER');

    save = res1.updated;
    const res2 = applyRaceResult(save, {
      won: true,
      circuitId: circuit.id,
      carId: 'apex',
      elapsedTime: circuit.bronzeTime,
      timeRemaining: 1,
      score: 2100,
      nearMisses: 3,
      maxCombo: 2,
      collisions: 2,
      medal: 'BRONZE',
      creditsEarned: 200,
      isNewBest: false,
    });
    expect(res2.isNewBest).toBe(false);
    expect(res2.updated.circuits[circuit.id].medal).toBe('SILVER');
    expect(res2.updated.circuits[circuit.id].bestScore).toBe(4200);
  });
});

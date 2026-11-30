import type {
  BuildingBlock,
  CameraState,
  CarBodyStyle,
  CarSpec,
  FloatingText,
  Particle,
  PlayerState,
  SkidMark,
  TrafficCar,
  Vec2,
} from '../types.ts';
import { BuiltTrack } from './track.ts';

const FOCAL_HEIGHT = 540;

interface ScreenPt {
  x: number;
  y: number;
}

function worldToScreen(
  wx: number,
  wy: number,
  cam: CameraState,
  pivotX: number,
  pivotY: number,
  cosR: number,
  sinR: number
): ScreenPt {
  const dx = wx - cam.x;
  const dy = wy - cam.y;
  return {
    x: pivotX + (dx * cosR - dy * sinR) * cam.zoom,
    y: pivotY + (dx * sinR + dy * cosR) * cam.zoom,
  };
}

function extrudeScreen(pt: ScreenPt, z: number, eyeX: number, eyeY: number, zoom: number): ScreenPt {
  const scale = (z * zoom) / FOCAL_HEIGHT;
  return {
    x: pt.x + (pt.x - eyeX) * scale,
    y: pt.y + (pt.y - eyeY) * scale,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  len: number,
  wid: number,
  r: number
): void {
  const hw = len * 0.5;
  const hh = wid * 0.5;
  const rad = Math.min(r, hw * 0.5, hh * 0.5);
  ctx.beginPath();
  ctx.moveTo(-hw + rad, -hh);
  ctx.lineTo(hw - rad, -hh);
  ctx.quadraticCurveTo(hw, -hh, hw, -hh + rad);
  ctx.lineTo(hw, hh - rad);
  ctx.quadraticCurveTo(hw, hh, hw - rad, hh);
  ctx.lineTo(-hw + rad, hh);
  ctx.quadraticCurveTo(-hw, hh, -hw, hh - rad);
  ctx.lineTo(-hw, -hh + rad);
  ctx.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
  ctx.closePath();
}

export class Renderer25D {
  renderWorld(
    ctx: CanvasRenderingContext2D,
    vw: number,
    vh: number,
    track: BuiltTrack,
    player: PlayerState,
    playerCar: CarSpec,
    traffic: TrafficCar[],
    camera: CameraState,
    skids: SkidMark[],
    particles: Particle[],
    popups: FloatingText[],
    raceTime: number
  ): void {
    const pal = track.spec.palette;

    // Camera shake
    const shakeX = camera.shake > 0.1 ? (Math.random() - 0.5) * camera.shake * 1.4 : 0;
    const shakeY = camera.shake > 0.1 ? (Math.random() - 0.5) * camera.shake * 1.4 : 0;

    const pivotX = vw * 0.5 + shakeX;
    const pivotY = vh * 0.69 + shakeY;
    const eyeX = vw * 0.5;
    const eyeY = vh * 0.43;

    // Rotate world so camera.angle points straight UP (-Y)
    const viewRot = -camera.angle - Math.PI * 0.5;
    const cosR = Math.cos(viewRot);
    const sinR = Math.sin(viewRot);

    // 1. Background sky/ground fill
    ctx.fillStyle = pal.ground;
    ctx.fillRect(0, 0, vw, vh);

    // 2. Ground-plane world transform for roads, markings, skid marks, checkpoints
    ctx.save();
    ctx.translate(pivotX, pivotY);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.rotate(viewRot);
    ctx.translate(-camera.x, -camera.y);

    this.drawCrossStreets(ctx, track);
    this.drawMainRoad(ctx, track);
    this.drawIntersectionDetails(ctx, track, raceTime);
    this.drawCheckpoints(ctx, track, player.nextCheckpointIndex, raceTime);
    this.drawMagneticLaneGuide(ctx, track, player);
    this.drawSkidMarks(ctx, skids);

    ctx.restore();

    // 3. Headlight volumetric cones on asphalt (screen space, additive glow)
    this.drawAllHeadlights(
      ctx,
      track,
      player,
      playerCar,
      traffic,
      camera,
      pivotX,
      pivotY,
      cosR,
      sinR,
      viewRot,
      vw,
      vh
    );

    // 4. Collect & depth-sort vehicles by distance from eye (so higher/closer overlays cleanly)
    const cullRadius = Math.max(vw, vh) * 0.95;

    interface DrawCarItem {
      distSq: number;
      sx: number;
      sy: number;
      draw: () => void;
    }
    const carQueue: DrawCarItem[] = [];

    // Player car
    const pScreen = worldToScreen(player.x, player.y, camera, pivotX, pivotY, cosR, sinR);
    carQueue.push({
      distSq: (pScreen.x - eyeX) ** 2 + (pScreen.y - eyeY) ** 2,
      sx: pScreen.x,
      sy: pScreen.y,
      draw: () => {
        this.drawStackedCar(
          ctx,
          pScreen.x,
          pScreen.y,
          player.angle + viewRot,
          playerCar.length,
          playerCar.width,
          19,
          playerCar.colors.primary,
          playerCar.colors.secondary,
          playerCar.colors.accent,
          playerCar.colors.glass,
          playerCar.style,
          player.steerAngle,
          player.drifting && player.speed > 140,
          0,
          player.nitroActive,
          eyeX,
          eyeY,
          camera.zoom,
          pal.shadowColor,
          pal.shadowOffset,
          raceTime,
          true
        );
      },
    });

    // Civilian traffic cars
    for (const tCar of traffic) {
      const ts = worldToScreen(tCar.x, tCar.y, camera, pivotX, pivotY, cosR, sinR);
      if (
        ts.x < -140 ||
        ts.x > vw + 140 ||
        ts.y < -160 ||
        ts.y > vh + 160
      ) {
        continue;
      }
      const style: CarBodyStyle =
        tCar.kind === 'sports'
          ? 'tuner'
          : tCar.kind === 'truck'
          ? 'muscle'
          : 'coupe';

      carQueue.push({
        distSq: (ts.x - eyeX) ** 2 + (ts.y - eyeY) ** 2,
        sx: ts.x,
        sy: ts.y,
        draw: () => {
          this.drawTrafficStackedCar(
            ctx,
            ts.x,
            ts.y,
            tCar.angle + viewRot,
            tCar,
            style,
            eyeX,
            eyeY,
            camera.zoom,
            pal.shadowColor,
            pal.shadowOffset,
            raceTime
          );
        },
      });
    }

    // Painter's order: draw farthest cars from eye first
    carQueue.sort((a, b) => b.distSq - a.distSq);
    for (const item of carQueue) {
      item.draw();
    }

    // 5. Particles (smoke, sparks, nitro flames) in 2.5D extruded coordinates
    this.drawParticles(ctx, particles, camera, pivotX, pivotY, eyeX, eyeY, cosR, sinR);

    // 6. Radial-extruded 3D City Buildings (sorted farthest-from-eye first!)
    this.drawBuildings25D(
      ctx,
      track.buildings,
      camera,
      pivotX,
      pivotY,
      eyeX,
      eyeY,
      cosR,
      sinR,
      cullRadius,
      pal.shadowColor,
      pal.shadowOffset,
      raceTime
    );

    // 7. Ambient atmosphere & nitro speed lines
    if (pal.ambientOverlay) {
      ctx.fillStyle = pal.ambientOverlay;
      ctx.fillRect(0, 0, vw, vh);
    }

    if (player.nitroActive || player.speed > playerCar.maxSpeed * 1.05) {
      this.drawSpeedLines(ctx, vw, vh, player.nitroActive ? 1 : 0.45, raceTime);
    }

    // 8. World-anchored floating near-miss / bonus popups
    this.drawFloatingPopups(ctx, popups, camera, pivotX, pivotY, cosR, sinR);
  }

  private drawCrossStreets(ctx: CanvasRenderingContext2D, track: BuiltTrack): void {
    const pal = track.spec.palette;
    for (const inter of track.intersections) {
      ctx.save();
      ctx.translate(inter.center.x, inter.center.y);
      ctx.rotate(Math.atan2(inter.normal.y, inter.normal.x));

      const len = inter.extent * 2;
      const w = inter.halfWidth * 2;

      // Sidewalk & curb
      ctx.fillStyle = pal.sidewalk;
      ctx.fillRect(-inter.extent, -(inter.halfWidth + 24), len, w + 48);
      ctx.fillStyle = pal.curb;
      ctx.fillRect(-inter.extent, -(inter.halfWidth + 5), len, w + 10);

      // Asphalt
      ctx.fillStyle = pal.asphalt;
      ctx.fillRect(-inter.extent, -inter.halfWidth, len, w);

      // Center double line
      ctx.strokeStyle = pal.centerLine;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-inter.extent, -2.5);
      ctx.lineTo(inter.extent, -2.5);
      ctx.moveTo(-inter.extent, 2.5);
      ctx.lineTo(inter.extent, 2.5);
      ctx.stroke();

      ctx.restore();
    }
  }

  private drawMainRoad(ctx: CanvasRenderingContext2D, track: BuiltTrack): void {
    const pal = track.spec.palette;
    const hw = track.spec.roadHalfWidth;
    const samples = track.samples;

    const traceCenterPath = () => {
      ctx.beginPath();
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      }
      ctx.closePath();
    };

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Outer sidewalk
    traceCenterPath();
    ctx.strokeStyle = pal.sidewalk;
    ctx.lineWidth = hw * 2 + 54;
    ctx.stroke();

    // Raised curb rim
    traceCenterPath();
    ctx.strokeStyle = pal.curb;
    ctx.lineWidth = hw * 2 + 12;
    ctx.stroke();

    // Main asphalt
    traceCenterPath();
    ctx.strokeStyle = pal.asphalt;
    ctx.lineWidth = hw * 2;
    ctx.stroke();

    // Wet/sunset asphalt sheen strip
    traceCenterPath();
    ctx.strokeStyle = pal.asphaltSheen;
    ctx.lineWidth = hw * 1.4;
    ctx.stroke();

    // Road edge shoulder lines
    for (const side of [-1, 1]) {
      ctx.beginPath();
      const offset = side * (hw - 6);
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const px = s.x + s.nx * offset;
        const py = s.y + s.ny * offset;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([]);
      ctx.stroke();
    }

    // Dashed lane dividers at +54 and -54
    for (const laneDiv of [-54, 54]) {
      ctx.beginPath();
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const px = s.x + s.nx * laneDiv;
        const py = s.y + s.ny * laneDiv;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = pal.laneLine;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([22, 22]);
      ctx.stroke();
    }

    // Centerline double amber/yellow strip
    for (const off of [-2.8, 2.8]) {
      ctx.beginPath();
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const px = s.x + s.nx * off;
        const py = s.y + s.ny * off;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = pal.centerLine;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([]);
      ctx.stroke();
    }

    // Directional road arrows on forward lanes every ~650px
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    for (let i = 10; i < samples.length; i += 40) {
      const s = samples[i];
      for (const lane of [30, 78]) {
        ctx.save();
        ctx.translate(s.x + s.nx * lane, s.y + s.ny * lane);
        ctx.rotate(s.angle);
        ctx.beginPath();
        ctx.moveTo(14, 0);
        ctx.lineTo(-4, -9);
        ctx.lineTo(-1, -3);
        ctx.lineTo(-14, -3);
        ctx.lineTo(-14, 3);
        ctx.lineTo(-1, 3);
        ctx.lineTo(-4, 9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  private drawIntersectionDetails(
    ctx: CanvasRenderingContext2D,
    track: BuiltTrack,
    _raceTime: number
  ): void {
    const hw = track.spec.roadHalfWidth;
    for (const inter of track.intersections) {
      ctx.save();
      ctx.translate(inter.center.x, inter.center.y);
      ctx.rotate(Math.atan2(inter.tangent.y, inter.tangent.x));

      // Clear intersection box asphalt cleanly over centerlines
      ctx.fillStyle = track.spec.palette.asphalt;
      ctx.fillRect(-inter.halfWidth, -hw + 2, inter.halfWidth * 2, hw * 2 - 4);

      // Zebra crosswalks on main-road entry/exit
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      for (const sx of [-inter.halfWidth - 14, inter.halfWidth + 2]) {
        for (let y = -hw + 14; y < hw - 14; y += 18) {
          ctx.fillRect(sx, y, 12, 9);
        }
      }

      // Stop bar & live traffic signal glow
      const mainSignalColor =
        inter.signalState === 'main_green'
          ? '#22c55e'
          : inter.signalState === 'main_yellow'
          ? '#facc15'
          : '#ef4444';

      const crossSignalColor =
        inter.signalState === 'cross_green'
          ? '#22c55e'
          : inter.signalState === 'cross_yellow'
          ? '#facc15'
          : '#ef4444';

      // Main road glowing stop bar + side signal beacon
      ctx.fillStyle = mainSignalColor;
      ctx.fillRect(-inter.halfWidth - 20, 4, 4, hw - 10);
      ctx.fillRect(inter.halfWidth + 16, -hw + 6, 4, hw - 10);

      // Corner signal light indicators
      for (const [bx, by, col] of [
        [-inter.halfWidth - 10, hw + 10, mainSignalColor],
        [inter.halfWidth + 10, -hw - 10, mainSignalColor],
        [-inter.halfWidth - 10, -hw - 10, crossSignalColor],
        [inter.halfWidth + 10, hw + 10, crossSignalColor],
      ] as [number, number, string][]) {
        ctx.beginPath();
        ctx.arc(bx, by, 6, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
      }

      ctx.restore();
    }
  }

  private drawCheckpoints(
    ctx: CanvasRenderingContext2D,
    track: BuiltTrack,
    activeIndex: number,
    raceTime: number
  ): void {
    const pulse = 0.65 + 0.35 * Math.sin(raceTime * 7);

    for (const gate of track.checkpoints) {
      const isActive = gate.index === activeIndex;
      if (!isActive && !gate.isFinishLine) continue;

      ctx.save();
      ctx.translate(gate.center.x, gate.center.y);
      ctx.rotate(Math.atan2(gate.tangent.y, gate.tangent.x));

      const hw = gate.halfWidth - 6;

      if (gate.isFinishLine) {
        // Checkered finish strip
        const sq = 14;
        let idx = 0;
        for (let y = -hw; y < hw; y += sq) {
          for (let x = -sq; x < sq; x += sq) {
            ctx.fillStyle = (idx + Math.floor((x + sq) / sq)) % 2 === 0 ? '#f8fafc' : '#0f172a';
            ctx.fillRect(x, y, sq, Math.min(sq, hw - y));
          }
          idx++;
        }
      }

      if (isActive) {
        // Holographic laser gate bar across road
        const grad = ctx.createLinearGradient(-28, 0, 28, 0);
        const glowCol = gate.isFinishLine ? '250, 204, 21' : '34, 211, 238';
        grad.addColorStop(0, `rgba(${glowCol}, 0)`);
        grad.addColorStop(0.5, `rgba(${glowCol}, ${0.42 * pulse})`);
        grad.addColorStop(1, `rgba(${glowCol}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(-28, -hw, 56, hw * 2);

        ctx.strokeStyle = gate.isFinishLine ? '#fde047' : '#22d3ee';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(0, -hw);
        ctx.lineTo(0, hw);
        ctx.stroke();

        // Pylons on road edges
        for (const py of [-hw, hw]) {
          ctx.beginPath();
          ctx.arc(0, py, 9, 0, Math.PI * 2);
          ctx.fillStyle = gate.isFinishLine ? '#facc15' : '#06b6d4';
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  private drawMagneticLaneGuide(
    ctx: CanvasRenderingContext2D,
    track: BuiltTrack,
    player: PlayerState
  ): void {
    const isOncoming = player.laneIndex < 2;
    const baseColor = isOncoming ? '251, 146, 60' : '56, 189, 248';
    const steps = 12;
    const stepLen = 20;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash([12, 10]);

    for (let i = 0; i < steps; i++) {
      const s0 = player.trackS + i * stepLen;
      const s1 = s0 + stepLen;
      const p0 = track.sampleAt(s0);
      const p1 = track.sampleAt(s1);
      const alpha = (1 - i / steps) * 0.34;
      ctx.strokeStyle = `rgba(${baseColor}, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(p0.x + p0.nx * player.targetLateral, p0.y + p0.ny * player.targetLateral);
      ctx.lineTo(p1.x + p1.nx * player.targetLateral, p1.y + p1.ny * player.targetLateral);
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawSkidMarks(ctx: CanvasRenderingContext2D, skids: SkidMark[]): void {
    if (skids.length === 0) return;
    ctx.lineCap = 'round';
    for (const s of skids) {
      ctx.strokeStyle = `rgba(10, 10, 14, ${s.alpha.toFixed(2)})`;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
  }

  private drawAllHeadlights(
    ctx: CanvasRenderingContext2D,
    track: BuiltTrack,
    player: PlayerState,
    playerCar: CarSpec,
    traffic: TrafficCar[],
    camera: CameraState,
    pivotX: number,
    pivotY: number,
    cosR: number,
    sinR: number,
    viewRot: number,
    vw: number,
    vh: number
  ): void {
    const alpha = track.spec.palette.headlightAlpha;
    if (alpha <= 0.02) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const drawBeam = (sx: number, sy: number, screenAngle: number, len: number, wid: number, intensity: number) => {
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(screenAngle);
      ctx.scale(camera.zoom, camera.zoom);

      for (const offsetY of [-wid * 0.3, wid * 0.3]) {
        const grad = ctx.createLinearGradient(len * 0.45, offsetY, len * 0.45 + 175, offsetY);
        grad.addColorStop(0, `rgba(255, 248, 220, ${intensity})`);
        grad.addColorStop(1, 'rgba(255, 248, 220, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(len * 0.42, offsetY - 4);
        ctx.lineTo(len * 0.42 + 175, offsetY - 36);
        ctx.lineTo(len * 0.42 + 175, offsetY + 36);
        ctx.lineTo(len * 0.42, offsetY + 4);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    };

    const pScreen = worldToScreen(player.x, player.y, camera, pivotX, pivotY, cosR, sinR);
    drawBeam(pScreen.x, pScreen.y, player.angle + viewRot, playerCar.length, playerCar.width, alpha * 1.25);

    for (const tCar of traffic) {
      const ts = worldToScreen(tCar.x, tCar.y, camera, pivotX, pivotY, cosR, sinR);
      if (ts.x < -200 || ts.x > vw + 200 || ts.y < -220 || ts.y > vh + 220) continue;
      drawBeam(ts.x, ts.y, tCar.angle + viewRot, tCar.length, tCar.width, alpha * 0.65);
    }

    ctx.restore();
  }

  drawStackedCar(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    screenAngle: number,
    length: number,
    width: number,
    height: number,
    primary: string,
    secondary: string,
    accent: string,
    glass: string,
    style: CarBodyStyle,
    steerAngle: number,
    braking: boolean,
    blinkerDir: -1 | 0 | 1,
    nitroActive: boolean,
    eyeX: number,
    eyeY: number,
    zoom: number,
    shadowColor: string,
    shadowOffset: Vec2,
    time: number,
    isPlayer: boolean
  ): void {
    // Ground drop shadow
    ctx.save();
    ctx.translate(sx + shadowOffset.x * 0.38 * zoom, sy + shadowOffset.y * 0.38 * zoom);
    ctx.rotate(screenAngle);
    ctx.scale(zoom, zoom);
    ctx.fillStyle = shadowColor;
    drawRoundedRectPath(ctx, length + 4, width + 4, 6);
    ctx.fill();
    ctx.restore();

    // Layer 1: Tires & chassis undertray at z = 2.5
    const chassisPt = extrudeScreen({ x: sx, y: sy }, 2.5, eyeX, eyeY, zoom);
    ctx.save();
    ctx.translate(chassisPt.x, chassisPt.y);
    ctx.rotate(screenAngle);
    ctx.scale(zoom, zoom);

    // 4 protruding tires (front wheels visibly turn!)
    const wheelX = length * 0.31;
    const wheelY = width * 0.48;
    for (const wx of [-wheelX, wheelX]) {
      for (const wy of [-wheelY, wheelY]) {
        ctx.save();
        ctx.translate(wx, wy);
        if (wx > 0) ctx.rotate(steerAngle);
        ctx.fillStyle = '#090d16';
        ctx.fillRect(-5.5, -2.5, 11, 5);
        ctx.restore();
      }
    }

    ctx.fillStyle = '#0f172a';
    drawRoundedRectPath(ctx, length * 0.96, width * 0.92, 5);
    ctx.fill();
    ctx.restore();

    // Stacked body shell slices
    const bodySlices = [
      { z: 5.5, lScale: 1.0, wScale: 1.0, color: secondary },
      { z: 8.5, lScale: 0.98, wScale: 0.98, color: primary },
      { z: 11.5, lScale: 0.93, wScale: 0.93, color: primary },
    ];

    for (let i = 0; i < bodySlices.length; i++) {
      const sl = bodySlices[i];
      const pt = extrudeScreen({ x: sx, y: sy }, sl.z, eyeX, eyeY, zoom);
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(screenAngle);
      ctx.scale(zoom, zoom);

      const slLen = length * sl.lScale;
      const slWid = width * sl.wScale;
      ctx.fillStyle = sl.color;
      drawRoundedRectPath(ctx, slLen, slWid, 5);
      ctx.fill();

      // Top body slice details: stripes, headlights, taillights, blinkers
      if (i === bodySlices.length - 1) {
        if (style === 'muscle' || style === 'proto') {
          ctx.fillStyle = accent;
          ctx.fillRect(-slLen * 0.45, -2.6, slLen * 0.9, 1.8);
          ctx.fillRect(-slLen * 0.45, 0.8, slLen * 0.9, 1.8);
        } else if (style === 'tuner') {
          ctx.fillStyle = accent;
          ctx.fillRect(slLen * 0.08, -slWid * 0.42, slLen * 0.34, 2);
          ctx.fillRect(slLen * 0.08, slWid * 0.42 - 2, slLen * 0.34, 2);
        }

        // Front headlights
        ctx.fillStyle = '#fef9c3';
        ctx.fillRect(slLen * 0.45, -slWid * 0.38, 3, 4.5);
        ctx.fillRect(slLen * 0.45, slWid * 0.38 - 4.5, 3, 4.5);

        // Rear taillights
        ctx.fillStyle = braking ? '#ff2a55' : '#b91c1c';
        ctx.fillRect(-slLen * 0.49, -slWid * 0.38, 3, 5);
        ctx.fillRect(-slLen * 0.49, slWid * 0.38 - 5, 3, 5);

        // Blinker flash for lane-changing traffic
        if (blinkerDir !== 0 && Math.floor(time * 8) % 2 === 0) {
          ctx.fillStyle = '#fbbf24';
          const by = blinkerDir > 0 ? slWid * 0.38 - 4 : -slWid * 0.38;
          ctx.fillRect(-slLen * 0.48, by, 3.5, 4);
          ctx.fillRect(slLen * 0.43, by, 3.5, 4);
        }

        // Nitro glow bar on rear diffuser
        if (nitroActive) {
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(-slLen * 0.51, -slWid * 0.24, 3, slWid * 0.48);
        }
      }

      ctx.restore();
    }

    // Cabin / Greenhouse glass layer
    const cabinZ = height * 0.72;
    const cabinPt = extrudeScreen({ x: sx, y: sy }, cabinZ, eyeX, eyeY, zoom);
    ctx.save();
    ctx.translate(cabinPt.x, cabinPt.y);
    ctx.rotate(screenAngle);
    ctx.scale(zoom, zoom);

    ctx.fillStyle = glass;
    drawRoundedRectPath(ctx, length * 0.52, width * 0.78, 4);
    ctx.fill();
    ctx.restore();

    // Roof layer + Spoiler / Highlight
    const roofPt = extrudeScreen({ x: sx, y: sy }, height, eyeX, eyeY, zoom);
    ctx.save();
    ctx.translate(roofPt.x, roofPt.y);
    ctx.rotate(screenAngle);
    ctx.scale(zoom, zoom);

    ctx.fillStyle = primary;
    drawRoundedRectPath(ctx, length * 0.34, width * 0.7, 3);
    ctx.fill();

    // Specular highlight strip on roof
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    ctx.fillRect(-length * 0.12, -width * 0.26, length * 0.24, 2.2);

    // Rear wing spoiler on player & sports cars
    if (isPlayer || style === 'tuner' || style === 'proto') {
      ctx.fillStyle = secondary;
      ctx.fillRect(-length * 0.47, -width * 0.46, 5.5, width * 0.92);
      ctx.fillStyle = accent;
      ctx.fillRect(-length * 0.47, -width * 0.46, 2, width * 0.92);
    }

    ctx.restore();
  }

  private drawTrafficStackedCar(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    screenAngle: number,
    car: TrafficCar,
    style: CarBodyStyle,
    eyeX: number,
    eyeY: number,
    zoom: number,
    shadowColor: string,
    shadowOffset: Vec2,
    time: number
  ): void {
    if (car.kind === 'truck') {
      // Special 2.5D box truck: cab + tall cargo container!
      ctx.save();
      ctx.translate(sx + shadowOffset.x * 0.45 * zoom, sy + shadowOffset.y * 0.45 * zoom);
      ctx.rotate(screenAngle);
      ctx.scale(zoom, zoom);
      ctx.fillStyle = shadowColor;
      drawRoundedRectPath(ctx, car.length + 5, car.width + 4, 4);
      ctx.fill();
      ctx.restore();

      const steps = [4, 9, 14, 19, 24];
      for (let i = 0; i < steps.length; i++) {
        const pt = extrudeScreen({ x: sx, y: sy }, steps[i], eyeX, eyeY, zoom);
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(screenAngle);
        ctx.scale(zoom, zoom);

        // Cargo trailer box (rear 72%)
        ctx.fillStyle = i === steps.length - 1 ? '#e2e8f0' : car.bodyColor;
        ctx.fillRect(-car.length * 0.5, -car.width * 0.48, car.length * 0.72, car.width * 0.96);
        if (i === steps.length - 1) {
          ctx.strokeStyle = 'rgba(15,23,42,0.22)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(-car.length * 0.48, -car.width * 0.42, car.length * 0.68, car.width * 0.84);
        }

        // Front cab (front 25%)
        if (i < 4) {
          ctx.fillStyle = i === 3 ? '#0f172a' : car.accentColor;
          ctx.fillRect(car.length * 0.25, -car.width * 0.45, car.length * 0.24, car.width * 0.9);
        }

        if (i === 1) {
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(car.length * 0.47, -car.width * 0.36, 3, 4);
          ctx.fillRect(car.length * 0.47, car.width * 0.36 - 4, 3, 4);
          ctx.fillStyle = car.braking ? '#ff2a55' : '#b91c1c';
          ctx.fillRect(-car.length * 0.51, -car.width * 0.38, 3, 5);
          ctx.fillRect(-car.length * 0.51, car.width * 0.38 - 5, 3, 5);
        }

        ctx.restore();
      }
      return;
    }

    this.drawStackedCar(
      ctx,
      sx,
      sy,
      screenAngle,
      car.length,
      car.width,
      car.height,
      car.bodyColor,
      '#1e293b',
      car.accentColor,
      '#0f172a',
      style,
      0,
      car.braking,
      car.blinkerDir,
      false,
      eyeX,
      eyeY,
      zoom,
      shadowColor,
      shadowOffset,
      time,
      false
    );

    // Taxi roof sign
    if (car.kind === 'taxi') {
      const signPt = extrudeScreen({ x: sx, y: sy }, car.height + 3, eyeX, eyeY, zoom);
      ctx.save();
      ctx.translate(signPt.x, signPt.y);
      ctx.rotate(screenAngle);
      ctx.scale(zoom, zoom);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-2.5, -5.5, 5, 11);
      ctx.restore();
    }
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    particles: Particle[],
    camera: CameraState,
    pivotX: number,
    pivotY: number,
    eyeX: number,
    eyeY: number,
    cosR: number,
    sinR: number
  ): void {
    for (const p of particles) {
      const sp = worldToScreen(p.x, p.y, camera, pivotX, pivotY, cosR, sinR);
      const ep = extrudeScreen(sp, p.z, eyeX, eyeY, camera.zoom);
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = p.kind === 'smoke' ? alpha * 0.42 : alpha * 0.9;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(ep.x, ep.y, p.size * camera.zoom * (p.kind === 'smoke' ? 1.5 - alpha * 0.5 : 1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawBuildings25D(
    ctx: CanvasRenderingContext2D,
    buildings: BuildingBlock[],
    camera: CameraState,
    pivotX: number,
    pivotY: number,
    eyeX: number,
    eyeY: number,
    cosR: number,
    sinR: number,
    cullRadius: number,
    shadowColor: string,
    shadowOffset: Vec2,
    raceTime: number
  ): void {
    interface VisibleBuilding {
      b: BuildingBlock;
      base: ScreenPt[];
      roof: ScreenPt[];
      distSq: number;
    }

    const visible: VisibleBuilding[] = [];
    const cullSq = (cullRadius + 320) ** 2;

    for (const b of buildings) {
      const cx = b.x + b.w * 0.5;
      const cy = b.y + b.h * 0.5;
      const worldDistSq = (cx - camera.x) ** 2 + (cy - camera.y) ** 2;
      if (worldDistSq > cullSq / (camera.zoom * camera.zoom)) continue;

      const corners: Vec2[] = [
        { x: b.x, y: b.y },
        { x: b.x + b.w, y: b.y },
        { x: b.x + b.w, y: b.y + b.h },
        { x: b.x, y: b.y + b.h },
      ];

      const base = corners.map((c) => worldToScreen(c.x, c.y, camera, pivotX, pivotY, cosR, sinR));
      const roof = base.map((p) => extrudeScreen(p, b.height, eyeX, eyeY, camera.zoom));

      const centerScreen = worldToScreen(cx, cy, camera, pivotX, pivotY, cosR, sinR);
      const distSq = (centerScreen.x - eyeX) ** 2 + (centerScreen.y - eyeY) ** 2;

      visible.push({ b, base, roof, distSq });
    }

    // Painter's algorithm: farthest buildings from screen camera eye drawn first
    visible.sort((a, b) => b.distSq - a.distSq);

    // Ground shadows first
    ctx.fillStyle = shadowColor;
    for (const item of visible) {
      const sOffX = shadowOffset.x * (item.b.height / 140) * camera.zoom;
      const sOffY = shadowOffset.y * (item.b.height / 140) * camera.zoom;
      ctx.beginPath();
      ctx.moveTo(item.base[0].x + sOffX, item.base[0].y + sOffY);
      for (let i = 1; i < 4; i++) {
        ctx.lineTo(item.base[i].x + sOffX, item.base[i].y + sOffY);
      }
      ctx.closePath();
      ctx.fill();
    }

    for (const item of visible) {
      const { b, base, roof } = item;

      // Determine visible side walls (faces pointing toward camera eye)
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        const p0 = base[i];
        const p1 = base[j];
        const ex = p1.x - p0.x;
        const ey = p1.y - p0.y;
        // Outward normal for clockwise base corners in screen space
        const nx = ey;
        const ny = -ex;
        const midX = (p0.x + p1.x) * 0.5;
        const midY = (p0.y + p1.y) * 0.5;
        // Note: check winding sign dynamically using center of polygon
        const centerX = (base[0].x + base[2].x) * 0.5;
        const centerY = (base[0].y + base[2].y) * 0.5;
        const toMidX = midX - centerX;
        const toMidY = midY - centerY;
        const outDot = nx * toMidX + ny * toMidY;
        const outNx = outDot >= 0 ? nx : -nx;
        const outNy = outDot >= 0 ? ny : -ny;

        const toEyeX = eyeX - midX;
        const toEyeY = eyeY - midY;

        if (outNx * toEyeX + outNy * toEyeY > 0) {
          const r0 = roof[i];
          const r1 = roof[j];

          // Shade facade based on orientation
          const lightDot = (outNx * -0.6 + outNy * -0.8) / Math.max(1, Math.hypot(outNx, outNy));
          ctx.fillStyle = lightDot > 0.1 ? b.wallColor : '#0c1220';

          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.lineTo(r1.x, r1.y);
          ctx.lineTo(r0.x, r0.y);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = 'rgba(255,255,255,0.06)';
          ctx.lineWidth = 1;
          ctx.stroke();

          // Lit window strips along facade
          const floors = b.style === 'warehouse' ? 2 : Math.min(6, Math.max(2, Math.floor(b.height / 36)));
          ctx.strokeStyle = b.windowColor;
          ctx.globalAlpha = b.style === 'warehouse' ? 0.25 : 0.45;
          ctx.lineWidth = Math.max(1.2, 2.2 * camera.zoom);
          for (let f = 1; f < floors; f++) {
            const t = f / floors;
            const lx0 = p0.x + (r0.x - p0.x) * t;
            const ly0 = p0.y + (r0.y - p0.y) * t;
            const lx1 = p1.x + (r1.x - p1.x) * t;
            const ly1 = p1.y + (r1.y - p1.y) * t;
            ctx.beginPath();
            ctx.setLineDash([4 * camera.zoom, 6 * camera.zoom]);
            ctx.moveTo(lx0 + (lx1 - lx0) * 0.08, ly0 + (ly1 - ly0) * 0.08);
            ctx.lineTo(lx0 + (lx1 - lx0) * 0.92, ly0 + (ly1 - ly0) * 0.92);
            ctx.stroke();
          }
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }

      // Rooftop polygon
      ctx.beginPath();
      ctx.moveTo(roof[0].x, roof[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(roof[i].x, roof[i].y);
      ctx.closePath();
      ctx.fillStyle = b.roofColor;
      ctx.fill();

      // Roof parapet rim
      ctx.strokeStyle = b.neonColor ?? 'rgba(255,255,255,0.16)';
      ctx.lineWidth = b.neonColor ? 2.2 : 1.4;
      ctx.stroke();

      // Inner roof detail (AC box or Helipad)
      const rcX = (roof[0].x + roof[2].x) * 0.5;
      const rcY = (roof[0].y + roof[2].y) * 0.5;
      if (b.hasHelipad) {
        ctx.save();
        ctx.translate(rcX, rcY);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 18 * camera.zoom, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(250, 204, 21, 0.55)';
        ctx.font = `bold ${Math.round(16 * camera.zoom)}px system-ui`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('H', 0, 1);
        ctx.restore();
      } else if (b.neonColor) {
        const pulse = 0.5 + 0.5 * Math.sin(raceTime * 3 + b.seed);
        ctx.fillStyle = b.neonColor;
        ctx.globalAlpha = 0.25 + 0.25 * pulse;
        ctx.beginPath();
        ctx.arc(rcX, rcY, 6 * camera.zoom, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawSpeedLines(
    ctx: CanvasRenderingContext2D,
    vw: number,
    vh: number,
    strength: number,
    time: number
  ): void {
    ctx.save();
    ctx.strokeStyle = `rgba(186, 230, 253, ${0.22 * strength})`;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 14; i++) {
      const seed = (i * 197 + Math.floor(time * 24) * 31) % 1000;
      const side = i % 2 === 0 ? 1 : -1;
      const x = side < 0 ? (seed % 58) + 6 : vw - ((seed % 58) + 6);
      const y = ((seed * 7 + time * 980) % (vh + 120)) - 60;
      const len = 36 + (seed % 45);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + len);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFloatingPopups(
    ctx: CanvasRenderingContext2D,
    popups: FloatingText[],
    camera: CameraState,
    pivotX: number,
    pivotY: number,
    cosR: number,
    sinR: number
  ): void {
    ctx.save();
    ctx.textAlign = 'center';
    for (const p of popups) {
      const sp = worldToScreen(p.x, p.y, camera, pivotX, pivotY, cosR, sinR);
      const progress = 1 - p.life / p.maxLife;
      const yOff = -progress * 44;
      const alpha = p.life < 0.25 ? p.life / 0.25 : 1;

      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.font = `900 ${Math.round(16 * p.scale)}px system-ui, -apple-system, sans-serif`;
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.85)';
      ctx.lineWidth = 4;
      ctx.strokeText(p.text, sp.x, sp.y + yOff);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, sp.x, sp.y + yOff);

      if (p.subtext) {
        ctx.font = `700 11px system-ui, -apple-system, sans-serif`;
        ctx.strokeText(p.subtext, sp.x, sp.y + yOff + 15);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(p.subtext, sp.x, sp.y + yOff + 15);
      }
    }
    ctx.restore();
  }

  renderMinimap(
    ctx: CanvasRenderingContext2D,
    size: number,
    track: BuiltTrack,
    player: PlayerState,
    traffic: TrafficCar[]
  ): void {
    ctx.clearRect(0, 0, size, size);

    // Find tight bounding box of samples
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const s of track.samples) {
      if (s.x < minX) minX = s.x;
      if (s.y < minY) minY = s.y;
      if (s.x > maxX) maxX = s.x;
      if (s.y > maxY) maxY = s.y;
    }

    const pad = 10;
    const span = Math.max(maxX - minX, maxY - minY, 1);
    const scale = (size - pad * 2) / span;
    const offX = (size - (maxX - minX) * scale) * 0.5;
    const offY = (size - (maxY - minY) * scale) * 0.5;

    const mapPt = (wx: number, wy: number) => ({
      x: offX + (wx - minX) * scale,
      y: offY + (wy - minY) * scale,
    });

    // Track loop outline
    ctx.beginPath();
    for (let i = 0; i < track.samples.length; i += 2) {
      const p = mapPt(track.samples[i].x, track.samples[i].y);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Traffic dots
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    for (const c of traffic) {
      const p = mapPt(c.x, c.y);
      ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
    }

    // Active checkpoint pulse
    const gate = track.checkpoints[player.nextCheckpointIndex];
    if (gate) {
      const gp = mapPt(gate.center.x, gate.center.y);
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = gate.isFinishLine ? '#facc15' : '#22d3ee';
      ctx.fill();
    }

    // Player dot
    const pp = mapPt(player.x, player.y);
    ctx.beginPath();
    ctx.arc(pp.x, pp.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fb7185';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

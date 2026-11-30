import './style.css';
import { CARS, getCarById } from './data/cars.ts';
import { CIRCUITS, getCircuitById } from './data/circuits.ts';
import { SoundEngine } from './engine/audio.ts';
import {
  createInitialPlayer,
  normalizeAngle,
  stepPlayerPhysics,
} from './engine/physics.ts';
import { Renderer25D } from './engine/renderer25d.ts';
import { BuiltTrack } from './engine/track.ts';
import { TrafficManager } from './engine/traffic.ts';
import {
  applyRaceResult,
  computeMedal,
  loadSaveData,
  persistSaveData,
} from './storage.ts';
import type {
  CameraState,
  FloatingText,
  InputState,
  Particle,
  PlayerState,
  RaceResult,
  SaveData,
  SkidMark,
} from './types.ts';

type GameScreen = 'menu' | 'countdown' | 'racing' | 'paused' | 'result';

class ApexRushApp {
  private save: SaveData = loadSaveData();
  private screen: GameScreen = 'menu';
  private garageOpen = false;
  private garageCarId: string = this.save.selectedCarId;

  private sound = new SoundEngine();
  private renderer = new Renderer25D();

  private track: BuiltTrack;
  private traffic: TrafficManager;
  private player: PlayerState;
  private camera: CameraState;
  private skids: SkidMark[] = [];
  private particles: Particle[] = [];
  private popups: FloatingText[] = [];

  private input: InputState = {
    steerLeft: false,
    steerRight: false,
    laneDeltaQueue: 0,
    drift: false,
    nitro: false,
    touchZones: { leftActive: false, rightActive: false },
  };
  private keyState = new Set<string>();
  private leftPointers = new Set<number>();
  private rightPointers = new Set<number>();
  private driftPointers = new Set<number>();
  private nitroPointers = new Set<number>();

  private raceTime = 0;
  private timeRemaining = 28;
  private countdownTimer = 3.2;
  private lastCountdownStep = 4;
  private attractS = 0;
  private lastFrameMs = performance.now();

  // DOM elements
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private garageCanvas!: HTMLCanvasElement;
  private garageCtx!: CanvasRenderingContext2D;

  private menuScreenEl!: HTMLElement;
  private creditsEl!: HTMLElement;
  private circuitListEl!: HTMLElement;
  private selectedCarLabelEl!: HTMLElement;
  private muteBtnMenuEl!: HTMLButtonElement;
  private muteBtnHudEl!: HTMLButtonElement;

  private garageSheetEl!: HTMLElement;
  private garageTabsEl!: HTMLElement;
  private garageCarNameEl!: HTMLElement;
  private garageCarTagEl!: HTMLElement;
  private garageStatsEl!: HTMLElement;
  private garageActionBtnEl!: HTMLButtonElement;

  private hudLayerEl!: HTMLElement;
  private steerZonesEl!: HTMLElement;
  private steerLeftEl!: HTMLElement;
  private steerRightEl!: HTMLElement;
  private driftPadEl!: HTMLElement;
  private nitroPadEl!: HTMLElement;
  private timerValueEl!: HTMLElement;
  private timerSubEl!: HTMLElement;
  private scorePillEl!: HTMLElement;
  private comboBannerEl!: HTMLElement;
  private turnCalloutEl!: HTMLElement;
  private speedNumEl!: HTMLElement;
  private nitroFillEl!: HTMLElement;
  private lanePipsEl!: HTMLElement;
  private countdownOverlayEl!: HTMLElement;
  private countdownTextEl!: HTMLElement;

  private pauseModalEl!: HTMLElement;
  private resultModalEl!: HTMLElement;
  private resultBadgeEl!: HTMLElement;
  private resultTitleEl!: HTMLElement;
  private resultStatsEl!: HTMLElement;
  private resultNextBtnEl!: HTMLButtonElement;

  constructor() {
    this.sound.setMuted(this.save.muted);
    const circuit = getCircuitById(this.save.selectedCircuitId);
    const car = getCarById(this.save.selectedCarId);
    this.track = new BuiltTrack(circuit);
    this.traffic = new TrafficManager(this.track);
    this.player = createInitialPlayer(this.track, car);
    this.camera = {
      x: this.player.x,
      y: this.player.y,
      angle: this.player.angle,
      zoom: 0.96,
      shake: 0,
    };

    this.mountDOM();
    this.bindEvents();
    this.refreshMenuUI();
    this.resizeCanvases();
    requestAnimationFrame((t) => this.loop(t));
  }

  private mountDOM(): void {
    const app = document.getElementById('app');
    if (!app) throw new Error('#app container missing');

    app.innerHTML = `
      <div class="phone-shell">
        <canvas id="game-canvas"></canvas>

        <!-- Menu Screen -->
        <div id="menu-screen" class="menu-screen">
          <div class="menu-topbar">
            <div class="brand-lockup">
              <h1 class="brand-title">APEX <span>RUSH</span></h1>
              <div class="brand-sub">2.5D Street Traffic Attack • BETA</div>
            </div>
            <div class="topbar-actions">
              <div id="credits-pill" class="credits-pill">150 CR</div>
              <button id="mute-btn-menu" class="icon-btn" title="Toggle Sound">🔊</button>
            </div>
          </div>

          <div class="menu-bottom">
            <div class="section-label">Select City Circuit</div>
            <div id="circuit-list" class="circuit-list"></div>
            <div class="menu-cta-row">
              <button id="open-garage-btn" class="btn btn-secondary">
                <span>GARAGE</span>
                <small id="selected-car-label">APEX COUPÉ</small>
              </button>
              <button id="race-now-btn" class="btn btn-primary">
                <span>RACE NOW</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Garage Sheet -->
        <div id="garage-sheet-backdrop" class="sheet-backdrop hidden">
          <div class="garage-sheet">
            <div class="sheet-header">
              <h2 class="sheet-title">GARAGE</h2>
              <button id="close-garage-btn" class="icon-btn">✕</button>
            </div>
            <div class="garage-preview-box">
              <canvas id="garage-canvas"></canvas>
            </div>
            <div id="garage-car-tabs" class="garage-car-tabs"></div>
            <div class="car-details">
              <div style="display:flex;justify-content:space-between;align-items:baseline;">
                <strong id="garage-car-name" style="font-size:16px;letter-spacing:0.04em;"></strong>
                <span id="garage-car-tag" class="car-tagline"></span>
              </div>
              <div id="garage-stats" class="stat-grid"></div>
            </div>
            <button id="garage-action-btn" class="btn btn-primary" style="width:100%;">SELECT CAR</button>
          </div>
        </div>

        <!-- In-Race Touch Steering Zones -->
        <div id="steer-zones" class="steer-zones hidden">
          <div id="steer-left-zone" class="steer-zone left">
            <span class="steer-chevron">‹</span>
          </div>
          <div id="steer-right-zone" class="steer-zone right">
            <span class="steer-chevron">›</span>
          </div>
        </div>

        <!-- In-Race HUD -->
        <div id="hud-layer" class="hud-layer hidden">
          <div>
            <div class="hud-top">
              <div class="minimap-wrap">
                <canvas id="minimap-canvas"></canvas>
              </div>

              <div class="timer-cluster">
                <div id="timer-value" class="timer-value">28.0</div>
                <div id="timer-sub" class="timer-sub">LAP 1/2 • CP 1/6</div>
              </div>

              <div class="hud-top-right">
                <div class="hud-btn-row">
                  <button id="mute-btn-hud" class="icon-btn" title="Sound">🔊</button>
                  <button id="pause-btn" class="icon-btn" title="Pause">❚❚</button>
                </div>
                <div id="score-pill" class="score-pill">0 PTS</div>
              </div>
            </div>

            <div style="display:flex;flex-direction:column;align-items:center;">
              <div id="combo-banner" class="combo-banner hidden">WEAVE x2</div>
              <div id="turn-callout" class="turn-callout hidden">SHARP RIGHT</div>
            </div>
          </div>

          <div class="hud-bottom">
            <button id="drift-pad" class="action-pad drift">
              <span>BRAKE</span>
              <small>SLOW</small>
            </button>

            <div class="telemetry-box">
              <div class="speed-readout">
                <span id="speed-num" class="speed-num">0</span>
                <span class="speed-unit">KM/H</span>
              </div>
              <div class="nitro-track">
                <div id="nitro-fill" class="nitro-fill" style="width:55%;"></div>
              </div>
              <div id="lane-pips" class="lane-pips">
                <span class="lane-pip"></span>
                <span class="lane-pip"></span>
                <span class="lane-pip active-fwd"></span>
                <span class="lane-pip"></span>
              </div>
            </div>

            <button id="nitro-pad" class="action-pad nitro">
              <span>NITRO</span>
              <small>BOOST</small>
            </button>
          </div>
        </div>

        <!-- Countdown Overlay -->
        <div id="countdown-overlay" class="countdown-overlay hidden">
          <div id="countdown-text" class="countdown-text">3</div>
        </div>

        <!-- Pause Modal -->
        <div id="pause-modal" class="modal-overlay hidden">
          <div class="modal-card">
            <h2 class="result-title">PAUSED</h2>
            <div class="modal-actions">
              <button id="resume-btn" class="btn btn-primary">RESUME RACE</button>
              <button id="restart-btn" class="btn btn-secondary">RESTART CIRCUIT</button>
              <button id="quit-btn" class="btn btn-secondary">EXIT TO MENU</button>
            </div>
          </div>
        </div>

        <!-- Result Modal -->
        <div id="result-modal" class="modal-overlay hidden">
          <div class="modal-card">
            <div id="result-badge" class="result-badge medal-GOLD">GOLD MEDAL</div>
            <h2 id="result-title" class="result-title">CIRCUIT CLEARED</h2>
            <div id="result-stats" class="result-stats"></div>
            <div class="modal-actions">
              <button id="result-next-btn" class="btn btn-primary">RACE AGAIN</button>
              <button id="result-menu-btn" class="btn btn-secondary">CIRCUIT SELECT</button>
            </div>
          </div>
        </div>
      </div>

      <div class="desktop-hint">
        <span><kbd>←</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>D</kbd> Switch Lane</span>
        <span><kbd>Space</kbd> Brake</span>
        <span><kbd>Shift</kbd> or <kbd>W</kbd> Nitro</span>
        <span><kbd>P</kbd> Pause</span>
      </div>
    `;

    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.garageCanvas = document.getElementById('garage-canvas') as HTMLCanvasElement;
    this.garageCtx = this.garageCanvas.getContext('2d')!;

    this.menuScreenEl = document.getElementById('menu-screen')!;
    this.creditsEl = document.getElementById('credits-pill')!;
    this.circuitListEl = document.getElementById('circuit-list')!;
    this.selectedCarLabelEl = document.getElementById('selected-car-label')!;
    this.muteBtnMenuEl = document.getElementById('mute-btn-menu') as HTMLButtonElement;
    this.muteBtnHudEl = document.getElementById('mute-btn-hud') as HTMLButtonElement;

    this.garageSheetEl = document.getElementById('garage-sheet-backdrop')!;
    this.garageTabsEl = document.getElementById('garage-car-tabs')!;
    this.garageCarNameEl = document.getElementById('garage-car-name')!;
    this.garageCarTagEl = document.getElementById('garage-car-tag')!;
    this.garageStatsEl = document.getElementById('garage-stats')!;
    this.garageActionBtnEl = document.getElementById('garage-action-btn') as HTMLButtonElement;

    this.hudLayerEl = document.getElementById('hud-layer')!;
    this.steerZonesEl = document.getElementById('steer-zones')!;
    this.steerLeftEl = document.getElementById('steer-left-zone')!;
    this.steerRightEl = document.getElementById('steer-right-zone')!;
    this.driftPadEl = document.getElementById('drift-pad')!;
    this.nitroPadEl = document.getElementById('nitro-pad')!;
    this.timerValueEl = document.getElementById('timer-value')!;
    this.timerSubEl = document.getElementById('timer-sub')!;
    this.scorePillEl = document.getElementById('score-pill')!;
    this.comboBannerEl = document.getElementById('combo-banner')!;
    this.turnCalloutEl = document.getElementById('turn-callout')!;
    this.speedNumEl = document.getElementById('speed-num')!;
    this.nitroFillEl = document.getElementById('nitro-fill')!;
    this.lanePipsEl = document.getElementById('lane-pips')!;
    this.countdownOverlayEl = document.getElementById('countdown-overlay')!;
    this.countdownTextEl = document.getElementById('countdown-text')!;

    this.pauseModalEl = document.getElementById('pause-modal')!;
    this.resultModalEl = document.getElementById('result-modal')!;
    this.resultBadgeEl = document.getElementById('result-badge')!;
    this.resultTitleEl = document.getElementById('result-title')!;
    this.resultStatsEl = document.getElementById('result-stats')!;
    this.resultNextBtnEl = document.getElementById('result-next-btn') as HTMLButtonElement;
  }

  private queueLaneSwitch(delta: -1 | 1): void {
    if (this.screen !== 'racing') return;
    this.input.laneDeltaQueue = Math.max(-3, Math.min(3, this.input.laneDeltaQueue + delta));
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.resizeCanvases());

    const unlockAudio = () => this.sound.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });

    // Menu actions
    document.getElementById('race-now-btn')!.addEventListener('click', () => {
      this.sound.unlock();
      this.startRace();
    });

    document.getElementById('open-garage-btn')!.addEventListener('click', () => {
      this.garageOpen = true;
      this.garageCarId = this.save.selectedCarId;
      this.garageSheetEl.classList.remove('hidden');
      this.resizeCanvases();
      this.refreshGarageUI();
    });

    document.getElementById('close-garage-btn')!.addEventListener('click', () => {
      this.garageOpen = false;
      this.garageSheetEl.classList.add('hidden');
    });

    this.garageActionBtnEl.addEventListener('click', () => this.handleGarageAction());

    const toggleMute = () => {
      this.save.muted = !this.save.muted;
      this.sound.setMuted(this.save.muted);
      persistSaveData(this.save);
      this.updateMuteButtons();
    };
    this.muteBtnMenuEl.addEventListener('click', toggleMute);
    this.muteBtnHudEl.addEventListener('click', toggleMute);

    // Pause / Result actions
    document.getElementById('pause-btn')!.addEventListener('click', () => this.togglePause());
    document.getElementById('resume-btn')!.addEventListener('click', () => this.togglePause());
    document.getElementById('restart-btn')!.addEventListener('click', () => this.startRace());
    document.getElementById('quit-btn')!.addEventListener('click', () => this.exitToMenu());

    this.resultNextBtnEl.addEventListener('click', () => this.startRace());
    document.getElementById('result-menu-btn')!.addEventListener('click', () => this.exitToMenu());

    // Multi-touch lane switch zones & brake/nitro pads
    const bindHold = (
      el: HTMLElement,
      set: Set<number>,
      onUpdate: () => void,
      onPress?: () => void
    ) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        set.add(e.pointerId);
        onPress?.();
        onUpdate();
      });
      const release = (e: PointerEvent) => {
        set.delete(e.pointerId);
        onUpdate();
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', release);
    };

    bindHold(
      this.steerLeftEl,
      this.leftPointers,
      () => this.syncInputs(),
      () => this.queueLaneSwitch(-1)
    );
    bindHold(
      this.steerRightEl,
      this.rightPointers,
      () => this.syncInputs(),
      () => this.queueLaneSwitch(1)
    );
    bindHold(this.driftPadEl, this.driftPointers, () => this.syncInputs());
    bindHold(this.nitroPadEl, this.nitroPointers, () => this.syncInputs());

    // Keyboard controls
    window.addEventListener('keydown', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.code === 'KeyP' || e.code === 'Escape') {
        if (this.screen === 'racing' || this.screen === 'paused') {
          this.togglePause();
        }
        return;
      }
      if (!e.repeat) {
        if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
          this.queueLaneSwitch(-1);
        } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
          this.queueLaneSwitch(1);
        }
      }
      this.keyState.add(e.code);
      this.syncInputs();
    });

    window.addEventListener('keyup', (e) => {
      this.keyState.delete(e.code);
      this.syncInputs();
    });

    window.addEventListener('blur', () => {
      this.keyState.clear();
      this.leftPointers.clear();
      this.rightPointers.clear();
      this.driftPointers.clear();
      this.nitroPointers.clear();
      this.syncInputs();
    });
  }

  private syncInputs(): void {
    const kLeft = this.keyState.has('ArrowLeft') || this.keyState.has('KeyA');
    const kRight = this.keyState.has('ArrowRight') || this.keyState.has('KeyD');
    const kDrift =
      this.keyState.has('Space') ||
      this.keyState.has('ArrowDown') ||
      this.keyState.has('KeyS');
    const kNitro =
      this.keyState.has('ShiftLeft') ||
      this.keyState.has('ShiftRight') ||
      this.keyState.has('ArrowUp') ||
      this.keyState.has('KeyW');

    this.input.touchZones.leftActive = this.leftPointers.size > 0;
    this.input.touchZones.rightActive = this.rightPointers.size > 0;

    this.input.steerLeft = kLeft || this.input.touchZones.leftActive;
    this.input.steerRight = kRight || this.input.touchZones.rightActive;
    this.input.drift = kDrift || this.driftPointers.size > 0;
    this.input.nitro = kNitro || this.nitroPointers.size > 0;

    this.steerLeftEl.classList.toggle('active', this.input.steerLeft);
    this.steerRightEl.classList.toggle('active', this.input.steerRight);
    this.driftPadEl.classList.toggle('active', this.input.drift);
    this.nitroPadEl.classList.toggle('active', this.input.nitro);
  }

  private resizeCanvases(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const mSize = 72;
    this.minimapCanvas.width = Math.round(mSize * dpr);
    this.minimapCanvas.height = Math.round(mSize * dpr);
    this.minimapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const gRect = this.garageCanvas.getBoundingClientRect();
    if (gRect.width > 0 && gRect.height > 0) {
      this.garageCanvas.width = Math.round(gRect.width * dpr);
      this.garageCanvas.height = Math.round(gRect.height * dpr);
      this.garageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private updateMuteButtons(): void {
    const icon = this.save.muted ? '🔇' : '🔊';
    this.muteBtnMenuEl.textContent = icon;
    this.muteBtnHudEl.textContent = icon;
  }

  private refreshMenuUI(): void {
    this.creditsEl.textContent = `${this.save.credits} CR`;
    const selectedCar = getCarById(this.save.selectedCarId);
    this.selectedCarLabelEl.textContent = selectedCar.name;
    this.updateMuteButtons();

    this.circuitListEl.innerHTML = '';
    for (const c of CIRCUITS) {
      const prog = this.save.circuits[c.id] ?? { bestTime: null, bestScore: 0, medal: 'NONE' };
      const btn = document.createElement('button');
      btn.className = `circuit-card ${this.save.selectedCircuitId === c.id ? 'active' : ''}`;
      const bestLabel = prog.bestTime !== null ? `${prog.bestTime.toFixed(2)}s` : `--.--s`;
      const medalLabel = prog.medal === 'NONE' ? 'NO MEDAL' : prog.medal;

      btn.innerHTML = `
        <div>
          <div class="circuit-name">${c.name}</div>
          <div class="circuit-meta">
            <span class="diff-badge diff-${c.difficulty}">${c.difficulty}</span>
            <span>${c.district}</span>
          </div>
        </div>
        <div class="circuit-right">
          <span class="medal-tag medal-${prog.medal}">${medalLabel}</span>
          <div class="best-time">${bestLabel}</div>
        </div>
      `;

      btn.addEventListener('click', () => {
        this.save.selectedCircuitId = c.id;
        persistSaveData(this.save);
        this.loadCircuitPreview(c.id);
        this.refreshMenuUI();
      });

      this.circuitListEl.appendChild(btn);
    }
  }

  private loadCircuitPreview(circuitId: string): void {
    const circuit = getCircuitById(circuitId);
    const car = getCarById(this.save.selectedCarId);
    this.track = new BuiltTrack(circuit);
    this.traffic = new TrafficManager(this.track);
    this.player = createInitialPlayer(this.track, car);
    this.skids = [];
    this.particles = [];
    this.popups = [];
  }

  private refreshGarageUI(): void {
    const car = getCarById(this.garageCarId);
    const unlocked = this.save.unlockedCars.includes(car.id);
    const equipped = this.save.selectedCarId === car.id;

    this.garageTabsEl.innerHTML = '';
    for (const c of CARS) {
      const btn = document.createElement('button');
      btn.className = `car-tab ${c.id === this.garageCarId ? 'active' : ''}`;
      const isOwned = this.save.unlockedCars.includes(c.id);
      btn.textContent = isOwned ? c.name.split(' ')[0] : `🔒 ${c.name.split(' ')[0]}`;
      btn.addEventListener('click', () => {
        this.garageCarId = c.id;
        this.refreshGarageUI();
      });
      this.garageTabsEl.appendChild(btn);
    }

    this.garageCarNameEl.textContent = car.name;
    this.garageCarTagEl.textContent = car.tagline;

    const stats: [string, number][] = [
      ['SPEED', car.statsDisplay.speed],
      ['HANDLING', car.statsDisplay.handling],
      ['DRIFT', car.statsDisplay.drift],
      ['NITRO', car.statsDisplay.nitro],
    ];
    this.garageStatsEl.innerHTML = stats
      .map(
        ([label, val]) => `
        <div class="stat-row">
          <div class="stat-label-row"><span>${label}</span><span>${val}</span></div>
          <div class="stat-bar"><div class="stat-fill" style="width:${val}%"></div></div>
        </div>
      `
      )
      .join('');

    if (equipped) {
      this.garageActionBtnEl.textContent = 'EQUIPPED';
      this.garageActionBtnEl.disabled = true;
      this.garageActionBtnEl.style.opacity = '0.65';
    } else if (unlocked) {
      this.garageActionBtnEl.textContent = 'SELECT CAR';
      this.garageActionBtnEl.disabled = false;
      this.garageActionBtnEl.style.opacity = '1';
    } else {
      const canAfford = this.save.credits >= car.price;
      this.garageActionBtnEl.textContent = canAfford
        ? `UNLOCK FOR ${car.price} CR`
        : `NEED ${car.price} CR`;
      this.garageActionBtnEl.disabled = !canAfford;
      this.garageActionBtnEl.style.opacity = canAfford ? '1' : '0.45';
    }
  }

  private handleGarageAction(): void {
    const car = getCarById(this.garageCarId);
    const unlocked = this.save.unlockedCars.includes(car.id);

    if (!unlocked) {
      if (this.save.credits < car.price) return;
      this.save.credits -= car.price;
      this.save.unlockedCars = [...this.save.unlockedCars, car.id];
    }

    this.save.selectedCarId = car.id;
    persistSaveData(this.save);
    this.refreshGarageUI();
    this.refreshMenuUI();
  }

  private startRace(): void {
    const circuit = getCircuitById(this.save.selectedCircuitId);
    const car = getCarById(this.save.selectedCarId);
    this.track = new BuiltTrack(circuit);
    this.traffic = new TrafficManager(this.track);
    this.player = createInitialPlayer(this.track, car);
    this.camera = {
      x: this.player.x,
      y: this.player.y,
      angle: this.player.angle,
      zoom: 0.98,
      shake: 0,
    };
    this.skids = [];
    this.particles = [];
    this.popups = [];

    this.raceTime = 0;
    this.timeRemaining = circuit.startTime;
    this.countdownTimer = 2.6;
    this.lastCountdownStep = 4;
    this.input.laneDeltaQueue = 0;

    this.screen = 'countdown';
    this.garageOpen = false;
    this.menuScreenEl.classList.add('hidden');
    this.garageSheetEl.classList.add('hidden');
    this.pauseModalEl.classList.add('hidden');
    this.resultModalEl.classList.add('hidden');
    this.hudLayerEl.classList.remove('hidden');
    this.steerZonesEl.classList.remove('hidden');
    this.countdownOverlayEl.classList.remove('hidden');
    this.resizeCanvases();
  }

  private togglePause(): void {
    if (this.screen === 'racing') {
      this.screen = 'paused';
      this.pauseModalEl.classList.remove('hidden');
      this.sound.silenceContinuous();
    } else if (this.screen === 'paused') {
      this.screen = 'racing';
      this.pauseModalEl.classList.add('hidden');
      this.lastFrameMs = performance.now();
    }
  }

  private exitToMenu(): void {
    this.screen = 'menu';
    this.sound.silenceContinuous();
    this.hudLayerEl.classList.add('hidden');
    this.steerZonesEl.classList.add('hidden');
    this.countdownOverlayEl.classList.add('hidden');
    this.pauseModalEl.classList.add('hidden');
    this.resultModalEl.classList.add('hidden');
    this.menuScreenEl.classList.remove('hidden');
    this.loadCircuitPreview(this.save.selectedCircuitId);
    this.refreshMenuUI();
  }

  private finishRace(won: boolean): void {
    this.screen = 'result';
    this.sound.silenceContinuous();
    this.steerZonesEl.classList.add('hidden');

    const circuit = this.track.spec;
    const medal = computeMedal(circuit, this.raceTime, won);
    const medalBonus =
      medal === 'GOLD' ? 240 : medal === 'SILVER' ? 140 : medal === 'BRONZE' ? 75 : 0;
    const nearMissBonus = this.player.totalNearMisses * 8;
    const creditsEarned = won
      ? circuit.rewardBase + medalBonus + nearMissBonus
      : Math.max(30, Math.round(this.player.totalCheckpointsCleared * 18 + nearMissBonus));

    const result: RaceResult = {
      won,
      circuitId: circuit.id,
      carId: this.save.selectedCarId,
      elapsedTime: this.raceTime,
      timeRemaining: Math.max(0, this.timeRemaining),
      score: this.player.score,
      nearMisses: this.player.totalNearMisses,
      maxCombo: this.player.maxCombo,
      collisions: this.player.totalCollisions,
      medal,
      creditsEarned,
      isNewBest: false,
    };

    const applied = applyRaceResult(this.save, result);
    this.save = applied.updated;
    result.isNewBest = applied.isNewBest;

    this.renderResultModal(result);
    this.refreshMenuUI();
  }

  private renderResultModal(res: RaceResult): void {
    this.resultModalEl.classList.remove('hidden');

    if (res.won) {
      this.resultBadgeEl.className = `result-badge medal-${res.medal}`;
      this.resultBadgeEl.textContent = `${res.medal} MEDAL${res.isNewBest ? ' • NEW BEST!' : ''}`;
      this.resultTitleEl.textContent = 'CIRCUIT CLEARED';
      this.resultNextBtnEl.textContent = 'RACE AGAIN';
    } else {
      this.resultBadgeEl.className = 'result-badge medal-NONE';
      this.resultBadgeEl.textContent = 'TIME EXPIRED';
      this.resultTitleEl.textContent = 'OUT OF TIME';
      this.resultNextBtnEl.textContent = 'RETRY CIRCUIT';
    }

    this.resultStatsEl.innerHTML = `
      <div class="result-stat">
        <div class="result-stat-label">${res.won ? 'Finish Time' : 'Checkpoints'}</div>
        <div class="result-stat-val">${
          res.won ? `${res.elapsedTime.toFixed(2)}s` : `${this.player.totalCheckpointsCleared}`
        }</div>
      </div>
      <div class="result-stat">
        <div class="result-stat-label">Credits Earned</div>
        <div class="result-stat-val" style="color:#fbbf24;">+${res.creditsEarned} CR</div>
      </div>
      <div class="result-stat">
        <div class="result-stat-label">Near Misses</div>
        <div class="result-stat-val" style="color:#38bdf8;">${res.nearMisses} (x${res.maxCombo})</div>
      </div>
      <div class="result-stat">
        <div class="result-stat-label">Score / Hits</div>
        <div class="result-stat-val">${res.score.toLocaleString()} / ${res.collisions}</div>
      </div>
    `;
  }

  private updateEffects(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z = Math.max(0, p.z + p.vz * dt);
      if (p.kind === 'spark') p.vz -= 160 * dt;
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].life -= dt;
      if (this.popups[i].life <= 0) {
        this.popups.splice(i, 1);
      }
    }

    for (let i = this.skids.length - 1; i >= 0; i--) {
      this.skids[i].alpha -= 0.04 * dt;
      if (this.skids[i].alpha <= 0.02) {
        this.skids.splice(i, 1);
      }
    }
  }

  private updateHUD(): void {
    const circuit = this.track.spec;
    const car = getCarById(this.save.selectedCarId);

    this.timerValueEl.textContent = Math.max(0, this.timeRemaining).toFixed(1);
    this.timerValueEl.classList.toggle('urgent', this.timeRemaining <= 8.0 && this.screen === 'racing');

    const cpNum = Math.min(circuit.checkpointCount, this.player.nextCheckpointIndex + 1);
    this.timerSubEl.textContent = `LAP ${this.player.lap}/${circuit.laps} • CP ${cpNum}/${circuit.checkpointCount}`;
    this.scorePillEl.textContent = `${this.player.score.toLocaleString()} PTS`;

    const kmh = Math.round(Math.max(0, this.player.speed) * 0.36);
    this.speedNumEl.textContent = `${kmh}`;
    this.nitroFillEl.style.width = `${Math.round(this.player.nitro)}%`;
    this.nitroPadEl.classList.toggle('ready', this.player.nitro >= 15);

    const pips = this.lanePipsEl.children;
    for (let i = 0; i < pips.length; i++) {
      const pip = pips[i];
      pip.className = 'lane-pip';
      if (i === this.player.laneIndex) {
        pip.classList.add(i < 2 ? 'active-oncoming' : 'active-fwd');
      }
    }

    if (this.player.nearMissCombo > 0) {
      this.comboBannerEl.classList.remove('hidden');
      this.comboBannerEl.textContent = `WEAVE COMBO x${this.player.nearMissCombo}`;
    } else {
      this.comboBannerEl.classList.add('hidden');
    }

    // Upcoming corner callout 360px ahead along track
    const aheadSample = this.track.sampleAt(this.player.trackS + 340);
    const currSample = this.track.sampleAt(this.player.trackS);
    const turnDelta = normalizeAngle(aheadSample.angle - currSample.angle);
    if (Math.abs(turnDelta) > 0.58) {
      this.turnCalloutEl.classList.remove('hidden');
      const dir = turnDelta > 0 ? 'RIGHT' : 'LEFT';
      this.turnCalloutEl.textContent =
        Math.abs(turnDelta) > 1.25 ? `↱ HAIRPIN ${dir}` : `↳ SHARP ${dir}`;
    } else {
      this.turnCalloutEl.classList.add('hidden');
    }

    // Minimap
    this.renderer.renderMinimap(this.minimapCtx, 72, this.track, this.player, this.traffic.cars);

    // Engine & tire audio
    this.sound.updateContinuous(
      Math.min(1, Math.max(0, this.player.speed / car.maxSpeed)),
      this.player.driftIntensity,
      this.player.nitroActive,
      this.screen === 'racing'
    );
  }

  private renderGaragePreview(timeSec: number): void {
    const rect = this.garageCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const w = rect.width;
    const h = rect.height;
    this.garageCtx.clearRect(0, 0, w, h);

    // Turntable ring
    this.garageCtx.save();
    this.garageCtx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    this.garageCtx.lineWidth = 2;
    this.garageCtx.beginPath();
    this.garageCtx.ellipse(w * 0.5, h * 0.58, 76, 36, 0, 0, Math.PI * 2);
    this.garageCtx.stroke();
    this.garageCtx.restore();

    const car = getCarById(this.garageCarId);
    this.renderer.drawStackedCar(
      this.garageCtx,
      w * 0.5,
      h * 0.52,
      timeSec * 0.75,
      car.length,
      car.width,
      20,
      car.colors.primary,
      car.colors.secondary,
      car.colors.accent,
      car.colors.glass,
      car.style,
      Math.sin(timeSec * 1.4) * 0.25,
      false,
      0,
      false,
      w * 0.5,
      h * 0.25,
      1.85,
      'rgba(0,0,0,0.55)',
      { x: 10, y: 12 },
      timeSec,
      true
    );
  }

  private loop(nowMs: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    const car = getCarById(this.save.selectedCarId);

    if (this.screen === 'menu') {
      this.attractS = (this.attractS + 145 * dt) % this.track.totalLength;
      const sp = this.track.sampleAt(this.attractS);
      this.camera.x = sp.x;
      this.camera.y = sp.y;
      const dAng = normalizeAngle(sp.angle - this.camera.angle);
      this.camera.angle = normalizeAngle(this.camera.angle + dAng * Math.min(1, 3 * dt));
      this.camera.zoom = 0.88;

      this.raceTime += dt;
      this.track.updateIntersections(this.raceTime);
      this.traffic.update(dt);

      if (this.garageOpen) {
        this.renderGaragePreview(this.raceTime);
      }
    } else if (this.screen === 'countdown') {
      this.countdownTimer -= dt;
      const step = Math.ceil(this.countdownTimer / 0.8);
      if (step < this.lastCountdownStep && step >= 1) {
        this.lastCountdownStep = step;
        this.sound.playCountdown(false);
        this.countdownTextEl.textContent = `${step}`;
      }
      if (this.countdownTimer <= 0.25) {
        this.sound.playCountdown(true);
        this.countdownTextEl.textContent = 'GO!';
      }
      if (this.countdownTimer <= 0) {
        this.screen = 'racing';
        this.countdownOverlayEl.classList.add('hidden');
      }

      this.track.updateIntersections(this.raceTime);
      this.traffic.update(dt);
      this.updateHUD();
    } else if (this.screen === 'racing') {
      this.raceTime += dt;
      this.timeRemaining -= dt;
      this.track.updateIntersections(this.raceTime);
      this.traffic.update(dt);

      stepPlayerPhysics(
        this.player,
        car,
        this.input,
        this.track,
        this.traffic.cars,
        this.camera,
        this.skids,
        this.particles,
        this.popups,
        dt,
        {
          onNearMiss: (combo) => {
            this.sound.playNearMiss(combo);
          },
          onCollision: (impact) => {
            this.sound.playCollision(impact);
          },
          onCheckpoint: (isLapComplete, isRaceComplete, gx, gy) => {
            this.sound.playCheckpoint(isLapComplete);
            this.timeRemaining += this.track.spec.checkpointBonus;
            this.popups.push({
              x: gx,
              y: gy,
              text: isLapComplete ? 'LAP COMPLETE!' : 'CHECKPOINT!',
              subtext: `+${this.track.spec.checkpointBonus.toFixed(1)}s`,
              color: '#fde047',
              life: 1.05,
              maxLife: 1.05,
              scale: 1.15,
            });
            if (isRaceComplete) {
              this.finishRace(true);
            }
          },
        }
      );

      this.updateEffects(dt);
      this.updateHUD();

      if (this.timeRemaining <= 0 && this.screen === 'racing') {
        this.timeRemaining = 0;
        this.finishRace(false);
      }
    }

    // Render 2.5D world
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.renderer.renderWorld(
        this.ctx,
        rect.width,
        rect.height,
        this.track,
        this.player,
        car,
        this.traffic.cars,
        this.camera,
        this.skids,
        this.particles,
        this.popups,
        this.raceTime
      );
    }

    requestAnimationFrame((t) => this.loop(t));
  }
}

new ApexRushApp();

export interface Vec2 {
  x: number;
  y: number;
}

export type CarBodyStyle = 'coupe' | 'tuner' | 'muscle' | 'proto';

export interface CarSpec {
  id: string;
  name: string;
  tagline: string;
  style: CarBodyStyle;
  price: number;
  maxSpeed: number; // world px/s
  accel: number; // world px/s^2
  handling: number; // turn rate rad/s
  driftGrip: number; // lateral damping while drifting (lower = wider slide)
  normalGrip: number; // lateral damping normally
  nitroSpeedBonus: number; // extra px/s under nitro
  nitroDrain: number; // % per second
  nitroGainScale: number; // multiplier on near-miss/drift gain
  length: number;
  width: number;
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    glass: string;
    trim: string;
  };
  statsDisplay: {
    speed: number; // 1-100
    handling: number;
    drift: number;
    nitro: number;
  };
}

export type TimeOfDayTheme = 'dusk' | 'midnight' | 'harbor';

export interface CrossStreetSpec {
  id: string;
  /** Distance s along main loop where intersection sits */
  trackS: number;
  /** Width of cross-street corridor */
  halfWidth: number;
  /** Length extending perpendicular on both sides */
  extent: number;
  /** Traffic light cycle offset (seconds) */
  phaseOffset: number;
}

export interface CircuitSpec {
  id: string;
  name: string;
  district: string;
  theme: TimeOfDayTheme;
  difficulty: 'MODERATE' | 'HEAVY' | 'GRIDLOCK';
  description: string;
  laps: number;
  startTime: number; // initial countdown seconds
  checkpointBonus: number; // seconds added per checkpoint
  goldTime: number; // total elapsed time <= goldTime -> Gold
  silverTime: number;
  bronzeTime: number;
  rewardBase: number;
  roadHalfWidth: number;
  cornerRadius: number;
  checkpointCount: number;
  trafficCount: number;
  crossTrafficPerStreet: number;
  waypoints: Vec2[];
  crossStreets: CrossStreetSpec[];
  palette: {
    skyBg: string;
    ground: string;
    sidewalk: string;
    curb: string;
    asphalt: string;
    asphaltSheen: string;
    laneLine: string;
    centerLine: string;
    buildingDark: string;
    buildingMid: string;
    buildingRoof: string;
    windowLit: string;
    neonPrimary: string;
    neonSecondary: string;
    ambientOverlay: string;
    headlightAlpha: number;
    shadowColor: string;
    shadowOffset: Vec2;
  };
}

export interface TrackSample {
  s: number;
  x: number;
  y: number;
  tx: number; // unit tangent x
  ty: number; // unit tangent y
  nx: number; // unit right-hand normal x
  ny: number; // unit right-hand normal y
  angle: number;
  curvature: number;
}

export interface BuildingBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  height: number; // 2.5D extrusion height
  style: 'tower' | 'block' | 'warehouse' | 'neonHub';
  roofColor: string;
  wallColor: string;
  windowColor: string;
  neonColor?: string;
  hasHelipad?: boolean;
  seed: number;
}

export interface IntersectionState {
  id: string;
  trackS: number;
  center: Vec2;
  tangent: Vec2;
  normal: Vec2;
  halfWidth: number;
  extent: number;
  phaseOffset: number;
  /** 'main_green' | 'main_yellow' | 'cross_green' | 'cross_yellow' */
  signalState: 'main_green' | 'main_yellow' | 'cross_green' | 'cross_yellow';
}

export interface CheckpointGate {
  index: number;
  s: number;
  center: Vec2;
  tangent: Vec2;
  normal: Vec2;
  halfWidth: number;
  isFinishLine: boolean;
}

export type TrafficKind = 'sedan' | 'taxi' | 'van' | 'sports' | 'truck';

export interface TrafficCar {
  id: number;
  kind: TrafficKind;
  mode: 'loop' | 'cross';
  /** For loop cars: track arc distance s */
  s: number;
  /** For loop cars: lateral offset from road centerline (+ right/forward, - left/oncoming) */
  lateral: number;
  targetLateral: number;
  direction: 1 | -1;
  /** For cross-street cars */
  intersectionIndex: number;
  crossPos: number; // distance along perpendicular axis
  crossDir: 1 | -1;
  crossLaneOffset: number;

  x: number;
  y: number;
  angle: number;
  speed: number;
  baseSpeed: number;
  vx: number;
  vy: number;
  length: number;
  width: number;
  height: number;
  bodyColor: string;
  accentColor: string;

  /** Steering / blinker / reaction timers */
  laneChangeTimer: number;
  blinkerDir: -1 | 0 | 1;
  stunTimer: number;
  braking: boolean;
  /** Near-miss cooldown so one pass grants one trigger */
  nearMissCooldown: number;
  wasInNearMissZone: boolean;
}

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  angularVel: number;
  steerInput: number; // -1..1
  steerAngle: number; // visual wheel angle
  speed: number; // signed forward speed
  lateralSpeed: number;
  laneIndex: number; // 0..3 across the 4 street lanes
  prevLaneIndex: number;
  currentLateral: number;
  targetLateral: number;
  drifting: boolean;
  driftIntensity: number;
  nitro: number; // 0..100
  nitroActive: boolean;
  collisionCooldown: number;
  offRoad: boolean;
  nearMissCombo: number;
  comboTimer: number;
  maxCombo: number;
  totalNearMisses: number;
  totalCollisions: number;
  score: number;
  trackS: number;
  lap: number; // 1..totalLaps
  nextCheckpointIndex: number;
  passedCheckpointsInLap: number;
  totalCheckpointsCleared: number;
}

export interface CameraState {
  x: number;
  y: number;
  angle: number; // world rotation angle aligned with car
  zoom: number;
  shake: number;
}

export interface SkidMark {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number;
  width: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  kind: 'smoke' | 'spark' | 'flame' | 'debris';
}

export interface FloatingText {
  x: number;
  y: number;
  text: string;
  subtext?: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface InputState {
  steerLeft: boolean;
  steerRight: boolean;
  laneDeltaQueue: number; // discrete lane switch requests (-1 left, +1 right)
  drift: boolean;
  nitro: boolean;
  touchZones: {
    leftActive: boolean;
    rightActive: boolean;
  };
}

export type Medal = 'NONE' | 'BRONZE' | 'SILVER' | 'GOLD';

export interface CircuitProgress {
  bestTime: number | null;
  bestScore: number;
  medal: Medal;
}

export interface SaveData {
  credits: number;
  unlockedCars: string[];
  selectedCarId: string;
  selectedCircuitId: string;
  muted: boolean;
  circuits: Record<string, CircuitProgress>;
}

export interface RaceResult {
  won: boolean;
  circuitId: string;
  carId: string;
  elapsedTime: number;
  timeRemaining: number;
  score: number;
  nearMisses: number;
  maxCombo: number;
  collisions: number;
  medal: Medal;
  creditsEarned: number;
  isNewBest: boolean;
}

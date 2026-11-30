# APEX RUSH (Beta)

Portrait 2.5D top-down street traffic racing game built with TypeScript, HTML5 Canvas, and Vite.

## Features
- **2.5D Parallax Top-Down Visuals**: Sprite-stacked cars with steering front wheels, radial-extruded city buildings with lit windows & helipads, dynamic angled drop shadows, and additive headlights.
- **Car-Aligned Portrait Camera**: Smoothly rotates so your car faces upward with maximum vertical lookahead through tight city corners.
- **Heavy Two-Way & Intersection Traffic**: 5 vehicle archetypes (sedans, taxis, vans, sports cars, freight trucks) with lane-changing blinkers and signalized perpendicular cross-streets.
- **Drift, Nitro & Near-Miss Combos**: Auto-accelerate with screen-half touch steering (or keyboard), Drift/Brake power-slides, Near-Miss combo multiplier charging Nitro, and pure-flow bounce collisions.
- **3 City Circuits & 4 Unlockable Cars**: *Dusk Downtown*, *Midnight Neon*, and *Harbor Gridlock*, with `localStorage` garage & medal progression.

## Controls
- **Mobile Touch**: Hold Left/Right screen halves to steer, bottom-left **DRIFT**, bottom-right **NITRO**.
- **Desktop Keyboard**: `A`/`D` or `←`/`→` to steer, `Space`/`S`/`↓` to Drift, `Shift`/`W`/`↑` for Nitro, `P` to Pause.

## Development
```bash
npm install
npm test
npm run dev
npm run build
```

# APEX RUSH (Beta)

Portrait 2.5D top-down street traffic racing game built with TypeScript, HTML5 Canvas, and Vite.

## Features
- **2.5D Parallax Top-Down Visuals**: Sprite-stacked cars with steering front wheels, radial-extruded city buildings with lit windows & helipads, dynamic angled drop shadows, and additive headlights.
- **Car-Aligned Portrait Camera**: Smoothly rotates so your car faces upward with maximum vertical lookahead through tight city corners.
- **Heavy Two-Way & Intersection Traffic**: 5 vehicle archetypes (sedans, taxis, vans, sports cars, freight trucks) with lane-changing blinkers and signalized perpendicular cross-streets.
- **Magnetic Lane-Switch Steering & Nitro**: Car stays magnetically locked in its lane around every 90° and hairpin corner; tap Left/Right (or `A`/`D`, `←`/`→`) to snap across all 4 two-way lanes, hold Brake to time gaps, and trigger Nitro on straightaways. Near-miss combos charge Nitro, with pure-flow bounce collisions.
- **3 City Circuits & 4 Unlockable Cars**: *Dusk Downtown*, *Midnight Neon*, and *Harbor Gridlock*, with `localStorage` garage & medal progression.

## Controls
- **Mobile Touch**: Tap Left/Right screen halves to switch lanes, hold bottom-left **BRAKE** to slow down, hold bottom-right **NITRO** to boost.
- **Desktop Keyboard**: `A`/`D` or `←`/`→` to switch lanes, `Space`/`S`/`↓` to Brake, `Shift`/`W`/`↑` for Nitro, `P` to Pause.

## Development
```bash
npm install
npm test
npm run dev
npm run build
```

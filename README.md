# Cityland

A top-down open-world city game that runs in the browser, built with TypeScript, Phaser 3 and Vite. It is a playable prototype.

![Cityland gameplay](docs/screenshot.png)

## Features

- Procedurally generated city with roads, buildings and parks
- On-foot movement, and cars you can enter and drive
- Pedestrians and civilian traffic
- A wanted level from 0 to 6 stars, with police, roadblocks and stronger units at each step
- All graphics are generated in code, with no external art assets

## Performance choices

- The city is drawn in chunks of 32x32 tiles instead of one large texture.
- Solid tiles are merged into fewer collision rectangles.
- Bullets and roadblocks are pooled and reused.

## Controls

| Action | Keys |
|---|---|
| Move | WASD or arrow keys |
| Enter or exit a car | E |
| Brake | Space |
| Shoot, after picking up the pistol | F or left mouse button |

## Run it

You need Node.js 20.19 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. To make a production build, run `npm run build`; the result is in `dist/`.

## Code layout

- `src/scenes/MainScene.ts`: game loop, input and display
- `src/game/world.ts`, `roads.ts`: city generation and road network
- `src/game/entities.ts`: player, cars, pedestrians and police
- `src/game/wanted.ts`, `barricades.ts`, `bullets.ts`: wanted level, roadblocks and shooting

## Licence

Free to use, change and share, with no credit required ([0BSD](LICENSE)). Libraries installed by npm, such as Phaser, keep their own licences. The small random number function in `src/game/random.ts` is the widely used Mulberry32 algorithm.

Made by [Samer Pharaon](https://pharaon.dev).

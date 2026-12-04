# Modding guide

Everything you need for a total conversion (a sci-fi or fantasy reskin, new civs, new units) lives mostly in `js/data.js`.

## Rename and re-theme
- `GAME_TITLE`, `ERA_NAMES`, `RES_ICON` (for example, swap 🍖🪵🪙🪨 for ⚡🔩💎🧪). Also update `manifest.webmanifest` and `<title>` in `index.html`.
- Change the `name`, `icon` and `desc` of every entry in `UT` (units), `BT` (buildings) and `TECH`.

## Add a unit
```js
// in UT:
trooper: { name: 'Trooper', icon: '🔫', hp: 50, atk: 6, range: 5, cd: 1.5, speed: 1.6, armor: 0, parmor: 1, los: 7,
  cost: { food: 50, gold: 30 }, time: 12, from: 'barracks', era: 2, cls: 'arch', r: 7, proj: true, bonus: { inf: 2 },
  desc: 'Ranged infantry.' },
```
Then add `'trooper'` to the building's `trains` list in `BT`. `cls` controls counters: `bonus: { cav: 10 }` deals +10 damage to cavalry. Drawing comes from `UNIT_ART[type]` in `js/render.js`; without an entry, the unit uses a generic soldier.

## Add a building
Add an entry to `BT` (`size` is in tiles; `trains`, `techs`, `drop`, `pop`, `atk`/`arange` for towers). Then add it to `BUILD_MENU`. For custom art, add `BLD_ART[type]` in `render.js` and its drawn height to `BH`.

Building art is drawn once into a cached sprite (per type, colour and zoom level), so it can be as detailed as you like. Draw with the iso kit `K`: `K.box`, `K.courses` (stone blocks), `K.timber`, `K.gable`/`K.gableV`/`K.pyramid` (shingled roofs), `K.onL`/`K.onR` (windows: use `'#2e3d4d'`, `'#1f2a36'` or `'#3b5570'` for glazed windows, `'#1c1c22'`/`'#121216'` for arrow slits), `K.door`, `K.crenels`, and the props `K.barrel`, `K.crate`, `K.sack`, `K.logs`. Anything that moves must go through `K.flag(...)` or `K.anim((g, K, t) => { ... })`, which is replayed every frame on top of the cached sprite. Code that uses `t` directly is frozen into the sprite.

## Add a tech
Add an entry to `TECH` with the `T_()` helper and list it in a building's `techs`. Effects are data, so no engine code is needed:
```js
plasma: T_('Plasma Cells', '🔋', { gold: 200 }, 40, 3, 'Ranged +2 attack, archers +1 range.', [['atk', 'ranged', 2], ['rng', 'ranged', 1]], { req: 'rng1' }),
```
Effect kinds: `atk` (melee | ranged | bld | siege), `arm` cls melee pierce, `hp` cls multiplier (`mil` = all military, `bld` = buildings), `hpAdd`, `spd`, `rof`, `rng`, `gather` (tree | berry | gold | stone | farm | carcass | all), `carry`, `los`, `build`, `heal`, `farm`, `fee`. Extras: `req` (prerequisite tech), `civ` (civ-only) and `upg` (a unit line upgrade, see below).

## Unit upgrade lines
`LINES` lists each line, from the base unit up: `militia: ['militia', 'footman', 'swordsman', 'blademaster']`. A tech with `upg: 'footman'` turns every existing militia into a footman, and the barracks trains footmen from then on. Buildings only list the base unit in `trains`.

## Animals, relics, market
Animals are `cls: 'animal'` units owned by Gaia (player 2). Use `herd` (sheep: claimed by walking near them), `flee` (deer), `fights` (boar) and `hostile` (wolves), plus `food` for the meat left on the carcass. Relics give `RELIC_GOLD` gold per second each while stored in a building with `relics: true`. Buildings with `market: true` enable trading; `MARKET_FEE` sets the base fee.

## Add a civilization
```js
// in CIVS:
empire: { name: 'Iron Empire', color: '#888', unique: 'trooper', blurb: '...',
  mods: { cavSpeed: 1.1, archRange: 1, cavHp: 1.1, gather: { tree: 1.15 }, startBonus: { gold: 100 } } },
```
Give the unique unit `civ: 'empire'` and `from: 'keep'`. Supported `mods` are in `maxHp`, `uSpeed`, `uRange` and `makePlayer` in `engine.js`; adding more takes a line each.

## Balance
`GATHER_RATE`, `START_RES`, `POP_MAX`, `MAP_W/MAP_H` and `DIFFS` (AI worker count, first attack time, gather bonus).

## Test the AI
Open the browser console in a running game:
```js
newGame({ civ: 'vale', diff: 'hard', p0ai: true }); for (let i = 0; i < 30*60*20; i++) update(1/30); G.players
```
This simulates 20 minutes of AI vs AI instantly.

## Publish an update
Commit, push, and bump `VERSION` in `sw.js` so installed copies refresh.

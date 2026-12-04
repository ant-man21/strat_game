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
Add an entry to `BT` (`size` is in tiles; `trains`, `techs`, `drop`, `pop`, `atk`/`arange` for towers). Then add it to `BUILD_MENU`. For custom art, add `BLD_ART[type]` in `render.js`.

## Add a tech
Add an entry to `TECH`, list it in a building's `techs`, and add its effect to the `switch` in `applyTech()` in `js/engine.js`.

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

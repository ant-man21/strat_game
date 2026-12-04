# Banners of the Realm

An original medieval real-time strategy game that runs in a phone browser and installs to your home screen as an app (PWA). It works offline once installed.

Gather resources with villagers, build a town, advance through four ages, train an army with rock-paper-scissors counters, and destroy the enemy Town Hall. You play as one of two civilizations against an AI on Easy, Normal or Hard.

## Play on your phone

1. Open the GitHub Pages URL: **https://ant-man21.github.io/strat_game/**
2. **iPhone (Safari):** tap Share → **Add to Home Screen**.
   **Android (Chrome):** tap ⋮ → **Install app** (or **Add to Home screen**).
3. Launch it from the home-screen icon. It opens fullscreen in landscape.

**Content:** 28 soldier types across upgrade lines (Militia → Footman → Swordsman → Blademaster, Spearman → Pikeman → Halberdier, Archer → Crossbowman → Marksman, cavalry and siege lines), monks, a unique unit for each civ, and 18 buildings including Market, Monastery, University, Siege Workshop, Keep, walls and gates. There are 60+ technologies. Sheep, deer, boar and wolves roam the map, and relics give gold when stored in a Monastery.

The game auto-saves when you leave the app. Tap **Continue** on the main menu to resume.

## Controls

| Touch | Action |
|---|---|
| Tap | Select unit or building |
| Double-tap a unit | Select all of that type on screen |
| Drag / pinch | Scroll / zoom |
| Hold, then drag (or ⬚ then drag) | Box-select |
| Tap with units selected | Move / attack / gather / build |
| Tap with a building selected | Set rally point |
| 💤 🔔 ⚔️ 🏛️ | Idle villager · town bell · whole army · go home |
| Villager → 🍖🪵🪙🪨 | Gather at the nearest source (⛏️ = back to last job) |
| Town Hall/Mill/Storehouse → resource | Send the nearest idle villager to work there |

On desktop (PC or Mac):

| Input | Action |
|---|---|
| Left-click / drag | Select / box-select (Shift adds, Ctrl-click = all of that type on screen) |
| Right-click | Move / attack / gather / build |
| Mouse wheel, trackpad pinch, `+`/`−` | Zoom |
| Two-finger trackpad scroll, WASD/arrows, middle-drag | Pan |
| `Ctrl+1–9` / `Shift+1–9` / `1–9` | Save / add to / select a control group (press twice to jump to it) |
| `Space` · `.` · `H` · `B` · `Esc` | Centre on selection · idle villager · home · town bell · menu |
| Hover | Name, owner, HP or resources left |

## Run locally

```
python3 -m http.server 8000
# open http://localhost:8000
```

No build step and no dependencies. It's plain HTML, CSS and JavaScript.

## Files

| File | What it is |
|---|---|
| `js/data.js` | **All game data**: units, buildings, techs, civs, ages, costs. Start modding here. |
| `js/engine.js` | Simulation: map generation, pathfinding, gathering, combat, fog of war, save/load |
| `js/ai.js` | Computer opponent |
| `js/render.js` | Procedural art (every sprite is drawn in code) |
| `js/ui.js` | Touch/mouse input, HUD, menus, main loop |
| `sw.js` | Offline cache. **Bump `VERSION` after changes** so installed phones update. |

See [MODDING.md](MODDING.md) to turn it into your own game.

'use strict';
// =====================================================================
//  GAME DATA — everything moddable lives here.
//  Change names, stats, costs, icons, civs. See MODDING.md.
// =====================================================================
const GAME_TITLE = 'Banners of the Realm';
const TILE = 32;
const MAP_W = 72, MAP_H = 72;
const RES = ['food', 'wood', 'gold', 'stone'];
const RES_ICON = { food: '🍖', wood: '🪵', gold: '🪙', stone: '🪨' };
const ERA_NAMES = ['', 'Hamlet Age', 'Township Age', 'Stronghold Age', 'Empire Age'];
const POP_MAX = 125;
const START_RES = { food: 200, wood: 200, gold: 100, stone: 200 };
const PLAYER_COLORS = ['#2f7de1', '#d9412b', '#3fae4a', '#c9a227'];

// Unit classes: worker | inf | arch | cav | siege   (buildings are 'bld')
// bonus: extra damage vs a class.  range in tiles.  speed in tiles/sec.
const UT = {
  worker: { name: 'Villager', icon: '👷', hp: 25, atk: 3, range: 0.3, cd: 1.5, speed: 1.5, armor: 0, parmor: 0, los: 4,
    cost: { food: 50 }, time: 13, from: 'townhall', era: 1, cls: 'worker', r: 6, desc: 'Gathers resources and constructs buildings.' },
  militia: { name: 'Militia', icon: '🪓', hp: 40, atk: 4, range: 0.3, cd: 2, speed: 1.4, armor: 0, parmor: 1, los: 5,
    cost: { food: 60, gold: 20 }, time: 14, from: 'barracks', era: 1, cls: 'inf', r: 7, bonus: { bld: 2 }, desc: 'Basic infantry.' },
  spear: { name: 'Spearman', icon: '🔱', hp: 45, atk: 3, range: 0.3, cd: 2, speed: 1.5, armor: 0, parmor: 0, los: 5,
    cost: { food: 35, wood: 25 }, time: 11, from: 'barracks', era: 2, cls: 'inf', r: 7, bonus: { cav: 14 }, desc: 'Cheap anti-cavalry infantry.' },
  sword: { name: 'Swordsman', icon: '🗡️', hp: 60, atk: 9, range: 0.3, cd: 2, speed: 1.35, armor: 1, parmor: 1, los: 5,
    cost: { food: 60, gold: 20 }, time: 14, from: 'barracks', era: 3, cls: 'inf', r: 7, bonus: { bld: 3 }, desc: 'Sturdy heavy infantry.' },
  archer: { name: 'Archer', icon: '🏹', hp: 30, atk: 4, range: 4.5, cd: 2, speed: 1.45, armor: 0, parmor: 0, los: 6,
    cost: { wood: 25, gold: 45 }, time: 13, from: 'range', era: 2, cls: 'arch', r: 6, bonus: { inf: 2 }, proj: true, desc: 'Ranged. Beats infantry, loses to cavalry & skirmishers.' },
  skirm: { name: 'Skirmisher', icon: '🎯', hp: 30, atk: 2, range: 4, cd: 2.5, speed: 1.45, armor: 0, parmor: 3, los: 6,
    cost: { food: 25, wood: 35 }, time: 12, from: 'range', era: 2, cls: 'arch', r: 6, bonus: { arch: 4 }, proj: true, desc: 'Cheap javelins. Counters archers.' },
  scout: { name: 'Outrider', icon: '🐎', hp: 45, atk: 3, range: 0.3, cd: 2, speed: 2.6, armor: 0, parmor: 2, los: 7,
    cost: { food: 80 }, time: 13, from: 'stable', era: 2, cls: 'cav', r: 9, bonus: { arch: 6, worker: 3 }, desc: 'Fast scout cavalry. Raids workers.' },
  knight: { name: 'Knight', icon: '🛡️', hp: 110, atk: 10, range: 0.3, cd: 1.8, speed: 2.1, armor: 2, parmor: 2, los: 5,
    cost: { food: 60, gold: 75 }, time: 18, from: 'stable', era: 3, cls: 'cav', r: 10, desc: 'Heavy cavalry. Fears spearmen.' },
  ram: { name: 'Battering Ram', icon: '🐏', hp: 180, atk: 2, range: 0.3, cd: 4, speed: 0.8, armor: 0, parmor: 100, los: 3,
    cost: { wood: 160, gold: 75 }, time: 22, from: 'workshop', era: 3, cls: 'siege', r: 13, bonus: { bld: 85 }, onlyBuildings: true,
    desc: 'Smashes buildings. Shrugs off arrows. Helpless vs melee.' },
  // ---- civ unique units (trained at the Keep) ----
  longbow: { name: 'Longbowman', icon: '🏹', hp: 35, atk: 6, range: 7, cd: 2, speed: 1.4, armor: 0, parmor: 1, los: 8,
    cost: { wood: 35, gold: 40 }, time: 16, from: 'keep', era: 3, cls: 'arch', r: 6, bonus: { inf: 2 }, proj: true, civ: 'vale',
    desc: 'Unique: outranges everything.' },
  horsearcher: { name: 'Horse Archer', icon: '🐎', hp: 60, atk: 5, range: 4, cd: 2, speed: 2.3, armor: 0, parmor: 1, los: 7,
    cost: { wood: 40, gold: 60 }, time: 16, from: 'keep', era: 3, cls: 'cav', r: 9, bonus: { inf: 1 }, proj: true, civ: 'steppe',
    desc: 'Unique: mounted archer. Hit and run.' },
};

const BT = {
  townhall: { name: 'Town Hall', icon: '🏛️', size: 3, hp: 2000, cost: { wood: 275, stone: 100 }, time: 90, era: 2, pop: 5,
    drop: ['food', 'wood', 'gold', 'stone'], trains: ['worker'], techs: ['era2', 'era3', 'era4', 'carts', 'loom'], los: 8,
    atk: 4, arange: 6, acd: 2, armor: 3, parmor: 7, desc: 'Trains villagers, accepts all resources, advances ages.' },
  house: { name: 'House', icon: '🏠', size: 2, hp: 500, cost: { wood: 30 }, time: 14, era: 1, pop: 5, los: 3, armor: 1, parmor: 7, desc: '+5 population.' },
  mill: { name: 'Mill', icon: '🌾', size: 2, hp: 600, cost: { wood: 100 }, time: 20, era: 1, drop: ['food'], techs: ['plough'], los: 4, armor: 1, parmor: 7, desc: 'Food drop-off. Unlocks farms.' },
  camp: { name: 'Storehouse', icon: '📦', size: 2, hp: 600, cost: { wood: 100 }, time: 20, era: 1, drop: ['wood', 'gold', 'stone'], techs: ['saws', 'picks'], los: 4, armor: 1, parmor: 7, desc: 'Wood, gold & stone drop-off.' },
  farm: { name: 'Farm', icon: '🌱', size: 2, hp: 200, cost: { wood: 60 }, time: 8, era: 1, farm: true, needs: 'mill', los: 1, armor: 0, parmor: 0, desc: 'Renewable food. Auto re-seeds for 60 wood.' },
  barracks: { name: 'Barracks', icon: '⚔️', size: 3, hp: 1200, cost: { wood: 175 }, time: 32, era: 1, trains: ['militia', 'spear', 'sword'], los: 5, armor: 1, parmor: 7, desc: 'Trains infantry.' },
  range: { name: 'Archery Range', icon: '🎯', size: 3, hp: 1200, cost: { wood: 175 }, time: 32, era: 2, trains: ['archer', 'skirm'], needs: 'barracks', los: 5, armor: 1, parmor: 7, desc: 'Trains ranged units.' },
  stable: { name: 'Stable', icon: '🐴', size: 3, hp: 1200, cost: { wood: 175 }, time: 32, era: 2, trains: ['scout', 'knight'], needs: 'barracks', los: 5, armor: 1, parmor: 7, desc: 'Trains cavalry.' },
  forge: { name: 'Forge', icon: '🔨', size: 2, hp: 1000, cost: { wood: 150 }, time: 30, era: 2, techs: ['blades', 'fletch', 'mail'], los: 4, armor: 1, parmor: 7, desc: 'Military upgrades.' },
  tower: { name: 'Watch Tower', icon: '🗼', size: 1, hp: 700, cost: { wood: 25, stone: 125 }, time: 35, era: 2, los: 8, atk: 5, arange: 7, acd: 2, armor: 1, parmor: 7, desc: 'Shoots arrows at enemies.' },
  workshop: { name: 'Siege Workshop', icon: '⚙️', size: 3, hp: 1200, cost: { wood: 200 }, time: 36, era: 3, trains: ['ram'], los: 5, armor: 1, parmor: 7, desc: 'Builds battering rams.' },
  keep: { name: 'Keep', icon: '🏯', size: 4, hp: 4800, cost: { stone: 650 }, time: 120, era: 3, trains: ['@unique'], techs: ['elite'], los: 10,
    atk: 8, arange: 8, acd: 1.5, armor: 8, parmor: 10, pop: 10, desc: 'Fortress. Trains your civ\'s unique unit. Shoots arrows.' },
};
const BUILD_MENU = ['house', 'mill', 'camp', 'farm', 'barracks', 'range', 'stable', 'forge', 'tower', 'workshop', 'keep', 'townhall'];

const TECH = {
  era2: { name: 'Advance to Township Age', icon: '⏫', cost: { food: 500 }, time: 40, era: 1, maxEra: 1, desc: 'New units, buildings & upgrades.' },
  era3: { name: 'Advance to Stronghold Age', icon: '🏰', cost: { food: 800, gold: 200 }, time: 55, era: 2, maxEra: 2, desc: 'Knights, swordsmen, rams, the Keep.' },
  era4: { name: 'Advance to Empire Age', icon: '👑', cost: { food: 1000, gold: 800 }, time: 70, era: 3, maxEra: 3, desc: 'All units +15% HP, workers +15% gathering.' },
  loom: { name: 'Loom', icon: '🧵', cost: { gold: 50 }, time: 20, era: 1, desc: 'Villagers +15 HP, +1/+1 armor.' },
  carts: { name: 'Hand Carts', icon: '🛒', cost: { food: 150, wood: 100 }, time: 25, era: 2, desc: 'Villagers carry +40% and move +10% faster.' },
  plough: { name: 'Heavy Plough', icon: '🚜', cost: { food: 125, wood: 75 }, time: 20, era: 2, desc: 'Farms gather +25% faster.' },
  saws: { name: 'Bow Saw', icon: '🪚', cost: { food: 100, wood: 50 }, time: 20, era: 1, desc: '+20% wood gathering.' },
  picks: { name: 'Mining Picks', icon: '⛏️', cost: { food: 100, wood: 75 }, time: 20, era: 2, desc: '+20% gold & stone gathering.' },
  blades: { name: 'Forged Blades', icon: '⚒️', cost: { food: 150, gold: 50 }, time: 30, era: 2, desc: '+1 attack for infantry & cavalry.' },
  fletch: { name: 'Fletching', icon: '🪶', cost: { food: 100, wood: 50 }, time: 25, era: 2, desc: '+1 attack & +1 range for archers and buildings.' },
  mail: { name: 'Chain Mail', icon: '🦺', cost: { food: 150, gold: 75 }, time: 30, era: 2, desc: '+1/+1 armor for infantry & cavalry.' },
  elite: { name: 'Veteran Training', icon: '🎖️', cost: { food: 400, gold: 300 }, time: 45, era: 3, desc: 'All military +20% HP and +1 attack.' },
};

// ---- Civilizations ----
// mods: gather multipliers, unit hp/speed/range tweaks, start bonus.
const CIVS = {
  vale: { name: 'Valemark', color: '#2f7de1', unique: 'longbow',
    blurb: 'Archer & farming civ. Archers +1 range. Farms +20% food rate. Unique: Longbowman.',
    mods: { archRange: 1, gather: { farm: 1.2 } } },
  steppe: { name: 'Steppe Khanate', color: '#d9412b', unique: 'horsearcher',
    blurb: 'Cavalry civ. Cavalry +15% speed & +10% HP. Start +100 food. Unique: Horse Archer.',
    mods: { cavSpeed: 1.15, cavHp: 1.1, startBonus: { food: 100 } } },
};

const GATHER_RATE = { tree: 0.58, berry: 0.6, gold: 0.52, stone: 0.5, farm: 0.52 };
const RES_KIND_TYPE = { tree: 'wood', berry: 'food', gold: 'gold', stone: 'stone', farm: 'food' };
const RES_START = { tree: 100, berry: 125, gold: 700, stone: 350 };
const FARM_FOOD = 275;

const DIFFS = {
  easy: { name: 'Easy', workers: 16, armyMin: 6, firstAttack: 600, gather: 0.8, wave: 160 },
  normal: { name: 'Normal', workers: 24, armyMin: 10, firstAttack: 450, gather: 1.0, wave: 120 },
  hard: { name: 'Hard', workers: 32, armyMin: 12, firstAttack: 360, gather: 1.3, wave: 95 },
};

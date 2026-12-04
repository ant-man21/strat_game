'use strict';
// =====================================================================
//  GAME DATA — everything moddable lives here.  See MODDING.md.
// =====================================================================
const GAME_TITLE = 'Banners of the Realm';
const TILE = 32;
const MAP_W = 80, MAP_H = 80;
const RES = ['food', 'wood', 'gold', 'stone'];
const RES_ICON = { food: '🍖', wood: '🪵', gold: '🪙', stone: '🪨' };
const ERA_NAMES = ['', 'Hamlet Age', 'Township Age', 'Stronghold Age', 'Empire Age'];
const POP_MAX = 150;
const START_RES = { food: 200, wood: 200, gold: 100, stone: 200 };
const PLAYER_COLORS = ['#2f7de1', '#d9412b', '#e8e2d0'];
const GAIA = 2; // nature: animals

// ---------------------------------------------------------------------
// Units.  cls: worker | inf | arch | cav | siege | monk | animal
//   range/los in tiles, speed tiles/sec, cd = seconds between attacks
//   bonus: extra damage vs a class ('bld' = buildings)
//   line: units sharing a line upgrade into each other (see TECH .upg)
// ---------------------------------------------------------------------
const UT = {
  worker: { name: 'Villager', icon: '👷', hp: 25, atk: 3, range: 0.2, cd: 1.5, speed: 1.5, armor: 0, parmor: 0, los: 4,
    cost: { food: 50 }, time: 13, from: 'townhall', era: 1, cls: 'worker', r: 6, bonus: { animal: 2 }, desc: 'Gathers, hunts, builds and repairs.' },

  // --- infantry
  militia: { name: 'Militia', icon: '🪓', hp: 40, atk: 4, range: 0.2, cd: 2, speed: 1.4, armor: 0, parmor: 1, los: 4, cost: { food: 60, gold: 20 }, time: 14, from: 'barracks', era: 1, cls: 'inf', r: 7, bonus: { bld: 2 }, tier: 0, desc: 'Basic infantry.' },
  footman: { name: 'Footman', icon: '🪖', hp: 45, atk: 6, range: 0.2, cd: 2, speed: 1.4, armor: 0, parmor: 1, los: 4, cost: { food: 60, gold: 20 }, time: 14, from: 'barracks', era: 2, cls: 'inf', r: 7, bonus: { bld: 2, inf: 2 }, tier: 1, desc: 'Trained infantry.' },
  swordsman: { name: 'Swordsman', icon: '🗡️', hp: 60, atk: 9, range: 0.2, cd: 2, speed: 1.4, armor: 1, parmor: 1, los: 5, cost: { food: 60, gold: 20 }, time: 14, from: 'barracks', era: 3, cls: 'inf', r: 7, bonus: { bld: 3, inf: 2 }, tier: 2, desc: 'Sturdy heavy infantry.' },
  blademaster: { name: 'Blademaster', icon: '⚔️', hp: 75, atk: 12, range: 0.2, cd: 2, speed: 1.45, armor: 1, parmor: 1, los: 5, cost: { food: 60, gold: 20 }, time: 14, from: 'barracks', era: 4, cls: 'inf', r: 7, bonus: { bld: 4, inf: 3 }, tier: 3, desc: 'Elite heavy infantry.' },
  spear: { name: 'Spearman', icon: '🔱', hp: 45, atk: 3, range: 0.2, cd: 2.5, speed: 1.5, armor: 0, parmor: 0, los: 4, cost: { food: 35, wood: 25 }, time: 11, from: 'barracks', era: 2, cls: 'inf', r: 7, bonus: { cav: 15, animal: 3 }, tier: 0, desc: 'Cheap anti-cavalry infantry.' },
  pikeman: { name: 'Pikeman', icon: '🔱', hp: 55, atk: 4, range: 0.2, cd: 2.5, speed: 1.5, armor: 0, parmor: 0, los: 4, cost: { food: 35, wood: 25 }, time: 11, from: 'barracks', era: 3, cls: 'inf', r: 7, bonus: { cav: 22, animal: 3 }, tier: 1, desc: 'Anti-cavalry. Wrecks knights.' },
  halberd: { name: 'Halberdier', icon: '🔱', hp: 60, atk: 6, range: 0.2, cd: 2.5, speed: 1.5, armor: 0, parmor: 0, los: 4, cost: { food: 35, wood: 25 }, time: 11, from: 'barracks', era: 4, cls: 'inf', r: 7, bonus: { cav: 32, animal: 4 }, tier: 2, desc: 'Ultimate anti-cavalry.' },

  // --- archery
  archer: { name: 'Archer', icon: '🏹', hp: 30, atk: 4, range: 4, cd: 2, speed: 1.45, armor: 0, parmor: 0, los: 6, cost: { wood: 25, gold: 45 }, time: 13, from: 'range', era: 2, cls: 'arch', r: 6, bonus: { inf: 2 }, proj: true, tier: 0, desc: 'Ranged. Beats infantry, loses to cavalry & skirmishers.' },
  crossbow: { name: 'Crossbowman', icon: '🏹', hp: 35, atk: 5, range: 5, cd: 2, speed: 1.45, armor: 0, parmor: 0, los: 7, cost: { wood: 25, gold: 45 }, time: 13, from: 'range', era: 3, cls: 'arch', r: 6, bonus: { inf: 3 }, proj: true, tier: 1, desc: 'Improved ranged infantry.' },
  marksman: { name: 'Marksman', icon: '🏹', hp: 40, atk: 6, range: 5, cd: 2, speed: 1.45, armor: 0, parmor: 1, los: 7, cost: { wood: 25, gold: 45 }, time: 13, from: 'range', era: 4, cls: 'arch', r: 6, bonus: { inf: 4 }, proj: true, tier: 2, desc: 'Elite ranged infantry.' },
  skirm: { name: 'Skirmisher', icon: '🎯', hp: 30, atk: 2, range: 4, cd: 3, speed: 1.45, armor: 0, parmor: 3, los: 6, cost: { food: 25, wood: 35 }, time: 12, from: 'range', era: 2, cls: 'arch', r: 6, bonus: { arch: 4 }, proj: true, tier: 0, desc: 'Cheap javelins. Counters archers.' },
  javelin: { name: 'Javelineer', icon: '🎯', hp: 35, atk: 3, range: 5, cd: 3, speed: 1.45, armor: 0, parmor: 4, los: 7, cost: { food: 25, wood: 35 }, time: 12, from: 'range', era: 3, cls: 'arch', r: 6, bonus: { arch: 5 }, proj: true, tier: 1, desc: 'Hardened archer hunter.' },

  // --- cavalry
  scout: { name: 'Outrider', icon: '🐎', hp: 45, atk: 3, range: 0.2, cd: 2, speed: 2.6, armor: 0, parmor: 2, los: 8, cost: { food: 80 }, time: 13, from: 'stable', era: 1, cls: 'cav', r: 9, bonus: { arch: 4, worker: 2, animal: 2 }, tier: 0, desc: 'Fast scout. Raids villagers.' },
  lightrider: { name: 'Light Rider', icon: '🐎', hp: 60, atk: 7, range: 0.2, cd: 2, speed: 2.6, armor: 0, parmor: 2, los: 8, cost: { food: 80 }, time: 13, from: 'stable', era: 3, cls: 'cav', r: 9, bonus: { arch: 6, monk: 6, worker: 3 }, tier: 1, desc: 'Raider. Hunts archers & monks.' },
  lancer: { name: 'Lancer', icon: '🐎', hp: 75, atk: 8, range: 0.2, cd: 2, speed: 2.6, armor: 0, parmor: 2, los: 9, cost: { food: 80 }, time: 13, from: 'stable', era: 4, cls: 'cav', r: 9, bonus: { arch: 8, monk: 10, worker: 4 }, tier: 2, desc: 'Elite light cavalry.' },
  knight: { name: 'Knight', icon: '🛡️', hp: 110, atk: 10, range: 0.2, cd: 1.8, speed: 2.1, armor: 2, parmor: 2, los: 5, cost: { food: 60, gold: 75 }, time: 18, from: 'stable', era: 3, cls: 'cav', r: 10, tier: 0, desc: 'Heavy cavalry. Fears pikes.' },
  heavyknight: { name: 'Heavy Knight', icon: '🛡️', hp: 130, atk: 12, range: 0.2, cd: 1.8, speed: 2.1, armor: 2, parmor: 3, los: 5, cost: { food: 60, gold: 75 }, time: 18, from: 'stable', era: 4, cls: 'cav', r: 10, tier: 1, desc: 'Elite heavy cavalry.' },

  // --- siege
  ram: { name: 'Battering Ram', icon: '🐏', hp: 180, atk: 2, range: 0.2, cd: 4, speed: 0.8, armor: 0, parmor: 100, los: 3, cost: { wood: 160, gold: 75 }, time: 22, from: 'workshop', era: 3, cls: 'siege', r: 13, bonus: { bld: 90, siege: 40 }, onlyBuildings: true, tier: 0, desc: 'Smashes buildings. Shrugs off arrows.' },
  ironram: { name: 'Iron Ram', icon: '🐏', hp: 240, atk: 3, range: 0.2, cd: 4, speed: 0.85, armor: 1, parmor: 140, los: 3, cost: { wood: 160, gold: 75 }, time: 22, from: 'workshop', era: 4, cls: 'siege', r: 13, bonus: { bld: 130, siege: 60 }, onlyBuildings: true, tier: 1, desc: 'Reinforced ram.' },
  catapult: { name: 'Catapult', icon: '☄️', hp: 50, atk: 30, range: 7, minRange: 2.5, cd: 5, speed: 0.6, armor: 0, parmor: 6, los: 8, cost: { wood: 160, gold: 135 }, time: 26, from: 'workshop', era: 3, cls: 'siege', r: 12, bonus: { bld: 15, siege: 10 }, proj: true, splash: 1.0, tier: 0, desc: 'Hurls rocks. Splash damage vs groups.' },
  heavycat: { name: 'Heavy Catapult', icon: '☄️', hp: 60, atk: 40, range: 8, minRange: 2.5, cd: 5, speed: 0.6, armor: 0, parmor: 7, los: 9, cost: { wood: 160, gold: 135 }, time: 26, from: 'workshop', era: 4, cls: 'siege', r: 12, bonus: { bld: 20, siege: 15 }, proj: true, splash: 1.25, tier: 1, desc: 'Bigger rocks, bigger splash.' },
  trebuchet: { name: 'Trebuchet', icon: '🏗️', hp: 150, atk: 200, range: 13, minRange: 4, cd: 10, speed: 0.6, armor: 1, parmor: 150, los: 13, cost: { wood: 200, gold: 200 }, time: 40, from: 'workshop', era: 4, cls: 'siege', r: 14, onlyBuildings: true, proj: true, desc: 'Demolishes buildings from far away.' },

  // --- monks
  monk: { name: 'Monk', icon: '🧙', hp: 30, atk: 0, range: 4, cd: 1, speed: 1.1, armor: 0, parmor: 0, los: 9, cost: { gold: 100 }, time: 22, from: 'monastery', era: 3, cls: 'monk', r: 6, heal: 2.2,
    desc: 'Heals nearby units. Can carry relics to a Monastery.' },

  // --- civ unique units (trained at the Keep)
  longbow: { name: 'Longbowman', icon: '🏹', hp: 35, atk: 6, range: 7, cd: 2, speed: 1.4, armor: 0, parmor: 1, los: 9, cost: { wood: 35, gold: 40 }, time: 16, from: 'keep', era: 3, cls: 'arch', r: 6, bonus: { inf: 2 }, proj: true, civ: 'vale', tier: 0, desc: 'Unique: outranges everything.' },
  longbowElite: { name: 'Elite Longbowman', icon: '🏹', hp: 40, atk: 7, range: 8, cd: 2, speed: 1.4, armor: 0, parmor: 2, los: 10, cost: { wood: 35, gold: 40 }, time: 16, from: 'keep', era: 3, cls: 'arch', r: 6, bonus: { inf: 3 }, proj: true, civ: 'vale', tier: 1, desc: 'Unique: extreme range.' },
  horsearcher: { name: 'Horse Archer', icon: '🐎', hp: 60, atk: 5, range: 4, cd: 2, speed: 2.3, armor: 0, parmor: 1, los: 7, cost: { wood: 40, gold: 60 }, time: 16, from: 'keep', era: 3, cls: 'cav', r: 9, bonus: { inf: 1 }, proj: true, civ: 'steppe', tier: 0, desc: 'Unique: mounted archer.' },
  horsearcherElite: { name: 'Elite Horse Archer', icon: '🐎', hp: 70, atk: 6, range: 5, cd: 1.9, speed: 2.4, armor: 1, parmor: 2, los: 8, cost: { wood: 40, gold: 60 }, time: 16, from: 'keep', era: 3, cls: 'cav', r: 9, bonus: { inf: 2 }, proj: true, civ: 'steppe', tier: 1, desc: 'Unique: elite mounted archer.' },

  // --- animals (Gaia).  food = meat left on the carcass
  sheep: { name: 'Sheep', icon: '🐑', hp: 7, atk: 0, range: 0, cd: 9, speed: 0.75, armor: 0, parmor: 0, los: 3, cls: 'animal', r: 7, food: 100, herd: true, desc: 'Claim it by walking near. Villagers butcher it for food.' },
  deer: { name: 'Deer', icon: '🦌', hp: 5, atk: 0, range: 0, cd: 9, speed: 1.9, armor: 0, parmor: 0, los: 3, cls: 'animal', r: 8, food: 140, flee: true, desc: 'Skittish game. Hunt with villagers.' },
  boar: { name: 'Wild Boar', icon: '🐗', hp: 75, atk: 6, range: 0.2, cd: 2, speed: 1.35, armor: 0, parmor: 1, los: 3, cls: 'animal', r: 9, food: 340, fights: true, desc: 'Lots of meat. Fights back — bring friends.' },
  wolf: { name: 'Wolf', icon: '🐺', hp: 25, atk: 4, range: 0.2, cd: 1.5, speed: 1.9, armor: 0, parmor: 0, los: 5, cls: 'animal', r: 8, food: 0, hostile: true, desc: 'Dangerous. Attacks anything nearby.' },
};

// Upgrade lines: the base unit trained at a building + what it becomes.
const LINES = {
  militia: ['militia', 'footman', 'swordsman', 'blademaster'],
  spear: ['spear', 'pikeman', 'halberd'],
  archer: ['archer', 'crossbow', 'marksman'],
  skirm: ['skirm', 'javelin'],
  scout: ['scout', 'lightrider', 'lancer'],
  knight: ['knight', 'heavyknight'],
  ram: ['ram', 'ironram'],
  catapult: ['catapult', 'heavycat'],
  longbow: ['longbow', 'longbowElite'],
  horsearcher: ['horsearcher', 'horsearcherElite'],
};

// ---------------------------------------------------------------------
// Buildings.  size in tiles.
// ---------------------------------------------------------------------
const W1 = { armor: 1, parmor: 7 };
const BT = {
  townhall: { name: 'Town Hall', icon: '🏛️', size: 3, hp: 2000, cost: { wood: 275, stone: 100 }, time: 90, era: 2, pop: 5,
    drop: ['food', 'wood', 'gold', 'stone'], trains: ['worker'], techs: ['era2', 'era3', 'era4', 'garb', 'packframes', 'oxcarts', 'watchbells'], los: 8,
    atk: 4, arange: 6, acd: 2, armor: 3, parmor: 7, desc: 'Trains villagers, accepts all resources, advances ages.' },
  house: { name: 'House', icon: '🏠', size: 2, hp: 500, cost: { wood: 30 }, time: 14, era: 1, pop: 5, los: 3, ...W1, desc: '+5 population.' },
  mill: { name: 'Mill', icon: '🌾', size: 2, hp: 600, cost: { wood: 100 }, time: 20, era: 1, drop: ['food'], techs: ['ironhoes', 'irrigation', 'seedsel'], los: 4, ...W1, desc: 'Food drop-off. Unlocks farms.' },
  camp: { name: 'Storehouse', icon: '📦', size: 2, hp: 600, cost: { wood: 100 }, time: 20, era: 1, drop: ['wood', 'gold', 'stone'], techs: ['axes1', 'axes2', 'axes3', 'gold1', 'gold2', 'stone1', 'stone2'], los: 4, ...W1, desc: 'Wood, gold & stone drop-off.' },
  farm: { name: 'Farm', icon: '🌱', size: 2, hp: 200, cost: { wood: 60 }, time: 8, era: 1, farm: true, needs: 'mill', los: 1, armor: 0, parmor: 0, desc: 'Renewable food. Auto re-seeds for 60 wood.' },
  palisade: { name: 'Palisade Wall', icon: '🪵', size: 1, hp: 250, cost: { wood: 3 }, time: 4, era: 1, los: 2, wall: true, armor: 2, parmor: 5, desc: 'Cheap wooden wall. Drag a line.' },
  barracks: { name: 'Barracks', icon: '⚔️', size: 3, hp: 1200, cost: { wood: 175 }, time: 32, era: 1, trains: ['militia', 'spear'], techs: ['up_footman', 'up_swordsman', 'up_blademaster', 'up_pikeman', 'up_halberd', 'drill'], los: 5, ...W1, desc: 'Trains infantry.' },
  stable: { name: 'Stable', icon: '🐴', size: 3, hp: 1200, cost: { wood: 175 }, time: 32, era: 2, trains: ['scout', 'knight'], techs: ['up_lightrider', 'up_lancer', 'up_heavyknight', 'breeds1', 'breeds2'], needs: 'barracks', los: 5, ...W1, desc: 'Trains cavalry.' },
  range: { name: 'Archery Range', icon: '🎯', size: 3, hp: 1200, cost: { wood: 175 }, time: 32, era: 2, trains: ['archer', 'skirm'], techs: ['up_crossbow', 'up_marksman', 'up_javelin', 'quickdraw'], needs: 'barracks', los: 5, ...W1, desc: 'Trains ranged units.' },
  forge: { name: 'Forge', icon: '🔨', size: 2, hp: 1000, cost: { wood: 150 }, time: 30, era: 2, techs: ['mel1', 'mel2', 'mel3', 'rng1', 'rng2', 'rng3', 'ia1', 'ia2', 'ia3', 'ca1', 'ca2', 'ca3', 'aa1', 'aa2', 'aa3'], los: 4, ...W1, desc: 'Weapon & armor upgrades.' },
  market: { name: 'Market', icon: '⚖️', size: 3, hp: 1400, cost: { wood: 175 }, time: 40, era: 2, techs: ['coinage', 'guilds'], los: 5, market: true, ...W1, desc: 'Buy and sell resources for gold.' },
  tower: { name: 'Watch Tower', icon: '🗼', size: 1, hp: 700, cost: { wood: 25, stone: 125 }, time: 35, era: 2, los: 8, atk: 5, arange: 7, acd: 2, armor: 1, parmor: 7, desc: 'Shoots arrows at enemies.' },
  wall: { name: 'Stone Wall', icon: '🧱', size: 1, hp: 1600, cost: { stone: 5 }, time: 7, era: 2, los: 2, wall: true, armor: 8, parmor: 10, desc: 'Strong wall. Drag a line.' },
  gate: { name: 'Gate', icon: '🚪', size: 1, hp: 2000, cost: { stone: 30 }, time: 20, era: 2, los: 3, gate: true, armor: 8, parmor: 10, desc: 'Your units pass, enemies don\'t.' },
  monastery: { name: 'Monastery', icon: '⛪', size: 3, hp: 2100, cost: { wood: 175 }, time: 40, era: 3, trains: ['monk'], techs: ['devotion', 'sandals', 'herbalism'], los: 6, relics: true, ...W1, desc: 'Trains monks. Store relics here for gold.' },
  university: { name: 'University', icon: '🎓', size: 3, hp: 2100, cost: { wood: 200 }, time: 45, era: 3, techs: ['masonry', 'engineering', 'geometry', 'alchemy', 'siegecraft'], los: 5, ...W1, desc: 'Advanced research.' },
  workshop: { name: 'Siege Workshop', icon: '⚙️', size: 3, hp: 1200, cost: { wood: 200 }, time: 36, era: 3, trains: ['ram', 'catapult', 'trebuchet'], techs: ['up_ironram', 'up_heavycat'], los: 5, ...W1, desc: 'Builds siege weapons.' },
  keep: { name: 'Keep', icon: '🏯', size: 4, hp: 4800, cost: { stone: 650 }, time: 120, era: 3, trains: ['@unique'], techs: ['elite', 'up_longbowElite', 'up_horsearcherElite'], los: 10,
    atk: 8, arange: 8, acd: 1.5, armor: 8, parmor: 10, pop: 10, desc: 'Fortress. Trains your civ\'s unique unit.' },
};
const BUILD_MENU = ['house', 'mill', 'camp', 'farm', 'palisade', 'barracks', 'stable', 'range', 'forge', 'market', 'tower', 'wall', 'gate', 'monastery', 'university', 'workshop', 'keep', 'townhall'];

// ---------------------------------------------------------------------
// Techs.  eff: list of [kind, target, amount...] — applied in engine.applyTech
//   atk group(melee|ranged|bld|siege) n · arm cls melee pierce · hp cls mult · hpAdd cls n
//   spd cls mult · rof cls mult · rng group n · gather kind mult · carry mult · los n
//   build mult · heal mult · farm n · fee n · upg (unit line upgrade, see .upg)
// ---------------------------------------------------------------------
const T_ = (name, icon, cost, time, era, desc, eff, extra = {}) => ({ name, icon, cost, time, era, desc, eff, ...extra });
const TECH = {
  era2: T_('Advance to Township Age', '⏫', { food: 500 }, 40, 1, 'New units, buildings & upgrades.', [], { maxEra: 1, toEra: 2 }),
  era3: T_('Advance to Stronghold Age', '🏰', { food: 800, gold: 200 }, 55, 2, 'Knights, siege, monks, the Keep.', [], { maxEra: 2, toEra: 3 }),
  era4: T_('Advance to Empire Age', '👑', { food: 1000, gold: 800 }, 70, 3, 'Top-tier units and upgrades.', [], { maxEra: 3, toEra: 4 }),
  // town hall
  garb: T_('Sturdy Garb', '🧥', { gold: 50 }, 20, 1, 'Villagers +15 HP, +1/+2 armor.', [['hpAdd', 'worker', 15], ['arm', 'worker', 1, 2]]),
  packframes: T_('Pack Frames', '🎒', { food: 150, wood: 50 }, 25, 2, 'Villagers carry +25% and walk +10% faster.', [['carry', 1.25], ['spd', 'worker', 1.1]]),
  oxcarts: T_('Ox Carts', '🛒', { food: 300, wood: 200 }, 40, 3, 'Villagers carry +30% and walk +10% faster.', [['carry', 1.3], ['spd', 'worker', 1.1]], { req: 'packframes' }),
  watchbells: T_('Watch Bells', '👁️', { food: 75 }, 20, 2, 'Buildings see +3 tiles further.', [['los', 3]]),
  // mill
  ironhoes: T_('Iron Hoes', '⛏️', { food: 75, wood: 75 }, 20, 2, 'Farms +15% faster and +75 food.', [['gather', 'farm', 1.15], ['farm', 75]]),
  irrigation: T_('Irrigation', '💧', { food: 250, wood: 125 }, 40, 3, 'Farms +15% faster and +125 food.', [['gather', 'farm', 1.15], ['farm', 125]], { req: 'ironhoes' }),
  seedsel: T_('Seed Selection', '🌾', { food: 750, wood: 350 }, 60, 4, 'Farms +15% faster and +175 food.', [['gather', 'farm', 1.15], ['farm', 175]], { req: 'irrigation' }),
  // storehouse
  axes1: T_('Sharp Axes', '🪓', { food: 100, wood: 50 }, 20, 1, '+20% wood gathering.', [['gather', 'tree', 1.2]]),
  axes2: T_('Felling Saws', '🪚', { food: 150, wood: 100 }, 30, 3, '+20% wood gathering.', [['gather', 'tree', 1.2]], { req: 'axes1' }),
  axes3: T_('Timber Sledges', '🛷', { food: 300, wood: 200 }, 40, 4, '+10% wood gathering.', [['gather', 'tree', 1.1]], { req: 'axes2' }),
  gold1: T_('Gold Panning', '🥇', { food: 100, wood: 75 }, 25, 2, '+15% gold gathering.', [['gather', 'gold', 1.15]]),
  gold2: T_('Deep Shafts', '🕳️', { food: 200, wood: 150 }, 40, 3, '+15% gold gathering.', [['gather', 'gold', 1.15]], { req: 'gold1' }),
  stone1: T_('Quarry Wedges', '🔩', { food: 100, wood: 75 }, 25, 2, '+15% stone gathering.', [['gather', 'stone', 1.15]]),
  stone2: T_('Stone Sledges', '🧱', { food: 200, wood: 150 }, 40, 3, '+15% stone gathering.', [['gather', 'stone', 1.15]], { req: 'stone1' }),
  // forge: melee / ranged / infantry armor / cavalry armor / archer armor
  mel1: T_('Forged Blades', '⚒️', { food: 150 }, 30, 2, '+1 attack: infantry & cavalry.', [['atk', 'melee', 1]]),
  mel2: T_('Tempered Steel', '⚒️', { food: 220, gold: 120 }, 45, 3, '+1 attack: infantry & cavalry.', [['atk', 'melee', 1]], { req: 'mel1' }),
  mel3: T_('Masterwork Edges', '⚒️', { food: 275, gold: 225 }, 60, 4, '+2 attack: infantry & cavalry.', [['atk', 'melee', 2]], { req: 'mel2' }),
  rng1: T_('Fletched Shafts', '🪶', { food: 100, wood: 50 }, 25, 2, '+1 attack & +1 range: archers & towers.', [['atk', 'ranged', 1], ['atk', 'bld', 1], ['rng', 'ranged', 1], ['rng', 'bld', 1]]),
  rng2: T_('Barbed Heads', '🪶', { food: 200, gold: 100 }, 35, 3, '+1 attack & +1 range: archers & towers.', [['atk', 'ranged', 1], ['atk', 'bld', 1], ['rng', 'ranged', 1], ['rng', 'bld', 1]], { req: 'rng1' }),
  rng3: T_('Steel Tips', '🪶', { food: 300, gold: 200 }, 45, 4, '+1 attack: archers & towers.', [['atk', 'ranged', 1], ['atk', 'bld', 1]], { req: 'rng2' }),
  ia1: T_('Quilted Coats', '🦺', { food: 100 }, 25, 2, 'Infantry +1/+1 armor.', [['arm', 'inf', 1, 1]]),
  ia2: T_('Ring Mail', '🦺', { food: 200, gold: 100 }, 35, 3, 'Infantry +1/+1 armor.', [['arm', 'inf', 1, 1]], { req: 'ia1' }),
  ia3: T_('Plate Harness', '🦺', { food: 300, gold: 150 }, 45, 4, 'Infantry +1/+2 armor.', [['arm', 'inf', 1, 2]], { req: 'ia2' }),
  ca1: T_('Leather Barding', '🐴', { food: 150 }, 25, 2, 'Cavalry +1/+1 armor.', [['arm', 'cav', 1, 1]]),
  ca2: T_('Scale Barding', '🐴', { food: 250, gold: 150 }, 35, 3, 'Cavalry +1/+1 armor.', [['arm', 'cav', 1, 1]], { req: 'ca1' }),
  ca3: T_('Plate Barding', '🐴', { food: 350, gold: 200 }, 45, 4, 'Cavalry +1/+2 armor.', [['arm', 'cav', 1, 2]], { req: 'ca2' }),
  aa1: T_('Padded Vests', '🧥', { food: 100 }, 25, 2, 'Archers +1/+1 armor.', [['arm', 'arch', 1, 1]]),
  aa2: T_('Hardened Leather', '🧥', { food: 150, gold: 150 }, 35, 3, 'Archers +1/+1 armor.', [['arm', 'arch', 1, 1]], { req: 'aa1' }),
  aa3: T_('Brigandines', '🧥', { food: 250, gold: 250 }, 45, 4, 'Archers +1/+2 armor.', [['arm', 'arch', 1, 2]], { req: 'aa2' }),
  // unit line upgrades
  up_footman: T_('Train Footmen', '🪖', { food: 100, gold: 40 }, 30, 2, 'Militia → Footman.', [], { upg: 'footman' }),
  up_swordsman: T_('Train Swordsmen', '🗡️', { food: 150, gold: 65 }, 40, 3, 'Footman → Swordsman.', [], { upg: 'swordsman', req: 'up_footman' }),
  up_blademaster: T_('Train Blademasters', '⚔️', { food: 750, gold: 350 }, 60, 4, 'Swordsman → Blademaster.', [], { upg: 'blademaster', req: 'up_swordsman' }),
  up_pikeman: T_('Train Pikemen', '🔱', { food: 215, gold: 90 }, 40, 3, 'Spearman → Pikeman.', [], { upg: 'pikeman' }),
  up_halberd: T_('Train Halberdiers', '🔱', { food: 300, gold: 600 }, 50, 4, 'Pikeman → Halberdier.', [], { upg: 'halberd', req: 'up_pikeman' }),
  drill: T_('Drill Marching', '🥁', { food: 200, gold: 100 }, 30, 3, 'Infantry move +12% faster.', [['spd', 'inf', 1.12]]),
  up_crossbow: T_('Train Crossbowmen', '🏹', { food: 125, gold: 75 }, 35, 3, 'Archer → Crossbowman.', [], { upg: 'crossbow' }),
  up_marksman: T_('Train Marksmen', '🏹', { food: 350, gold: 300 }, 50, 4, 'Crossbowman → Marksman.', [], { upg: 'marksman', req: 'up_crossbow' }),
  up_javelin: T_('Train Javelineers', '🎯', { wood: 230, gold: 130 }, 40, 3, 'Skirmisher → Javelineer.', [], { upg: 'javelin' }),
  quickdraw: T_('Quick Draw', '💨', { food: 300, wood: 175 }, 40, 3, 'Archers shoot 15% faster.', [['rof', 'arch', 0.85]]),
  up_lightrider: T_('Train Light Riders', '🐎', { food: 150, gold: 50 }, 40, 3, 'Outrider → Light Rider.', [], { upg: 'lightrider' }),
  up_lancer: T_('Train Lancers', '🐎', { food: 500, gold: 600 }, 50, 4, 'Light Rider → Lancer.', [], { upg: 'lancer', req: 'up_lightrider' }),
  up_heavyknight: T_('Train Heavy Knights', '🛡️', { food: 300, gold: 300 }, 50, 4, 'Knight → Heavy Knight.', [], { upg: 'heavyknight' }),
  breeds1: T_('Strong Breeds', '💪', { food: 150, gold: 100 }, 40, 3, 'Cavalry +20 HP.', [['hpAdd', 'cav', 20]]),
  breeds2: T_('Swift Breeds', '🐇', { food: 150 }, 40, 2, 'Cavalry move +10% faster.', [['spd', 'cav', 1.1]]),
  up_ironram: T_('Iron Rams', '🐏', { food: 300 }, 50, 4, 'Ram → Iron Ram.', [], { upg: 'ironram' }),
  up_heavycat: T_('Heavy Catapults', '☄️', { food: 1000, wood: 800 }, 60, 4, 'Catapult → Heavy Catapult.', [], { upg: 'heavycat' }),
  up_longbowElite: T_('Elite Longbowmen', '🏹', { food: 850, gold: 850 }, 60, 3, 'Longbowman → Elite.', [], { upg: 'longbowElite', civ: 'vale' }),
  up_horsearcherElite: T_('Elite Horse Archers', '🐎', { food: 900, gold: 700 }, 60, 3, 'Horse Archer → Elite.', [], { upg: 'horsearcherElite', civ: 'steppe' }),
  elite: T_('Veteran Training', '🎖️', { food: 400, gold: 300 }, 45, 3, 'All military +15% HP and +1 attack.', [['hp', 'mil', 1.15], ['atk', 'melee', 1], ['atk', 'ranged', 1]]),
  // market
  coinage: T_('Coinage', '🪙', { food: 200, gold: 100 }, 40, 3, 'Market fee 30% → 15%.', [['fee', -0.15]]),
  guilds: T_('Trade Guilds', '🤝', { food: 300, gold: 200 }, 50, 4, 'Market fee −10% more.', [['fee', -0.1]], { req: 'coinage' }),
  // monastery
  devotion: T_('Devotion', '🙏', { gold: 120 }, 40, 3, 'Monks +50% HP.', [['hp', 'monk', 1.5]]),
  sandals: T_('Pilgrim Sandals', '🩴', { gold: 140 }, 40, 3, 'Monks move +15% faster.', [['spd', 'monk', 1.15]]),
  herbalism: T_('Herbalism', '🌿', { gold: 200 }, 40, 3, 'Monks heal 60% faster.', [['heal', 1.6]]),
  // university
  masonry: T_('Reinforced Masonry', '🧱', { wood: 175, stone: 150 }, 40, 3, 'Buildings +15% HP, +1/+1 armor.', [['hp', 'bld', 1.15], ['arm', 'bld', 1, 1]]),
  engineering: T_('Engineering', '📐', { food: 200, wood: 100 }, 40, 3, 'Villagers build 30% faster.', [['build', 1.3]]),
  geometry: T_('Geometry', '📏', { food: 300, wood: 200 }, 40, 3, 'Towers, town halls & keeps +1 range, +1 attack.', [['rng', 'bld', 1], ['atk', 'bld', 1]]),
  alchemy: T_('Alchemy', '⚗️', { food: 300, gold: 200 }, 50, 4, 'All ranged units +1 attack.', [['atk', 'ranged', 1], ['atk', 'bld', 1]]),
  siegecraft: T_('Siegecraft', '🛠️', { food: 400, wood: 300 }, 50, 4, 'Siege +1 range, +20% HP.', [['rng', 'siege', 1], ['hp', 'siege', 1.2]]),
};

// ---- Civilizations ----
const CIVS = {
  vale: { name: 'Valemark', color: '#2f7de1', unique: 'longbow',
    blurb: 'Archer & farming civ. Archers +1 range. Farms +20% food rate. Unique: Longbowman.',
    mods: { archRange: 1, gather: { farm: 1.2 } } },
  steppe: { name: 'Steppe Khanate', color: '#d9412b', unique: 'horsearcher',
    blurb: 'Cavalry civ. Cavalry +15% speed & +10% HP. Start +100 food. Unique: Horse Archer.',
    mods: { cavSpeed: 1.15, cavHp: 1.1, startBonus: { food: 100 } } },
};

const GATHER_RATE = { tree: 0.58, berry: 0.6, gold: 0.52, stone: 0.5, farm: 0.52, carcass: 0.9 };
const RES_KIND_TYPE = { tree: 'wood', berry: 'food', gold: 'gold', stone: 'stone', farm: 'food', carcass: 'food' };
const RES_START = { tree: 100, berry: 125, gold: 700, stone: 350 };
const FARM_FOOD = 275;
const RELIC_GOLD = 0.5; // gold / sec per stored relic
const MARKET_FEE = 0.3;

const DIFFS = {
  easy: { name: 'Easy', workers: 18, armyMin: 6, firstAttack: 660, gather: 0.8, wave: 170 },
  normal: { name: 'Normal', workers: 32, armyMin: 10, firstAttack: 480, gather: 1.0, wave: 130 },
  hard: { name: 'Hard', workers: 42, armyMin: 14, firstAttack: 390, gather: 1.3, wave: 100 },
};

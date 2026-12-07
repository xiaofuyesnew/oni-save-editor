import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { attributeGuides, traitEffects } from './game-guides.js';
import { geyserTypes } from './geyser-types.js';
import { progressionCatalog } from './progression.js';

export const attributes = {
  SpaceNavigation: '驾驶', Construction: '建造', Digging: '挖掘', Machinery: '机械',
  Athletics: '运动', Learning: '科学', Cooking: '烹饪', Caring: '医疗', Strength: '力量',
  Art: '创造', Botanist: '农业', Ranching: '畜牧', PowerTinker: '操作调校',
  FarmTinker: '农业调校', Immunity: '免疫', LifeSupport: '生命维持', Toggle: '切换操作',
};
export const amounts = {
  HitPoints: { label: '生命值', unit: '%', min: 0, max: 100 },
  Stress: { label: '压力', unit: '%', min: 0, max: 100 },
  Stamina: { label: '体力', unit: '%', min: 0, max: 100 },
  Breath: { label: '呼吸', unit: '%', min: 0, max: 100 },
  Bladder: { label: '膀胱', unit: '%', min: 0, max: 100 },
  Calories: { label: '热量', unit: 'kcal', min: 0, max: 10000, scale: 1000 },
  ImmuneLevel: { label: '免疫水平', unit: '%', min: 0, max: 100 },
  Toxicity: { label: '毒素', unit: '%', min: 0, max: 100 },
  RadiationBalance: { label: '辐射剂量', unit: 'rads', min: 0, max: 100000 },
};
const traitIds = [
  'Twinkletoes', 'StrongArm', 'StrongArm2', 'MoleHands', 'DiggingDown',
  'ConstructionUp', 'ConstructionDown', 'FastLearner', 'LearningDown',
  'MachineryDown', 'ArtUp', 'ArtDown', 'BotanistUp', 'BotanistDown', 'RanchingUp',
  'RanchingDown', 'CookingUp', 'CookingDown', 'CaringUp', 'CaringDown', 'DecorUp',
  'DecorDown', 'SmallBladder', 'IronGut', 'IrritableBowel', 'Narcolepsy', 'MouthBreather',
  'DiversLung', 'DeeperDiversLungs', 'BottomlessStomach', 'SmallStomach', 'Anemic', 'Flatulence', 'Snorer',
  'NightOwl', 'EarlyBird', 'Greasemonkey', 'Uncultured', 'InteriorDecorator', 'FrostProof',
  'HeatResistant', 'Allergies', 'CantBuild', 'CantDig', 'CantCook', 'CantResearch',
  'Pacifist', 'NoodleArms', 'Loner', 'SunnyDisposition', 'UnpracticedArtist',
  'StressVomiter', 'UglyCrier', 'BingeEater', 'Destructive', 'BalloonArtist',
  'SparkleStreaker', 'SuperProductive', 'StickerBomber', 'HappySinger', 'Banshee', 'Aggressive',
  'StrongImmuneSystem', 'WeakImmuneSystem', 'SimpleTastes', 'CalorieBurner', 'Foodie',
  'NightLight', 'BedsideManner', 'Chatty', 'SlowLearner', 'GreenThumb', 'None',
];
const fallbackTraits = {
  Twinkletoes: '健步如飞', StrongArm: '健美者',
  MoleHands: '鼹鼠之手', FastLearner: '快速学习者', Greasemonkey: '机灵鬼',
  DiversLung: '潜水员之肺', MouthBreather: '大口呼吸者', IronGut: '铁胃',
  Narcolepsy: '嗜睡症', NightOwl: '夜猫子', EarlyBird: '早起鸟',
  ConstructionUp: '擅长建造', ConstructionDown: '不擅建造', ArtDown: '不擅艺术',
  DecorUp: '喜爱装饰', FrostProof: '抗寒', StressVomiter: '呕吐者',
  UglyCrier: '大哭', BalloonArtist: '气球艺术家', SparkleStreaker: '闪光飞奔者',
};

export function readTranslations(gameDir) {
  const path = join(gameDir, 'OxygenNotIncluded_Data', 'StreamingAssets', 'strings', 'strings_preinstalled_zh_klei.po');
  if (!existsSync(path)) return new Map();
  const translations = new Map();
  for (const block of readFileSync(path, 'utf8').split(/\r?\n\r?\n/)) {
    const context = block.match(/^msgctxt (".*")$/m);
    const translated = block.match(/^msgstr (".*")((?:\r?\n".*")*)/m);
    if (!context || !translated) continue;
    try {
      const value = [translated[1], ...translated[2].split(/\r?\n/).filter(Boolean)].map(line => JSON.parse(line)).join('');
      translations.set(JSON.parse(context[1]), value.replace(/<[^>]+>/g, ''));
    } catch { /* Ignore malformed or unrelated translation entries. */ }
  }
  return translations;
}

export function getCatalog() {
  const gameDir = process.env.ONI_GAME_DIR || 'E:\\games\\OxygenNotIncluded';
  const strings = readTranslations(gameDir);
  const assemblyPath = join(gameDir, 'OxygenNotIncluded_Data', 'Managed', 'Assembly-CSharp.dll');
  const assembly = existsSync(assemblyPath) ? readFileSync(assemblyPath) : null;
  const traits = traitIds.filter(id => {
    if (strings.size && !strings.has(`STRINGS.DUPLICANTS.TRAITS.${id.toUpperCase()}.NAME`)) return false;
    if (!strings.size && !fallbackTraits[id]) return false;
    // .NET #US entries contain a compressed byte length, UTF-16 text, and
    // a terminal flag. All catalog IDs are short plain ASCII identifiers.
    const literal = Buffer.concat([Buffer.from([id.length * 2 + 1]), Buffer.from(id, 'utf16le'), Buffer.from([0])]);
    return !assembly || assembly.includes(literal);
  }).map(id => ({
    id,
    label: strings.get(`STRINGS.DUPLICANTS.TRAITS.${id.toUpperCase()}.NAME`) || fallbackTraits[id] || id,
    description: strings.get(`STRINGS.DUPLICANTS.TRAITS.${id.toUpperCase()}.DESC`) || '',
    effect: traitEffects[id] || strings.get(`STRINGS.DUPLICANTS.TRAITS.${id.toUpperCase()}.SHORT_DESC_TOOLTIP`) || strings.get(`STRINGS.DUPLICANTS.TRAITS.${id.toUpperCase()}.SHORT_DESC`) || '此特质的具体效果请参照游戏内说明。',
    category: ['StressVomiter', 'UglyCrier', 'BingeEater', 'Destructive', 'Banshee', 'Aggressive'].includes(id) ? '压力反应' : ['BalloonArtist', 'SparkleStreaker', 'SuperProductive', 'StickerBomber', 'HappySinger'].includes(id) ? '喜悦反应' : '特质',
  }));
  const traitTranslations = {};
  for (const [key, value] of strings) {
    const match = key.match(/^STRINGS\.DUPLICANTS\.TRAITS\.([A-Z0-9_]+)\.(NAME|DESC)$/);
    if (match) {
      traitTranslations[match[1]] ||= {};
      traitTranslations[match[1]][match[2] === 'NAME' ? 'label' : 'description'] = value;
    }
  }
  return { attributes, attributeGuides, amounts, traits, traitTranslations, ...progressionCatalog(strings), geyserTypes: geyserTypes(strings), gameDir: existsSync(gameDir) ? gameDir : null };
}

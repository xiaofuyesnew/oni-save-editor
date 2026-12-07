import { hashString } from './progression.js';

const choreLabels = { Combat:'攻击', LifeSupport:'维生', Toggle:'切换', MedicalAid:'医疗', Rocketry:'火箭', Basekeeping:'整理', Cook:'烹饪', Art:'装饰', Research:'研究', MachineOperating:'操作', Farming:'耕种', Ranching:'养殖', Build:'建造', Dig:'挖掘', Hauling:'供应', Storage:'储存' };
export const priorityLevels = ['禁止', '很低', '较低', '标准', '较高', '最高'];
export function choreTypes(strings = new Map()) {
 return Object.entries(choreLabels).map(([id,label])=>({id,hash:hashString(id),label:strings.get(`STRINGS.DUPLICANTS.CHOREGROUPS.${id.toUpperCase()}.NAME`)||label}));
}
export const scheduleGroups = [
 {id:'Worktime',label:'工作'}, {id:'Recreation',label:'休息'}, {id:'Sleep',label:'就寝'}, {id:'Hygene',label:'洗浴'},
];
const foodNames = {
 FieldRation:'营养棒', MushBar:'软泥膏', BasicForagePlant:'淤泥根', ForestForagePlant:'六角根果实', BasicPlantFood:'米虱', BasicPlantBar:'米虱面包', PickledMeal:'腌制米虱', PrickleFruit:'毛刺浆果', GrilledPrickleFruit:'炙烤刺果', FriedMushBar:'煎泥膏', Mushroom:'蘑菇', FriedMushroom:'煎蘑菇', Meat:'肉', CookedMeat:'烤肉串', FishMeat:'鱼片', CookedFish:'烤海鲜', ColdWheatBread:'冰霜面包', SpiceBread:'火椒面包', Salsa:'浆果酿', BerryPie:'混合浆果派', Burger:'冰霜汉堡', RawEgg:'生蛋', CookedEgg:'煎蛋卷', Lettuce:'海生菜', Tofu:'豆腐', SpicyTofu:'麻婆豆腐', SurfAndTurf:'海陆双拼', MushroomWrap:'蘑菇卷', Pancakes:'蛋奶酥煎饼', FruitCake:'浆果糕',
};
const expansionFoods = { SwampForagePlant:'沼泽甜菜心', SwampFruit:'沼浆果冻', WormBasicFruit:'贫瘠虫果', WormSuperFruit:'虫果', WormBasicFood:'烤虫果仁', WormSuperFood:'虫果果酱' };
export function foodTypes(save, strings = new Map()) {
 const names = { ...foodNames, ...(save.header.gameInfo.dlcIds?.includes('EXPANSION1_ID') ? expansionFoods : {}) };
 // Include actual Edible prefabs, including food supplied by mods. Unrelated
 // consumables in the forbidden set are never exposed as food choices.
 for(const group of save.gameObjects) if(group.gameObjects.some(o=>o.behaviors.some(b=>b.name==='Edible')))names[group.name] ||= group.name;
 return Object.entries(names).map(([id,label])=>({id,label:strings.get(`STRINGS.ITEMS.FOOD.${id.toUpperCase()}.NAME`)||label}));
}

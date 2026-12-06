const GOD = "神明";
const HERO = "英雄";
const ITEM = "物品";
const LOCATION = "地区";
const MONSTER = "怪物";
const QUEST = "任务";
const afterlifeCost = 10;

const category = (name) => (card) => card.category === name;
const tagged = (tag) => (card) => card.tags.includes(tag);
const god = category(GOD);
const hero = category(HERO);
const item = category(ITEM);
const location = category(LOCATION);
const monster = category(MONSTER);
const quest = category(QUEST);
const hostileMonster = (card) => monster(card) && tagged("敌对")(card);
const inAfterlife = (card) => card.zone === "afterlife";
const living = (card) => hero(card) && !inAfterlife(card);
const count = (cards, matches) => cards.filter(matches).length;
const has = (cards, matches) => cards.some(matches);
const anyNumber = (cards, ...numbers) => has(cards, (card) => numbers.includes(card.number));
const parts = (...adjustments) => adjustments;

function per(label, amount, matches, excludeSelf = false) {
  return (cards, self) => parts([
    label,
    amount * count(cards, (card) => (!excludeSelf || card !== self) && matches(card)),
  ]);
}

function withCards(label, amount, matches) {
  return (cards) => parts([label, matches(cards) ? amount : 0]);
}

function combine(...rules) {
  return (cards, self, targets) => rules.flatMap((rule) => rule(cards, self, targets));
}

function requiresLiving(rule) {
  return (cards, self) => has(cards, living) ? rule(cards, self) : [];
}

function heroValue(label, number) {
  return (_cards, _self, targets) => parts([label, targets.get(number)?.baseScore ?? 0]);
}

// Each rule uses the printed base value and mutable tags from the catalog.
// maxBanishmentGain bounds any improvement to that rule's points when one card
// moves to the afterlife, before the shared deduction and with tags already fixed.
// Rules without a bound cannot gain points from such a move.
const rules = {
  0: { bonus: heroValue("无标签且无奖励的英雄基础分", 0) },
  1: { bonus: per("其他艺术牌", 5, tagged("艺术"), true) },
  2: { bonus: per("其他战士牌", 7, tagged("战士"), true) },
  3: { bonus: per("敌对怪物", 7, hostileMonster) },
  4: { bonus: (cards, self) => parts([
    "共享标签的存活英雄",
    4 * count(cards, (card) => living(card) && card.tags.some((tag) => self.tags.includes(tag))),
  ]) },
  5: { bonus: per("其他植物牌", 5, tagged("植物"), true) },
  6: {},
  7: { bonus: per("其他冥界牌", 3, inAfterlife, true), maxBanishmentGain: 3 },
  8: { bonus: per("其他魔法牌", 9, tagged("魔法"), true) },
  9: { bonus: per("物品", 10, item) },
  10: { bonus: (cards) => parts(["存活英雄配对", 12 * Math.floor(count(cards, living) / 2)]) },
  11: {
    bonus: combine(
      per("地区", 5, location),
      per("存活的敏捷英雄", 5, (card) => living(card) && tagged("敏捷")(card)),
      per("冥界英雄", 5, (card) => hero(card) && inAfterlife(card)),
    ),
    maxBanishmentGain: 5,
  },
  12: { bonus: per("其他艺术牌", 8, tagged("艺术"), true) },
  13: {
    bonus: (cards, self) => {
      const others = cards.filter((card) => card !== self);
      const pairs = Math.min(count(others, inAfterlife), count(others, tagged("植物")));
      return parts(["冥界牌与植物牌配对", pairs * 6]);
    },
    maxBanishmentGain: 6,
  },
  14: { bonus: combine(per("其他水生牌", 5, tagged("水生"), true), per("怪物", 5, monster)) },
  15: { bonus: combine(per("其他神明", 4, god, true), per("君主牌", 4, tagged("君主"))) },
  16: { bonus: withCards("指定神明或斯堤克斯河", 5, (cards) => anyNumber(cards, 4, 10, 14, 54)) },
  17: {},
  18: { bonus: withCards("任务与敌对怪物", 17, (cards) => has(cards, quest) && has(cards, hostileMonster)) },
  19: { bonus: withCards("英雄多于神明", 10, (cards) => count(cards, hero) > count(cards, god)) },
  20: {},
  21: {},
  22: { bonus: withCards("阿瑞斯、阿波罗或阿尔忒弥斯", 6, (cards) => anyNumber(cards, 2, 1, 3)) },
  23: { bonus: per("战士牌", 10, tagged("战士")) },
  24: { bonus: per("敌对怪物", 5, hostileMonster) },
  25: {},
  26: { bonus: combine(per("战士牌", 6, tagged("战士")), per("任务", 6, quest)) },
  27: { bonus: combine(per("任务", 4, quest), per("其他存活英雄", 4, living, true)) },
  28: {},
  29: { bonus: per("水生牌", 4, tagged("水生")) },
  30: { bonus: heroValue("选中的冥界牌基础分", 30), maxBanishmentGain: Infinity },
  31: {},
  32: { bonus: combine(
    withCards("拥有神明", 5, (cards) => has(cards, god)),
    withCards("拥有物品", 5, (cards) => has(cards, item)),
  ) },
  33: {},
  34: {},
  35: {
    penalty: (cards) => [["神明", god], ["存活英雄", living], ["怪物", monster]]
      .map(([label, matches]) => [`多出的${label}`, -5 * Math.max(0, count(cards, matches) - 1)]),
    maxBanishmentGain: 5,
  },
  36: { bonus: (cards) => parts(["水生牌数 × 存活英雄数 × 5", 5 * count(cards, tagged("水生")) * count(cards, living)]) },
  37: {},
  38: {},
  39: { bonus: withCards("拥有任务", 14, (cards) => has(cards, quest)) },
  40: { bonus: requiresLiving(withCards("存活英雄与魔法牌", 12, (cards) => has(cards, tagged("魔法")))) },
  41: {},
  42: {},
  43: {},
  44: { bonus: withCards("至少两名存活英雄与聪慧牌", 15, (cards) =>
    count(cards, living) >= 2 && has(cards, tagged("聪慧"))) },
  45: { bonus: requiresLiving(withCards("存活英雄与至少两个地区", 15, (cards) => count(cards, location) >= 2)) },
  46: {},
  47: { penalty: withCards("缺少敌对怪物", -12, (cards) => !has(cards, hostileMonster)) },
  48: {},
  49: { bonus: per("神明", 6, god) },
  50: {},
  51: { bonus: combine(
    withCards("拥有君主牌", 7, (cards) => has(cards, tagged("君主"))),
    per("艺术牌", 7, tagged("艺术")),
  ) },
  52: { bonus: per("植物物品", 4, (card) => item(card) && tagged("植物")(card)) },
  53: {
    penalty: (_cards, self) => parts(["勒特河留在手牌", inAfterlife(self) ? 0 : -20]),
    maxBanishmentGain: 20,
  },
  54: {
    bonus: requiresLiving(withCards("神明与存活英雄", 5, (cards) => has(cards, god))),
    penalty: (_cards, self) => parts(["斯堤克斯河留在手牌", inAfterlife(self) ? 0 : -20]),
    maxBanishmentGain: 20,
  },
  55: { bonus: per("冥界英雄", 7, (card) => hero(card) && inAfterlife(card)), maxBanishmentGain: 7 },
  56: { bonus: combine(
    withCards("拥有神明", 6, (cards) => has(cards, god)),
    per("艺术牌", 6, tagged("艺术")),
  ) },
  57: { bonus: combine(
    withCards("拥有敌对怪物", 10, (cards) => has(cards, hostileMonster)),
    withCards("存活的聪慧英雄", 10, (cards) => has(cards, (card) => living(card) && tagged("聪慧")(card))),
  ) },
  58: {},
  59: {},
  60: {
    bonus: per("冥界英雄", 5, (card) => hero(card) && inAfterlife(card)),
    penalty: (_cards, self) => parts(["刻耳柏洛斯留在手牌", inAfterlife(self) ? 0 : -5]),
    maxBanishmentGain: 5,
  },
  61: {},
  62: {},
  63: {},
  64: {},
  65: {},
  66: { penalty: withCards("缺少睿智牌", -10, (cards) => !has(cards, tagged("睿智"))) },
  67: {},
  68: {},
  69: { bonus: requiresLiving(combine(per("强壮牌", 12, tagged("强壮")), per("敌对怪物", 12, hostileMonster))) },
  70: { bonus: withCards("英雄、神明、神圣与魔法", 28, (cards) =>
    [hero, god, tagged("神圣"), tagged("魔法")].every((matches) => has(cards, matches))) },
  71: { bonus: requiresLiving(withCards("存活英雄、植物、艺术与魔法", 27, (cards) =>
    ["植物", "艺术", "魔法"].every((tag) => has(cards, tagged(tag))))) },
  72: { bonus: requiresLiving(withCards("存活英雄、神明、地区、怪物和物品", 30, (cards) =>
    [god, location, monster, item].every((matches) => has(cards, matches)))) },
  73: { bonus: requiresLiving(combine(per("神明", 8, god), per("神圣牌", 8, tagged("神圣")))) },
  74: { bonus: requiresLiving(per("地区", 11, location)) },
  75: { bonus: requiresLiving(combine(
    per("艺术牌", 7, tagged("艺术")),
    per("魔法牌", 7, tagged("魔法")),
    per("睿智牌", 7, tagged("睿智")),
  )) },
  76: { bonus: per("敏捷或强壮的存活英雄", 11, (card) =>
    living(card) && (tagged("敏捷")(card) || tagged("强壮")(card))) },
  77: { bonus: withCards("存活的君主英雄与睿智牌", 27, (cards) =>
    has(cards, (card) => living(card) && tagged("君主")(card)) && has(cards, tagged("睿智"))) },
  78: { bonus: requiresLiving(per("战士牌", 13, tagged("战士"))) },
  79: { bonus: requiresLiving(per("冥界牌", 6, inAfterlife)), maxBanishmentGain: 6 },
};

export function banishmentAlwaysCostsPoints(cards) {
  const possibleGain = cards.reduce((total, { number }) => total + (rules[number]?.maxBanishmentGain ?? 0), 0);
  return possibleGain < afterlifeCost;
}

export function scoreCards(cards, targets) {
  return cards.map((card) => {
    const rule = rules[card.number];
    if (!rule) throw new Error(`缺少 ${card.number} 号牌的计分规则。`);
    const bonuses = card.bonusClearedBy !== null ? [] : rule.bonus?.(cards, card, targets) ?? [];
    const penalties = card.clearedPenalties.has("points") ? [] : rule.penalty?.(cards, card) ?? [];
    const adjustments = [...bonuses, ...penalties]
      .filter(([, amount]) => amount !== 0)
      .map(([label, amount]) => ({ label, amount }));
    const cardScore = adjustments.reduce((total, entry) => total + entry.amount, card.baseScore);
    const afterlifePenalty = inAfterlife(card) ? -afterlifeCost : 0;
    return {
      number: card.number,
      name: card.name,
      category: card.category,
      zone: card.zone,
      tags: [...card.tags],
      baseScore: card.baseScore,
      cardScore,
      adjustments,
      bonusClearedBy: card.bonusClearedBy,
      clearedPenalties: [...card.clearedPenalties].map(([part, sourceNumber]) => ({ part, sourceNumber })),
      afterlifePenalty,
      score: cardScore + afterlifePenalty,
    };
  });
}

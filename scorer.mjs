import { banishmentAlwaysCostsPoints, scoreCards, scoreTotal } from "./points.mjs";

export const categories = ["神明", "英雄", "物品", "地区", "怪物", "任务"];
export const tags = ["神圣", "水生", "植物", "艺术", "聪慧", "睿智", "战士", "魔法", "君主", "敏捷", "强壮", "友善", "敌对"];
const monsterDefenses = new Map([
  [58, ["强壮"]],
  [64, ["聪慧", "敏捷"]],
  [65, ["聪慧", "强壮"]],
  [67, ["敏捷"]],
  [68, ["聪慧"]],
]);
const penaltyParts = new Map([
  [0, ["clear"]], [21, ["clear"]], [24, ["move"]], [35, ["points"]], [43, ["move"]],
  [47, ["points"]], [48, ["clear"]], [53, ["points", "clear"]], [54, ["points"]],
  [58, ["move"]], [59, ["move"]], [60, ["points"]], [63, ["move"]], [64, ["move"]],
  [65, ["move"]], [66, ["points"]], [67, ["move"]], [68, ["move"]],
]);
export const penaltyLabels = { points: "分数惩罚", clear: "清除效果", move: "移入冥界" };
const isHero = (card) => card.category === "英雄";
const inHand = (card) => card.zone === "hand";
const isLivingHero = (card) => isHero(card) && inHand(card);
// The rulebook's scoring example clears the Pomegranate's penalty in the afterlife.
const banishmentApplies = (card) => inHand(card) || card.number === 43;
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);
const cardOption = (card) => ({ key: String(card.number), label: card.name, cardNumber: card.number });
const skipKey = "skip";
const bonusClearPhase = "清除惩罚";
const penaltyClearPhase = "清除标签与效果";
const tagPhase = "添加标签";
const banishmentPhase = "终局放逐";
const scoringPhase = "计分奖励";
const automaticPhases = new Set([bonusClearPhase, penaltyClearPhase, banishmentPhase]);
const searchCacheLimit = 50_000;
const indexDeck = (deck) => new Map(deck.map((card) => [card.number, card]));

function createState(catalog, hand, afterlife) {
  const cards = new Map();
  for (const [zone, numbers] of [["hand", hand], ["afterlife", afterlife]]) {
    for (const number of numbers) {
      const card = catalog.get(number);
      if (!card) throw new Error(`找不到 ${number} 号牌。`);
      if (cards.has(number)) throw new Error(`${number} 号牌已经在计分区。`);
      cards.set(number, {
        ...card,
        tags: [...card.tags],
        zone,
        bonusClearedBy: null,
        clearedPenalties: new Map(),
      });
    }
  }
  return {
    cards: [...cards.values()],
    byNumber: cards,
    events: [],
    targets: new Map(),
    helmetUsed: false,
    bonusClearsUsed: 0,
    pendingEffects: null,
  };
}

function* choose(phase, prompt, options, { skipLabel = "", sourceNumber } = {}) {
  if (options.length === 0) return null;
  if (!skipLabel && options.length === 1) return options[0].key;
  const choices = skipLabel ? [...options, { key: skipKey, label: skipLabel }] : options;
  const selection = yield { phase, prompt, sourceNumber, options: choices };
  return selection === skipKey ? null : selection;
}

function* inPhase(state, phase, effects) {
  const pending = new Map(effects.map((effect) => [effect.number, effect]));
  state.pendingEffects = pending;
  while (pending.size > 0) {
    const active = [...pending.values()].filter((effect) => effect.active());
    if (active.length === 0) break;
    // Adding tags in a fixed order preserves the reachable tag combinations.
    const number = phase === tagPhase ? active[0].number :
      Number(yield* choose(phase, "选择本阶段接下来结算的牌", active.map((effect) =>
        cardOption(state.byNumber.get(effect.number)))));
    const effect = pending.get(number);
    pending.delete(number);
    yield* effect.resolve(phase);
  }
  state.pendingEffects = null;
}

function availablePenalties(state, monstersOnly) {
  return state.cards.flatMap((card) => {
    if (monstersOnly && card.category !== "怪物") return [];
    const parts = penaltyParts.get(card.number) ?? [];
    return parts.filter((part) => !card.clearedPenalties.has(part) &&
      (part !== "move" || banishmentApplies(card))).map((part) => ({
      key: parts.length === 1 ? String(card.number) : `${card.number}:${part}`,
      label: `${card.name} · ${penaltyLabels[part]}`,
      card,
      part,
    }));
  });
}

function bonusClearEffects(state) {
  return [37, 42].map((number) => ({
    number,
    active: () => state.byNumber.has(number) && availablePenalties(state, number === 37).length > 0,
    *resolve(phase) {
      const candidates = availablePenalties(state, number === 37);
      const source = state.byNumber.get(number);
      const key = yield* choose(phase, `${source.name}要清除哪项惩罚？`,
        candidates.map(({ key, label, card }) => ({ key, label, cardNumber: card.number })),
        { skipLabel: "跳过此奖励", sourceNumber: source.number });
      if (key === null) {
        state.events.push(`${source.name}未发动清除效果。`);
        return;
      }
      const { card, part } = candidates.find((candidate) => candidate.key === key);
      card.clearedPenalties.set(part, source.number);
      state.bonusClearsUsed++;
      state.events.push(`${source.name}清除了${card.name}的${penaltyLabels[part]}。`);
    },
  }));
}

function clearHeroes(state, source, heroes, clearPenalties = false) {
  for (const card of heroes) {
    card.tags = [];
    card.bonusClearedBy ??= source.number;
    if (clearPenalties) {
      for (const part of penaltyParts.get(card.number) ?? []) {
        if (!card.clearedPenalties.has(part)) card.clearedPenalties.set(part, source.number);
      }
    }
  }
  const cleared = clearPenalties ? "标签、奖励和惩罚" : "标签和奖励";
  state.events.push(`${source.name}清除了${heroes.map((card) => card.name).join("、")}的${cleared}。`);
}

function penaltyClearEffects(state) {
  const living = () => state.cards.filter(isLivingHero);
  const otherLivingHeroes = () => living().filter((hero) => hero.number !== 21);
  const deadHeroes = () => state.cards.filter((card) => isHero(card) && !inHand(card));
  const allHeroes = () => state.cards.filter(isHero);
  const effects = [
    { number: 0, candidates: allHeroes, chooseOne: true },
    { number: 21, candidates: otherLivingHeroes },
    { number: 48, candidates: living, clearPenalties: true },
    { number: 53, candidates: deadHeroes, chooseOne: true },
  ];
  return effects.map(({ number, candidates, chooseOne, clearPenalties }) => ({
    number,
    active: () => {
      const card = state.byNumber.get(number);
      return Boolean(card && !card.clearedPenalties.has("clear") && candidates().length);
    },
    *resolve(phase) {
      const source = state.byNumber.get(number);
      let heroes = candidates();
      if (number === 21 && living().some((hero) => hero.tags.includes("聪慧"))) {
        state.events.push("存活的聪慧英雄阻止了喀耳刻的惩罚。");
        return;
      }
      if (chooseOne) {
        const answer = yield* choose(phase, `${source.name}要清除哪位英雄的标签和奖励？`,
          heroes.map(cardOption), { sourceNumber: source.number });
        heroes = [state.byNumber.get(Number(answer))];
      }
      clearHeroes(state, source, heroes, clearPenalties);
    },
  }));
}

function tagCandidates(state, source) {
  const heroes = state.cards.filter(isLivingHero);
  const allowed = source.number === 4 ? source.tags : source.number === 61 ? tags : ["敏捷"];
  return heroes.flatMap((hero) => {
    const additions = (source.number === 66 ? ["艺术", "敏捷"] : allowed).filter((tag) => !hero.tags.includes(tag));
    const selections = source.number === 66
      ? (additions.length ? [additions] : [])
      : additions.map((tag) => [tag]);
    return selections.map((added) => ({
      key: `${hero.number}:${added.join("+")}`,
      hero,
      added,
    }));
  });
}

function tagEffects(state) {
  return [4, 45, 61, 66].map((number) => ({
    number,
    active: () => {
      const card = state.byNumber.get(number);
      return Boolean(card && card.bonusClearedBy === null);
    },
    *resolve(phase) {
      const source = state.byNumber.get(number);
      // Tag effects resolve in fixed order, so only build options for the current source.
      const candidates = tagCandidates(state, source);
      if (!candidates.length) return;
      const key = yield* choose(phase, `${source.name}要给哪位英雄添加标签？`,
        candidates.map(({ key, hero, added }) => ({ ...cardOption(hero), key, tags: added })),
        { skipLabel: "跳过此奖励", sourceNumber: source.number });
      if (key === null) return;
      const { hero, added } = candidates.find((candidate) => candidate.key === key);
      hero.tags.push(...added);
      state.events.push(`${source.name}给${hero.name}添加了「${added.join("、")}」。`);
    },
  }));
}

function canUseHelmet(state) {
  const helmet = state.byNumber.get(41);
  return Boolean(helmet && helmet.bonusClearedBy === null && !state.helmetUsed);
}

function* moveToAfterlife(state, phase, source, victims) {
  if (victims.length === 0) return;
  const threatenedHeroes = victims.filter(isLivingHero);
  let saved = null;
  if (threatenedHeroes.length && canUseHelmet(state)) {
    const target = yield* choose(phase, `使用哈迪斯之盔抵消${source.name}对哪位英雄的放逐？`,
      threatenedHeroes.map(cardOption), { skipLabel: "这次不用", sourceNumber: 41 });
    if (target !== null) {
      saved = state.byNumber.get(Number(target));
      state.helmetUsed = true;
      state.events.push(`哈迪斯之盔使${saved.name}保持存活。`);
    }
  }
  const moved = victims.filter((card) => card !== saved);
  for (const card of moved) card.zone = "afterlife";
  if (moved.length) state.events.push(`${source.name}将${moved.map((card) => card.name).join("、")}送入冥界。`);
}

function* encounter(state, phase, monster, livingHeroes, defenseTags) {
  let candidates = livingHeroes;
  const defends = (hero) => defenseTags.some((tag) => hero.tags.includes(tag));
  while (candidates.length > 0) {
    const defenders = candidates.filter(defends);
    if (defenders.length === 0) {
      yield* moveToAfterlife(state, phase, monster, candidates);
      return;
    }
    if (defenders.length === candidates.length) {
      state.events.push(`${monster.name}遇到符合条件的英雄，停止攻击。`);
      return;
    }
    const lossOutcome = canUseHelmet(state) ? "战败，可用哈迪斯之盔救援" : "战败，移入冥界";
    const key = yield* choose(phase, `派哪位英雄接下来迎战${monster.name}？`,
      candidates.map((hero) => {
        const option = cardOption(hero);
        const matchingTags = defenseTags.filter((tag) => hero.tags.includes(tag));
        return matchingTags.length
          ? { ...option, label: `${hero.name} · 击败怪物，攻击停止`, tags: matchingTags }
          : { ...option, label: `${hero.name} · ${lossOutcome}` };
      }), { sourceNumber: monster.number });
    const next = state.byNumber.get(Number(key));
    if (defends(next)) {
      state.events.push(`${next.name}挡住了${monster.name}的攻击。`);
      return;
    }
    yield* moveToAfterlife(state, phase, monster, [next]);
    candidates = candidates.filter((hero) => hero !== next);
  }
}

function endgameEffects(state) {
  const selectVictims = (number) => {
    if (number === 43) return state.cards.filter((card) => inHand(card) && card.category === "神明");
    const heroes = state.cards.filter(isLivingHero);
    if (number === 24) return heroes.filter((card) => card.number !== 24);
    return heroes;
  };
  return [24, 43, 58, 59, 63, 64, 65, 67, 68].map((number) => ({
    number,
    active: () => {
      const card = state.byNumber.get(number);
      return Boolean(card && banishmentApplies(card) && !card.clearedPenalties.has("move") && selectVictims(number).length);
    },
    *resolve(phase) {
      const source = state.byNumber.get(number);
      const candidates = selectVictims(number);
      if (number === 24 || number === 43) {
        const key = yield* choose(phase, `${source.name}要将哪张牌送入冥界？`,
          candidates.map(cardOption), { sourceNumber: source.number });
        yield* moveToAfterlife(state, phase, source, [state.byNumber.get(Number(key))]);
      } else if (number === 59 || number === 63) {
        const enough = number === 59 ? candidates.length >= 3 : new Set(candidates.flatMap((card) => card.tags)).size >= 3;
        if (!enough) yield* moveToAfterlife(state, phase, source, candidates);
        else state.events.push(`${source.name}的抵挡条件已满足。`);
      } else {
        yield* encounter(state, phase, source, candidates, monsterDefenses.get(number));
      }
    },
  }));
}

function* scoringTargets(state) {
  for (const number of [0, 30]) {
    const source = state.byNumber.get(number);
    if (!source || source.bonusClearedBy !== null || (number === 30 && !inHand(source))) continue;
    const candidates = state.cards.filter((card) =>
      number === 30 ? !inHand(card) : isHero(card) && card.tags.length === 0 &&
        (card.bonusClearedBy !== null || !card.effects.some((effect) => effect.type === "bonus")));
    const key = yield* choose(scoringPhase, `${source.name}要计入哪张牌的基础分？`,
      candidates.map((card) => ({ ...cardOption(card), label: `${card.name} · ${card.baseScore} 分`, points: card.baseScore })),
      { skipLabel: "跳过此奖励", sourceNumber: source.number });
    if (key !== null) state.targets.set(number, state.byNumber.get(Number(key)));
  }
}

function* settle(state) {
  yield* inPhase(state, bonusClearPhase, bonusClearEffects(state));
  yield* inPhase(state, penaltyClearPhase, penaltyClearEffects(state));
  yield* inPhase(state, tagPhase, tagEffects(state));
  yield* inPhase(state, banishmentPhase, endgameEffects(state));
  yield* scoringTargets(state);
}

function scoredResult(state) {
  const rows = scoreCards(state.cards, state.targets);
  return {
    status: "scored",
    rows,
    events: state.events,
    baseTotal: sum(rows, "baseScore"),
    cardsTotal: sum(rows, "cardScore"),
    afterlifePenalty: sum(rows, "afterlifePenalty"),
    total: sum(rows, "score"),
  };
}

function takeDecision(cursor, key) {
  if (cursor.step.done || !cursor.step.value.options.some((option) => option.key === key)) {
    throw new Error(`这个结算选择已失效：${key}。`);
  }
  cursor.step = cursor.run.next(key);
}

function replay(catalog, hand, afterlife, decisions) {
  const state = createState(catalog, hand, afterlife);
  const run = settle(state);
  const cursor = { state, run, step: run.next() };
  for (const key of decisions) takeDecision(cursor, key);
  return cursor;
}

function visibleResult({ state, step }) {
  return step.done ? scoredResult(state) : { status: "choice", choice: step.value, events: state.events };
}

export function scoreGame(deck, { hand = [], afterlife = [], decisions = [] } = {}) {
  return visibleResult(replay(indexDeck(deck), hand, afterlife, decisions));
}

function continuationKey({ state, step }) {
  const { phase, prompt, options } = step.value;
  return JSON.stringify([
    phase,
    prompt,
    options.map(({ key }) => key),
    state.pendingEffects ? [...state.pendingEffects.keys()] : [],
    state.helmetUsed,
    state.bonusClearsUsed,
    [...state.targets].map(([number, target]) => [number, target.number]),
    state.cards.map((card) => [card.zone, [...card.tags].sort(), card.bonusClearedBy !== null, [...card.clearedPenalties.keys()].sort()]),
  ]);
}

function betterOutcome(candidate, best) {
  if (!best || candidate.total !== best.total) return !best || candidate.total > best.total;
  if (candidate.clears !== best.clears) return candidate.clears > best.clears;
  return candidate.living > best.living;
}

function continuationOptions({ phase, sourceNumber, options }) {
  if (phase === scoringPhase) {
    // Point-copy rewards have no effect on any later choices.
    return [options.reduce((best, option) => (option.points ?? 0) > (best.points ?? 0) ? option : best)];
  }
  if (sourceNumber === undefined && phase === bonusClearPhase) {
    // Clearing independent penalties in a fixed order is sufficient for the search.
    return options.slice(0, 1);
  }
  if (phase === banishmentPhase) {
    // Equally qualified defenders end the encounter with the same live heroes.
    const defender = options.find((option) => option.tags?.length);
    if (defender) return [defender, ...options.filter((option) => !option.tags?.length)];
  }
  return options;
}

// Reuse the standard endgame sequence for every alternative. Only equivalent
// states and their best continuation are cached; event logs come from the chosen replay.
function findBestContinuation(path, cursor, search) {
  const { state, step } = cursor;
  const { catalog, hand, afterlife, cache, banishmentCostsPoints } = search;
  if (step.done) {
    return {
      total: scoreTotal(state.cards, state.targets),
      clears: state.bonusClearsUsed,
      living: state.cards.filter(isLivingHero).length,
      handSize: state.cards.filter(inHand).length,
    };
  }

  const signature = continuationKey(cursor);
  if (cache.has(signature)) return cache.get(signature);

  // Tags are fixed in phase four. When banishment necessarily reduces the score,
  // any legal continuation that keeps every remaining card in hand is optimal.
  const handSize = banishmentCostsPoints && step.value.phase === banishmentPhase
    ? state.cards.filter(inHand).length : null;
  let best;
  for (const { key } of continuationOptions(step.value)) {
    path.push(key);
    const candidate = findBestContinuation(path, replay(catalog, hand, afterlife, path), search);
    path.pop();
    if (betterOutcome(candidate, best)) best = { ...candidate, key };
    if (candidate.handSize === handSize) break;
  }
  // The cache is only a shortcut. Dropped entries can always be recomputed.
  if (cache.size >= searchCacheLimit) cache.clear();
  cache.set(signature, best);
  return best;
}

export function scoreGameWithAutomaticPenalties(deck, { hand = [], afterlife = [], decisions = [] } = {}) {
  const path = [];
  const catalog = indexDeck(deck);
  const cursor = replay(catalog, hand, afterlife, path);
  const search = { catalog, hand, afterlife, cache: new Map(), banishmentCostsPoints: banishmentAlwaysCostsPoints(cursor.state.cards) };
  let manualIndex = 0;
  while (!cursor.step.done) {
    const { phase } = cursor.step.value;
    let key;
    if (automaticPhases.has(phase)) {
      key = findBestContinuation(path, cursor, search).key;
    } else {
      if (manualIndex >= decisions.length) break;
      key = decisions[manualIndex++];
    }
    path.push(key);
    takeDecision(cursor, key);
  }
  if (manualIndex < decisions.length) throw new Error(`这个结算选择已失效：${decisions[manualIndex]}。`);
  return visibleResult(cursor);
}

export function scoreGameAutomatically(deck, { hand = [], afterlife = [], decisions = [] } = {}) {
  const path = [];
  const choices = [];
  const occurrences = new Map();
  const catalog = indexDeck(deck);
  const cursor = replay(catalog, hand, afterlife, path);
  const search = { catalog, hand, afterlife, cache: new Map(), banishmentCostsPoints: banishmentAlwaysCostsPoints(cursor.state.cards) };
  while (!cursor.step.done) {
    const choice = identifyChoice(cursor.step.value, occurrences);
    const selected = path.length < decisions.length ? decisions[path.length] :
      findBestContinuation(path, cursor, search).key;
    takeDecision(cursor, selected);
    choices.push({ ...choice, selected });
    path.push(selected);
  }
  if (path.length < decisions.length) throw new Error(`这个结算选择已失效：${decisions[path.length]}。`);
  return { ...scoredResult(cursor.state), choices };
}

function identifyChoice(choice, occurrences) {
  const promptKey = JSON.stringify([choice.phase, choice.sourceNumber, choice.prompt]);
  const occurrence = (occurrences.get(promptKey) ?? 0) + 1;
  occurrences.set(promptKey, occurrence);
  return { ...choice, id: `${promptKey}:${occurrence}` };
}

export function scoreGameWithEditedChoices(deck, { hand = [], afterlife = [], choices = new Map() } = {}) {
  const cursor = replay(indexDeck(deck), hand, afterlife, []);
  const occurrences = new Map();
  const applied = [];
  while (!cursor.step.done) {
    const choice = identifyChoice(cursor.step.value, occurrences);
    const selected = choices.get(choice.id);
    if (!choice.options.some(({ key }) => key === selected)) {
      return { status: "choice", choice, choices: applied, events: cursor.state.events };
    }
    takeDecision(cursor, selected);
    applied.push({ ...choice, selected });
  }
  return { ...scoredResult(cursor.state), choices: applied };
}

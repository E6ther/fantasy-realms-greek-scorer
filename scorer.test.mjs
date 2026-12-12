import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { scoreGame, scoreGameAutomatically, scoreGameWithAutomaticPenalties, scoreGameWithEditedChoices } from "./scorer.mjs";

const catalogs = JSON.parse(await readFile(new URL("./cards.json", import.meta.url), "utf8"));
const deck = catalogs.flatMap(({ category, cards }) => cards.map((card) => ({ ...card, category })));
const score = (hand, afterlife = [], decisions = []) => scoreGame(deck, { hand, afterlife, decisions });
const automaticScore = (hand, afterlife = [], decisions = []) =>
  scoreGameWithAutomaticPenalties(deck, { hand, afterlife, decisions });
const row = (result, number) => result.rows.find((card) => card.number === number);

test("score details count final tags and keep the matching cards for each reward", () => {
  const result = score([4, 23, 16, 2], [], ["23:战士"]);
  const [helen] = row(result, 23).adjustments;
  assert.deepEqual(helen.factors, [4, 10]);
  assert.deepEqual(helen.sources[0].numbers, [4, 23, 16, 2]);
  assert.equal(helen.amount, 40);
  assert.deepEqual(row(result, 2).adjustments[0].sources[0].numbers, [4, 23, 16]);
  const cleared = score([21, 23, 16, 2]);
  assert.deepEqual(row(cleared, 23).adjustments, []);
  assert.deepEqual(row(cleared, 2).adjustments, []);
});

test("score details explain products, pairs, excess cards and copied base values", () => {
  const result = score([36, 14, 10, 17, 20, 30, 35], [38], ["38"]);
  const [argo] = row(result, 36).adjustments;
  assert.deepEqual(argo.factors, [2, 3, 5]);
  assert.deepEqual(argo.sources.map(({ numbers }) => numbers), [[36, 14], [17, 20, 30]]);
  assert.deepEqual(row(result, 10).adjustments[0].factors, [1, 12]);
  assert.deepEqual(row(result, 35).adjustments.map(({ factors }) => factors), [[1, -5], [2, -5]]);
  assert.deepEqual(row(result, 30).adjustments[0].sources[0].numbers, [38]);
  const [pair] = row(score([13], [38]), 13).adjustments;
  assert.deepEqual(pair.sources.map(({ numbers }) => numbers), [[38], [38]]);
  assert.deepEqual(pair.factors, [1, 6]);
});

test("fixed rewards show their prerequisites and never multiply overlapping matches", () => {
  const result = score([70, 54, 14, 16, 4], [], ["skip"]);
  const [quest] = row(result, 70).adjustments;
  assert.equal(quest.amount, 28);
  assert.deepEqual(quest.sources.map(({ numbers }) => numbers), [[16], [14, 4], [54], [54]]);
  assert.equal(row(result, 16).adjustments[0].amount, 5);
  assert.deepEqual(row(result, 16).adjustments[0].sources[0].numbers, [54, 14, 4]);
});

test("a redundant tag effect is skipped without hiding a later legal addition", () => {
  const result = scoreGameAutomatically(deck, { hand: [45, 20, 66, 1] });
  assert.deepEqual(result.choices.map(({ sourceNumber, selected }) => [sourceNumber, selected]),
    [[66, "20:艺术"]]);
  assert.deepEqual(row(result, 20).tags, ["敏捷", "艺术"]);
  assert.deepEqual(row(result, 1).adjustments[0].sources[0].numbers, [20]);
});

test("reproduces the rulebook example's per-card scores and adds them correctly", () => {
  const hand = [10, 19, 25, 30, 58, 70, 42];
  const afterlife = [43, 54];
  const result = score(hand, afterlife, ["43", "25", "43"]);
  assert.equal(result.status, "scored");
  // The printed 92 is an arithmetic error: 114 in card scores minus 20.
  assert.equal(result.total, 94);
  assert.equal(result.afterlifePenalty, -20);
  assert.deepEqual(result.rows.map(({ cardScore }) => cardScore), [18, 13, 10, 12, 18, 28, 4, 6, 5]);
  assert.deepEqual(score(hand, afterlife, ["43", "25", "43"]), result);
});

test("reproduces the 124-point example with an immediately defended monster", () => {
  const result = score([33, 3, 39, 65, 58, 57, 72], [], ["58"]);
  assert.equal(result.status, "scored");
  assert.equal(result.total, 124);
});

test("counts overlapping categories and tags, but counts OR-tag heroes only once", () => {
  const result = score([14, 33, 4, 75, 76, 67, 37], [68], ["skip", "skip"]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 14).cardScore, 25);
  assert.equal(row(result, 75).cardScore, 28);
  assert.equal(row(result, 76).cardScore, 11);
  assert.equal(row(result, 68).score, 6);
});

test("adds tags before monsters and supports choosing vulnerable heroes first", () => {
  const hand = [4, 17, 23, 64];
  assert.equal(score(hand).choice.phase, "添加标签");
  const encounter = score(hand, [], ["17:聪慧"]).choice;
  assert.match(encounter.prompt, /迎战美杜莎/);
  assert.match(encounter.options.find(({ key }) => key === "17").label, /击败怪物/);
  assert.match(encounter.options.find(({ key }) => key === "23").label, /战败，移入冥界/);
  const withHelmet = score([...hand, 41], [], ["17:聪慧"]).choice;
  assert.match(withHelmet.options.find(({ key }) => key === "23").label, /战败，可用哈迪斯之盔救援/);
  const result = score(hand, [], ["17:聪慧", "23"]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 17).zone, "hand");
  assert.equal(row(result, 23).zone, "afterlife");
  assert.equal(row(result, 4).cardScore, 8);
  assert.equal(result.afterlifePenalty, -10);
});

test("lets the next monster check the living heroes after the previous attack", () => {
  const result = score([28, 17, 23, 64, 59], [], ["64", "23", "28"]);
  assert.equal(result.status, "scored");
  assert.equal(result.rows.filter(({ zone }) => zone === "afterlife").length, 3);
});

test("the helmet saves one threatened hero on use", () => {
  const result = score([41, 59, 26, 23], [], ["23"]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 23).zone, "hand");
  assert.equal(row(result, 26).zone, "afterlife");
});

test("can reserve the helmet for a later attack and use it once", () => {
  const hand = [41, 59, 68, 28, 23];
  const first = score(hand, [], ["59", "23"]);
  assert.equal(first.status, "scored");
  assert.equal(row(first, 23).zone, "afterlife");
  const second = score(hand, [], ["68", "23", "skip", "28"]);
  assert.equal(second.status, "scored");
  assert.equal(row(second, 28).zone, "hand");
});

test("clearing a hero's bonus and tags keeps its base value and can feed the promo", () => {
  const result = score([0, 23, 26], [], ["26", "26"]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 26).cardScore, 6);
  assert.deepEqual(row(result, 26).tags, []);
  assert.equal(row(result, 0).cardScore, 10);
});

test("a cleared monster still counts as hostile and cannot attack", () => {
  const result = score([37, 59, 23, 3], [], ["59"]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 23).zone, "hand");
  assert.equal(row(result, 3).cardScore, 14);
});

test("monsters in the afterlife still count but do not attack or offer a penalty to clear", () => {
  const result = score([37, 23, 3], [64]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 23).zone, "hand");
  assert.equal(row(result, 3).cardScore, 14);
  assert.equal(row(result, 64).score, 5);
});

test("score rows identify which card cleared a bonus or individual penalty clause", () => {
  const helen = score([21, 23, 2]);
  assert.equal(row(helen, 23).bonusClearedBy, 21);
  const result = score([42, 53], [26], ["53:points"]);
  assert.deepEqual(row(result, 53).clearedPenalties, [{ part: "points", sourceNumber: 42 }]);
  assert.equal(row(result, 26).bonusClearedBy, 53);
});

test("Moly clears one clause of the River Lethe penalty", () => {
  const clearPoints = score([42, 53], [26], ["53:points"]);
  assert.equal(row(clearPoints, 53).cardScore, 6);
  assert.deepEqual(row(clearPoints, 26).tags, []);
  const clearRemoval = score([42, 53], [26], ["53:clear"]);
  assert.equal(row(clearRemoval, 53).cardScore, -14);
  assert.deepEqual(row(clearRemoval, 26).tags, ["艺术"]);
});

test("Argo includes its own Aquatic tag in the multiplier", () => {
  const result = score([36, 14, 16, 17, 23]);
  assert.equal(row(result, 36).cardScore, 30);
});

test("Circe still clears living heroes from the afterlife, before tags are added", () => {
  const result = score([16, 4], [21], ["16:聪慧"]);
  assert.equal(result.status, "scored");
  assert.deepEqual(row(result, 16).tags, ["聪慧"]);
  assert.equal(row(result, 16).cardScore, 7);
});

test("can resolve Circe before another penalty removes the defending hero's tag", () => {
  const early = score([0, 28, 26], [21], ["21", "28", "28"]);
  assert.equal(early.status, "scored");
  assert.deepEqual(row(early, 26).tags, ["艺术"]);
  const late = score([0, 28, 26], [21], ["0", "28", "28"]);
  assert.equal(late.status, "scored");
  assert.deepEqual(row(late, 26).tags, []);
});

test("a mandatory move can target one of multiple eligible cards", () => {
  const result = score([15, 5], [43], ["15"]);
  assert.equal(result.status, "scored");
  assert.equal(row(result, 15).zone, "afterlife");
  assert.equal(row(result, 5).zone, "hand");
  assert.equal(result.afterlifePenalty, -20);
});

test("rejects an unknown card, duplicate placement and invalid choice", () => {
  assert.throws(() => score([80]), /80/);
  assert.throws(() => score([0], [0]), /0/);
  assert.throws(() => score([15, 5], [43], ["21"]), /21/);
});

test("all 80 card numbers score individually", () => {
  assert.equal(deck.length, 80);
  for (const { number } of deck) {
    const result = score([number]);
    assert.equal(result.status, "scored", String(number));
    assert.ok(Number.isFinite(row(result, number).score), String(number));
  }
});

test("automatic Medusa defense protects both heroes when that gives the best score", () => {
  const result = automaticScore([64, 20, 23]);
  assert.equal(result.status, "scored");
  assert.equal(result.total, 29);
  assert.equal(result.afterlifePenalty, 0);
  assert.equal(row(result, 23).zone, "hand");
});

test("automatic clearing uses the Bridle on the Boar's penalty if it saves points", () => {
  const result = automaticScore([37, 59, 23, 3]);
  assert.equal(result.status, "scored");
  assert.equal(result.total, 51);
  assert.equal(row(result, 23).zone, "hand");
  assert.match(result.events.join(" "), /附魔缰绳清除了卡吕冬野猪/);
});

test("automatic clearing prefers the Bridle on a score tie but skips it when a banishment pays", () => {
  const tied = automaticScore([37, 64, 20, 23]);
  assert.equal(tied.total, 40);
  assert.match(tied.events.join(" "), /附魔缰绳清除了美杜莎/);

  const sacrificed = automaticScore([37, 64, 20, 23], [55, 60]);
  assert.equal(sacrificed.total, 27);
  assert.equal(row(sacrificed, 23).zone, "afterlife");
  assert.equal(row(sacrificed, 20).zone, "hand");
  assert.ok(sacrificed.events.every((event) => !event.includes("附魔缰绳清除了美杜莎")));
});

test("automatic penalty order can preserve all heroes against both Medusa and the Boar", () => {
  const result = automaticScore([28, 17, 23, 64, 59]);
  assert.equal(result.status, "scored");
  assert.equal(result.total, 67);
  assert.equal(result.afterlifePenalty, 0);
});

test("automatic banishment still searches when combined rewards can outweigh the deduction", () => {
  const hand = [20, 23, 64];
  const gainsBelowDeduction = scoreGameAutomatically(deck, { hand, afterlife: [7, 60] });
  assert.equal(gainsBelowDeduction.choices[0].selected, "20");
  assert.equal(row(gainsBelowDeduction, 23).zone, "hand");

  const gainsAboveDeduction = scoreGameAutomatically(deck, { hand, afterlife: [55, 60] });
  assert.equal(gainsAboveDeduction.choices[0].selected, "23");
  assert.equal(row(gainsAboveDeduction, 23).zone, "afterlife");
});

test("an afterlife point-copy reward can make sacrificing a hero optimal", () => {
  const result = scoreGameAutomatically(deck, { hand: [30, 20, 34, 64] });
  assert.equal(result.choices[0].selected, "34");
  assert.equal(row(result, 34).zone, "afterlife");
  assert.equal(row(result, 30).cardScore, 17);
});

test("automatic penalty targets account for a later reward while keeping its choice manual", () => {
  const hand = [24, 30, 17];
  const afterlife = [43];
  const choice = automaticScore(hand, afterlife);
  assert.equal(choice.choice.phase, "计分奖励");
  assert.match(choice.events.join(" "), /赫拉克勒斯将阿伽门农送入冥界/);
  const result = automaticScore(hand, afterlife, ["17"]);
  assert.equal(result.total, 22);
  assert.equal(row(result, 30).zone, "hand");
});

test("manual tag choices remain available and feed the automatic defense", () => {
  const hand = [4, 17, 23, 64];
  const choice = automaticScore(hand);
  assert.equal(choice.choice.phase, "添加标签");
  assert.ok(choice.choice.options.some(({ key }) => key === "17:聪慧"));
  const result = automaticScore(hand, [], ["17:聪慧"]);
  assert.equal(result.total, 54);
  assert.equal(result.afterlifePenalty, 0);
});

test("the best clearing and tag choices are calculated together", () => {
  const result = scoreGameAutomatically(deck, { hand: [37, 4, 64, 17, 23] });
  assert.equal(result.status, "scored");
  assert.equal(result.total, 79);
  assert.deepEqual(result.choices.map(({ selected }) => selected), ["64", "23:战士"]);
  assert.equal(row(result, 23).zone, "hand");
  assert.ok(row(result, 23).tags.includes("战士"));
});

test("Athena and Pegasus offer tag targets without asking which card to resolve first", () => {
  const hand = [4, 66, 17];
  const first = score(hand);
  assert.equal(first.choice.sourceNumber, 4);
  const next = score(hand, [], ["17:艺术"]);
  assert.equal(next.choice.sourceNumber, 66);
  assert.ok(next.choice.options.some(({ key }) => key === "17:敏捷"));

  const automatic = scoreGameAutomatically(deck, { hand });
  assert.deepEqual(automatic.choices.map(({ sourceNumber }) => sourceNumber), [4, 66]);
  assert.ok(row(automatic, 17).tags.includes("艺术"));
  assert.ok(row(automatic, 17).tags.includes("敏捷"));
});

test("a tag override can change the score while the following attack still resolves automatically", () => {
  const hand = [4, 17, 23, 64];
  const automatic = scoreGameAutomatically(deck, { hand });
  assert.equal(automatic.total, 58);
  assert.equal(automatic.choices[0].selected, "23:聪慧");

  const edited = scoreGameAutomatically(deck, { hand, decisions: ["17:聪慧"] });
  assert.equal(edited.total, 54);
  assert.equal(edited.choices[0].selected, "17:聪慧");
  assert.equal(edited.afterlifePenalty, 0);
});

test("point-copy rewards are maximized and can be overridden without changing an earlier choice", () => {
  const hand = [10, 19, 25, 30, 58, 70, 42];
  const afterlife = [43, 54];
  const automatic = scoreGameAutomatically(deck, { hand, afterlife });
  assert.equal(automatic.total, 94);
  const rewardIndex = automatic.choices.findIndex(({ sourceNumber }) => sourceNumber === 30);
  assert.equal(automatic.choices[rewardIndex].selected, "43");
  const previous = automatic.choices.slice(0, rewardIndex).map(({ selected }) => selected);

  const edited = scoreGameAutomatically(deck, { hand, afterlife, decisions: [...previous, "54"] });
  assert.equal(edited.total, 88);
  assert.deepEqual(edited.choices.slice(0, rewardIndex).map(({ selected }) => selected), previous);
  assert.equal(edited.choices[rewardIndex].selected, "54");
});

test("an overridden clear stays skipped instead of being replaced by the automatic result", () => {
  const hand = [37, 59, 23, 3];
  assert.equal(scoreGameAutomatically(deck, { hand }).total, 51);
  const edited = scoreGameAutomatically(deck, { hand, decisions: ["skip"] });
  assert.equal(edited.total, 41);
  assert.equal(edited.choices[0].selected, "skip");
  assert.equal(row(edited, 23).zone, "afterlife");
  assert.throws(() => scoreGameAutomatically(deck, { hand, decisions: ["80"] }), /80/);
});

test("editing a clear preserves a later legal tag choice even if reoptimizing it would score more", () => {
  const hand = [37, 4, 64, 17, 23];
  const best = scoreGameAutomatically(deck, { hand });
  const saved = new Map(best.choices.map(({ id, selected }) => [id, selected]));
  saved.set(best.choices[0].id, "skip");
  const edited = scoreGameWithEditedChoices(deck, { hand, choices: saved });
  assert.equal(edited.status, "scored");
  assert.equal(edited.total, 51);
  assert.deepEqual(edited.choices.map(({ selected }) => selected), ["skip", "23:战士"]);
  assert.equal(row(edited, 23).zone, "afterlife");
  assert.equal(scoreGameAutomatically(deck, { hand, decisions: ["skip"] }).total, 69);
});

test("editing opens a new required choice instead of automatically picking a different penalty outcome", () => {
  const hand = [37, 64, 20, 23];
  const best = scoreGameAutomatically(deck, { hand });
  const saved = new Map(best.choices.map(({ id, selected }) => [id, selected]));
  saved.set(best.choices[0].id, "skip");

  const pending = scoreGameWithEditedChoices(deck, { hand, choices: saved });
  assert.equal(pending.status, "choice");
  assert.equal(pending.choice.sourceNumber, 64);
  assert.equal(pending.choices[0].selected, "skip");

  saved.set(pending.choice.id, "23");
  const edited = scoreGameWithEditedChoices(deck, { hand, choices: saved });
  assert.equal(edited.status, "scored");
  assert.equal(edited.total, 30);
  assert.equal(row(edited, 23).zone, "afterlife");
});

test("a saved choice that no longer applies prompts for a replacement", () => {
  const hand = [4, 17, 23, 64];
  const best = scoreGameAutomatically(deck, { hand });
  const saved = new Map(best.choices.map(({ id, selected }) => [id, selected]));
  const pending = scoreGameWithEditedChoices(deck, { hand: [4, 17, 20, 64], choices: saved });
  assert.equal(pending.status, "choice");
  assert.equal(pending.choice.id, best.choices[0].id);
  assert.ok(pending.choice.options.every(({ key }) => key !== "23:聪慧"));
});

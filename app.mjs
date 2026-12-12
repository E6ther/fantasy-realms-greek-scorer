import { categories, penaltyLabels } from "./scorer.mjs";

const byId = (id) => document.getElementById(id);
const library = byId("library");
const libraryPanel = library.closest(".library");
const viewSelection = byId("view-selection");
const scorePanel = byId("score-panel");
const mobileLayout = window.matchMedia("(max-width: 760px), (max-width: 960px) and (max-height: 540px)");
const playerList = byId("player-list");
const settlement = byId("settlement");
const settlementFooter = byId("settlement-footer");
const zones = { hand: "手牌", afterlife: "冥界" };
const dropZones = document.querySelectorAll("[data-drop-zone]");
const handLimit = 7;
const selectionHistoryLimit = 100;
const gameStorageKey = "fantasy-realms-greek-legends.game.v1";
const categoryIcons = {
  神明: "gods",
  英雄: "heroes",
  物品: "items",
  地区: "locations",
  怪物: "monsters",
  任务: "quests",
};
const deck = new Map();
const players = Array.from({ length: 6 }, (_, index) => createPlayer(index + 1));
let activePlayer = players[0];
let category = "";
let draggedCard = null;
let libraryCollapsed = false;

function createPlayer(number) {
  return {
    number,
    selection: { hand: [], afterlife: [] },
    selectionHistory: [],
    selectionFinished: false,
    editedChoices: null,
    editHistory: [],
    editorOpen: false,
    result: null,
    scoreError: null,
    scoreWorker: null,
  };
}

const hasSelectedCards = ({ selection }) => Boolean(selection.hand.length || selection.afterlife.length);

function saveGame() {
  try {
    localStorage.setItem(gameStorageKey, JSON.stringify({
      activePlayer: activePlayer.number,
      players: players.map(({ selection, selectionFinished, editedChoices }) => ({
        selection,
        selectionFinished,
        editedChoices: editedChoices && [...editedChoices],
      })),
    }));
  } catch {
    // Scoring is still available when browser storage is disabled.
  }
}

function restoreGame() {
  let game;
  try {
    game = JSON.parse(localStorage.getItem(gameStorageKey));
  } catch {
    return;
  }
  if (!Array.isArray(game?.players)) return;

  for (const player of players) {
    const saved = game.players[player.number - 1];
    const seen = new Set();
    for (const zone of Object.keys(zones)) {
      const numbers = saved?.selection?.[zone];
      if (!Array.isArray(numbers)) continue;
      const limit = zone === "hand" ? handLimit : deck.size;
      for (const number of numbers) {
        if (player.selection[zone].length >= limit) break;
        if (!deck.has(number) || seen.has(number)) continue;
        player.selection[zone].push(number);
        seen.add(number);
      }
    }
    if (!hasSelectedCards(player)) continue;
    player.selectionFinished = saved.selectionFinished === true;
    if (Array.isArray(saved.editedChoices)) {
      player.editedChoices = new Map(saved.editedChoices.filter((entry) =>
        Array.isArray(entry) && entry.length === 2 && entry.every((value) => typeof value === "string")));
    }
  }
  activePlayer = players.find(({ number }) => number === game.activePlayer) ?? players[0];
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, className, click) {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", click);
  return node;
}

function categoryIcon(category) {
  const icon = element("img", "category-icon");
  icon.alt = "";
  icon.draggable = false;
  icon.width = 192;
  icon.height = 240;
  icon.src = `./resource/icons/${categoryIcons[category]}.png`;
  return icon;
}

function tagLabels(tags) {
  const list = element("span", "tag-list");
  for (const tag of tags) {
    const label = element("span", "tag-label");
    const icon = element("img", "tag-icon");
    icon.alt = "";
    icon.draggable = false;
    icon.width = 128;
    icon.height = 128;
    icon.src = `./resource/icons/tags/${encodeURIComponent(tag)}.png`;
    label.append(icon, element("span", "", tag));
    list.append(label);
  }
  return list;
}

function pickedZone(number, player = activePlayer) {
  return Object.keys(zones).find((zone) => player.selection[zone].includes(number));
}

function duplicateCardLabel(number) {
  const otherPlayers = players.filter((player) => player !== activePlayer && pickedZone(number, player));
  return otherPlayers.length ? `玩家 ${otherPlayers.map((player) => player.number).join("、")} 已录入` : "";
}

function changeSelection(number, target) {
  const previous = pickedZone(number);
  if (previous === target) return false;
  const card = deck.get(number);
  const feedback = byId("selection-status");
  const { selection, selectionHistory, editHistory } = activePlayer;
  if (target === "hand" && selection.hand.length >= handLimit) {
    feedback.className = "selection-error";
    feedback.textContent = "手牌已满，请先把一张手牌移入冥界或移除。";
    feedback.scrollIntoView({ block: "nearest" });
    return false;
  }
  if (mobileLayout.matches && activePlayer.selectionFinished) libraryCollapsed = true;
  selectionHistory.push({
    number,
    selection: { hand: [...selection.hand], afterlife: [...selection.afterlife] },
    editedChoices: activePlayer.editedChoices,
  });
  if (selectionHistory.length > selectionHistoryLimit) selectionHistory.shift();
  if (previous) selection[previous].splice(selection[previous].indexOf(number), 1);
  if (target) selection[target].push(number);
  activePlayer.selectionFinished = false;
  editHistory.length = 0;
  if (!selection.hand.length && !selection.afterlife.length) activePlayer.editedChoices = null;
  invalidateScore(activePlayer);
  const status = target
    ? `${card.name}已${previous ? "移到" : "加入"}${zones[target]}。`
    : `已移除${card.name}。`;
  const duplicate = target && duplicateCardLabel(number);
  saveGame();
  render();
  feedback.className = "sr-only";
  feedback.textContent = `${status}${duplicate ? `${duplicate}这张牌。` : ""}`;
  return true;
}

function undoSelection() {
  const player = activePlayer;
  if (player.selectionFinished || !player.selectionHistory.length) return;
  clearDrag();
  const previous = player.selectionHistory.pop();
  // Removing the last card clears the manual choices. Undo restores them too.
  if (!hasSelectedCards(player)) player.editedChoices = previous.editedChoices;
  player.selection = previous.selection;
  if (!hasSelectedCards(player)) player.editedChoices = null;
  player.editHistory.length = 0;
  invalidateScore(player);
  saveGame();
  const feedback = byId("selection-status");
  feedback.className = "sr-only";
  feedback.textContent = `已撤销对${deck.get(previous.number).name}的操作。`;
  render();
}

function clearDrag() {
  draggedCard?.source.classList.remove("is-dragging");
  draggedCard = null;
  for (const zone of dropZones) zone.classList.remove("drop-ready");
}

function makeDraggable(source, number) {
  source.draggable = true;
  source.addEventListener("dragstart", (event) => {
    if (event.target !== source || !event.dataTransfer) return;
    clearDrag();
    draggedCard = { number, source };
    const zone = pickedZone(number);
    event.dataTransfer.effectAllowed = zone ? "move" : "copy";
    event.dataTransfer.setData("text/plain", deck.get(number).name);
    source.classList.add("is-dragging");
  });
  source.addEventListener("dragend", clearDrag);
}

function renderFilters() {
  const filterButtons = ["", ...categories].map((filter) => {
    const control = button(filter || "全部", "filter", () => {
      category = filter;
      renderFilters();
      filterLibrary();
      byId("categories").querySelector('[aria-pressed="true"]').focus();
    });
    control.setAttribute("aria-pressed", String(category === filter));
    if (filter) control.prepend(categoryIcon(filter));
    return control;
  });
  byId("categories").replaceChildren(...filterButtons);
}

function winningPlayers() {
  const ranked = players.filter(hasSelectedCards);
  if (ranked.length < 2 || !ranked.every((player) => player.selectionFinished && player.result?.status === "scored")) return [];
  ranked.sort((a, b) => b.result.total - a.result.total || a.result.baseTotal - b.result.baseTotal);
  const { total, baseTotal } = ranked[0].result;
  return ranked.filter(({ result }) => result.total === total && result.baseTotal === baseTotal);
}

function renderPlayers() {
  const winners = winningPlayers();
  for (const player of players) {
    const name = `玩家 ${player.number}`;
    let control = playerList.querySelector(`[data-player="${player.number}"]`);
    if (!control) {
      control = button(name, "player-select", () => selectPlayer(player));
      control.dataset.player = player.number;
      control.append(element("span", "player-score"), element("span", "player-outcome"));
      playerList.append(control);
    }
    control.setAttribute("aria-pressed", String(player === activePlayer));
    const score = control.querySelector(".player-score");
    const outcome = control.querySelector(".player-outcome");
    const scored = player.selectionFinished && player.result?.status === "scored";
    const win = winners.includes(player) ? winners.length === 1 ? "获胜" : "并列获胜" : "";
    score.textContent = scored ? `${player.result.total} 分` : "";
    outcome.textContent = win && winners.length > 1 && mobileLayout.matches ? "并列" : win;
    outcome.hidden = !win;
    control.setAttribute("aria-label", [name, scored ? score.textContent : "未计分", win].filter(Boolean).join("，"));
  }
  byId("reset-all").disabled = !players.some(hasSelectedCards);
}

function selectPlayer(player) {
  if (player === activePlayer) return;
  activePlayer.editorOpen = byId("decision-editor")?.open ?? activePlayer.editorOpen;
  clearDrag();
  activePlayer = player;
  libraryCollapsed = false;
  scorePanel.scrollTop = 0;
  saveGame();
  settlement.replaceChildren();
  byId("hand").replaceChildren();
  byId("afterlife").replaceChildren();
  const feedback = byId("selection-status");
  feedback.className = "sr-only";
  feedback.textContent = `已切换到玩家 ${player.number}。`;
  render();
  playerList.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
}

function nextZoneFor(current) {
  if (current === "hand") return "afterlife";
  if (current === "afterlife") return null;
  return activePlayer.selection.hand.length < handLimit ? "hand" : "afterlife";
}

function createLibraryRow(card) {
  const row = element("li");
  const control = button("", "library-card", () => changeSelection(card.number, nextZoneFor(control.dataset.zone)));
  control.dataset.card = card.number;
  makeDraggable(control, card.number);
  const meta = element("small", "card-meta");
  meta.append(element("span", "", card.category));
  if (card.tags.length) meta.append(tagLabels(card.tags));
  if (card.promo) meta.append(element("span", "", "推广牌"));
  const duplicate = element("span", "duplicate-card");
  meta.append(duplicate);
  const text = element("span", "card-text");
  text.append(element("strong", "", card.name), meta);
  const marker = element("span", "card-number");
  marker.append(categoryIcon(card.category), element("span", "", String(card.number).padStart(2, "0")));
  const action = element("span", "card-action");
  control.append(marker, text, element("span", "library-base", String(card.baseScore)), action);
  row.append(control);
  return { card, row, control, duplicate, action };
}

const libraryRows = [];
const noMatches = element("li", "empty", "没有符合条件的牌。");

function filterLibrary() {
  const query = byId("search").value.trim().replace(/^#/, "");
  const number = /^\d+$/.test(query) ? Number(query) : null;
  let count = 0;
  for (const { card, row } of libraryRows) {
    const matches = (!category || card.category === category) &&
      (!query || card.name.includes(query) || card.tags.some((tag) => tag.includes(query)) || card.number === number);
    row.hidden = !matches;
    if (matches) count++;
  }
  noMatches.hidden = count > 0;
  byId("library-count").textContent = `${count} 张`;
  library.scrollTop = 0;
}

function renderLibrary(scores) {
  for (const { card, control, duplicate, action } of libraryRows) {
    const original = pickedZone(card.number);
    const current = scores.get(card.number)?.zone ?? original;
    // Dragging a banished card back would be a no-op on the original hand.
    const canDrag = current === original;
    if (control.draggable !== canDrag) control.draggable = canDrag;
    const next = nextZoneFor(current);
    const otherPlayers = duplicateCardLabel(card.number);
    const verb = next ? `${current ? "移入" : "加入"}${zones[next]}` : "从冥界移除";
    const title = `${verb} ${card.name}${otherPlayers ? `，${otherPlayers}` : ""}`;
    if (control.title === title) continue;
    control.title = title;
    control.setAttribute("aria-label", title);
    if (current) control.dataset.zone = current;
    else delete control.dataset.zone;
    duplicate.hidden = !otherPlayers;
    duplicate.textContent = otherPlayers;
    action.classList.toggle("to-afterlife", !current && next === "afterlife");
    action.textContent = current ? zones[current] : next === "afterlife" ? "＋冥界" : "+";
  }
}

function renderLibraryDisclosure() {
  const mobile = mobileLayout.matches;
  const { selectionFinished, selection } = activePlayer;
  const browsing = !selectionFinished && !libraryCollapsed;
  const focused = document.activeElement;
  libraryPanel.hidden = mobile && !browsing;
  scorePanel.hidden = mobile && browsing;
  byId("mobile-actions").hidden = !mobile || selectionFinished;
  byId("view-label").hidden = !browsing;
  byId("zone-summary").hidden = !browsing;
  byId("back-to-library").hidden = browsing;
  byId("mobile-hand").textContent = `${selection.hand.length} / ${handLimit}`;
  byId("mobile-afterlife").textContent = selection.afterlife.length;
  viewSelection.setAttribute("aria-expanded", String(!scorePanel.hidden));
  viewSelection.setAttribute("aria-label", browsing
    ? `查看已选牌，手牌 ${selection.hand.length} 张，冥界 ${selection.afterlife.length} 张` : "返回牌库");
  byId("mobile-finish").disabled = !hasSelectedCards(activePlayer);
  const last = activePlayer.selectionHistory.at(-1);
  byId("undo-selection").hidden = mobile || selectionFinished;
  for (const control of [byId("undo-selection"), byId("mobile-undo")]) {
    control.disabled = !last;
    control.title = last ? `撤销对${deck.get(last.number).name}的操作` : "暂无可撤销的选牌";
  }
  if (mobile && !selectionFinished && ((browsing && scorePanel.contains(focused)) ||
    (!browsing && libraryPanel.contains(focused)))) {
    viewSelection.focus({ preventScroll: true });
  }
}

function libraryFocusTarget() {
  return mobileLayout.matches ? viewSelection : byId("search");
}

function renderZones(scores) {
  const { selection, selectionFinished } = activePlayer;
  // Endgame moves affect the display only. Keep the input order for resuming selection.
  let displayed = selection;
  if (scores.size) {
    displayed = { hand: [], afterlife: [] };
    for (const { number, zone } of scores.values()) displayed[zone].push(number);
  }
  const active = document.activeElement;
  const activeCard = active?.closest(".score-row")?.dataset.scoreCard;
  const activeControl = [".move-card", ".remove", "summary"].find((selector) => active?.matches(selector));
  const detailsSelector = selectionFinished ? ".score-row:not(.card-preview) details" : ".card-preview details";
  const previousDetails = new Map([...document.querySelectorAll(detailsSelector)].map((details) =>
    [details.closest(".score-row").dataset.scoreCard, details.open]));
  for (const section of dropZones) {
    const zone = section.dataset.dropZone;
    const ids = displayed[zone];
    section.hidden = selectionFinished && ids.length === 0;
    byId(`${zone}-count`).textContent = zone === "hand" ? `${ids.length} / ${handLimit}` : String(ids.length);
    byId(`${zone}-columns`).hidden = !selectionFinished || ids.length === 0;
    const cards = ids.map((number) => {
      const row = scoreRow(deck.get(number), zone, scores.get(number));
      row.querySelector("details").open = previousDetails.get(String(number)) ?? (!selectionFinished && !mobileLayout.matches);
      return row;
    });
    if (!cards.length && !selectionFinished) {
      cards.push(element("li", "zone-empty", zone === "hand"
        ? "点击牌库中的卡牌加入手牌"
        : "再次点击牌库中已选的手牌，将它移入冥界"));
    }
    byId(zone).replaceChildren(...cards);
  }
  if (activeCard && activeControl) {
    document.querySelector(`[data-score-card="${activeCard}"] ${activeControl}`)?.focus({ preventScroll: true });
  }
}

const signed = (number) => number > 0 ? `+${number}` : number < 0 ? `−${-number}` : "0";

function adjustmentDetail({ label, amount, factors, sources }) {
  const detail = element("div", amount < 0 ? "adjustment deduction" : "adjustment");
  const formula = factors.map((n) => n < 0 ? `(${signed(n)})` : String(n)).join(" × ");
  const heading = element("div", "adjustment-heading");
  heading.append(element("span", "", label),
    element("strong", "", `${formula ? `${formula} = ` : ""}${signed(amount)} 分`));
  detail.append(heading);
  for (const source of sources) {
    const names = source.numbers.map((number) => deck.get(number).name).join("、");
    const group = element("p", "adjustment-source");
    if (source.label) group.append(element("span", "", `${source.label} · ${source.numbers.length} 张`));
    if (names) group.append(names);
    detail.append(group);
  }
  return detail;
}

function scoreRow(card, zone, result) {
  const { number, name, category: suit } = card;
  const { selectionFinished } = activePlayer;
  const row = element("li", selectionFinished ? "score-row" : "score-row card-preview");
  row.dataset.scoreCard = number;
  const moved = result && result.zone !== pickedZone(number);
  if (!moved) makeDraggable(row, number);
  const adjustments = result?.adjustments ?? [];
  const adjusted = adjustments.reduce((total, { amount }) => total + amount, 0);
  const details = element("details", "card-details");
  const summary = element("summary", "card-summary");
  const title = element("span", "score-name");
  const label = element("span");
  label.append(element("strong", "", name));
  if (moved) {
    label.append(element("small", "zone-outcome", "终局时从手牌移入"));
  }
  const duplicate = duplicateCardLabel(number);
  if (duplicate) label.append(element("small", "duplicate-card", duplicate));
  title.append(categoryIcon(suit), label);
  summary.append(title);
  if (selectionFinished) {
    summary.append(element("span", "numeric", String(card.baseScore)),
      element("span", "numeric", result ? signed(adjusted) : "—"),
      element("span", "numeric afterlife-deduction", result ? signed(result.afterlifePenalty) : "—"),
      element("strong", "numeric", result ? String(result.score) : "—"));
  } else {
    label.append(element("small", "", `基础 ${card.baseScore} 分`));
  }
  const breakdown = element("div", "card-breakdown");
  for (const adjustment of adjustments) breakdown.append(adjustmentDetail(adjustment));
  if (result?.afterlifePenalty) {
    breakdown.append(element("p", "afterlife-deduction", `冥界扣分 ${signed(result.afterlifePenalty)} 分`));
  }
  if (result?.bonusClearedBy != null) {
    const cleared = [];
    if (card.tags.length) cleared.push("原有标签");
    if (card.effects.some(({ type }) => type === "bonus")) cleared.push("奖励");
    if (cleared.length) {
      breakdown.append(element("p", "cleared-effect", `${cleared.join("和")}已被${deck.get(result.bonusClearedBy).name}清除。`));
    }
  }
  for (const { part, sourceNumber } of result?.clearedPenalties ?? []) {
    breakdown.append(element("p", "cleared-effect", `惩罚「${penaltyLabels[part]}」已被${deck.get(sourceNumber).name}清除。`));
  }
  for (const effect of card.effects) {
    const label = effect.type === "bonus" ? "奖励" : "惩罚";
    breakdown.append(element("p", "card-rule", `${label} · ${effect.description}`));
  }
  if (!breakdown.childElementCount) breakdown.append(element("p", "card-rule", "此牌只计基础分。"));
  const cardTags = result?.tags ?? card.tags;
  const tagDetails = element("div", "detail-tags");
  tagDetails.append(
    element("span", "", result ? "结算标签" : "卡牌标签"),
    cardTags.length ? tagLabels(cardTags) : element("span", "", "无"),
  );
  breakdown.prepend(tagDetails);
  details.append(summary, breakdown);

  const controls = element("div", "score-row-controls");
  if (!moved) {
    const target = zone === "hand" ? "afterlife" : "hand";
    const moveLabel = `将${name}移入${zones[target]}`;
    const move = button(zones[target], "move-card", () => {
      if (changeSelection(number, target)) {
        byId(target).querySelector(`[data-score-card="${number}"] .move-card`)?.focus();
      }
    });
    move.dataset.targetZone = target;
    move.title = moveLabel;
    move.setAttribute("aria-label", moveLabel);
    controls.append(move);
  }
  const remove = button("×", "remove", () => {
    changeSelection(number, null);
    const next = byId(zone).querySelector(".remove") ?? libraryFocusTarget();
    next.focus();
  });
  remove.title = `移除${name}`;
  remove.setAttribute("aria-label", `移除${zones[zone]}中的${name}`);
  controls.append(remove);
  row.append(details, controls);
  return row;
}

function renderTotal(result) {
  const total = element("div", "sheet-total");
  total.append(element("span", "", "总分"));
  for (const [title, value] of [
    ["基础分合计", String(result.baseTotal)],
    ["奖励与惩罚", signed(result.cardsTotal - result.baseTotal)],
    ["冥界扣分", signed(result.afterlifePenalty)],
  ]) {
    const amount = element("span", "numeric", value);
    amount.setAttribute("aria-label", `${title} ${value}`);
    total.append(amount);
  }
  total.append(element("strong", "numeric", String(result.total)));
  settlementFooter.append(total);
}

function invalidateScore(player) {
  player.scoreWorker?.terminate();
  player.scoreWorker = null;
  player.result = null;
  player.scoreError = null;
}

function requestScore(player, focusChoice) {
  const worker = new Worker(new URL("./score-worker.mjs", import.meta.url), { type: "module" });
  player.scoreWorker = worker;

  function finish({ result = null, error = null }) {
    if (player.scoreWorker !== worker) return;
    worker.terminate();
    player.scoreWorker = null;
    player.result = result;
    player.scoreError = error;
    if (result?.status === "scored" && !result.choices.length && player.editedChoices !== null) {
      player.editedChoices = null;
      player.editHistory.length = 0;
      player.editorOpen = false;
      saveGame();
    }
    if (player === activePlayer && player.selectionFinished) {
      render(document.activeElement === document.body ? focusChoice : null);
    } else {
      renderPlayers();
    }
  }

  worker.onmessage = ({ data }) => finish(data);
  worker.onerror = () => finish({ error: "无法启动自动结算，请返回选牌后重试。" });
  worker.postMessage({ deck: [...deck.values()], ...player.selection, editedChoices: player.editedChoices });
}

function render(focusChoice = null) {
  const player = activePlayer;
  const { selectionFinished, editHistory, editedChoices, result, scoreError } = player;
  const previousEditor = byId("decision-editor");
  player.editorOpen = selectionFinished && (previousEditor?.open ?? player.editorOpen);
  const hasSelection = hasSelectedCards(player);
  renderLibraryDisclosure();
  byId("settlement-label").textContent = selectionFinished ? "终局结算" : `玩家 ${player.number} · 已选牌`;
  byId("finish-selection").hidden = selectionFinished;
  byId("finish-selection").disabled = !hasSelection;
  const resume = byId("resume-selection");
  resume.hidden = !selectionFinished;
  resume.textContent = selectionFinished && !result && !scoreError ? "取消结算" : "返回选牌";
  byId("reset").disabled = !hasSelection;
  byId("undo").hidden = !selectionFinished || !editHistory.length;
  byId("score-badge").hidden = true;
  byId("total").textContent = "—";
  settlement.replaceChildren();
  settlementFooter.replaceChildren();
  const rows = selectionFinished && result?.status === "scored" ? result.rows : [];
  const scores = new Map(rows.map((row) => [row.number, row]));
  renderLibrary(scores);
  renderZones(scores);
  renderPlayers();
  if (!selectionFinished) return;

  if (result) {
    showSettlement(result, focusChoice);
  } else if (scoreError) {
    settlement.append(element("p", "selection-error", scoreError));
  } else {
    const status = element("p", "empty", editedChoices === null ? "正在寻找最高分…" : "正在按所选结算…");
    status.setAttribute("role", "status");
    settlement.append(status);
    if (!player.scoreWorker) requestScore(player, focusChoice);
  }
}

function appendChoiceLabel(container, { label, cardNumber, tags }) {
  const card = deck.get(cardNumber);
  if (card) container.append(categoryIcon(card.category));
  container.append(element("span", "", label));
  if (tags?.length) container.append(tagLabels(tags));
}

function editChoice(result, id, key) {
  const player = activePlayer;
  const { editedChoices, editHistory } = player;
  const choices = editedChoices ?? result.choices.map(({ id, selected }) => [id, selected]);
  editHistory.push(editedChoices);
  player.editedChoices = new Map(choices);
  player.editedChoices.set(id, key);
  invalidateScore(player);
  saveGame();
  render(id);
}

function renderDecisionEditor(result, focusChoice) {
  const player = activePlayer;
  const { editedChoices, editHistory, editorOpen } = player;
  const pending = result.status === "choice" ? result.choice : null;
  const choices = pending ? [...result.choices, pending] : result.choices;
  if (!choices.length) return;

  const activeChoice = pending?.id ?? focusChoice;
  const editor = element("details", "decision-editor");
  editor.id = "decision-editor";
  editor.open = editorOpen || Boolean(activeChoice);
  editor.append(element("summary", "", "编辑结算选择"));
  const controls = element("div", "decision-controls");
  controls.append(editor);
  const toolbar = element("div", "decision-toolbar");
  toolbar.append(element("p", "decision-note", editedChoices === null ?
    "当前采用最高分方案。点开任一步可以改选。" :
    "按你选的方案计分，其他仍有效的选择会保留。"));
  if (editedChoices !== null) {
    controls.append(button("恢复最高分", "plain restore-best", () => {
      editHistory.push(editedChoices);
      player.editedChoices = null;
      invalidateScore(player);
      saveGame();
      render();
    }));
  }
  editor.append(toolbar);

  let focusTarget;
  for (const { id, phase, prompt, sourceNumber, options, selected } of choices) {
    const decision = element("details", "decision-choice");
    decision.open = id === activeChoice;
    const summary = element("summary");
    const question = element("span", "choice-question");
    const source = deck.get(sourceNumber);
    if (source) question.append(categoryIcon(source.category));
    question.append(element("span", "", prompt));
    const current = element("span", "decision-current");
    const selectedOption = options.find(({ key }) => key === selected);
    if (selectedOption) appendChoiceLabel(current, selectedOption);
    else current.append(element("span", "pending-choice", "待选择"));
    summary.append(element("span", "phase", phase), question, current);

    const buttons = element("div", "choice-options");
    for (const option of options) {
      const { key, label, tags } = option;
      const control = button("", key === "skip" ? "choice-option skip" : "choice-option", () => {
        if (key !== selected) editChoice(result, id, key);
      });
      appendChoiceLabel(control, option);
      control.setAttribute("aria-pressed", String(key === selected));
      if (tags?.length) control.setAttribute("aria-label", [label, ...tags].join("，"));
      buttons.append(control);
    }
    if (id === activeChoice) focusTarget = pending ? buttons.firstElementChild : summary;
    decision.append(summary, buttons);
    editor.append(decision);
  }
  settlement.append(controls);
  focusTarget?.focus();
}

function showSettlement(result, focusChoice) {
  byId("total").textContent = result.status === "scored" ? String(result.total) : "—";
  if (result.status === "scored") {
    const manual = activePlayer.editedChoices !== null;
    byId("score-mode").textContent = manual ? "手动方案" : "自动最高分";
    byId("score-mode").classList.toggle("manual", manual);
    renderTotal(result);
    byId("score-badge").hidden = false;
  } else {
    const status = element("p", "selection-error", "手动方案还有待选项，请补选或恢复最高分。");
    status.setAttribute("role", "status");
    settlement.append(status);
  }
  renderDecisionEditor(result, focusChoice);
}

function resetSelections(targets, message) {
  clearDrag();
  for (const player of targets) {
    player.selection.hand.length = 0;
    player.selection.afterlife.length = 0;
    player.selectionHistory.length = 0;
    player.selectionFinished = false;
    player.editedChoices = null;
    player.editHistory.length = 0;
    player.editorOpen = false;
    invalidateScore(player);
  }
  saveGame();
  render();
  libraryFocusTarget().focus();
  const feedback = byId("selection-status");
  feedback.className = "sr-only";
  feedback.textContent = message;
}

byId("search").addEventListener("input", filterLibrary);
byId("search").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing && mobileLayout.matches) event.currentTarget.blur();
});

function toggleLibrary() {
  libraryCollapsed = !libraryCollapsed;
  renderLibraryDisclosure();
  if (libraryCollapsed) scorePanel.scrollTop = 0;
}
viewSelection.addEventListener("click", toggleLibrary);
byId("undo-selection").addEventListener("click", undoSelection);
byId("mobile-undo").addEventListener("click", undoSelection);
mobileLayout.addEventListener("change", () => {
  renderLibraryDisclosure();
  renderPlayers();
});
function finishSelection() {
  activePlayer.selectionFinished = true;
  activePlayer.scoreError = null;
  byId("selection-status").className = "sr-only";
  byId("selection-status").textContent = "";
  scorePanel.scrollTop = 0;
  saveGame();
  render();
  byId("resume-selection").focus({ preventScroll: true });
}
byId("finish-selection").addEventListener("click", finishSelection);
byId("mobile-finish").addEventListener("click", finishSelection);
byId("resume-selection").addEventListener("click", () => {
  const canceled = Boolean(activePlayer.scoreWorker);
  if (canceled) invalidateScore(activePlayer);
  activePlayer.selectionFinished = false;
  libraryCollapsed = false;
  saveGame();
  render();
  if (canceled) {
    const feedback = byId("selection-status");
    feedback.className = "sr-only";
    feedback.textContent = "已取消结算，选牌已保留。";
  }
  byId(mobileLayout.matches ? "mobile-finish" : "finish-selection").focus({ preventScroll: true });
});
for (const zone of dropZones) {
  const target = zone.dataset.dropZone;
  zone.addEventListener("dragover", (event) => {
    if (!draggedCard || pickedZone(draggedCard.number) === target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = pickedZone(draggedCard.number) ? "move" : "copy";
    zone.classList.add("drop-ready");
  });
  zone.addEventListener("dragleave", (event) => {
    if (!(event.relatedTarget instanceof Node) || !zone.contains(event.relatedTarget)) {
      zone.classList.remove("drop-ready");
    }
  });
  zone.addEventListener("drop", (event) => {
    if (!draggedCard) return;
    event.preventDefault();
    const { number } = draggedCard;
    clearDrag();
    changeSelection(number, target);
  });
}
byId("undo").addEventListener("click", () => {
  const { editHistory } = activePlayer;
  if (!editHistory.length) return;
  activePlayer.editedChoices = editHistory.pop();
  invalidateScore(activePlayer);
  saveGame();
  render();
});
function confirmReset(targets, label) {
  const dialog = byId("reset-dialog");
  byId("reset-title").textContent = `清空${label}的选牌？`;
  dialog.returnValue = "cancel";
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "confirm") return;
    libraryCollapsed = false;
    resetSelections(targets, `${label}的选牌已清空。`);
  }, { once: true });
  dialog.showModal();
}
byId("reset-all").addEventListener("click", () => confirmReset(players, "所有玩家"));
byId("reset").addEventListener("click", () => confirmReset([activePlayer], `玩家 ${activePlayer.number}`));

try {
  const response = await fetch("./cards.json");
  if (!response.ok) throw new Error("卡牌数据读取失败。");
  const catalogs = await response.json();
  if (!Array.isArray(catalogs) || catalogs.length !== categories.length) throw new Error("卡牌数据格式无效。");
  const cardsByCategory = new Map(catalogs.map((catalog) => [catalog?.category, catalog?.cards]));
  for (const suit of categories) {
    const cards = cardsByCategory.get(suit);
    if (!Array.isArray(cards)) throw new Error(`${suit}卡牌数据无效。`);
    for (const card of [...cards].sort((a, b) => a.number - b.number)) {
      if (deck.has(card.number)) throw new Error(`编号 ${card.number} 重复。`);
      deck.set(card.number, { ...card, category: suit });
    }
  }
  restoreGame();
  byId("loading").hidden = true;
  for (const card of deck.values()) libraryRows.push(createLibraryRow(card));
  library.replaceChildren(...libraryRows.map(({ row }) => row), noMatches);
  renderFilters();
  filterLibrary();
  render();
  for (const player of players) {
    if (player !== activePlayer && player.selectionFinished) requestScore(player);
  }
} catch (error) {
  byId("loading").textContent = `无法加载牌库。${error.message}`;
}

// disaster.js - 右側の「災害情報」パネル（教員が用意）
//   地域を選んで「表示」を押すと開き、選んだ市区町村 1 つの災害情報を新しい順に並べる。
//   現在地・地名で探したときは、その地点がある市区町村（境界の多角形で判定）を対象にする。
//   いまの中身：気象警報・注意報の記録（埼玉県・千葉県）
//     data/static/warnings/<年-月>.jsonl と meta.json  … code/jma_warnings.py が毎日作る（GitHub Actions）
//   上の絞り込み（期間・種類・状態）を変えると、一覧を作り直す。

import { CONFIG } from "./config.js";
import { loadJSON } from "./data.js";
import { t, onLangChange } from "./i18n.js";

const $ = (id) => document.getElementById(id);
const PERIODS = [[1, "disaster.period.1d"], [7, "disaster.period.7d"], [30, "disaster.period.30d"], [0, "disaster.period.all"]];
// 種類：名前で 3 つに分ける（特別警報 ＞ 警報 ＞ 注意報）
const LEVELS = ["special", "warning", "advisory"];
const levelOf = (name) => (name.includes("特別警報") ? "special" : name.includes("警報") ? "warning" : "advisory");

const state = {
  cities: [],      // 対象の市区町村（1 つ、見つからなければ空）[{ code, jma, name, fullName, pref }]
  records: null,   // 読み込んだ電文の記録（すべての月）
  meta: null,
  view: { status: "idle", target: null, city: null, errorMsg: "" },
};
let panel, body, filters, mapRef;

function fillPeriods() {
  const keep = filters.period.value || "7";
  filters.period.replaceChildren(...PERIODS.map(([days, key]) => new Option(t(key), days)));
  filters.period.value = keep;
}

function renderArea() {
  const { target, city } = state.view;
  if (!target) return;
  $("disaster-area").textContent = !city
    ? t("disaster.areaUnknown", { label: target.label })
    : target.region || target.label === city.fullName
      ? city.fullName
      : t("disaster.areaWithTarget", { city: city.fullName, target: target.label });
}

// main.js から 1 回だけ呼ぶ
export function setupDisaster(map) {
  mapRef = map;
  panel = $("disaster");
  body = $("disaster-list");
  filters = {
    period: $("dz-period"),
    levels: $("dz-levels"),
    changes: $("dz-changes"),
  };
  fillPeriods();
  // 種類はチェックボックス。注意報は件数が多いので、最初は外しておく
  const levelTags = [];
  for (const key of LEVELS) {
    // ☑ のあとに色の札（☑ は札の外に置く）
    const lab = document.createElement("label");
    lab.className = "dz-level";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.dataset.level = key;
    cb.checked = key !== "advisory";
    cb.addEventListener("change", render);
    const tag = document.createElement("span");
    tag.className = `chip chip-${key}`;
    tag.textContent = t(`disaster.level.${key}`);
    levelTags.push([key, tag]);
    lab.append(cb, tag);
    filters.levels.append(lab);
  }
  for (const el of [filters.period, filters.changes]) el.addEventListener("change", render);
  $("disaster-close").addEventListener("click", () => toggle(false));
  $("disaster-open").addEventListener("click", () => toggle(true));
  onLangChange(() => {
    fillPeriods();
    for (const [key, tag] of levelTags) tag.textContent = t(`disaster.level.${key}`);
    if (state.view.status === "loading") {
      body.replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: t("status.loading") }));
    } else if (state.view.status === "error") {
      body.replaceChildren(note(t("disaster.loadError", { msg: state.view.errorMsg })));
    } else if (state.view.status === "ready") {
      renderArea();
      render();
    }
  });
}

function toggle(open) {
  panel.hidden = !open;
  $("disaster-open").hidden = open;
  setTimeout(() => mapRef.resize(), 50);
}

// 閉じたときのバッジの文字と色（alert：情報があるとき true → 赤）
function setBadge(text, alert) {
  $("disaster-open").textContent = text;
  $("disaster-open").classList.toggle("has-alert", alert);
}

// 地域を選んで「表示」したときに main.js から呼ぶ
//   target：{ region }（市区町村で探したとき）または { point: {lng, lat}, label }（現在地・地名で探したとき）
//   regions：regions.json
export async function showDisaster(target, regions) {
  setBadge(t("disaster.openButton"), false);   // 前の地域の件数を残さない
  $("disaster-area").textContent = "";
  $("disaster-count").textContent = "";
  state.view = { status: "loading", target, city: null, errorMsg: "" };
  body.replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: t("status.loading") }));
  try {
    await loadRecords();   // 先に meta.json を読む（気象庁の市町村コードを決めるのに使う）
    const city = target.region ?? (await cityAt(target.point, regions));
    state.cities = city ? [{ ...city, jma: jmaCode(city.code) }] : [];
    state.view = { status: "ready", target, city, errorMsg: "" };
    renderArea();
  } catch (err) {
    state.view = { status: "error", target, city: null, errorMsg: err.message };
    body.replaceChildren(note(t("disaster.loadError", { msg: err.message })));
    toggle(true);   // 失敗したことに気づけるように、パネルを開く
    return;
  }
  render();
}

// 地点がある市区町村：四角（bbox）で候補をしぼり、境界の多角形の中にあるかを調べる
async function cityAt(point, regions) {
  const pt = [point.lng, point.lat];
  const cands = regions.cities.filter((c) => c.bbox[0] <= pt[0] && pt[0] <= c.bbox[2] && c.bbox[1] <= pt[1] && pt[1] <= c.bbox[3]);
  const prefs = [...new Set(cands.map((c) => c.prefCode))];
  const feats = (await Promise.all(prefs.map((p) => loadJSON(CONFIG.boundariesUrl(p))))).flatMap((g) => g.features);
  const byCode = new Map(feats.map((f) => [f.properties.code, f]));
  return cands.find((c) => byCode.get(c.code) && turf.booleanPointInPolygon(pt, byCode.get(c.code))) ?? null;
}

// 気象庁の市町村コード（7 桁）：全国地方公共団体コード（5 桁）＋"00"。
// 政令市の区（例：さいたま市浦和区 11107）は、市全体のコード（1110000）で発表される
function jmaCode(code) {
  const own = `${code}00`;
  const names = state.meta?.cities ?? {};
  if (names[own]) return own;
  const city = `${code.slice(0, 4)}000`;
  return names[city] ? city : own;
}

async function loadRecords() {
  if (state.records) return;
  state.meta = await loadJSON(CONFIG.warnings.metaUrl);
  const texts = await Promise.all(state.meta.months.map(async (m) => {
    const res = await fetch(`${CONFIG.warnings.dir}${m}.jsonl`);
    if (!res.ok) throw new Error(t("error.loadJson", { url: `${m}.jsonl`, status: res.status }));
    return res.text();
  }));
  state.records = pickRecords(texts.flatMap((t) => t.split("\n").filter(Boolean).map((line) => JSON.parse(line))));
}

// 気象庁は移行期間中、同じ内容を 2 つの形で出している（1〜3 分ずれる）
//   新しい形（Ｒ０６）：現象（暴風・波浪・その他注意報…）ごとに 1 電文。変わったときだけ出る
//   今までの形（Ｈ２７）：1 電文にすべての種類。6 時間ごとに「継続」だけの電文も出る
// 両方使うと同じ発表・解除がカードに 2 回出るので、新しい形を使う。
// 今までの形は、近くに新しい形がなく、発表・解除を含むときだけ使う（新しい形の取りこぼしに備える）。
// 新しい形の電文は、同じ官署で 5 分以内のものを 1 つのカードにまとめる（group にその最初の時刻を入れる）
const isNewForm = (r) => r.title.includes("Ｒ０６");
function pickRecords(all) {
  const news = all.filter(isNewForm).sort((a, b) => (a.time < b.time ? -1 : 1));
  const near = (a, b, min) => a.office === b.office && Math.abs(new Date(a.time) - new Date(b.time)) <= min * 60e3;
  const starts = [];
  for (const r of news) {
    const s = starts.findLast((x) => near(x, r, 5));
    r.group = s ? s.time : r.time;
    if (!s) starts.push(r);
  }
  const olds = all.filter((r) => !isNewForm(r)
    && !news.some((n) => near(n, r, 10))
    && Object.values(r.cities).some((list) => list.some(([, st]) => st !== "継続")));
  for (const r of olds) r.group = r.time;
  return [...news, ...olds];
}

// 絞り込みに合わせて一覧を作る
function render() {
  if (!state.records) return;
  body.replaceChildren();
  const prefs = new Set(state.cities.map((c) => c.pref));
  const covered = new Set(Object.values(state.meta.offices));
  const notCovered = [...prefs].filter((p) => !covered.has(p));
  if (notCovered.length) {
    body.append(note(t("disaster.notCovered", {
      covered: [...covered].join(t("listSep")),
      notCovered: notCovered.join(t("listSep")),
    })));
  }

  const days = Number(filters.period.value);
  const since = days ? new Date(Date.now() - days * 864e5).toISOString() : "";
  const checked = [...filters.levels.querySelectorAll("input:checked")];
  const levels = new Set(checked.map((b) => b.dataset.level));
  const onlyChanges = filters.changes.checked;
  const wanted = state.cities.map((c) => c.jma);
  const cityName = (jma) => state.cities.find((c) => c.jma === jma)?.name ?? state.meta.cities[jma] ?? jma;

  // 同じ官署で続けて出た電文（新しい形は現象ごとに分かれて来る）は 1 枚のカードにまとめる（pickRecords の group）
  const groups = new Map();
  for (const r of state.records) {
    if (r.status !== "通常" || new Date(r.time).toISOString() < since) continue;
    for (const jma of wanted) {
      for (const [code, status] of r.cities[jma] ?? []) {
        const name = state.meta.kinds[code] ?? code;
        if (!levels.has(levelOf(name))) continue;
        const key = `${r.group}|${r.office}`;
        if (!groups.has(key)) groups.set(key, { time: r.group, office: r.office, headlines: new Map(), items: new Map(), changed: false });
        const g = groups.get(key);
        // 見出しは電文ごと。新しい形は現象の名前を添える（例：「暴風」）
        if (r.headline) g.headlines.set(r.title.match(/Ｒ０６）（(.+?)）/)?.[1] ?? "", r.headline);
        if (status !== "継続") g.changed = true;
        g.items.set(`${jma}|${code}|${status}`, { city: cityName(jma), name, status, level: levelOf(name) });
      }
    }
  }

  // 「発表・解除だけ」のときは、継続しかない時刻のカードを出さない。
  // 出すカードの中では、継続中の注意報・警報も灰色で添える（見出しが継続中のものを説明していることがあるため）
  const list = [...groups.values()]
    .filter((g) => !onlyChanges || g.changed)
    .sort((a, b) => (a.time < b.time ? 1 : -1));
  const noData = notCovered.length > 0 || !state.cities.length;   // 対象外の県、または市区町村が決まらない地点（海の上など）
  if (noData) {
    // 記録のない地域で「0 件」と出すと、警報が出ていないように見えるので、件数の代わりに「対象外」と出す
    $("disaster-count").textContent = "";
    setBadge(t("disaster.openNotCovered"), false);
  } else {
    $("disaster-count").textContent = t("disaster.count", { count: list.length });
    setBadge(`災害情報 (${list.length}件) ◀`, list.length > 0);
  }
  toggle(list.length > 0);
  if (!list.length && !noData) {
    // 例：「この期間に、特別警報・警報の情報はありません。」
    body.append(note(checked.length
      ? t("disaster.empty", { levels: checked.map((b) => t(`disaster.level.${b.dataset.level}`)).join(t("listSep")) })
      : t("disaster.noLevelSelected")));
  }
  for (const g of list) body.append(card(g));
  const first = state.meta.months[0];
  body.append(note(t("disaster.source", { since: first })));
}

function card(g) {
  const li = document.createElement("article");
  li.className = "dz-card";
  const dt = new Date(g.time);
  const when = dt.toLocaleString(t("locale"), { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });
  const head = document.createElement("div");
  head.className = "dz-head";
  head.innerHTML = `<time datetime="${g.time}">${when}</time><span class="muted">${g.office}</span>`;
  li.append(head);
  // 市区町村ごとに、「何が変わったか」の 1 文と札の行
  const byCity = new Map();
  for (const it of g.items.values()) {
    if (!byCity.has(it.city)) byCity.set(it.city, []);
    byCity.get(it.city).push(it);
  }
  const ul = document.createElement("ul");
  ul.className = "dz-items";
  for (const [city, items] of byCity) {
    const order = { 発表: 0, 解除: 1, 継続: 2 };
    items.sort((a, b) => (order[a.status] ?? 0) - (order[b.status] ?? 0));
    const s = document.createElement("li");
    s.className = "dz-summary";
    s.textContent = summary(city, items);
    ul.append(s);
    const row = document.createElement("li");
    for (const it of items) {
      const b = document.createElement("span");
      const extra = it.status === "解除" ? " dz-off" : it.status === "継続" ? " dz-cont" : "";
      b.className = `dz-kind dz-${it.level}${extra}`;
      b.textContent = it.status === "継続" ? `${it.name} 継続中` : `${it.name} ${it.status}`;
      row.append(b);
    }
    ul.append(row);
  }
  li.append(ul);
  // 気象庁の見出しは、電文を出した後に県内で何が出ているかの要約で、
  // この市区町村で変わったもの（解除など）の説明ではない。参考として小さく添える
  for (const [kind, text] of g.headlines) {
    const p = document.createElement("p");
    p.className = "dz-headline muted";
    p.textContent = t("disaster.jmaHeadline", { kind, text });
    li.append(p);
  }
  return li;
}

// 例：「柏市：強風注意報を解除。乾燥注意報は継続中。」
function summary(city, items) {
  const names = (st) => items.filter((it) => it.status === st).map((it) => it.name).join("・");
  const parts = [];
  if (names("発表")) parts.push(`${names("発表")}を発表。`);
  if (names("解除")) parts.push(`${names("解除")}を解除。`);
  if (names("継続")) parts.push(`${names("継続")}は継続中。`);
  return `${city}：${parts.join("")}`;
}

function note(text) {
  const p = document.createElement("p");
  p.className = "muted dz-note";
  p.textContent = text;
  return p;
}

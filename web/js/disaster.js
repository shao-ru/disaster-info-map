// disaster.js - 右側の「災害情報」パネル（教員が用意）
//   地域を選んで「表示」を押すと開き、その範囲にかかる市区町村の災害情報を新しい順に並べる。
//   いまの中身：気象警報・注意報の記録（埼玉県・千葉県）
//     data/static/warnings/<年-月>.jsonl と meta.json  … code/jma_warnings.py が毎日作る（GitHub Actions）
//   上の絞り込み（期間・種類・状態・市区町村）を変えると、一覧を作り直す。

import { CONFIG } from "./config.js";
import { loadJSON } from "./data.js";
import { bboxOf, bboxesOverlap } from "./geo.js";

const $ = (id) => document.getElementById(id);
const PERIODS = [[1, "直近 24 時間"], [7, "直近 7 日"], [30, "直近 30 日"], [0, "すべて"]];
// 種類：名前で 3 つに分ける（特別警報 ＞ 警報 ＞ 注意報）
const LEVELS = [["special", "特別警報"], ["warning", "警報"], ["advisory", "注意報"]];
const levelOf = (name) => (name.includes("特別警報") ? "special" : name.includes("警報") ? "warning" : "advisory");

const state = {
  cities: [],      // 範囲にかかる市区町村 [{ code, jma, name, fullName }]
  records: null,   // 読み込んだ電文の記録（すべての月）
  meta: null,
};
let panel, body, filters, mapRef;

// main.js から 1 回だけ呼ぶ
export function setupDisaster(map) {
  mapRef = map;
  panel = $("disaster");
  body = $("disaster-list");
  filters = {
    period: $("dz-period"),
    levels: $("dz-levels"),
    changes: $("dz-changes"),
    city: $("dz-city"),
  };
  for (const [days, label] of PERIODS) filters.period.append(new Option(label, days));
  filters.period.value = "7";
  for (const [key, label] of LEVELS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `chip chip-${key}`;
    b.dataset.level = key;
    b.textContent = label;
    b.setAttribute("aria-pressed", "true");
    b.addEventListener("click", () => {
      b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
      render();
    });
    filters.levels.append(b);
  }
  for (const el of [filters.period, filters.changes, filters.city]) el.addEventListener("change", render);
  $("disaster-close").addEventListener("click", () => toggle(false));
  $("disaster-open").addEventListener("click", () => toggle(true));
}

function toggle(open) {
  panel.hidden = !open;
  $("disaster-open").hidden = open;
  setTimeout(() => mapRef.resize(), 50);
}

// 地域を選んで「表示」したときに main.js から呼ぶ
//   area：検索した範囲（多角形）、regions：regions.json、title：パネルに出す地域名
export async function showDisaster(area, regions, title) {
  toggle(true);
  $("disaster-area").textContent = title;
  body.innerHTML = '<p class="muted">読み込み中…</p>';
  try {
    await loadRecords();   // 先に meta.json を読む（気象庁の市町村コードを決めるのに使う）
    state.cities = await citiesInArea(area, regions);
  } catch (err) {
    body.innerHTML = "";
    body.append(note(`災害情報を読み込めませんでした（${err.message}）。`));
    return;
  }
  const sel = filters.city;
  sel.replaceChildren(new Option("すべての市区町村", ""));
  for (const c of state.cities) sel.append(new Option(c.fullName, c.jma));
  render();
}

// 範囲にかかる市区町村：まず四角（bbox）で候補をしぼり、境界の多角形が範囲と重なるかを調べる
async function citiesInArea(area, regions) {
  const box = bboxOf(area);
  const cands = regions.cities.filter((c) => bboxesOverlap(c.bbox, box));
  const prefs = [...new Set(cands.map((c) => c.prefCode))];
  const feats = (await Promise.all(prefs.map((p) => loadJSON(CONFIG.boundariesUrl(p))))).flatMap((g) => g.features);
  const byCode = new Map(feats.map((f) => [f.properties.code, f]));
  return cands
    .filter((c) => {
      const f = byCode.get(c.code);
      return !f || turf.booleanIntersects(f, area);
    })
    .map((c) => ({ ...c, jma: jmaCode(c.code) }));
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
    if (!res.ok) throw new Error(`${m}.jsonl（${res.status}）`);
    return res.text();
  }));
  state.records = texts.flatMap((t) => t.split("\n").filter(Boolean).map((line) => JSON.parse(line)));
}

// 絞り込みに合わせて一覧を作る
function render() {
  if (!state.records) return;
  body.replaceChildren();
  const prefs = new Set(state.cities.map((c) => c.pref));
  const covered = new Set(Object.values(state.meta.offices));
  const notCovered = [...prefs].filter((p) => !covered.has(p));
  if (notCovered.length) {
    body.append(note(`気象警報・注意報の記録があるのは ${[...covered].join("・")} だけです（${notCovered.join("・")} は対象外）。`));
  }

  const days = Number(filters.period.value);
  const since = days ? new Date(Date.now() - days * 864e5).toISOString() : "";
  const levels = new Set([...filters.levels.querySelectorAll("[aria-pressed=true]")].map((b) => b.dataset.level));
  const onlyChanges = filters.changes.checked;
  const wanted = filters.city.value ? [filters.city.value] : state.cities.map((c) => c.jma);
  const cityName = (jma) => state.cities.find((c) => c.jma === jma)?.name ?? state.meta.cities[jma] ?? jma;

  // 同じ時刻・同じ官署の電文（今までの形と新しい形の両方で来る）は 1 つにまとめる
  const groups = new Map();
  for (const r of state.records) {
    if (r.status !== "通常" || new Date(r.time).toISOString() < since) continue;
    for (const jma of wanted) {
      for (const [code, status] of r.cities[jma] ?? []) {
        const name = state.meta.kinds[code] ?? code;
        if (!levels.has(levelOf(name))) continue;
        if (onlyChanges && status === "継続") continue;
        const key = `${r.time}|${r.office}`;
        if (!groups.has(key)) groups.set(key, { time: r.time, office: r.office, headline: r.headline, items: new Map() });
        const g = groups.get(key);
        if (r.title.includes("Ｈ２７") && r.headline) g.headline = r.headline;   // 見出しは 1 電文ですべてを書く今までの形を優先
        g.items.set(`${jma}|${code}|${status}`, { city: cityName(jma), name, status, level: levelOf(name) });
      }
    }
  }

  const list = [...groups.values()].sort((a, b) => (a.time < b.time ? 1 : -1));
  $("disaster-count").textContent = `${list.length} 件`;
  if (!list.length) {
    body.append(note("条件に合う情報はありません。期間を広げるか、「継続中も表示」をオンにしてみてください。"));
  }
  for (const g of list) body.append(card(g));
  const first = state.meta.months[0];
  body.append(note(`記録：${first} から（気象庁防災情報 XML、毎日自動で追加）。出典：気象庁`));
}

function card(g) {
  const li = document.createElement("article");
  li.className = "dz-card";
  const t = new Date(g.time);
  const when = t.toLocaleString("ja-JP", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });
  const head = document.createElement("div");
  head.className = "dz-head";
  head.innerHTML = `<time datetime="${g.time}">${when}</time><span class="muted">${g.office}</span>`;
  li.append(head);
  if (g.headline) {
    const p = document.createElement("p");
    p.className = "dz-headline";
    p.textContent = g.headline;
    li.append(p);
  }
  // 市区町村ごとに 1 行
  const byCity = new Map();
  for (const it of g.items.values()) {
    if (!byCity.has(it.city)) byCity.set(it.city, []);
    byCity.get(it.city).push(it);
  }
  const ul = document.createElement("ul");
  ul.className = "dz-items";
  for (const [city, items] of byCity) {
    const row = document.createElement("li");
    const c = document.createElement("span");
    c.className = "dz-city";
    c.textContent = city;
    row.append(c);
    for (const it of items) {
      const b = document.createElement("span");
      b.className = `dz-kind dz-${it.level}${it.status === "解除" ? " dz-off" : ""}`;
      b.textContent = `${it.name} ${it.status}`;
      row.append(b);
    }
    ul.append(row);
  }
  li.append(ul);
  return li;
}

function note(text) {
  const p = document.createElement("p");
  p.className = "muted dz-note";
  p.textContent = text;
  return p;
}

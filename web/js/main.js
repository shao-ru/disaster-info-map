// main.js - 地図の表示と全体の流れ（教員が用意）
//
// 全体の流れ
//   ① 画面で選ぶ ………… 県・市区町村＋周辺 ○ km、現在地＋半径 ○ km、地名・住所＋半径 ○ km のどれか
//   ② 地域を決める ……… 課題 1  getRegion()        （js/student/region.js）
//   ③ 範囲を作る ………… 市区町村の範囲を広げる（バッファー）／現在地の円（geo.js）
//   ④ 県を調べる ………… 課題 2  findPrefectures()  （js/student/search.js）
//   ⑤ 避難所を選ぶ ……… 課題 3  filterInArea()     （js/student/search.js）
//   ⑥ 地図と一覧に表示 … showResult()（このファイル）
//   ⑦ 条件で色分け ……… 課題 4  matchesConditions()（js/student/conditions.js）
//                         画面の「条件」に合う避難所を緑、合わない避難所を灰色にし、一覧には合うものだけを出す
//
// ②④⑤⑦ の課題の関数は、2026-12 に教員が実装しました（説明とヒントのコメントは、読んで学べるように残しています）。

import { CONFIG } from "./config.js";
import { loadRegions, loadShelters, loadBoundary } from "./data.js";
import { bufferArea, circleArea, bboxOf, bboxesOverlap, isInside } from "./geo.js";
import { nearest, distanceKm, fullAttrs } from "./shelters.js";
import { setupConditions } from "./conditions-ui.js";
import { setupPhotoDialog } from "./photos.js";
import { buildPopup } from "./popup.js";
import { renderList } from "./list.js";
import { getRegion } from "./student/region.js";
import { findPrefectures, filterInArea } from "./student/search.js";
import { matchesConditions } from "./student/conditions.js";
import { setupContributors } from "./contributors.js";
import { setupFlood } from "./flood.js";
import { setupWeather } from "./weather.js";
import { setupMedical } from "./medical.js";
import { setupDisaster, showDisaster } from "./disaster.js";
import { setupLocation, searchPlaces, searchShelters, prefCodesForName } from "./locate.js";
import { t, applyI18n, setupLangSelect, onLangChange } from "./i18n.js";

const state = {
  regions: null,
  features: [],                         // いま表示している避難所
  conditions: { ...CONFIG.defaultConditions },  // 画面の「条件」
  origin: { ...CONFIG.defaultOrigin },  // 距離の基準
  originMeta: { kind: "default" },      // 基準地点の種別（言語切替でラベルを再生成するため）
  lastSearch: null,                     // 最後の検索条件（言語切替で見出しを再生成するため）
  gps: null,                            // 現在地 {lng, lat}
  target: null,                         // 災害情報の対象：{ region } または { point, label }
};
const EMPTY = { type: "FeatureCollection", features: [] };
const $ = (id) => document.getElementById(id);

applyI18n();
setupLangSelect($("lang-select"));

function originLabelText(meta = state.originMeta) {
  if (meta.kind === "gps") return t("origin.current");
  if (meta.kind === "manual") return t("origin.manual");
  if (meta.kind === "city") return t("origin.cityCenter", { name: meta.name });
  if (meta.kind === "place") return meta.label;
  return t("origin.default");
}

function searchTitleText(info = state.lastSearch) {
  if (!info) return t("result.titleInitial");
  if (info.kind === "city") return t("result.cityTitle", { fullName: info.region.fullName, km: info.km });
  return t("result.radiusTitle", { label: originLabelText(info.originMeta), km: info.km });
}

// ---------------------------------------------------------------- 地図
const map = new maplibregl.Map({
  container: "map",
  style: {
    version: 8,
    sources: {
      basemap: {
        type: "raster",
        tiles: [CONFIG.basemap.url],
        tileSize: 256,
        maxzoom: 18,
        attribution: `<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" data-i18n="basemap.attribution">${t("basemap.attribution")}</a>`,
      },
    },
    layers: [{ id: "basemap", type: "raster", source: "basemap" }],
  },
  center: [CONFIG.defaultOrigin.lng, CONFIG.defaultOrigin.lat],
  zoom: CONFIG.initialZoom,
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

const geolocate = new maplibregl.GeolocateControl({
  positionOptions: { enableHighAccuracy: true },
  trackUserLocation: true,
  showAccuracyCircle: true,
});
map.addControl(geolocate, "top-right");
// 現在地（◎・地図のクリック）。しくみは js/locate.js
const mode = () => document.querySelector('input[name="mode"]:checked').value;
const here = setupLocation(map, geolocate, {
  stateEl: $("gps-state"),
  isActive: () => mode() === "gps",
  onChange: (p) => {
    state.gps = p;
    state.originMeta = { kind: p.manual ? "manual" : "gps" };
    state.origin = { ...p, label: originLabelText() };
    if (p.manual) runNear();          // 地図をクリックして指定したら、すぐその周辺を表示
    else if (state.features.length) updateList();
  },
  onError: (msg) => setStatus(msg, "warn"),
});

let popup = null;
let activeFeature = null;
let medical = null;       // 病院・AED の図層（setupMedical の戻り値の Promise）
let openPhotoDialog = null;
function showPopup(feature) {
  const [lng, lat] = feature.geometry.coordinates;
  if (popup) popup.remove();
  activeFeature = feature;
  popup = new maplibregl.Popup({ maxWidth: "300px" })
    .setLngLat([lng, lat])
    .setDOMContent(buildPopup(feature, distanceKm(state.origin, { lng, lat }), originLabelText(),
      { onAddPhoto: openPhotoDialog }))
    .addTo(map);
  popup.on("close", () => {
    if (activeFeature === feature) activeFeature = null;
  });
}

map.on("load", async () => {
  // 検索範囲・市区町村の範囲・避難所の 3 つのレイヤー（下から順に重なる）
  map.addSource("area", { type: "geojson", data: EMPTY });
  map.addSource("boundary", { type: "geojson", data: EMPTY });
  map.addSource("shelters", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "area-fill", type: "fill", source: "area",
    paint: { "fill-color": CONFIG.colors.area, "fill-opacity": 0.08 } });
  map.addLayer({ id: "area-line", type: "line", source: "area",
    paint: { "line-color": CONFIG.colors.area, "line-width": 2 } });
  map.addLayer({ id: "boundary-line", type: "line", source: "boundary",
    paint: { "line-color": CONFIG.colors.boundary, "line-width": 1.5, "line-dasharray": [2, 2] } });
  map.addLayer({
    id: "shelters", type: "circle", source: "shelters",
    paint: {
      // 条件に合う（match が true）なら緑、合わなければ灰色
      "circle-color": ["case", ["get", "match"], CONFIG.colors.match, CONFIG.colors.nomatch],
      "circle-opacity": ["case", ["get", "match"], 1, 0.75],
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2, 12, 4, 15, 7, 17, 10],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": ["case", ["get", "shelter"], 2, 0.8],
    },
    layout: { "circle-sort-key": ["case", ["get", "match"], 1, 0] },   // 緑の点を上に重ねる
  });
  // MapLibre が返す地物は配列が文字列になるため、元のデータを id で引く
  map.on("click", "shelters", (e) => {
    const f = state.features.find((x) => x.properties.id === e.features[0].properties.id);
    if (f) showPopup(f);
  });
  map.on("mouseenter", "shelters", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "shelters", () => (map.getCanvas().style.cursor = ""));

  // 地図に重ねる情報：洪水の浸水深（検索範囲より下に入れる）と気象観測所
  setupFlood(map, $("flood-box"), "area-fill");
  setupWeather(map, $("weather-box"), $("weather-dialog"));
  medical = setupMedical(map, $("hospital-box"), $("aed-box"), "shelters");
  setupDisaster(map);

  try {
    state.regions = await loadRegions();
  } catch (err) {
    setStatus(err.message, "warn");
    return;
  }
  setupPicker();
  const bindConditions = () => {
    state.conditions = setupConditions($("conditions"), (c) => {
      state.conditions = c;
      applyConditions();
    }, state.conditions);
  };
  bindConditions();
  openPhotoDialog = setupPhotoDialog($("photo-dialog"));
  setupContributors($("contributors-btn"), $("contributors-dialog"));
  onLangChange(() => {
    fillRadius();
    here.refresh();
    bindConditions();
    state.origin.label = originLabelText();
    $("result-title").textContent = searchTitleText();
    if (state.features.length) applyConditions();
    if (activeFeature && popup?.isOpen()) showPopup(activeFeature);
  });
  await runCity(); // 最初は柏市＋周辺を表示
});

// ---------------------------------------------------------------- ① 画面で選ぶ
function setupPicker() {
  const prefSel = $("pref");
  const citySel = $("city");
  for (const p of state.regions.prefectures) prefSel.append(new Option(p.name, p.name));
  prefSel.value = CONFIG.defaultPref;
  const fillCities = () => {
    citySel.textContent = "";
    for (const c of state.regions.cities.filter((c) => c.pref === prefSel.value)) {
      citySel.append(new Option(c.name, c.name));
    }
  };
  fillCities();
  citySel.value = CONFIG.defaultCity;
  prefSel.addEventListener("change", fillCities);

  // 3 つの選び方：どれかの欄をさわったら、その行のラジオボタンを選ぶ
  const radios = [...document.querySelectorAll('input[name="mode"]')];
  const pick = (value) => {
    radios.find((r) => r.value === value).checked = true;
    fillRadius();
  };
  prefSel.addEventListener("focus", () => pick("city"));
  citySel.addEventListener("focus", () => pick("city"));
  $("keyword").addEventListener("focus", () => pick("keyword"));
  $("keyword").addEventListener("keydown", (e) => { if (e.key === "Enter") run(); });
  for (const r of radios) r.addEventListener("change", fillRadius);
  fillRadius();
  $("show-btn").addEventListener("click", run);
}

// 範囲の選択肢：市区町村は「＋周辺 ○ km」、現在地・地名は「半径 ○ km」。選んでいた km はなるべく引き継ぐ
function fillRadius() {
  const sel = $("radius");
  const before = Number(sel.value || CONFIG.defaultCityBuffer);
  const city = mode() === "city";
  const list = city ? CONFIG.cityBufferOptions : CONFIG.gpsRadiusOptions;
  sel.replaceChildren(...list.map((km) => new Option(
    city ? t("picker.bufferKm", { km }) : t("picker.radiusKm", { km }),
    km,
  )));
  sel.value = String(list.includes(before) ? before : city ? CONFIG.defaultCityBuffer : CONFIG.defaultGpsRadius);
  $("kw-results").hidden = true;
  here.showPin(mode() === "gps");
  if (mode() !== "keyword") placeMarker?.remove();
}

// 「表示」：選んでいる方法で探す
async function run() {
  setStatus("");
  if (mode() === "city") await runCity();
  else if (mode() === "gps") await runNear();
  else await runKeyword();
}

// ---------------------------------------------------------------- ②③ 県・市区町村で探す
async function runCity() {
  const prefName = $("pref").value;
  const cityName = $("city").value;
  const km = Number($("radius").value);

  const region = getRegion(prefName, cityName, state.regions);            // ② 課題 1
  if (!region) {
    setStatus(t("status.cityNotFound", { pref: prefName, city: cityName }), "warn");
    return;
  }
  if (region.fullName !== prefName + cityName) {
    devNote(`課題 1：「${prefName}${cityName}」を選びましたが、「${region.fullName}」が返っています`);
  }

  const boundary = await loadBoundary(region);
  const area = bufferArea(boundary, km);                                   // ③
  state.target = { region };
  if (!state.gps) {
    state.originMeta = { kind: "city", name: region.name };
    state.origin = { lng: region.center[0], lat: region.center[1], label: originLabelText() };
  }
  state.lastSearch = { kind: "city", region, km };
  await search(area, searchTitleText(), boundary);
}

// ---------------------------------------------------------------- ③ 現在地の周辺で探す
async function runNear() {
  let p;
  try {
    p = await here.request();     // まだ取っていなければ、ここで位置情報を取りにいく
  } catch (err) {
    setStatus(err.message, "warn");
    return;
  }
  const km = Number($("radius").value);
  const area = circleArea(p, km);                                          // ③
  state.originMeta = { kind: p.manual ? "manual" : "gps" };
  const label = originLabelText();
  state.origin = { ...p, label };
  state.target = { point: p, label };
  state.lastSearch = { kind: "radius", originMeta: { ...state.originMeta }, km };
  await search(area, searchTitleText(), null);
}

// ---------------------------------------------------------------- ③ 地名・住所で探す
let placeMarker = null;   // 選んだ地名の位置（青いピン）
let chosen = null;        // 候補から選んだ地点 { q, pl }。入力が同じなら「表示」で検索し直さず、範囲だけ変えて表示する
async function runKeyword() {
  const q = $("keyword").value.trim();
  const box = $("kw-results");
  if (chosen && chosen.q === q) return showPlace(chosen.pl);
  if (!q) {
    setStatus(t("status.keywordEmpty"), "warn");
    return;
  }
  const { lng, lat } = map.getCenter();
  const near = { lng, lat };
  // まず避難所の名前で探す。同じ名前の施設があれば、それだけを使う
  let found = { exact: [], partial: [] };
  try {
    const codes = prefCodesForName(q, state.regions, $("pref").value, near);
    found = searchShelters(q, await loadShelters(codes), near);                  // locate.js
  } catch (err) {
    console.warn(err);   // 避難所データが読めなくても、地名検索は続ける
  }
  let places = found.exact;
  if (!places.length) {
    try {
      // 県・市区町村までしか合わなかった結果（coarse）は、ほかに候補があれば出さない
      const all = [...found.partial, ...(await searchPlaces(q, state.regions, near))];
      const fine = all.filter((p) => !p.coarse);
      places = fine.length ? fine : all;
    } catch (err) {
      if (!found.partial.length) {
        setStatus(err.message, "warn");
        return;
      }
      places = found.partial;
    }
  }
  if (!places.length) {
    setStatus(t("status.keywordNotFound", { q }), "warn");
    return;
  }
  const go = (pl) => {
    chosen = { q, pl };
    showPlace(pl);
  };
  if (places.length === 1) return go(places[0]);
  // 候補が複数：近い順に 10 件まで出して選んでもらう
  box.replaceChildren(...places.slice(0, 10).map((pl) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<span></span><small class="muted"></small>`;
    b.firstChild.textContent = pl.title;
    b.lastChild.textContent = pl.where && !pl.title.startsWith(pl.where) ? pl.where : "";
    b.addEventListener("click", () => go(pl));
    li.append(b);
    return li;
  }));
  box.hidden = false;
}

// 選んだ地点に青いピンを立てて、その周辺（いま選んでいる半径）を表示する
async function showPlace(pl) {
  $("kw-results").hidden = true;
  placeMarker ??= new maplibregl.Marker({ color: "#1f6fd1" });
  placeMarker.setLngLat([pl.lng, pl.lat]).addTo(map);
  const km = Number($("radius").value);
  state.originMeta = { kind: "place", label: pl.title };
  state.origin = { lng: pl.lng, lat: pl.lat, label: pl.title };
  state.target = { point: pl, label: pl.title };
  state.lastSearch = { kind: "radius", originMeta: { ...state.originMeta }, km };
  await search(circleArea(pl, km), searchTitleText(), null);
  // 名前が見つからず市区町村の中心を出したときは、そのことを知らせる
  if (pl.coarse) setStatus(t("status.keywordCoarse", { q: chosen.q, place: pl.title }), "warn");
}

// ---------------------------------------------------------------- ④⑤ 避難所を探す
async function search(area, title, boundary) {
  setStatus(t("status.loading"));
  const prefCodes = findPrefectures(area, state.regions);                  // ④ 課題 2
  const all = await loadShelters(prefCodes);
  const shelters = filterInArea(all, area);                                // ⑤ 課題 3

  // 課題の状態を調べる（画面には出さず、開発者ツールの Console に出す）
  const box = bboxOf(area);
  const needed = new Set(state.regions.cities.filter((c) => bboxesOverlap(c.bbox, box)).map((c) => c.prefCode));
  const missing = [...needed].filter((code) => !prefCodes.includes(code));
  if (missing.length) {
    const names = missing.map((code) => state.regions.prefectures.find((p) => p.code === code)?.name || code);
    devNote(`課題 2：範囲にかかる ${names.join("・")} のデータが読み込まれていません`);
  }
  const outside = shelters.filter((f) => !isInside(f.geometry.coordinates, area)).length;
  if (outside) devNote(`課題 3：範囲の外の避難所が ${outside} 件含まれています`);

  showResult(title, shelters, area, boundary);                             // ⑥
  setStatus("");
}

// 課題の確認メッセージ：開発者ツール（F12）の Console に表示する。画面には出さない
function devNote(text) {
  console.warn(`[課題チェック] ${text}`);
}

// ---------------------------------------------------------------- ⑥ 地図と一覧に表示
function showResult(title, shelters, area, boundary) {
  state.features = shelters;
  map.getSource("area").setData(area);
  medical?.then((m) => m?.setArea(area));   // 病院・AED も検索範囲の中だけにする
  map.getSource("boundary").setData(boundary || EMPTY);
  if (popup) popup.remove();

  $("result-title").textContent = title;
  $("approx-note").hidden = !(boundary && boundary.properties.approx);

  const [x0, y0, x1, y1] = bboxOf(area);
  map.fitBounds([[x0, y0], [x1, y1]], { padding: 30, maxZoom: 15, duration: 800 });
  applyConditions();
  showDisaster(state.target, state.regions);   // 右の「災害情報」パネル（選んだ市区町村 1 つ）
}

// ---------------------------------------------------------------- ⑦ 条件で色分け・一覧
function applyConditions() {
  let reported = false;
  for (const f of state.features) {
    let ok = true;
    try {
      ok = matchesConditions(fullAttrs(f.properties), state.conditions) !== false;   // ⑦ 課題 4
    } catch (err) {
      if (!reported) devNote(`課題 4：matchesConditions() でエラーが出ました（${err.message}）`);
      reported = true;
    }
    f.properties.match = ok;
  }
  map.getSource("shelters").setData({ type: "FeatureCollection", features: state.features });
  const n = state.features.filter((f) => f.properties.match).length;
  $("count").textContent = t("result.count", { total: state.features.length, matched: n });
  updateList();
}

function updateList() {
  $("origin-label").textContent = t("result.originLabel", { label: originLabelText() });
  const matched = state.features.filter((f) => f.properties.match);
  const items = nearest(matched, state.origin, CONFIG.listSize);
  renderList($("list"), items, (feature) => {
    map.flyTo({ center: feature.geometry.coordinates, zoom: Math.max(map.getZoom(), 15) });
    showPopup(feature);
  });
}

// ---------------------------------------------------------------- 状態表示
function setStatus(text, kind = "") {
  const s = $("status");
  s.textContent = text;
  s.className = "banner" + (kind ? ` banner-${kind}` : "");
  s.hidden = !text;
}

function updateOnline() {
  $("offline").hidden = navigator.onLine;
}
window.addEventListener("online", updateOnline);
window.addEventListener("offline", updateOnline);
updateOnline();

// =========================================================
// 検索パネルの開閉（PC・スマホ対応）
// =========================================================
(() => {
  const panel = document.getElementById('panel');
  const toggleBtn = document.getElementById('panel-toggle');
  const toggleLabel = toggleBtn?.querySelector('.toggle-label');
  if (!panel || !toggleBtn || !toggleLabel) return;

  const isMobile = () => window.innerWidth < 800;

  function updateToggleLabel() {
    const collapsed = panel.classList.contains('is-collapsed');
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));

    if (isMobile()) {
      toggleLabel.textContent = t(collapsed ? "panel.mobileExpand" : "panel.mobileCollapse");
    } else {
      toggleLabel.textContent = collapsed ? '▶' : '◀';
    }
  }

  onLangChange(updateToggleLabel);

  toggleBtn.addEventListener('click', () => {
    panel.classList.toggle('is-collapsed');
    updateToggleLabel();

    // アニメーション完了後にウィンドウのリサイズイベントを発火させてMapLibreの地図を綺麗に広げる
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 300);
  });

  // 画面幅を変えたとき（PC⇔スマホ切り替えデモ時）にもラベルを合わせる
  window.addEventListener('resize', updateToggleLabel);
  updateToggleLabel();
})();

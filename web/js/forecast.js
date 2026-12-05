// forecast.js - 気象観測所の「今日・明日の 1 時間ごとの予報」（教員が用意）
//
// 使うデータ
//   Open-Meteo（https://open-meteo.com/）の「JMA」：気象庁の数値予報モデル（MSM・GSM）の値を、地点ごと・1 時間ごとに返す。
//   ブラウザーから直接読める（登録不要・非商用なら無料）。出典の表示が必要（CC BY 4.0）。
//   ※ 気象庁が発表する「天気予報」ではなく、計算機（数値予報モデル）が出した値そのもの。
//     公式の予報とは違うことがあるので、画面では必ずそう書き、気象庁の天気予報へのリンクを付ける。
//
// 画面
//   地図の札：いまの時間の天気を小さな絵（☀ など）で出す
//   札を押したダイアログ：グラフの上に「今日」「明日」の 24 時間（天気・気温・降水量）を並べる

import { CONFIG } from "./config.js";

// WMO の天気コード → 絵と日本語（Open-Meteo の weather_code）
//   https://open-meteo.com/en/docs の「WMO Weather interpretation codes」
const WMO = [
  [[0], "☀️", "晴れ", "🌙"],
  [[1], "🌤️", "晴れ", "🌙"],
  [[2], "⛅", "くもり時々晴れ", "☁️"],
  [[3], "☁️", "くもり"],
  [[45, 48], "🌫️", "霧"],
  [[51, 53, 55, 56, 57], "🌦️", "霧雨"],
  [[61, 63, 80, 81], "🌧️", "雨"],
  [[65, 66, 67, 82], "🌧️", "強い雨"],
  [[71, 73, 75, 77, 85, 86], "🌨️", "雪"],
  [[95, 96, 99], "⛈️", "雷雨"],
];

// 天気コード → { icon, label }。夜の晴れは月の絵にする
export function wxIcon(code, isDay = 1) {
  const hit = WMO.find(([codes]) => codes.includes(code));
  if (!hit) return { icon: "", label: "" };
  const [, icon, label, night] = hit;
  return { icon: !isDay && night ? night : icon, label };
}

// 観測所の地点コードの頭 2 けた → 気象庁の天気予報のページ（府県）
const OFFICE = { 40: "080000", 43: "110000", 44: "130000", 45: "120000", 46: "140000" };
export const officialUrl = (code) =>
  OFFICE[code.slice(0, 2)]
    ? `https://www.jma.go.jp/bosai/forecast/#area_type=offices&area_code=${OFFICE[code.slice(0, 2)]}`
    : "https://www.jma.go.jp/bosai/forecast/";

// 全観測所の予報を 1 回で読む → { 地点コード: { time[], code[], temp[], precip[], isDay[] } }
//   points：[{ code, lng, lat }]。同じ時間帯は読み直さない（CONFIG.forecast.refreshMinutes ごと）
let cache = null;   // { at, data }
export async function loadForecasts(points) {
  const { url, refreshMinutes } = CONFIG.forecast;
  if (cache && Date.now() - cache.at < refreshMinutes * 60e3) return cache.data;
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(4)).join(","),
    longitude: points.map((p) => p.lng.toFixed(4)).join(","),
    hourly: "weather_code,temperature_2m,precipitation,is_day",
    forecast_days: "2",
    timezone: "Asia/Tokyo",
  });
  const res = await fetch(`${url}?${q}`);
  if (!res.ok) throw new Error(`予報を読み込めませんでした（${res.status}）`);
  const json = await res.json();
  const list = Array.isArray(json) ? json : [json];   // 地点が 1 つのときは配列でない
  const data = {};
  points.forEach((p, i) => {
    const h = list[i]?.hourly;
    if (h) data[p.code] = { time: h.time, code: h.weather_code, temp: h.temperature_2m, precip: h.precipitation, isDay: h.is_day };
  });
  cache = { at: Date.now(), data };
  return data;
}

// いま（日本時間）の「YYYY-MM-DDTHH:00」
function nowKey() {
  const t = new Date(Date.now() + 9 * 3600e3);
  return t.toISOString().slice(0, 13) + ":00";
}

// いまの時間の予報 → { icon, label, temp } または null
export function current(fc) {
  const i = fc?.time.indexOf(nowKey()) ?? -1;
  if (i < 0) return null;
  return { ...wxIcon(fc.code[i], fc.isDay[i]), temp: fc.temp[i] };
}

// ダイアログに入れる「今日・明日の 24 時間」の表
export function forecastBlock(fc, stationCode) {
  const box = document.createElement("section");
  box.className = "fc";
  const h = document.createElement("h3");
  h.textContent = "今日・明日の予報（1 時間ごと）";
  box.append(h);

  const now = nowKey();
  const days = [...new Set(fc.time.map((t) => t.slice(0, 10)))].slice(0, 2);
  days.forEach((day, n) => {
    const idx = fc.time.map((t, i) => (t.startsWith(day) ? i : -1)).filter((i) => i >= 0);
    const temps = idx.map((i) => fc.temp[i]).filter((v) => v != null);
    const rain = idx.reduce((s, i) => s + (fc.precip[i] ?? 0), 0);
    const [, mo, d] = day.split("-").map(Number);
    const head = document.createElement("p");
    head.className = "fc-day";
    head.textContent = `${n === 0 ? "今日" : "明日"} ${mo}/${d}　最高 ${Math.round(Math.max(...temps))}℃・最低 ${Math.round(Math.min(...temps))}℃・雨 ${rain.toFixed(1)} mm`;
    const scroll = document.createElement("div");
    scroll.className = "fc-scroll";
    const row = document.createElement("div");
    row.className = "fc-row";
    for (const i of idx) {
      const t = fc.time[i];
      const { icon, label } = wxIcon(fc.code[i], fc.isDay[i]);
      const col = document.createElement("div");
      col.className = "fc-col" + (t < now ? " fc-past" : "") + (t === now ? " fc-now" : "") + ((fc.precip[i] ?? 0) >= 1 ? " fc-rain" : "");
      col.title = `${t.slice(11, 16)} ${label}`;
      const p = fc.precip[i];
      col.innerHTML = `<span class="fc-h">${Number(t.slice(11, 13))}時</span><span class="fc-i" aria-label="${label}">${icon}</span>` +
        `<span class="fc-t">${fc.temp[i] == null ? "−" : Math.round(fc.temp[i]) + "°"}</span>` +
        `<span class="fc-p">${p == null ? "−" : p === 0 ? "0" : p.toFixed(1)}</span>`;
      row.append(col);
    }
    scroll.append(row);
    box.append(head, scroll);
    if (n === 0) requestAnimationFrame(() => {   // 今日の表は、いまの時間が見える位置までずらす
      const cur = row.querySelector(".fc-now");
      if (cur) scroll.scrollLeft = cur.offsetLeft - 40;   // .fc-scroll は position: relative（css）
    });
  });

  const note = document.createElement("p");
  note.className = "notice";
  note.innerHTML = `上から 時刻・天気・気温（℃）・降水量（mm、その時間まで 1 時間）。` +
    `これは気象庁の数値予報モデル（MSM・GSM）の値で、気象庁が発表する天気予報ではありません。` +
    `公式の予報は <a target="_blank" rel="noopener" href="${officialUrl(stationCode)}">気象庁の天気予報</a> を見てください。` +
    `出典：<a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo</a>（CC BY 4.0）、気象庁`;
  box.append(note);
  return box;
}

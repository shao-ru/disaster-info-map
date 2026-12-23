// locate.js - 「現在地」と「地名・住所で探す」のための関数（教員が用意）
//
// 現在地のしくみ
//   ブラウザーの位置情報（Geolocation API：navigator.geolocation）を使う。地図右上の ◎ と同じもの。
//   スマホは GPS、PC は周りの Wi-Fi の電波（なければ IP アドレス）から位置を推定するので、PC は誤差が大きいことがある。
//   https（GitHub Pages）か localhost で開いたときだけ使え、最初にブラウザーが「位置情報の利用を許可しますか」と聞く。
//   取れないとき・ずれているときは、地図をクリックして地点を指定できる（ピンはドラッグで動かせる）。
//
// 地名・住所で探す
//   まず、アプリが持っている避難所の名前から探す（searchShelters）。学校などは国土地理院の地名検索に無いことが多いため。
//   名前が合う避難所がなければ、国土地理院の「地名検索」（https://msearch.gsi.go.jp/address-search/AddressSearch?q=…）を使う。
//   住所・地名・駅・学校などの名前から候補（名前と位置）が返ってくる。公式に公開されているが、利用規約上は「試験公開」の扱い。

import { t } from "./i18n.js";

const GSI_SEARCH = "https://msearch.gsi.go.jp/address-search/AddressSearch?q=";
const fmtM = (m) => (m >= 1000
  ? t("gps.approxKm", { v: (m / 1000).toFixed(1) })
  : t("gps.approxM", { v: Math.round(m / 10) * 10 }));

// 現在地を管理する
//   map：地図、geolocate：maplibregl.GeolocateControl、isActive()：いま「現在地」が選ばれているか
//   onChange(point)：地点が決まった・変わったときに呼ぶ。point = { lng, lat, accuracy, manual }
export function setupLocation(map, geolocate, { stateEl, isActive, onChange, onError }) {
  let point = null;
  let waiting = null;   // request() が待っているとき { resolve, reject }
  let pin = null;

  const show = () => {
    if (!point) {
      stateEl.textContent = t("gps.none");
      stateEl.classList.remove("gps-warn");
    } else if (point.manual) {
      stateEl.textContent = t("gps.manual");
      stateEl.classList.remove("gps-warn");
    } else {
      const far = point.accuracy > 1000;
      stateEl.textContent = far
        ? t("gps.far", { dist: fmtM(point.accuracy) })
        : t("gps.ok", { dist: fmtM(point.accuracy) });
      stateEl.classList.toggle("gps-warn", far);
    }
  };

  const set = (p) => {
    point = p;
    show();
    if (waiting) {
      waiting.resolve(p);
      waiting = null;
    } else {
      onChange(p);
    }
  };

  geolocate.on("geolocate", (e) => {
    if (point?.manual && !waiting) return;   // 自分で指定した地点を、自動の更新で上書きしない
    if (pin) { pin.remove(); pin = null; }
    set({ lng: e.coords.longitude, lat: e.coords.latitude, accuracy: e.coords.accuracy, manual: false });
  });
  geolocate.on("error", (e) => {
    const base = [1, 2, 3].includes(e.code) ? t(`gps.err${e.code}`) : t("gps.errFallback");
    const msg = `${base}${t("gps.errClickHint")}`;
    show();
    if (waiting) {
      waiting.reject(new Error(msg));
      waiting = null;
    } else {
      onError(msg);
    }
  });

  // 「現在地」を選んでいるときに地図をクリック → その地点を現在地の代わりにする
  map.on("click", (e) => {
    if (!isActive()) return;
    if (e.originalEvent.target.closest?.(".maplibregl-marker")) return;   // 気象観測所の札など
    if (map.getLayer("shelters") && map.queryRenderedFeatures(e.point, { layers: ["shelters"] }).length) return;   // 避難所の点
    if (!pin) {
      pin = new maplibregl.Marker({ color: "#d9480f", draggable: true });
      pin.on("dragend", () => {
        const { lng, lat } = pin.getLngLat();
        set({ lng, lat, accuracy: 0, manual: true });
      });
    }
    pin.setLngLat(e.lngLat).addTo(map);
    set({ lng: e.lngLat.lng, lat: e.lngLat.lat, accuracy: 0, manual: true });
  });

  show();
  return {
    get: () => point,
    refresh: show,
    // 「現在地」以外を選んでいるときは、指定したピンを地図から外しておく（地点は覚えておく）
    showPin(on) {
      if (!pin || !point?.manual) return;
      if (on) pin.addTo(map);
      else pin.remove();
    },
    // 地点がまだなければ、位置情報を取りにいって待つ
    request() {
      if (point) return Promise.resolve(point);
      return new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        stateEl.textContent = t("gps.fetching");
        geolocate.trigger();
        setTimeout(() => {
          if (waiting) {
            waiting.reject(new Error(t("gps.err3")));
            waiting = null;
            show();
          }
        }, 20000);
      });
    },
  };
}

// 施設名をくらべるときに、書き方の違い（全角・半角、空白、ヶ/ケ）をそろえる
const normName = (s) => s.normalize("NFKC").replace(/\s/g, "").replace(/ヶ/g, "ケ").toLowerCase();

// 名前で探すときに、避難所データを読む都道府県：選んでいる県、地図の中心がある県、入力に名前が入っている県・市区町村の県
export function prefCodesForName(q, regions, prefName, near) {
  const codes = new Set(regions.prefectures.filter((p) => p.name === prefName || q.includes(p.name)).map((p) => p.code));
  for (const c of regions.cities) {
    const here = c.bbox[0] <= near.lng && near.lng <= c.bbox[2] && c.bbox[1] <= near.lat && near.lat <= c.bbox[3];
    if (here || q.includes(c.name)) codes.add(c.prefCode);
  }
  return [...codes];
}

// 避難所の名前で探す → { exact, partial }（どちらも候補 [{ lng, lat, title, where }]、近い順）
//   exact：名前が同じもの。「柏市立」「千葉県立」などを省いた書き方（柏第五小学校）も同じとみなす
//   partial：名前の一部に入力を含むもの（入力が 3 文字以上のときだけ）
export function searchShelters(q, features, near) {
  const key = normName(q);
  const same = [], short = [], partial = [];
  for (const f of features) {
    const { name, pref, city } = f.properties;
    const n = normName(name);
    const [lng, lat] = f.geometry.coordinates;
    const place = { lng, lat, title: name, where: pref + city };
    const bare = [`${pref}${city}`, city, pref].map(normName).find((p) => n.startsWith(p));
    if (key === n || key === normName(pref) + n) same.push(place);
    else if (bare && key === n.slice(bare.length).replace(/^立/, "")) short.push(place);
    else if (key.length >= 3 && n.includes(key)) partial.push(place);
  }
  const byDistance = (list) => list.sort((a, b) => distance2(a, near) - distance2(b, near));
  return { exact: byDistance(same.length ? same : short), partial: byDistance(partial) };
}

// 距離の 2 乗（近い順に並べるための目安）
const distance2 = (p, near) => (p.lng - near.lng) ** 2 + ((p.lat - near.lat) * 1.2) ** 2;

// 地名・住所で探す → 候補 [{ lng, lat, title, where, coarse }]
//   coarse：入力した名前は見つからず、県・市区町村までしか合わなかったとき true（位置は市役所などの代表地点）
//   regions：regions.json（候補がどの市区町村にあるかを添えるのに使う）、near：近い順に並べる基準 {lng, lat}
export async function searchPlaces(q, regions, near) {
  const res = await fetch(GSI_SEARCH + encodeURIComponent(q));
  if (!res.ok) throw new Error(t("gps.placeSearchFailed", { status: res.status }));
  const list = (await res.json()).map((f) => {
    const [lng, lat] = f.geometry.coordinates;
    const title = f.properties.title;
    return { lng, lat, title, where: cityAt(lng, lat, regions), coarse: !normName(title).includes(normName(q)) && isMunicipality(title, regions) };
  });
  // 名前が入力と同じもの → 入力を含むもの → それ以外。同じ組の中は近い順
  const rank = (p) => (p.title === q ? 0 : p.title.includes(q) ? 1 : 2);
  return list.sort((a, b) => rank(a) - rank(b) || distance2(a, near) - distance2(b, near));
}

// 県・市区町村の名前だけか（政令市の区も含む。例：千葉県柏市、千葉県千葉市中央区）
function isMunicipality(title, regions) {
  return regions.prefectures.some((p) => p.name === title)
    || regions.cities.some((c) => title.startsWith(c.fullName) && /^([^\d０-９]{1,4}区)?$/.test(title.slice(c.fullName.length)));
}

// 点がどの市区町村にあるか（四角の範囲に入る市区町村のうち、中心がいちばん近いもの。目安）
function cityAt(lng, lat, regions) {
  const hits = regions.cities.filter((c) => c.bbox[0] <= lng && lng <= c.bbox[2] && c.bbox[1] <= lat && lat <= c.bbox[3]);
  if (!hits.length) return "";
  const best = hits.reduce((a, b) =>
    (a.center[0] - lng) ** 2 + (a.center[1] - lat) ** 2 <= (b.center[0] - lng) ** 2 + (b.center[1] - lat) ** 2 ? a : b);
  return best.fullName;
}

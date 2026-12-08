// medical.js - 病院・診療所と AED の図層
//
// データ：data/static/medical/{hospitals,aed}.geojson と meta.json（code/build_medical.py で作る）
//   病院・診療所：厚生労働省「医療情報ネットのオープンデータ」（全国。対象地域の中だけ）
//   AED　　　　：埼玉県 GIS「AED設置施設」＋柏市「AED設置場所」（柏市は施設名から位置を求めたもの。ほかの千葉県はまだ無い）
// 画面：「地図に重ねる情報」に 2 項目。最初は表示しない。チェックを入れたときに読み込む
//       点は検索範囲（紫の線の中）だけ出す。範囲が変わったら setArea(area) で出し直す

import { CONFIG } from "./config.js";
import { layerItem } from "./layer-ui.js";
import { isInside } from "./geo.js";

const COLORS = { 病院: "#7b3fa0", 診療所: "#b48bd0", aed: "#e8590c" };

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

function swatch(color, label) {
  const row = el("span");
  const sw = el("i", "swatch dot");
  sw.style.background = color;
  row.append(sw, label);
  return row;
}

function sourceNote(m, extra = "") {
  const p = el("p", "layer-note", extra);
  const a = el("a", null, m.source);
  Object.assign(a, { href: m.url, target: "_blank", rel: "noopener" });
  p.append("出典：", a, m.date ? `（${m.date} 時点）` : "");
  return p;
}

// 吹き出しの中身
function popupBody(rows, title, kind) {
  const div = el("div", "med-popup");
  if (kind) div.append(el("span", "med-kind", kind));
  div.append(el("h3", null, title));
  for (const [label, value] of rows) {
    if (!value) continue;
    const p = el("p");
    p.append(el("span", "muted", `${label}：`));
    if (label === "ホームページ") {
      const a = el("a", null, value);
      Object.assign(a, { href: value, target: "_blank", rel: "noopener" });
      p.append(a);
    } else p.append(value);
    div.append(p);
  }
  return div;
}

// map: 地図、hospBox・aedBox: 欄（div）、beforeId: この図層の下に入れる（避難所の点より下）
export async function setupMedical(map, hospBox, aedBox, beforeId) {
  let meta;
  try {
    const res = await fetch(CONFIG.medical.metaUrl);
    if (!res.ok) throw new Error(res.status);
    meta = await res.json();
  } catch {
    hospBox.hidden = aedBox.hidden = true;    // データがまだ無いときは欄ごと出さない
    return;
  }

  const loaded = {};
  const all = {};      // 読み込んだデータ（対象地域の全部）
  let area = null;     // 検索範囲（多角形）。null のあいだは全部出す
  const inArea = (fc) => (area ? fc.features.filter((f) => isInside(f.geometry.coordinates, area)) : fc.features);
  const collection = (features) => ({ type: "FeatureCollection", features });
  async function ensure(id, url, addLayers) {
    if (loaded[id]) return loaded[id];
    loaded[id] = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}（${res.status}）`);
      all[id] = await res.json();
      map.addSource(id, { type: "geojson", data: collection(inArea(all[id])) });
      addLayers();
      counts();
    })();
    return loaded[id];
  }
  const popup = (e, content) =>
    new maplibregl.Popup({ maxWidth: "280px" }).setLngLat(e.features[0].geometry.coordinates).setDOMContent(content).addTo(map);
  const pointer = (layer) => {
    map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
  };

  // ---- 病院・診療所
  const h = meta.hospitals;
  const hosp = layerItem(hospBox, "病院・診療所", false);
  const clinicLabel = el("label", "layer-opt");
  const clinic = el("input");
  clinic.type = "checkbox";
  const clinicText = document.createTextNode("診療所も表示");
  clinicLabel.append(clinic, clinicText);
  const hLegend = el("div", "flood-legend");
  hLegend.append(swatch(COLORS["病院"], "病院（ベッド 20 床以上）"), swatch(COLORS["診療所"], "診療所"));
  hosp.body.append(clinicLabel, hLegend,
    el("p", "layer-note", "点を押すと、名前・住所・ベッド数・ホームページが見られます。" +
      "災害拠点病院などの区別は、まだ入っていません。診療日・時間は医療機関に確かめてください。"),
    sourceNote(h));

  const hospFilter = () => (clinic.checked ? null : ["==", ["get", "kind"], "病院"]);
  async function showHospitals() {
    const on = hosp.check.checked;
    if (on) {
      await ensure("hospitals", CONFIG.medical.hospitalsUrl, () => {
        map.addLayer({
          id: "hospitals", type: "circle", source: "hospitals",
          paint: {
            "circle-color": ["match", ["get", "kind"], "病院", COLORS["病院"], COLORS["診療所"]],
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, ["match", ["get", "kind"], "病院", 3, 1.5],
              15, ["match", ["get", "kind"], "病院", 8, 5]],
            "circle-stroke-color": "#fff",
            "circle-stroke-width": 1,
          },
          layout: { "circle-sort-key": ["match", ["get", "kind"], "病院", 1, 0] },
        }, beforeId);
        map.on("click", "hospitals", (e) => {
          const p = e.features[0].properties;
          popup(e, popupBody([["住所", p.addr], ["ベッド数", p.beds ? `${p.beds} 床` : ""], ["ホームページ", p.url]],
            p.name, p.kind));
        });
        pointer("hospitals");
      });
    }
    if (map.getLayer("hospitals")) {
      map.setLayoutProperty("hospitals", "visibility", on ? "visible" : "none");
      map.setFilter("hospitals", hospFilter());
    }
  }
  hosp.check.addEventListener("change", showHospitals);
  clinic.addEventListener("change", () => {
    if (!hosp.check.checked && clinic.checked) hosp.check.checked = true;
    showHospitals();
  });

  // ---- AED
  const a = meta.aed;
  const aed = layerItem(aedBox, "AED", false);
  const aLegend = el("div", "flood-legend");
  aLegend.append(swatch(COLORS.aed, "AED の設置場所"));
  aed.body.append(aLegend,
    el("p", "layer-note", "設置者が任意で届け出たもので、実際とは違う場合があります。使える日・時間は点を押すと見られます。"),
    sourceNote(a));
  if (a.kashiwa) {
    aed.body.append(
      el("p", "layer-note", "柏市の AED は、市の一覧（施設名だけで、住所や位置が無い）を、位置の分かる市や国の公開データと"
        + "施設名で結びつけて載せています。位置がずれていたり、載っていない AED があったりする場合があります"
        + `（市の一覧 ${a.kashiwa.total} 施設のうち ${a.kashiwa.count} 施設。名前で結びつけられなかった施設は載せていません）。`),
      sourceNote(a.kashiwa, "柏市分の"));
  }
  aed.check.addEventListener("change", async () => {
    const on = aed.check.checked;
    if (on) {
      await ensure("aed", CONFIG.medical.aedUrl, () => {
        map.addLayer({
          id: "aed", type: "circle", source: "aed",
          paint: {
            "circle-color": COLORS.aed,
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 1.5, 15, 6],
            "circle-stroke-color": "#fff",
            "circle-stroke-width": 1,
          },
        }, beforeId);
        map.on("click", "aed", (e) => {
          const p = e.features[0].properties;
          popup(e, popupBody([["設置場所", p.place], ["住所", p.addr], ["使える日", p.days], ["使える時間", p.hours],
            ["パッド", p.pad], ["位置", p.loc && `${p.loc}（ずれていることがあります）`]], p.name, "AED"));
        });
        pointer("aed");
      });
    }
    if (map.getLayer("aed")) map.setLayoutProperty("aed", "visibility", on ? "visible" : "none");
  });

  // ---- 検索範囲の中の件数（読み込んだあとだけ）
  function counts() {
    if (all.hospitals) {
      const f = inArea(all.hospitals);
      const n = (k) => f.filter((x) => x.properties.kind === k).length;
      hosp.name.textContent = `病院・診療所（範囲内 病院 ${n("病院")}）`;
      clinicText.textContent = `診療所も表示（範囲内 ${n("診療所")} か所）`;
    }
    if (all.aed) aed.name.textContent = `AED（範囲内 ${inArea(all.aed).length} か所）`;
  }

  return {
    // 検索範囲が変わったとき（main.js の showResult から呼ぶ）
    setArea(newArea) {
      area = newArea;
      for (const id of Object.keys(all)) map.getSource(id)?.setData(collection(inArea(all[id])));
      counts();
    },
  };
}

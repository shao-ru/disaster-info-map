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
import { t, onLangChange } from "./i18n.js";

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

function sourceNote(m, prefixKey = "") {
  const p = el("p", "layer-note");
  const prefix = prefixKey ? t(prefixKey) : "";
  const a = el("a", null, t("sourceName", { name: m.source }));
  Object.assign(a, { href: m.url, target: "_blank", rel: "noopener" });
  p.append(prefix, t("medical.sourcePrefix"), a, m.date ? t("medical.sourceDate", { date: m.date }) : "");
  return p;
}

// 吹き出しの中身
function popupBody(rows, title, kind) {
  const div = el("div", "med-popup");
  if (kind) div.append(el("span", "med-kind", kind));
  div.append(el("h3", null, title));
  for (const [labelKey, value] of rows) {
    if (!value) continue;
    const p = el("p");
    p.append(el("span", "muted", t("medical.labelRow", { label: t(labelKey) })));
    if (labelKey === "medical.labelUrl") {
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
      if (!res.ok) throw new Error(t("error.loadJson", { url, status: res.status }));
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
  const hosp = layerItem(hospBox, t("medical.hospitalsTitle"), false);
  const clinicLabel = el("label", "layer-opt");
  const clinic = el("input");
  clinic.type = "checkbox";
  const clinicText = document.createTextNode(t("medical.showClinics"));
  clinicLabel.append(clinic, clinicText);
  const hLegend = el("div", "flood-legend");
  const hNote = el("p", "layer-note");
  const hSource = el("p", "layer-note");
  hosp.body.append(clinicLabel, hLegend, hNote, hSource);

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
          popup(e, popupBody([
            ["medical.labelAddr", p.addr],
            ["medical.labelBeds", p.beds ? t("medical.bedsValue", { beds: p.beds }) : ""],
            ["medical.labelUrl", p.url],
          ], p.name, t(`medical.kind.${p.kind}`)));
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
  const aed = layerItem(aedBox, t("medical.aedTitle"), false);
  const aLegend = el("div", "flood-legend");
  const aNote = el("p", "layer-note");
  const aSource = el("p", "layer-note");
  aed.body.append(aLegend, aNote, aSource);
  let aKashiwaNote = null;
  let aKashiwaSource = null;
  if (a.kashiwa) {
    aKashiwaNote = el("p", "layer-note");
    aKashiwaSource = el("p", "layer-note");
    aed.body.append(aKashiwaNote, aKashiwaSource);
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
          popup(e, popupBody([
            ["medical.labelPlace", p.place],
            ["medical.labelAddr", p.addr],
            ["medical.labelDays", p.days],
            ["medical.labelHours", p.hours],
            ["medical.labelPad", p.pad],
            ["medical.labelLoc", p.loc && t("medical.locApprox", { loc: p.loc })],
          ], p.name, t("medical.kind.AED")));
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
      hosp.name.textContent = t("medical.hospitalsCount", { count: n("病院") });
      clinicText.textContent = t("medical.showClinicsCount", { count: n("診療所") });
    } else {
      hosp.name.textContent = t("medical.hospitalsTitle");
      clinicText.textContent = t("medical.showClinics");
    }
    if (all.aed) aed.name.textContent = t("medical.aedCount", { count: inArea(all.aed).length });
    else aed.name.textContent = t("medical.aedTitle");
  }

  function renderText() {
    hLegend.replaceChildren(swatch(COLORS["病院"], t("medical.legendHospital")), swatch(COLORS["診療所"], t("medical.legendClinic")));
    hNote.textContent = t("medical.hospitalsNote");
    hSource.replaceChildren(...sourceNote(h).childNodes);

    aLegend.replaceChildren(swatch(COLORS.aed, t("medical.aedLegend")));
    aNote.textContent = t("medical.aedNote");
    aSource.replaceChildren(...sourceNote(a).childNodes);
    if (a.kashiwa) {
      aKashiwaNote.textContent = t("medical.aedKashiwaNote", { total: a.kashiwa.total, count: a.kashiwa.count });
      aKashiwaSource.replaceChildren(...sourceNote(a.kashiwa, "medical.aedKashiwaPrefix").childNodes);
    }
    counts();
    hosp.updateAria();
    aed.updateAria();
  }
  renderText();
  onLangChange(renderText);

  return {
    // 検索範囲が変わったとき（main.js の showResult から呼ぶ）
    setArea(newArea) {
      area = newArea;
      for (const id of Object.keys(all)) map.getSource(id)?.setData(collection(inArea(all[id])));
      counts();
    },
  };
}

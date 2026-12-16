// popup.js - 避難所をクリックしたときに表示する吹き出しの中身を作る
// （データの文字はすべて textContent で入れる。HTML として解釈させない）

import { formatDistance, fullAttrs, sourceOf, HAZARD_KEYS } from "./shelters.js";
import { isLocalServer, renderPhotos } from "./photos.js";
import { t } from "./i18n.js";

const MARK = { "可": "○", "条件付き": "△", "不可": "×" };
const CLASS = { "可": "ok", "条件付き": "cond", "不可": "ng" };
const POPUP_PEOPLE = ["elderly", "disabled", "infant", "pet"];

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

// 値の一覧（○ △ × ？）
function marks(props, attrs, keys, prefix) {
  const box = el("div", "marks");
  for (const key of keys) {
    const v = attrs[key];
    const src = sourceOf(props, key);
    const span = el("span", `mark mark-${CLASS[v] || "unknown"}${src === "survey" ? " mark-survey" : ""}`);
    span.append(el("b", null, v == null ? "？" : MARK[v]), t(`${prefix}.${key}`));
    span.title = v == null ? t("popup.valUnknown") : t("popup.valTitle", { val: t(`popup.val.${v}`), src: t(`popup.src.${src}`) });
    box.append(span);
  }
  return box;
}

function accessLine(props, attrs) {
  const note = props.accessNote || "";
  const lines = {
    "可": ["access-ok", t("popup.accessOk")],
    "条件付き": ["access-limited", t("popup.accessLimited", { note })],
    "不可": ["access-no", t("popup.accessNo", { note })],
  };
  const [cls, text] = lines[attrs.access] || ["access-unknown", t("popup.accessUnknown")];
  return el("p", `access ${cls}`, text);
}

// feature：避難所、km：基準地点からの距離、opts.onAddPhoto(feature, refresh)：「写真を追加」を押したとき
export function buildPopup(feature, km, originLabel, opts = {}) {
  const props = feature.properties;
  const attrs = fullAttrs(props);
  const box = el("div", "popup");
  box.append(el("h3", null, props.name));

  // 種別バッジ
  const badges = el("div", "badges");
  if (props.shelter) badges.append(el("span", "badge badge-shelter", t("popup.badgeShelter")));
  if (props.emergency) badges.append(el("span", "badge badge-emergency", t("popup.badgeEmergency")));
  if (attrs.welfare === "可") badges.append(el("span", "badge badge-welfare", t("popup.badgeWelfare")));
  box.append(badges);

  box.append(accessLine(props, attrs));
  box.append(el("p", "marks-title", t("popup.hazardsTitle")), marks(props, attrs, HAZARD_KEYS, "hazards"));
  if (props.hazardNote) box.append(el("p", "hazard-note", t("popup.hazardNote", { note: props.hazardNote })));
  box.append(el("p", "marks-title", t("popup.peopleTitle")), marks(props, attrs, POPUP_PEOPLE, "people"));
  box.append(el("p", "marks-legend", t("popup.marksLegend")));

  if (props.survey) {
    const p = el("p", "muted", t("popup.surveyPrefix", { by: props.survey.by }));
    if (/^https?:\/\//.test(props.survey.source)) {
      const a = el("a", null, props.survey.source);
      a.href = props.survey.source;
      a.target = "_blank";
      a.rel = "noopener";
      p.append(a);
    } else {
      p.append(props.survey.source);
    }
    box.append(p);
  }
  if (props.target && props.target !== props.accessNote) {
    const p = el("p");
    p.append(el("b", null, t("popup.targetLabel")), document.createTextNode(props.target));
    box.append(p);
  }
  if (props.note) box.append(el("p", "muted", props.note));

  // 写真（あとから読み込む）
  const photos = el("div", "photos");
  photos.hidden = true;
  box.append(photos);
  renderPhotos(photos, props.id);
  isLocalServer().then((local) => {
    if (!local || !opts.onAddPhoto) return;
    const btn = el("button", "add-photo", t("popup.addPhoto"));
    btn.type = "button";
    btn.addEventListener("click", () => opts.onAddPhoto(feature, () => renderPhotos(photos, props.id)));
    photos.after(btn);
  });

  // 収容人数（市などの公式の数字をそのまま）
  if (props.capacity) {
    const parts = [];
    const loc = t("locale");
    if (props.capacity.shelter) parts.push(t("popup.capacityShelter", { n: props.capacity.shelter.toLocaleString(loc) }));
    if (props.capacity.emergency) parts.push(t("popup.capacityEmergency", { n: props.capacity.emergency.toLocaleString(loc) }));
    if (parts.length) box.append(el("p", null, t("popup.capacityLabel", { parts })));
  }

  // 市などの資料にある、その地域だけの項目（attrs/<市区町村コード>_extra.csv）
  if (props.extra?.items?.length) {
    const ex = el("div", "popup-extra");
    ex.append(el("p", "marks-title", t("popup.cityDataTitle")));
    const dl = el("dl");
    for (const [k, v] of props.extra.items) dl.append(el("dt", null, k), el("dd", null, v));
    ex.append(dl);
    if (/^https?:\/\//.test(props.extra.source)) {
      const a = el("a", null, t("popup.sourceLink"));
      Object.assign(a, { href: props.extra.source, target: "_blank", rel: "noopener" });
      const p = el("p", "muted");
      p.append(a);
      ex.append(p);
    }
    box.append(ex);
  }

  box.append(el("p", "muted", props.address));
  if (props.tel) {
    const p = el("p", "muted", t("popup.telLabel"));
    const a = el("a", null, props.tel);
    a.href = `tel:${props.tel.replace(/[^\d+]/g, "")}`;
    p.append(a);
    box.append(p);
  }
  if (km != null) box.append(el("p", null, t("popup.distance", { origin: originLabel, dist: formatDistance(km) })));
  box.append(el("p", "popup-id", t("popup.commonId", { ids: (props.ids || [props.id]).join(" / ") }))); // データを直すとき、_refine.csv や attrs をこの ID で検索する
  return box;
}

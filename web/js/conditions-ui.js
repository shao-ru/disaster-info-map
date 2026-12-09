// conditions-ui.js - 画面の「条件」（利用対象・災害・受入れ・チェック）を作り、選んだ内容を返す（教員が用意）

import { CONFIG } from "./config.js";
import { HAZARD_KEYS, PEOPLE_KEYS } from "./shelters.js";
import { t } from "./i18n.js";

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
}

// container の中に条件の画面を作る。条件が変わるたびに onChange(conditions) を呼ぶ
export function setupConditions(container, onChange, initial = CONFIG.defaultConditions) {
  container.textContent = "";
  const c = structuredClone(initial);
  const changed = () => onChange(structuredClone(c));

  const row = (label) => {
    const r = el("div", "cond-row");
    r.append(el("span", "cond-label", label));
    const body = el("div", "cond-body");
    r.append(body);
    container.append(r);
    return body;
  };

  // 利用対象（どちらか 1 つ）
  const access = row(t("conditions.accessLabel"));
  for (const [value, key] of [[false, "conditions.accessAll"], [true, "conditions.accessRestricted"]]) {
    const label = el("label", "cond-radio");
    const input = Object.assign(document.createElement("input"), { type: "radio", name: "cond-access", checked: c.restricted === value });
    input.addEventListener("change", () => { c.restricted = value; changed(); });
    label.append(input, t(key));
    access.append(label);
  }

  // 災害・受入れ（いくつでも選べるボタン）
  const chips = (body, keys, prefix, list) => {
    for (const key of keys) {
      const b = el("button", "chip", t(`${prefix}.${key}`));
      b.type = "button";
      b.setAttribute("aria-pressed", String(c[list].includes(key)));
      b.addEventListener("click", () => {
        const on = !c[list].includes(key);
        c[list] = on ? [...c[list], key] : c[list].filter((k) => k !== key);
        b.setAttribute("aria-pressed", String(on));
        changed();
      });
      body.append(b);
    }
  };
  chips(row(t("conditions.hazardsLabel")), HAZARD_KEYS, "hazards", "hazards");
  chips(row(t("conditions.peopleLabel")), PEOPLE_KEYS, "people", "people");

  // チェック
  const checks = row("");
  for (const [key, labelKey] of [["conditional", "conditions.conditional"], ["unknown", "conditions.unknown"]]) {
    const label = el("label", "cond-check");
    const input = Object.assign(document.createElement("input"), { type: "checkbox", checked: c[key] });
    input.addEventListener("change", () => { c[key] = input.checked; changed(); });
    label.append(input, t(labelKey));
    checks.append(label);
  }
  return structuredClone(c);
}

// layer-ui.js - 「地図に重ねる情報」の 1 項目（表示の切り替え＋右の矢印で説明・設定を開く）
//
//   const { check, name, body } = layerItem(box, "洪水の浸水深", true);
//   check … 表示する／しないのチェックボックス（change は呼び出し側で受ける）
//   name  … 項目名の span（あとで件数などを書き換えたいとき）
//   body  … 説明・凡例・設定を入れる欄。最初は閉じていて、矢印を押すと開く

import { t, onLangChange } from "./i18n.js";

export function layerItem(box, title, checked) {
  box.textContent = "";
  const row = document.createElement("div");
  row.className = "layer-row";

  const head = document.createElement("label");
  head.className = "layer-head";
  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = checked;
  const name = document.createElement("span");
  name.textContent = title;
  head.append(check, name);

  const body = document.createElement("div");
  body.className = "layer-body";
  body.hidden = true;
  body.id = `${box.id}-body`;

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "layer-toggle";
  toggle.setAttribute("aria-controls", body.id);
  const updateAria = (open) => {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", t("layer.toggleAria", { name: name.textContent, open }));
  };
  const setOpen = (open) => {
    body.hidden = !open;
    updateAria(open);
  };
  toggle.addEventListener("click", () => setOpen(body.hidden));
  onLangChange(() => updateAria(!body.hidden));
  setOpen(false);

  row.append(head, toggle);
  box.append(row, body);
  return { check, name, body, updateAria: () => updateAria(!body.hidden) };
}

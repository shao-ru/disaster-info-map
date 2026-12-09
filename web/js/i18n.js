// i18n.js - 多言語対応（日本語 / English。辞書を追加すれば他言語にも拡張可能）

import ja from "./i18n/ja.js";
import en from "./i18n/en.js";

export const SUPPORTED_LANGS = [
  { code: "ja", label: "日本語" },
  { code: "en", label: "English" },
];

const DICTS = { ja, en };
const STORAGE_KEY = "shelterMap.lang";

function detectInitialLang() {
  const param = new URLSearchParams(location.search).get("lang");
  if (param && DICTS[param]) return param;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && DICTS[saved]) return saved;
  } catch { /* ignore */ }
  return navigator.language?.toLowerCase().startsWith("en") ? "en" : "ja";
}

let currentLang = detectInitialLang();
const listeners = new Set();

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  if (!DICTS[lang] || lang === currentLang) return;
  currentLang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch { /* ignore */ }
  applyI18n();
  for (const fn of listeners) fn(lang);
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// 翻訳文字列を取得する（見つからなければ日本語、それも無ければ key を返す）
export function t(key, vars = {}) {
  const val = DICTS[currentLang]?.[key] ?? DICTS.ja[key];
  if (typeof val === "function") return val(vars);
  if (typeof val === "string") return val;
  return key;
}

// 洪水の凡例ラベル（meta.json 内の日本語表記を英語に整える）
export function translateFloodLegend(label) {
  if (currentLang === "ja") return label;
  return label
    .replace(/\s*未満$/, " or less")
    .replace(/^0\.5 m or less$/, "< 0.5 m")
    .replace(/\s*以上$/, "+")
    .replace("〜", "–");
}

// HTML 上の data-i18n* 属性を一括で書き換える
export function applyI18n(root = document) {
  document.documentElement.lang = currentLang;
  document.title = t("page.title");
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  }
  for (const el of root.querySelectorAll("[data-i18n-aria-label]")) {
    el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
  }
  for (const el of root.querySelectorAll("[data-i18n-alt]")) {
    el.alt = t(el.dataset.i18nAlt);
  }
}

// ヘッダーの言語切替 <select> を初期化する
export function setupLangSelect(selectEl) {
  if (!selectEl) return;
  selectEl.replaceChildren(...SUPPORTED_LANGS.map(({ code, label }) => new Option(label, code)));
  selectEl.value = currentLang;
  selectEl.addEventListener("change", () => setLang(selectEl.value));
}

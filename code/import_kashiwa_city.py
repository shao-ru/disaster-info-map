"""
import_kashiwa_city.py  -  柏市の公式の避難所一覧を、調査ファイルに取り込む（教員用）

入力：data/raw/shelters/kashiwa/evacuation_space.csv
      柏市オープンデータ「指定緊急避難場所・指定避難所一覧」（Git には入れない。入手先は data/raw/README.md）
      https://www.city.kashiwa.lg.jp/bosaianzen/shiseijoho/jouhoukoukai/opendate/evacuation_space.html

すること（施設名で結びつける。名前がそろわない施設は、何もせずに一覧を出す）：
  1. attrs/12217.csv の「電話」「避難所_収容人数」「緊急避難場所_収容人数」に、市の一覧の値をそのまま入れる
     （空のときだけ。違う値が書いてあれば知らせる）。収容人数は市の算定で、こちらでは計算しない
  2. 市の一覧で「閉館のため使用不可」と書かれた施設は、利用条件・受入れ・災害をすべて「不可」にし、
     利用条件の説明・根拠・memo を書く
  3. attrs/12217_extra.csv（柏市だけの項目）を作り直す：
       地区（コミュニティエリア）、避難所_延床面積(㎡)、緊急避難場所_有効面積(㎡)、土砂災害時の初動開設
     ※ 災害ごとの ○／×／－ は国土地理院のデータと同じなので、取り込まない（● は「初動開設」として残す）
     ※ 収容人数は attrs/12217.csv に入れる（上の 1）

先に make_attrs_template.py 12217 を実行して、「電話」の列があるようにしておきます。
実行：uv run ./code/import_kashiwa_city.py
"""
import csv
import re
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from shelter_attrs import COLUMN_NAMES, HAZARDS, PEOPLE  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data/raw/shelters/kashiwa/evacuation_space.csv"
ATTRS = ROOT / "data/static/shelters/attrs/12217.csv"
EXTRA = ROOT / "data/static/shelters/attrs/12217_extra.csv"
URL = "https://www.city.kashiwa.lg.jp/bosaianzen/shiseijoho/jouhoukoukai/opendate/evacuation_space.html"
HAZARD_COL = "指定緊急避難場所_災害種別ごとの指定内容_土砂災害"
EXTRA_COLUMNS = {   # 12217_extra.csv の列名 ← 市の一覧の列名
    "地区（コミュニティエリア）": "コミュニティエリア",
    "避難所_延床面積(㎡)": "避難所_延床面積(㎡)",
    "緊急避難場所_有効面積(㎡)": "緊急避難場所_有効面積(㎡)",
}


def norm(s):
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"\s", "", s).replace("ヶ", "ケ")
    for w in ("柏市立", "柏市"):
        s = s.replace(w, "")
    return s


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    city = [r for r in csv.DictReader(open(SRC, encoding="utf-8-sig")) if (r.get("№") or "").strip().isdigit()]
    with open(ATTRS, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        columns, rows = reader.fieldnames, list(reader)
    if COLUMN_NAMES["tel"] not in columns:
        raise SystemExit("attrs/12217.csv に「電話」の列がありません。先に make_attrs_template.py 12217 を実行してください")
    by_name = {norm(r["name"]): r for r in rows}
    extra, unmatched, changed = [], [], []
    for c in city:
        full = c["施設・場所名"]
        name = full.split("\n")[0].strip()
        r = by_name.get(norm(name))
        if not r:
            unmatched.append(name)
            continue
        # 1. 電話・収容人数（市の一覧の値をそのまま）
        for key, src in (("tel", "電話"), ("cap_shelter", "避難所_収容人数(人)(1人当たり4㎡)"),
                         ("cap_emergency", "緊急避難場所_収容人数(人)")):
            v = re.sub(r"\s", "", c.get(src) or "")
            if key != "tel" and "閉館" in full:
                v = ""   # 閉館した施設の収容人数は入れない
            elif key != "tel":
                v = v.replace(",", "") if v.replace(",", "").isdigit() and v.replace(",", "") != "0" else ""
            col = COLUMN_NAMES[key]
            if col not in columns:
                raise SystemExit(f"attrs/12217.csv に「{col}」の列がありません。先に make_attrs_template.py 12217 を実行してください")
            if v and not r[col].strip():
                r[col] = v
            elif v and r[col].strip() != v:
                changed.append(f"{name}：{col} {r[col]}（市の一覧は {v}）")
        # 2. 閉館
        if "閉館" in full:
            why = re.sub(r"^※", "", full.split("\n", 1)[1].strip()) if "\n" in full else "閉館"
            r[COLUMN_NAMES["access"]] = "不可"
            r[COLUMN_NAMES["access_note"]] = why
            for key in (*PEOPLE, *HAZARDS):
                r[COLUMN_NAMES[key]] = "不可"
            r[COLUMN_NAMES["source"]] = URL
            r[COLUMN_NAMES["memo"]] = f"柏市「指定緊急避難場所・指定避難所一覧」に「{why}」とある"
        # 3. 柏市だけの項目
        e = {"id": r["id"], "name": r["name"]}
        for col, src in EXTRA_COLUMNS.items():
            v = re.sub(r"\s", "", c.get(src) or "")
            v = "" if v in ("－", "-", "0") else v
            e[col] = f"{int(v.replace(',', '')):,}" if v.replace(",", "").isdigit() else v
        if c.get(HAZARD_COL, "").strip() == "●":
            e["土砂災害時の初動開設"] = "初動開設（土砂災害のとき最初に開く 16 か所の一つ）"
        e["根拠"] = URL
        extra.append(e)
    with open(ATTRS, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=columns, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    with open(EXTRA, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["id", "name", *EXTRA_COLUMNS, "土砂災害時の初動開設", "根拠"],
                           lineterminator="\n")
        w.writeheader()
        w.writerows(sorted(extra, key=lambda e: e["id"]))
    count = {k: sum(1 for r in rows if r[COLUMN_NAMES[k]]) for k in ("tel", "cap_shelter", "cap_emergency")}
    print(f"市の一覧 {len(city)} 施設 → 結びついた {len(extra)}。電話 {count['tel']}・避難所の収容人数 {count['cap_shelter']}"
          f"・緊急避難場所の収容人数 {count['cap_emergency']} 件")
    for m in unmatched:
        print(f"   名前がそろわない：{m}")
    for m in changed:
        print(f"   ⚠ {m}")


if __name__ == "__main__":
    main()

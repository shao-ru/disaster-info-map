"""
make_attrs_template.py  -  調査用のファイル（attrs/<市区町村コード>.csv）のひな形を作る

その市区町村のすべての避難所を 1 行ずつ並べ、id・name・住所・種類 を入れた CSV を作ります。
ほかの列は空（＝不明）なので、調べた項目だけ書き込みます。

「種類」（指定避難所・指定緊急避難場所）は見るだけの列です。国土地理院のデータから入れます。

すでにファイルがある場合（書いた内容は消えません）：
  - まだ書かれていない施設の行を、最後に追加します
  - 「種類」の列が無ければ足し、全部の行の「種類」を今のデータに合わせて入れ直します

使い方（プロジェクトのフォルダーで）：
  uv run ./code/make_attrs_template.py 12217          … 柏市
  uv run ./code/make_attrs_template.py 12220 12222    … 流山市と我孫子市
市区町村コードは data/static/regions.json で調べられます（例：柏市 = 12217）。
"""
import argparse
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from shelter_attrs import ATTR_COLUMNS, COLUMN_NAMES, kind_label  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SHELTERS = ROOT / "data/static/shelters"
ATTRS = SHELTERS / "attrs"


def columns_of(existing):
    """今ある列の順番は変えずに、無い列だけを ATTR_COLUMNS の順番どおりの位置に足す"""
    columns = list(existing)
    for i, col in enumerate(ATTR_COLUMNS):
        if col not in columns:
            after = next((c for c in reversed(ATTR_COLUMNS[:i]) if c in columns), None)
            columns.insert(columns.index(after) + 1 if after else 0, col)
    return columns


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="調査用ファイル attrs/<市区町村コード>.csv のひな形を作る")
    ap.add_argument("city", nargs="+", help="市区町村コード 5 桁（例：12217）")
    args = ap.parse_args()
    ATTRS.mkdir(parents=True, exist_ok=True)
    for code in args.city:
        if len(code) != 5 or not code.isdigit():
            raise SystemExit(f"市区町村コードは数字 5 桁です（今は「{code}」）")
        feats = json.loads((SHELTERS / f"{code[:2]}.geojson").read_text(encoding="utf-8"))["features"]
        items = sorted((f["properties"] for f in feats if f["properties"]["cityCode"] == code), key=lambda p: p["id"])
        if not items:
            raise SystemExit(f"{code} の避難所が見つかりません")
        path = ATTRS / f"{code}.csv"
        rows, columns = [], list(ATTR_COLUMNS)
        if path.exists():
            with open(path, encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                rows = list(reader)
                columns = columns_of(reader.fieldnames)
        have = {r["id"].strip() for r in rows}
        new = [p for p in items if p["id"] not in have and not (set(p["ids"]) & have)]
        rows += [{"id": p["id"], "name": p["name"], COLUMN_NAMES["address"]: p["address"]} for p in new]
        # 「種類」：施設のどちらの共通ID で書かれていても入れる
        kind = {cid: kind_label(p.get("shelter"), p.get("emergency")) for p in items for cid in p["ids"]}
        for r in rows:
            r[COLUMN_NAMES["kind"]] = kind.get(r["id"].strip(), "")
        with open(path, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=columns, lineterminator="\n")
            w.writeheader()
            w.writerows(rows)
        print(f"attrs/{code}.csv：{items[0]['pref']}{items[0]['city']}　{len(new)} 行を追加"
              f"（全部で {len(items)} 施設）、「種類」を入れ直しました")


if __name__ == "__main__":
    main()

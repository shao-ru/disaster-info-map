#!/usr/bin/env python3
"""
jma_warnings.py - 気象庁防災情報 XML から、埼玉県・千葉県の気象警報・注意報を集めて、要点だけ保存する（Python 標準ライブラリのみ）

気象庁の「長期フィード」（extra_l.xml、約 7 日分）を読み、対象の電文だけを取得します。
電文の XML はそのまま保存せず、市町村ごとの警報・注意報の種類と状態だけを JSON にします。
1 日 1 回実行すれば取りこぼしません（GitHub Actions で毎日実行しています）。

使い方（リポジトリのフォルダーで）：
  uv run ./code/jma_warnings.py
  → data/static/warnings/<年-月>.jsonl   1 行 1 電文（発表時刻の順）。同じ電文は 2 回入れない
    data/static/warnings/meta.json        ある月の一覧と、項目の説明

  # 手元に保存した電文（jmaxml_fetch.py で集めたもの）から作る（確認用）
  uv run ./code/jma_warnings.py --from-dir data/raw/jmaxml/data

対象の電文：
  - 気象警報・注意報（Ｈ２７）              … 今までの形。1 電文に、すべての種類の警報・注意報が入る
  - 気象警報・注意報（Ｒ０６）（大雨）など  … 新しい形。現象（大雨・暴風・波浪…）ごとに 1 電文
  - 全国をまとめた「（集約通報）」と「時系列情報」は、大きい（1 件 1〜2 MB）ので使わない

1 行の中身（例）：
  {"id": "20261204075744_0_VPWW54_120000", "title": "気象警報・注意報（Ｈ２７）", "office": "銚子地方気象台",
   "time": "2026-12-04T16:57:00+09:00", "infoType": "発表", "headline": "…",
   "cities": {"1221700": [["20", "継続"]]}}
  cities は「市町村コード → [警報・注意報のコード, 状態]の一覧」。状態は 発表・継続・解除 など。
  コードの名前（1221700＝柏市、20＝濃霧注意報）は meta.json の cities・kinds にあります。
  警報・注意報が何も出ていない市町村は、cities に入れません。

注意：
  - 値の出典は「気象庁」です。アプリや資料に使うときは出典を書いてください
  - 対象の電文があるのに、1 件も読み取れなかったときはエラーで終わります（形式が変わったことに気づくため）
"""
import argparse
import json
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data/static/warnings"
FEED = "https://www.data.jma.go.jp/developer/xml/feed/extra_l.xml"
UA = {"User-Agent": "disaster-info-map (GitHub Actions)"}
PAUSE = 0.5   # 電文を 1 件取るごとの間隔（秒）

# 対象の発表官署（府県）
OFFICES = {"熊谷地方気象台": "埼玉県", "銚子地方気象台": "千葉県"}

NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "jmx": "http://xml.kishou.go.jp/jmaxml1/",
    "ib": "http://xml.kishou.go.jp/jmaxml1/informationBasis1/",
    "b": "http://xml.kishou.go.jp/jmaxml1/body/meteorology1/",
}


def wanted(title, office):
    """対象の電文か（電文の種類と発表官署で決める）"""
    return (office in OFFICES and title.startswith("気象警報・注意報（")
            and "集約通報" not in title and "時系列" not in title)


def fetch(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                print(f"  ✗ {url}：{e}", flush=True)
                return None
            time.sleep(3 * (i + 1))


def parse(body, msg_id, names):
    """電文 1 件 → 要点の dict。市町村の欄が見つからないときは None。
    names には、出てきた警報・注意報のコードと市町村コードの名前を足していく（meta.json に書く）"""
    root = ET.fromstring(body)
    ctl = root.find("jmx:Control", NS)
    head = root.find("ib:Head", NS)
    rec = {
        "id": msg_id,
        "title": ctl.findtext("jmx:Title", "", NS),
        "office": ctl.findtext("jmx:PublishingOffice", "", NS),
        "status": ctl.findtext("jmx:Status", "", NS),   # 通常・訓練・試験
        "time": head.findtext("ib:ReportDateTime", "", NS),
        "infoType": head.findtext("ib:InfoType", "", NS),   # 発表・訂正・取消
        "headline": head.findtext("ib:Headline/ib:Text", "", NS).strip(),
        "cities": {},
    }
    found = False
    for w in root.iterfind("b:Body/b:Warning", NS):
        if w.get("type") != "気象警報・注意報（市町村等）":
            continue
        found = True
        for item in w.iterfind("b:Item", NS):
            kinds = []
            for k in item.iterfind("b:Kind", NS):
                if k.findtext("b:Name", None, NS):
                    kinds.append([k.findtext("b:Code", "", NS), k.findtext("b:Status", "", NS)])
                    names["kinds"][k.findtext("b:Code", "", NS)] = k.findtext("b:Name", "", NS)
            if kinds:
                code = item.findtext("b:Area/b:Code", "", NS)
                names["cities"][code] = item.findtext("b:Area/b:Name", "", NS)
                rec["cities"][code] = kinds
    return rec if found else None


def from_feed():
    """長期フィードから対象の電文を探して取る → [(id, body)]"""
    feed = fetch(FEED)
    if feed is None:
        sys.exit("⚠ 気象庁のフィードを読み込めませんでした")
    entries = []
    for e in ET.fromstring(feed).iterfind("atom:entry", NS):
        if wanted(e.findtext("atom:title", "", NS), e.findtext("atom:author/atom:name", "", NS)):
            url = e.find("atom:link", NS).get("href")
            entries.append((url.rsplit("/", 1)[-1].removesuffix(".xml"), url))
    return entries


def main():
    ap = argparse.ArgumentParser(description="埼玉県・千葉県の気象警報・注意報を集めて、要点を保存する")
    ap.add_argument("--from-dir", type=Path, help="気象庁から取らずに、このフォルダーの電文（*.xml）から作る（確認用）")
    a = ap.parse_args()

    OUT.mkdir(parents=True, exist_ok=True)
    meta_path = OUT / "meta.json"
    old_meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    names = {"kinds": old_meta.get("kinds", {}), "cities": old_meta.get("cities", {})}
    have = set()
    for p in OUT.glob("*.jsonl"):
        have |= {json.loads(line)["id"] for line in p.read_text(encoding="utf-8").splitlines() if line}

    if a.from_dir:
        # ファイル名の 3 つ目（VPWW54 など）と 4 つ目（110000＝埼玉、120000＝千葉）で先に絞る
        files = [p for p in sorted(a.from_dir.glob("*_VPWW*.xml"))
                 if p.stem.rsplit("_", 1)[-1] in ("110000", "120000")]
        todo = [(p.stem, p) for p in files if p.stem not in have]
    else:
        entries = from_feed()
        print(f"フィード（約 7 日分）にある対象の電文：{len(entries)} 件")
        # 7 日間 1 件もない、はほぼありえない（千葉県は毎週数十件）。フィードの形が変わったと考えてエラーにする
        if not entries:
            sys.exit("⚠ フィードに対象の電文が 1 件もありません（電文の種類名や官署名が変わった可能性があります）")
        todo = [(i, url) for i, url in entries if i not in have]
    print(f"対象の電文のうち、まだ保存していないもの：{len(todo)} 件")

    new, bad = [], 0
    for msg_id, src in todo:
        if a.from_dir:
            body = src.read_bytes()
        else:
            body = fetch(src)
            time.sleep(PAUSE)
            if body is None:
                bad += 1
                continue
        rec = parse(body, msg_id, names)
        if a.from_dir and rec and not wanted(rec["title"], rec["office"]):
            continue
        if rec is None:
            bad += 1
            print(f"  ✗ 読み取れませんでした：{msg_id}")
            continue
        new.append(rec)

    by_month = {}
    for rec in new:
        by_month.setdefault(rec["time"][:7], []).append(rec)
    for month, recs in sorted(by_month.items()):
        path = OUT / f"{month}.jsonl"
        old = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line] if path.exists() else []
        rows = sorted(old + recs, key=lambda r: (r["time"], r["id"]))
        path.write_text("".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in rows),
                        encoding="utf-8", newline="\n")
        print(f"  → {path.relative_to(ROOT).as_posix()}（{len(recs)} 件追加、計 {len(rows)} 件）")

    meta = {
        "months": sorted(p.stem for p in OUT.glob("*.jsonl")),
        "prefectures": sorted(set(OFFICES.values())),
        "offices": OFFICES,
        "source": "気象庁防災情報 XML（気象警報・注意報）",
        "sourceUrl": "https://xml.kishou.go.jp/",
        "kinds": dict(sorted(names["kinds"].items())),     # 警報・注意報のコード → 名前
        "cities": dict(sorted(names["cities"].items())),   # 市町村コード → 名前
    }
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")

    # 対象の電文があるのに 1 件も読めない＝形式が変わった・取得できない。気づけるようにエラーで終える
    if todo and not new:
        sys.exit(f"⚠ 対象の電文 {len(todo)} 件を、1 件も保存できませんでした（形式が変わった可能性があります）")
    if bad:
        sys.exit(f"⚠ 保存できなかった電文が {bad} 件あります（次の実行でもう一度取ります）")
    print(f"✅ {len(new)} 件を保存しました")


if __name__ == "__main__":
    main()

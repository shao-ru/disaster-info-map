"""jmaxml_fetch.py で集めた電文を数える（調査用）。結果は Markdown の表で出す。

使い方：uv run ./code/jmaxml_stats.py > 出力.md
"""
import csv
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
OUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "jmaxml"
TARGET = ("1124300", "吉川市")   # 吉川市（市町村等のコードと名前）


def mb(n):
    return f"{n / 1e6:,.1f}"


def main():
    rows = list(csv.DictReader(open(OUT / "index.csv", encoding="utf-8")))
    rows = [r for r in rows if r["bytes"]]
    for r in rows:
        r["bytes"] = int(r["bytes"])
        r["day"] = r["updated"][:10]
        text = (OUT / "data" / r["file"]).read_text(encoding="utf-8", errors="replace")
        r["yoshikawa"] = TARGET[0] in text or TARGET[1] in text
        r["saitama"] = "埼玉" in text

    days = sorted({r["day"] for r in rows})
    total = sum(r["bytes"] for r in rows)
    print(f"期間：{days[0]} 〜 {days[-1]}（UTC、{len(days)} 日）　電文 {len(rows):,} 件　合計 {mb(total)} MB\n")

    print("## フィード別\n\n| フィード | 件数 | 合計 MB | 平均 KB |\n|---|---:|---:|---:|")
    by = defaultdict(list)
    for r in rows:
        by[r["feed"]].append(r["bytes"])
    for k, v in by.items():
        print(f"| {k} | {len(v):,} | {mb(sum(v))} | {sum(v) / len(v) / 1e3:,.1f} |")

    print("\n## 日別\n\n| 日（UTC） | 件数 | 合計 MB |\n|---|---:|---:|")
    by = defaultdict(list)
    for r in rows:
        by[r["day"]].append(r["bytes"])
    for k in days:
        print(f"| {k} | {len(by[k]):,} | {mb(sum(by[k]))} |")

    print("\n## 電文の種類別（件数の多い順）\n")
    print("| フィード | 種類 | 件数 | 合計 MB | 平均 KB | 最大 KB | 吉川市を含む | 埼玉を含む |")
    print("|---|---|---:|---:|---:|---:|---:|---:|")
    by = defaultdict(list)
    for r in rows:
        by[(r["feed"], r["title"])].append(r)
    for (feed, title), v in sorted(by.items(), key=lambda kv: -len(kv[1])):
        b = [r["bytes"] for r in v]
        print(f"| {feed} | {title} | {len(v):,} | {mb(sum(b))} | {sum(b) / len(b) / 1e3:,.1f} | {max(b) / 1e3:,.1f} | "
              f"{sum(r['yoshikawa'] for r in v):,} | {sum(r['saitama'] for r in v):,} |")

    print("\n## 発表官署（上位 15）\n\n| 官署 | 件数 |\n|---|---:|")
    for k, n in Counter(r["author"] for r in rows).most_common(15):
        print(f"| {k} | {n:,} |")

    y = [r for r in rows if r["yoshikawa"]]
    print(f"\n## 吉川市を含む電文：{len(y):,} 件　{mb(sum(r['bytes'] for r in y))} MB\n")


if __name__ == "__main__":
    main()

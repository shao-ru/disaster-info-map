"""気象庁防災情報 XML を、長期フィード（約 7 日分）から全部ダウンロードする（調査用）。

使い方（リポジトリのフォルダーで）：
  uv run ./code/jmaxml_fetch.py
  → data/raw/jmaxml/feeds/<フィード名>.xml   取得したときのフィード
    data/raw/jmaxml/data/<電文のファイル名>    電文の XML（すでにあるものは取り直さない）
    data/raw/jmaxml/index.csv                 1 電文 1 行の一覧（フィード・種類・発表官署・時刻・大きさ）

何度実行してもよい（足りない分だけ取る）。気象庁に負担をかけないよう、同時に 4 件まで・少し間をあけて取る。
"""
import csv
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

FEED = "https://www.data.jma.go.jp/developer/xml/feed/{}.xml"
FEEDS = ["regular_l", "extra_l", "eqvol_l", "other_l"]
OUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "jmaxml"
NS = {"a": "http://www.w3.org/2005/Atom"}
UA = {"User-Agent": "disaster-info-map (research script)"}
WORKERS = 4
PAUSE = 0.1   # 1 件ごとの間隔（秒、各スレッド）


def get(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                print(f"  ✗ {url}：{e}", flush=True)
                return None
            time.sleep(2 * (i + 1))


def main():
    (OUT / "feeds").mkdir(parents=True, exist_ok=True)
    (OUT / "data").mkdir(parents=True, exist_ok=True)
    rows, seen = [], set()
    for name in FEEDS:
        body = get(FEED.format(name))
        if not body:
            continue
        (OUT / "feeds" / f"{name}.xml").write_bytes(body)
        root = ET.fromstring(body)
        n = 0
        for e in root.findall("a:entry", NS):
            url = e.find("a:link", NS).get("href")
            if url in seen:
                continue
            seen.add(url)
            n += 1
            rows.append({
                "feed": name,
                "title": e.findtext("a:title", "", NS),
                "author": e.findtext("a:author/a:name", "", NS),
                "updated": e.findtext("a:updated", "", NS),
                "file": url.rsplit("/", 1)[-1],
                "url": url,
            })
        print(f"{name}：{n} 件", flush=True)

    todo = [r for r in rows if not (OUT / "data" / r["file"]).exists()]
    print(f"合計 {len(rows)} 件、うち未取得 {len(todo)} 件", flush=True)
    done = [0]
    t0 = time.time()

    def fetch(r):
        body = get(r["url"])
        if body is not None:
            (OUT / "data" / r["file"]).write_bytes(body)
        time.sleep(PAUSE)
        done[0] += 1
        if done[0] % 500 == 0:
            print(f"  {done[0]} / {len(todo)}（{time.time() - t0:.0f} 秒）", flush=True)

    with ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(fetch, todo))

    with open(OUT / "index.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["feed", "title", "author", "updated", "file", "bytes", "url"],
                           lineterminator="\n")
        w.writeheader()
        for r in rows:
            p = OUT / "data" / r["file"]
            w.writerow({**r, "bytes": p.stat().st_size if p.exists() else ""})
    missing = sum(1 for r in rows if not (OUT / "data" / r["file"]).exists())
    print(f"✅ {len(rows) - missing} 件取得済み（取れなかったもの {missing} 件）→ {OUT}", flush=True)


if __name__ == "__main__":
    main()

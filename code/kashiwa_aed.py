"""
kashiwa_aed.py  -  柏市の AED 一覧（施設名だけ）に、位置を付ける（build_medical.py から使う）

柏市オープンデータ「AED設置場所」には、施設名と設置場所しかなく、住所も座標もありません。
そこで、位置の分かる資料と **施設名がそろうものだけ** を結びつけて、地図に載せます。
名前が似ているだけのもの（例：「柏一小こどもルーム」と「柏の葉小こどもルーム」）は結びつけません。

位置の決め方（上から順に使う）：
  1. 座標のある公開データ
     - 柏市オープンデータ「子育て支援施設」（保育園・こどもルーム・児童センターなど）
     - 国土地理院 指定緊急避難場所・指定避難所（data/static/shelters/12.geojson の柏市分）
     - 厚生労働省 医療情報ネット（病院・診療所）
  2. 住所 → 国土地理院「地名・住所検索」で座標にする（番地・号まで合ったときだけ使う）
     住所は 柏市オープンデータ「公共施設一覧」と、市の AED のページにある「消防・救急救命マップ」
     （Google マイマップ。住所だけを使い、マイマップの座標は使わない）から取る
  3. 確かめ：マイマップに同じ名前の点があり、1・2 で決めた位置から CHECK_M 以上離れていたら、載せない
     （どちらが正しいか分からないため。マイマップの座標は、この確かめにだけ使う）

入力（data/raw/AED/kashiwa/、Git には入れない。入手先は data/raw/README.md）：
  kashiwa_aed.csv        柏市「AED設置場所」（cp932）
  childsupport.csv       柏市「子育て支援施設」（cp932、緯度経度つき）
  public_facility.csv    柏市「公共施設一覧」（住所つき）
  mymap_kyukyu.kmz       柏市「消防・救急救命マップ」の KML
  geocode_cache.json     住所検索の結果（自動で作る。2 回目からはネットを使わない）
出力：
  位置が付いた AED（GeoJSON の Feature のリスト）と、付かなかった施設の一覧
  付かなかった施設は data/raw/AED/kashiwa/unmatched.csv に書く（あとで調べる人のため）
"""

import csv
import json
import math
import re
import time
import unicodedata
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

GEOCODE_URL = "https://msearch.gsi.go.jp/address-search/AddressSearch?q="
SAME_PLACE_M = 150   # 同じ名前の候補が、これより離れていたら「どれか分からない」として使わない
CHECK_M = 300        # マイマップの点と、これより離れていたら載せない（大きな公園でも収まる距離）

AED_SOURCE = {
    "source": "柏市オープンデータ「AED設置場所」を加工して作成",
    "url": "https://www.city.kashiwa.lg.jp/kyukyu/shiseijoho/jouhoukoukai/opendate/aed.html",
}


def norm(s):
    """施設名をそろえる（全角・半角、空白、ハイフン、ヶ/ケ、「柏市立」などの違いだけを消す）"""
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"\s", "", s)
    s = re.sub(r"[‐-‒–—―ーｰ－−-]", "-", s)
    s = s.replace("ヶ", "ケ").replace("ヵ", "カ").replace("ｹ", "ケ")
    for w in ("柏市役所", "柏市立", "柏市", "株式会社", "(株)"):
        s = s.replace(w, "")
    return s


def dist_m(a, b):
    dx = (a[0] - b[0]) * 111320 * math.cos(math.radians(a[1]))
    dy = (a[1] - b[1]) * 110570
    return math.hypot(dx, dy)


def read_text(path):
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp932"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            pass
    raise SystemExit(f"{path} の文字コードが分かりません")


def read_csv(path):
    return list(csv.DictReader(read_text(path).splitlines()))


def candidates(raw, shelters_path, hospitals):
    """位置の候補：{そろえた名前: [(名前, 出どころ, (経度, 緯度) or None, 住所)]}"""
    out = {}

    def add(name, src, lnglat, addr):
        if name:
            out.setdefault(norm(name), []).append((name.strip(), src, lnglat, (addr or "").strip()))

    for r in read_csv(raw / "childsupport.csv"):
        if r["緯度"] and r["経度"]:
            add(r["名称"], "市の子育て支援施設データ", (float(r["経度"]), float(r["緯度"])), r["住所"])
    for f in json.loads(shelters_path.read_text(encoding="utf-8"))["features"]:
        p = f["properties"]
        if p.get("cityCode") == "12217":
            add(p["name"], "国土地理院の避難所データ", tuple(f["geometry"]["coordinates"]), p.get("address"))
    for f in hospitals:
        p = f["properties"]
        if "柏市" in p.get("addr", ""):
            add(p["name"], "医療情報ネット", tuple(f["geometry"]["coordinates"]), p["addr"])
    for r in read_csv(raw / "public_facility.csv"):
        add(r["施設名称"], "市の公共施設一覧", None, r["所在地"])
    # マイマップ：住所だけを使う
    with zipfile.ZipFile(raw / "mymap_kyukyu.kmz") as z:
        kml = z.read(next(n for n in z.namelist() if n.endswith(".kml"))).decode("utf-8")
    for p in re.findall(r"<Placemark>(.*?)</Placemark>", kml, re.S):
        n = re.search(r"<name>(.*?)</name>", p, re.S)
        if not n:
            continue
        name = n.group(1).strip()
        a = re.search(r"<address>(.*?)</address>", p, re.S)
        addr = a.group(1).replace(name, "", 1).strip() if a else ""
        if not addr:
            d = re.search(r"所在地:\s*([^<]+)", p)
            addr = d.group(1).strip() if d else ""
        if addr:
            add(name, "市の消防・救急救命マップ", None, addr)
    return out


def mymap_points(raw):
    """確かめ用：マイマップの点 {そろえた名前: (経度, 緯度)}"""
    with zipfile.ZipFile(raw / "mymap_kyukyu.kmz") as z:
        kml = z.read(next(n for n in z.namelist() if n.endswith(".kml"))).decode("utf-8")
    out = {}
    for p in re.findall(r"<Placemark>(.*?)</Placemark>", kml, re.S):
        n = re.search(r"<name>(.*?)</name>", p, re.S)
        c = re.search(r"<Point>\s*<coordinates>\s*([-\d.]+),([-\d.]+)", p)
        if n and c:
            out.setdefault(norm(n.group(1)), (float(c.group(1)), float(c.group(2))))
    return out


class Geocoder:
    """国土地理院「地名・住所検索」。番地・号まで合ったときだけ座標を返す。結果はファイルにためる"""

    def __init__(self, cache_path):
        self.path = cache_path
        self.cache = json.loads(cache_path.read_text(encoding="utf-8")) if cache_path.exists() else {}

    def __call__(self, addr):
        q = unicodedata.normalize("NFKC", addr).replace(" ", "")
        if not q.startswith("千葉県"):
            q = "千葉県" + q
        if q not in self.cache:
            time.sleep(0.3)
            with urllib.request.urlopen(GEOCODE_URL + urllib.parse.quote(q), timeout=30) as res:
                hits = json.load(res)
            self.cache[q] = [{"title": h["properties"]["title"], "lnglat": h["geometry"]["coordinates"]}
                             for h in hits[:1]]
            self.path.write_text(json.dumps(self.cache, ensure_ascii=False, indent=1), encoding="utf-8")
        hit = (self.cache[q] or [None])[0]
        # 柏市の中で、番地・号まで合ったものだけ（「〇丁目」までしか合わないものは使わない）
        if hit and "柏市" in hit["title"] and re.search(r"(番地|号|番|\d)$", hit["title"]):
            return tuple(hit["lnglat"])
        return None


def locate(cands, geocode):
    """候補から位置を 1 つ決める。戻り値：((経度, 緯度), 候補, 方法) or (None, None, 理由)"""
    with_xy = [c for c in cands if c[2]]
    if with_xy:
        base = with_xy[0][2]
        if any(dist_m(base, c[2]) > SAME_PLACE_M for c in with_xy[1:]):
            return None, None, "同じ名前で場所が違う候補がある"
        return base, with_xy[0], "座標"
    found = []
    for c in cands:
        xy = geocode(c[3]) if c[3] else None
        if xy:
            found.append((xy, c))
    if not found:
        return None, None, "住所から位置が決まらない"
    if any(dist_m(found[0][0], f[0]) > SAME_PLACE_M for f in found[1:]):
        return None, None, "同じ名前で場所が違う候補がある"
    return found[0][0], found[0][1], "住所"


def build(raw, shelters_path, hospitals):
    """戻り値：(AED の Feature のリスト, 集計)"""
    aed = read_csv(raw / "kashiwa_aed.csv")
    facilities = {}
    for r in aed:
        facilities.setdefault((r["区分"], r["施設名"].strip()), []).append(r)
    cands = candidates(raw, shelters_path, hospitals)
    geocode = Geocoder(raw / "geocode_cache.json")
    check = mymap_points(raw)
    feats, unmatched, stat = [], [], {}
    for (kubun, name), rows in facilities.items():
        cs = cands.get(norm(name))
        xy, c, how = locate(cs, geocode) if cs else (None, None, "名前のそろう資料がない")
        if xy and norm(name) in check and dist_m(xy, check[norm(name)]) > CHECK_M:
            xy, how = None, f"市のマイマップの点と {dist_m(xy, check[norm(name)]):.0f} m 離れている"
        s = stat.setdefault(kubun, {"施設": 0, "地図に載せた施設": 0, "台": 0, "地図に載せた台": 0})
        s["施設"] += 1
        s["台"] += len(rows)
        if not xy:
            unmatched.append({"区分": kubun, "施設名": name, "台数": len(rows), "理由": how})
            continue
        s["地図に載せた施設"] += 1
        s["地図に載せた台"] += len(rows)
        props = {
            "name": name,
            "place": "、".join(dict.fromkeys(r["設置場所1"].replace("\n", " ").strip() for r in rows if r["設置場所1"].strip())),
            "addr": c[3],
            "hours": "24時間" if any(r["24時間使用可能"].strip() in ("〇", "○") for r in rows) else "",
            "city": "柏市",
            "loc": f"{c[1]}の{'位置' if how == '座標' else '住所から求めた位置'}",
        }
        feats.append({"type": "Feature",
                      "geometry": {"type": "Point", "coordinates": [round(xy[0], 6), round(xy[1], 6)]},
                      "properties": {k: v for k, v in props.items() if v}})
    with open(raw / "unmatched.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["区分", "施設名", "台数", "理由"], lineterminator="\n")
        w.writeheader()
        w.writerows(unmatched)
    return feats, stat

# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""
病院・診療所と AED の一覧（GeoJSON）を作るスクリプト（教員用）

入力：
  data/raw/医療機関/01-1_hospital_facility_info.zip   厚生労働省「医療情報ネットのオープンデータ」病院（施設票）
  data/raw/医療機関/02-1_clinic_facility_info.zip     同 診療所（施設票）
      https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html
      公共データ利用規約（第1.0版）（PDL1.0）。全国・緯度経度つき。半年ごとに更新
  埼玉県 GIS「AED設置施設」（ネットから取得し、data/raw/AED/saitama_aed.geojson に保存）
      https://portal-pref-saitama.hub.arcgis.com/datasets/63cb7f3658e34b46b70e65d47d606f10
      埼玉県オープンデータ利用規約を準用（PDL1.0）
  柏市「AED設置場所」（data/raw/AED/kashiwa/。施設名だけで位置が無いので、code/kashiwa_aed.py で
      名前のそろう公開データと結びつけ、位置が決まったものだけ入れる。決まらなかったものは
      data/raw/AED/kashiwa/unmatched.csv）
      https://www.city.kashiwa.lg.jp/kyukyu/shiseijoho/jouhoukoukai/opendate/aed.html
      ※ ほかの千葉県の市の AED は、まだ入れていない

出力：
  data/static/medical/hospitals.geojson   病院・診療所（対象範囲の中だけ）
  data/static/medical/aed.geojson         AED（同）
  data/static/medical/meta.json           件数・時点・出典（アプリが読む）

対象範囲：アプリの対象地域の中心（web/js/config.js の areaCenter）から半径 RADIUS_KM

実行：uv run ./code/build_medical.py            （AED はネットから取り直す）
      uv run ./code/build_medical.py --offline  （保存ずみの saitama_aed.geojson を使う）
"""

import csv
import io
import json
import math
import sys
import urllib.parse
import urllib.request
import zipfile
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kashiwa_aed  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "static" / "medical"

CENTER = (139.976, 35.868)   # config.js の areaCenter（経度, 緯度）
RADIUS_KM = 25               # config.js の areaRadiusKm と同じ

MHLW_DATE = "2026-06-01"     # 医療情報ネットのデータの時点（ファイル名の日付）
KASHIWA_AED_DATE = "2026-12-08"  # 柏市「AED設置場所」を取ってきた日
AED_URL = ("https://services9.arcgis.com/n65w8AXGaYPTqFYI/arcgis/rest/services/"
           "AED_setting_facilities/FeatureServer/0/query")


def km(lng, lat):
    """中心からの距離（km、近似）"""
    dx = (lng - CENTER[0]) * 111.32 * math.cos(math.radians(CENTER[1]))
    dy = (lat - CENTER[1]) * 110.57
    return math.hypot(dx, dy)


def bbox():
    dlat = RADIUS_KM / 110.57
    dlng = RADIUS_KM / (111.32 * math.cos(math.radians(CENTER[1])))
    return CENTER[0] - dlng, CENTER[1] - dlat, CENTER[0] + dlng, CENTER[1] + dlat


def point(lng, lat, props):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lng, 6), round(lat, 6)]},
            "properties": props}


def read_mhlw(zip_name, kind):
    """医療情報ネットの施設票 → 範囲内の Feature の配列"""
    z = zipfile.ZipFile(RAW / "医療機関" / zip_name)
    with z.open(z.namelist()[0]) as f:
        rows = csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))
        out = []
        for r in rows:
            try:
                lat, lng = float(r["所在地座標（緯度）"]), float(r["所在地座標（経度）"])
            except ValueError:
                continue
            if km(lng, lat) > RADIUS_KM:
                continue
            props = {"id": r["ID"], "kind": kind, "name": r["正式名称"], "addr": r["所在地"].replace("（改行）", " ")}
            if r["案内用ホームページアドレス"]:
                props["url"] = r["案内用ホームページアドレス"]
            if r.get("合計病床数"):
                props["beds"] = int(r["合計病床数"])
            out.append(point(lng, lat, props))
    return out


def fetch_saitama_aed():
    """埼玉県 GIS の AED（範囲の四角の中）を取ってきて保存する"""
    w, s, e, n = bbox()
    params = {
        "where": "1=1", "outFields": "*", "outSR": "4326", "f": "geojson",
        "geometry": f"{w},{s},{e},{n}", "geometryType": "esriGeometryEnvelope", "inSR": "4326",
        "spatialRel": "esriSpatialRelIntersects", "resultRecordCount": "2000",
    }
    features, offset = [], 0
    while True:
        q = urllib.parse.urlencode({**params, "resultOffset": str(offset)})
        with urllib.request.urlopen(f"{AED_URL}?{q}", timeout=60) as res:
            data = json.load(res)
        if "error" in data:
            sys.exit(f"AED を取得できません：{data['error']}")
        batch = data.get("features", [])
        features += batch
        if len(batch) < 2000:
            break
        offset += len(batch)
    path = RAW / "AED" / "saitama_aed.geojson"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"type": "FeatureCollection", "fetched": date.today().isoformat(),
                                "features": features}, ensure_ascii=False), encoding="utf-8")
    return path


def read_aed(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    out = []
    for f in data["features"]:
        if not f.get("geometry"):
            continue
        lng, lat = f["geometry"]["coordinates"][:2]
        if km(lng, lat) > RADIUS_KM:
            continue
        p = f["properties"]
        props = {"name": p.get("施設名称") or "", "place": p.get("設置場所") or "",
                 "addr": f"{p.get('市区町村') or ''}{p.get('住所') or ''}",
                 "days": p.get("利用可能日") or "", "hours": p.get("利用可能時間") or "",
                 "pad": p.get("パッドの種類") or ""}
        out.append(point(lng, lat, {k: v for k, v in props.items() if v}))
    return out, data.get("fetched", "")


def main():
    offline = "--offline" in sys.argv
    hospitals = read_mhlw("01-1_hospital_facility_info.zip", "病院") + read_mhlw("02-1_clinic_facility_info.zip", "診療所")
    aed_path = RAW / "AED" / "saitama_aed.geojson"
    if not offline:
        fetch_saitama_aed()
    aed, fetched = read_aed(aed_path)
    kashiwa, kstat = [], {}
    if (RAW / "AED" / "kashiwa" / "kashiwa_aed.csv").exists():
        kashiwa, kstat = kashiwa_aed.build(RAW / "AED" / "kashiwa", ROOT / "data/static/shelters/12.geojson", hospitals)
        aed += kashiwa

    OUT.mkdir(parents=True, exist_ok=True)
    for name, feats in [("hospitals", hospitals), ("aed", aed)]:
        (OUT / f"{name}.geojson").write_text(
            json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8")
    meta = {
        "hospitals": {
            "count": {k: sum(1 for f in hospitals if f["properties"]["kind"] == k) for k in ("病院", "診療所")},
            "date": MHLW_DATE,
            "source": "厚生労働省「医療情報ネットのオープンデータ」（施設票）を加工して作成",
            "url": "https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html",
        },
        "aed": {
            "count": len(aed),
            "date": fetched,
            "source": "「AED設置施設」（埼玉県GIS オープンデータカタログ）を加工して作成",
            "url": "https://portal-pref-saitama.hub.arcgis.com/datasets/63cb7f3658e34b46b70e65d47d606f10",
            "kashiwa": {**kashiwa_aed.AED_SOURCE, "count": len(kashiwa), "total": sum(s["施設"] for s in kstat.values()),
                        "date": KASHIWA_AED_DATE},
        },
        "radiusKm": RADIUS_KM,
    }
    (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"病院 {meta['hospitals']['count']['病院']}・診療所 {meta['hospitals']['count']['診療所']}・AED {len(aed)} 件"
          f" → {OUT.relative_to(ROOT)}")
    for kubun, s in kstat.items():
        print(f"   柏市 AED {kubun}：{s['施設']} 施設（{s['台']} 台）のうち {s['地図に載せた施設']} 施設（{s['地図に載せた台']} 台）を地図に載せた")


if __name__ == "__main__":
    main()

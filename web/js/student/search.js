// 避難所の検索（課題 2・課題 3）
//
// 「範囲」（area）とは
//   検索したい場所を表す多角形です。GeoJSON の Feature で、次のどちらかです。
//     ・市区町村の範囲を 5 km などだけ広げたもの
//     ・現在地を中心とした半径 5 km などの円
//
// 使える部品（geo.js より）
//   bboxOf(area)             : 範囲を囲む四角形 [最小経度, 最小緯度, 最大経度, 最大緯度]
//   bboxesOverlap(a, b)      : 四角形 a と b が重なっていれば true
//   isInside(coordinates, area) : 点 [経度, 緯度] が範囲の中なら true
//
// 避難所 1 件（Feature）の形
//   {
//     type: "Feature",
//     geometry: { type: "Point", coordinates: [経度, 緯度] },
//     properties: { id, ids, name, address, prefCode: "12", cityCode: "12217", pref, city,
//                   shelter, emergency, flood, hazards, target, note }
//   }

import { bboxOf, bboxesOverlap, isInside } from "../geo.js";

// =====================================================================
// 課題 2  範囲にかかる都道府県を調べる                     難易度 ★★☆☆☆
// =====================================================================
//
// 避難所のデータは都道府県ごとのファイルに分かれています。
// 範囲が県境をまたぐと、2 つ以上の県のファイルを読み込む必要があります
// （例：柏市の周辺 10 km → 千葉県と茨城県、埼玉県）。
// 範囲にかかる都道府県のコードを、重複なしの配列で返してください。
//
// 引数
//   area    : 範囲（上の説明を参照）
//   regions : data/static/regions.json の中身。regions.cities の各要素は
//             bbox: [最小経度, 最小緯度, 最大経度, 最大緯度] と prefCode を持っています。
// 戻り値
//   都道府県コードの配列　例：["12", "08", "11"]
//
// ヒント
//   1. bboxOf(area) で範囲を囲む四角形を求める
//   2. regions.cities の中から、bbox がその四角形と重なる市区町村を filter で選ぶ
//   3. 選んだ市区町村の prefCode を集め、new Set(...) で重複を取り除き、配列に戻す
//
// 確認方法：test.html の「課題 2」がすべて ✅ になれば完成です。
// =====================================================================

export function findPrefectures(area, regions) {
  const box = bboxOf(area);
  const codes = regions.cities.filter((c) => bboxesOverlap(c.bbox, box)).map((c) => c.prefCode);
  return [...new Set(codes)];
}

// =====================================================================
// 課題 3  範囲の中にある避難所だけを選ぶ                     難易度 ★★☆☆☆
// =====================================================================
//
// 引数
//   shelters : 避難所（Feature）の配列。課題 2 で選んだ都道府県の避難所すべて
//   area     : 範囲
// 戻り値
//   範囲の中にある避難所（Feature）の配列
//
// ヒント
//   filter を使い、isInside(避難所.geometry.coordinates, area) が true のものだけを残す
//
// 確認方法：test.html の「課題 3」がすべて ✅ になれば完成です。
// =====================================================================

export function filterInArea(shelters, area) {
  return shelters.filter((f) => isInside(f.geometry.coordinates, area));
}

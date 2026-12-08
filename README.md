# 避難所マップ（disaster-info-map）

都道府県・市区町村を選ぶか現在地から、周辺の避難所を地図に表示する Web アプリです（試作版）。
今後、洪水ハザードマップや雨量の情報を加え、オフラインでも使えるアプリ（PWA）にする予定です。

- アプリ（GitHub Pages）：https://shao-ru.github.io/disaster-info-map/web/
- リポジトリ：https://github.com/shao-ru/disaster-info-map
- 参加する人へ：[参加ガイド](doc/参加ガイド.md) ／ [しくみの説明](doc/しくみの説明.md) ／ [避難所の調査と写真（データ更新の手順）](doc/避難所の調査と写真.md)

## 自分の PC で動かす

[uv](https://docs.astral.sh/uv/) をインストールしてから、このフォルダーで：

```
uv run ./code/serve.py
```

ブラウザーで http://localhost:8000/web/ を開きます。

## フォルダー

| フォルダー | 中身 |
|---|---|
| `web/` | アプリ（HTML・JavaScript） |
| `data/static/` | アプリが読み込むデータ（処理済み） |
| `code/` | データを作る Python スクリプト |
| `doc/` | 説明書 |

## 出典

- 避難所：[国土地理院「指定緊急避難場所・指定避難所データ」](https://www.gsi.go.jp/bousaichiri/hinanbasho.html)を加工して作成
- 市区町村の境界：[政府統計の総合窓口（e-Stat）「2020 年国勢調査 小地域（町丁・字等）境界データ」](https://www.e-stat.go.jp/gis)を加工して作成
- 洪水の浸水深：[国土数値情報「洪水浸水想定区域（1次メッシュ単位）」（国土交通省）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A31b-2025.html)を加工して作成
- 気象観測所・雨量など：[気象庁](https://www.jma.go.jp/)（アメダスの観測値、[過去の気象データ検索](https://www.data.jma.go.jp/stats/etrn/)）
- 背景地図：[地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)
- 天気予報：[Open-Meteo](https://open-meteo.com/)（CC BY 4.0）
- 病院・診療所：[厚生労働省「医療情報ネットのオープンデータ」](https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/kenkou_iryou/iryou/newpage_43373.html)を加工して作成
- AED（埼玉県）：[「AED設置施設」（埼玉県GIS オープンデータカタログ）](https://portal-pref-saitama.hub.arcgis.com/datasets/63cb7f3658e34b46b70e65d47d606f10)を加工して作成
- AED（柏市）：[柏市オープンデータ「AED設置場所」](https://www.city.kashiwa.lg.jp/kyukyu/shiseijoho/jouhoukoukai/opendate/aed.html)を加工して作成（施設名だけのため、名前で結びつけて位置を付けた。位置がずれていたり、載っていない AED がある）

全体の一覧（ライセンス・取り方つき）は [doc/データの出典.md](doc/データの出典.md) を見てください。

このアプリの情報は参考用です。実際の避難は、お住まいの市区町村の情報と現地の状況に従ってください。

## ライセンス

研究・教育など、**営利を目的としない利用** に限り、自由に使えます。営利目的での利用はできません。

| 対象 | ライセンス |
|---|---|
| プログラム（`web/`、`code/` など） | [PolyForm Noncommercial License 1.0.0](LICENSE) |
| 説明書（`doc/`、各 README） | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja)（表示 − 非営利） |
| データ（`data/static/`） | 元データ（国土地理院・e-Stat・国土数値情報・気象庁）の利用規約に従います。上の「出典」を表示してください |

このリポジトリに Pull Request を出した人は、その内容を上と同じライセンスで公開することに同意したものとします。


# ギフト対応 アップデート計画（フェーズ1: 調査・計画）

作成日: 2026-12-11
対象ブランチ: `develop`（コード変更なし。本書の作成のみ）

---

## 0. サマリ

- ニコニコ動画のギフト履歴は、現在広告履歴の取得に使っている **ニコニ貢献（koken）API と同じ系統・同じ形のエンドポイント**
  `https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/{videoId}/histories` から、ログインなしで取得できることを実測で確認した（2026-12-11）。
- レスポンスの形は広告履歴とほぼ同じ（`nextCount` / `totalPoint` / `histories[]`）。違いは `itemName`（ギフト名）があること、期間（`startedAt`/`endedAt`）の代わりに `publishedAt` があること、`isCurrentlyAdvertising` がないこと。
- **推奨案**: 広告履歴と同じ作りの新エンドポイント `GET /api/video/gift-history` を追加する（継続カーソル方式・KVキャッシュ・40ページ上限）。フロントでは広告履歴と並列に取得し、「広告主 / ギフト送信者 / 両方」を切り替えて同じ整形ロジックで表示する。
- 既存の `nicoad-history` には手を入れない。既存のAPI契約（COM-3: 未知フィールド禁止）を壊さず、サブリクエスト上限50回/リクエストもエンドポイントごとに守れるため。

---

## 1. 現行アプリの解釈

### 1.1 何をするアプリか

ニコニコ動画の動画ID/URLを入力すると、その動画に**ニコニ広告**をした人（広告主）の名前を取得し、敬称・区切り文字・表示順・1行の文字数を指定して整形したテキストを表示・コピーできるツール。投稿者が動画の概要欄などで広告主へ感謝を伝えるときに使う（`README.md`）。

### 1.2 構成

| レイヤ | 場所 | 役割 |
|---|---|---|
| フロントエンド | `frontend/`（React + React Router + Vite） | 動画検索、広告主リストの整形・表示・コピー、投稿者IDの保存（localStorage）、GA4計測。ビルド成果物は Workers Static Assets として同じWorkerから配信する（SPAフォールバック） |
| バックエンド | `workers/`（Cloudflare Workers + Hono） | `/api/*` のみを処理。ニコニコから取得したデータを整形してJSONで返す。Workers KV に TTL 付きでキャッシュする |
| 仕様 | `docs/` | `WORKERS_API_SPEC.md`（API仕様・EARS記法）、`FRONTEND_REQUIREMENTS.md`（フロント要件・EARS記法）、`PHASE0_SPIKE_RESULTS.md`（ニコニコ側APIの実測結果）、`CLOUDFLARE_MIGRATION.md`（移行計画） |

制約として、Workers **無料プラン**を前提にしている：サブリクエスト50回/リクエスト、CPU 10ms/リクエスト、KV書き込み1,000回/日。

### 1.3 データの取得方法

| API | 取得元 | 取得内容 | 実装 |
|---|---|---|---|
| `GET /api/video/info` | watchページ `https://www.nicovideo.jp/watch/{videoId}` の HTML | `og:title`・`og:image`・JSON-LD の `author.url` から取ったタイトル・サムネイル・投稿者ID。HTMLRewriter でストリーミング処理する | `workers/src/nico/watchPage.ts` |
| `GET /api/video/nicoad-history` | koken API `https://api.koken.nicovideo.jp/v1/userperspective/contents/nicoad/video/{videoId}/histories?limit=100[&offsetId=]` | 広告履歴（`supporterName`, `supporterId`, `point`, `contribution`, `startedAt`, `endedAt`）。カーソル方式で1リクエスト最大40ページを集め、続きがある場合は `nextOffsetId` を返す | `workers/src/nico/nicoad.ts` |
| `GET /api/user/videos` | nvapi `https://nvapi.nicovideo.jp/v3/users/{userId}/videos` | 投稿動画一覧（`X-Frontend-Id: 6` が必須） | `workers/src/nico/nvapi.ts` |

共通事項：

- Chrome 相当の User-Agent が必須（`workers/src/nico/http.ts`）。
- キャッシュは `workers/src/cache.ts` の `withCache()` に共通化してある。キー例は `nicoad-history:{videoId}:{offsetId|start}`。
- ルーティングとバリデーションは `workers/src/app.ts`。

### 1.4 処理の流れ（広告主リストページ）

1. `HomePage`/`VideoSearchForm` で動画ID/URLを入力 → `videoIdExtractor.ts` でIDを抽出 → `/advertisers/:videoId` へ遷移する。
2. `AdvertisersPage.tsx` が `fetchVideoInfo` と `fetchNicoadHistory`（`frontend/src/lib/api.ts`）を**並列に**呼ぶ。
   `fetchNicoadHistory` は `nextOffsetId` がある間ループする（最大25回）。`cachedAt` は全体の最古値、`fromCache` は全体のANDで集約する（FE-070a / FE-077c）。
3. 取得した `advertiserName` の配列を `formatAdvertiserList()`（`frontend/src/lib/formatAdvertiserList.ts`）で整形する（表示形式・敬称・区切り文字・1行の文字数）。
4. 広告件数と総貢献度（`contribution` の合計）を表示し、整形済みテキストをクリップボードへコピーできる。

### 1.5 テストの構成

- `workers/test/*.test.ts`: `@cloudflare/vitest-pool-workers` を使い、workerd 上で `mockNicoFetch` によるルーティング式fetchモックで動かす。テスト名の先頭に要件IDを付ける（例: `AH-1: ...`）。
- `frontend/test/*.test.ts`: ロジック層（API層・整形・ID抽出・localStorage）のユニットテスト。
- `workers/scripts/contract-check.mjs`: 旧環境との互換性を確かめる手動のコントラクトテスト。

---

## 2. ニコニコ「ギフト」の調査結果

### 2.1 機能の概要

| 項目 | 内容 | 出典 |
|---|---|---|
| 機能 | 視聴者が**ニコニコポイント**で（またはギフトチケットで）ギフトを贈る機能。演出付きのアイテム（例: 「感謝」「最高」「シークレットにゃんこ」）を選んで贈る | [ヘルプ: ギフト（動画）を贈る方法](https://qa.nicovideo.jp/faq/show/18710), [ヘルプ: ギフトチケット](https://qa.nicovideo.jp/faq/show/12676) |
| 導入時期 | 生放送は2019年4月、動画は2021年10月13日から（それ以前に投稿された動画にも贈れる） | [AV Watch 2021-10-11](https://av.watch.impress.co.jp/docs/news/1357434.html), [AV Watch 2019-07-25](https://av.watch.impress.co.jp/docs/news/1198209.html) |
| 誰が誰に | 視聴者 → 動画投稿者・生放送の放送者。**匿名で贈ることもできる**（「匿名にする」をON） | [ヘルプ 18710](https://qa.nicovideo.jp/faq/show/18710) |
| 受け取る側 | クリエイター奨励プログラムに登録した作品には、ギフトのポイントに応じた奨励スコアが加算される | [AV Watch 2021-10-11](https://av.watch.impress.co.jp/docs/news/1357434.html), [クリエイター奨励プログラム](https://commons.nicovideo.jp/cpp/about/) |
| ニコニ広告との関係 | どちらも「**ニコニ貢献**」の仕組みに含まれる。貢献度は、広告なら投入ポイント・表示回数・クリック回数、ギフトなら贈ったときの投入ポイントで決まる | [ヘルプ: 貢献度とは](https://qa.nicovideo.jp/faq/show/9767), [ヘルプ: ニコニ貢献カテゴリ](https://qa.nicovideo.jp/category/show/441) |
| 現在の提供状況 | 2026-12-11時点で sm9 に2026年付のギフト履歴（例: 「2026年賀状」「ニコ動アワード無料投票ギフト」）があり、**動画ギフトは現役**と判断できる | 下記 2.2 の実測 |

### 2.2 プログラムから取得する手段（2026-12-11 実測）

#### 手段A: koken ギフト履歴API（推奨）

```
GET https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/{videoId}/histories?limit=100[&offsetId={id}]
```

- 認証は不要。広告APIと同じホスト・同じパス体系（`nicoad` → `gift` に置き換えるだけ）。
- レスポンス:
  ```json
  {"meta":{"status":200},
   "data":{"nextCount":0,"totalPoint":38200,
     "histories":[{"id":273984092,"supporterId":123,"supporterName":"…",
       "supporterThumbnailUrl":"…","itemName":"ニコ動アワード無料投票ギフト",
       "itemThumbnailUrl":"…","point":0,"contribution":0,"publishedAt":1796086348}]}}
  ```
- 実測で分かったこと（sm9）:
  - 1ページ（`limit=100`）で78件、`nextCount: 0`、`point` の合計は `totalPoint`（38200）と一致した。`id` は降順（新しい順）。
  - **匿名・退会ユーザーは `supporterId` のキー自体がない**（`null` ではない）。`supporterName` は「名無し」（匿名）または「もういません」（退会と推測）になる。
  - `point: 0` の無料ギフトがある（例: 「ニコ動アワード無料投票ギフト」、6件）。
  - 最後の `id` を `offsetId` に渡すと空ページが返る（終端の挙動は広告APIと同じ）。
  - 存在しない動画（`sm999999999999`）とチャンネル動画（`so38016254`）は、どちらも **200 + 空リスト**（広告APIと同じ。AH-6相当）。
  - `limit=101` は **400**。上限は100。
  - 生放送版 `…/contents/gift/live/{lvID}/histories` も存在し、200を返す（`data` に `showTimeBeginAt` が追加される）。広告版 `…/contents/nicoad/live/{lvID}/histories` も同様。
- **未検証**: 100件を超えるギフトがある動画で、`offsetId` による2ページ目が正しく返ること（sm9は1ページで終わったため）。広告APIと同じ実装だと推測しているが、実装の前にスパイクで確認する（§5 の T0）。

#### 手段B: ギフト/貢献ランキングAPI

```
GET https://api.gift.nicovideo.jp/v1/contents/video/{videoId}/ranking/contribution[?limit=N]
```

- 200 JSON。`data`: `contentId`, `contentType`, `contentTotalContribution`, `count`, `ranking[]`（`userId`, `advertiserName`, `totalContribution`, `rank`, `userPageUrl`, `thumbnailUrl`, `ownerReward{…}`）。
- ユーザーごとに合計した**貢献度ランキング**。省略時は上位5件、`limit=50` で50件。ページングはない。
- sm9 の `contentTotalContribution`（32,898,259）は、ギフト単体の `totalPoint`（38,200）よりはるかに大きい。**広告とギフトを合計した貢献度**と推測される（未検証）。ギフト送信者だけの一覧には使えない。

#### 手段C: 公開Webページのスクレイピング（不採用）

- `https://koken.nicovideo.jp/`、`https://gift.nicovideo.jp/`（`nicoad.nicovideo.jp/gift` からの301リダイレクト先）は、どちらも JavaScript で描画するSPAで、HTMLの本文にはデータがない。スクレイピングにはヘッドレスブラウザが必要になり、Workers 無料プランでは現実的でない。

#### 手段D: 公式の公開API

- ギフトについての公式ドキュメント・公開APIは見つからなかった。koken API も現行の広告取得と同じく**非公式**（ニコニコWeb本体が内部で使っているAPI）。仕様変更のリスクは今の広告取得と同じ水準。

### 2.3 広告主データとギフトデータの比較

| 観点 | ニコニ広告（現行） | ギフト |
|---|---|---|
| エンドポイント | `…/contents/nicoad/video/{id}/histories` | `…/contents/gift/video/{id}/histories` |
| ページング | `limit≤100` + `offsetId`（最後の`id`）、`nextCount<=0` で終わり | 同じ（2ページ目以降は未検証） |
| 送り手 | `supporterId` / `supporterName` | 同じ。匿名・退会時は `supporterId` のキーがなく、名前は「名無し」/「もういません」 |
| 金額 | `point`（投入ポイント）、`contribution`（貢献度。表示回数などで増える） | `point` = `contribution`（ギフトは投入ポイントがそのまま貢献度）。0ptの無料ギフトがある |
| 時刻 | `startedAt` / `endedAt`（広告の期間） | `publishedAt`（贈った時刻） |
| 固有フィールド | `isCurrentlyAdvertising` | `itemName`, `itemThumbnailUrl` |
| 件数の規模 | sm9 では8,000件以上 | sm9 で78件。広告より桁違いに少ない傾向（推測） |
| 存在しないID | 200 + 空 | 200 + 空 |
| 1人が複数回 | ある（「同じ名前をまとめる」で対応） | ある（同じ） |
| 感謝リストでの扱い | 「◯◯様、△△様…」 | 同じ形式で使える。ただし匿名「名無し」と無料ギフトの扱いは決める必要がある |

**結論**: 構造がほぼ同じなので、バックエンドは `nicoad.ts` の実装をほぼそのまま流用できる。フロントの整形ロジック（`formatAdvertiserList`）は名前の配列を受け取るだけなので、変更なしで再利用できる。

---

## 3. 方式の比較と推奨案

### 3.1 バックエンドAPIの設計

| 案 | 内容 | 長所 | 短所 |
|---|---|---|---|
| **案1（推奨）: 別エンドポイント** `GET /api/video/gift-history` | `nicoad-history` と同じ契約（`videoId`/`offsetId`/`refresh`、`nextOffsetId` カーソル、KVキャッシュ） | 既存の契約・テストに影響しない。サブリクエスト上限（40ページ）をエンドポイントごとに確保できる。フロントで並列に取得できる | エンドポイントが1つ増え、KVの書き込み回数が増える（§3.3） |
| 案2: 既存エンドポイントに `type=nicoad\|gift` パラメータを追加 | パスは共通、取得先だけ切り替える | ルーティングの追加が少ない | キャッシュキー・テスト・仕様IDが混ざる。レスポンスのスキーマが種類によって変わるため COM-3 の厳密な検証が複雑になる |
| 案3: 広告とギフトを1レスポンスに統合 | `{ histories, gifts }` | フロントの呼び出しが1回で済む | 2系統のカーソルを1つのレスポンスで扱うことになり複雑。40ページの予算を2系統で分け合う。既存の契約（COM-3）を壊す |
| 案4: ランキングAPI（手段B）を使う | 上位N件をユーザーごとに合計して表示 | 1リクエストで済む | ギフト単体ではない（広告と合算と推測）。全件は取れない。感謝リストの用途に合わない |

→ **案1を採用**。理由: (1) 既存の `fetchNicoadHistoryChunk` をそのまま流用できる、(2) 既存の契約とテストへの影響がない、(3) 無料プランの制約を各エンドポイントで個別に守れる。

### 3.2 フロントエンドの表示設計

| 案 | 内容 | 評価 |
|---|---|---|
| **案F1（推奨）: 同じページで対象を切り替え** | `/advertisers/:videoId` で広告とギフトを並列に取得し、表示設定に「対象: 広告主 / ギフト送信者 / 両方」を追加する。整形・コピーは今のUIをそのまま使う | 既存の利用者の導線（URL）を変えずに済む。「両方」を選べば感謝リストを一度で作れる |
| 案F2: 別ページ `/gifts/:videoId` | ギフト専用のページ | 実装は分けやすいが、検索フォームの遷移先・UI・計測が二重になる |
| 案F3: 同じページに2つのセクションを並べる | 広告主リストとギフト送信者リストを別々のカードで表示 | 「両方を1つのリストに」という使い方に対応できない |

→ **案F1を推奨**（既定値は「広告主」にして、今の挙動を保つ。「両方」の既定化はオーナーの判断次第）。

「両方」を選んだときの結合順の候補:

- (a) 広告主 → ギフト送信者の順に連結する（実装が単純。推奨）
- (b) 時刻で混ぜて並べる（広告は `startedAt`、ギフトは `publishedAt`。今のAPIはフロントに時刻を渡していないため、型の拡張が必要）

### 3.3 無料プラン制約への影響

- サブリクエスト: エンドポイントが別なので、どちらも最大40ページ + KV ≤ 42回のまま。
- KV書き込み: ページを1回表示するたびに、キャッシュミス時の書き込みが最大2回 → 3回に増える（info + nicoad + gift）。1日1,000回の上限に余裕があるかは、デプロイ後に Cloudflare ダッシュボードで現在の書き込み数を確認する（オーナーへの確認事項 Q6）。
  - 書き込み削減策の候補: ギフトが0件の結果はTTLを短くしてでもキャッシュする（0件動画が多いと推測されるため、読み取りヒットで外部アクセスを減らせる）。逆に書き込みを減らすなら、ギフトのTTLを延ばす。
- ギフトの件数は広告より少ないので、多くの場合は1ページ（外部fetch 1回）で終わる見込み。

---

## 4. 必要な変更の洗い出し

### 4.1 バックエンド（`workers/`）

| ファイル | 変更内容 |
|---|---|
| `workers/src/nico/gift.ts`（新規） | `fetchGiftHistoryChunk(videoId, offsetId)`。`nicoad.ts` と同じループ（最大40ページ、10〜100msのランダム遅延、`nextCount<=0` または空ページで終了）。取得先URLは `…/contents/gift/video/{id}/histories?limit=100` |
| `workers/src/nico/nicoad.ts` | （任意のリファクタ）ページングループを `kokenPaging.ts` のような汎用関数に切り出し、nicoad と gift で共有する。変更範囲を小さくするなら、最初は複製でもよい |
| `workers/src/cache.ts` | `GIFT_HISTORY_TTL_SECONDS` を追加（初期値は3600。0件結果の扱いは §3.3） |
| `workers/src/app.ts` | `GET /api/video/gift-history` を追加。バリデーションは AH-7/AH-8 と同じ（`VIDEO_ID_PATTERN`, `POSITIVE_INT_PATTERN`）。キャッシュキーは `gift-history:{videoId}:{offsetId\|start}` |
| 型定義 `GiftHistoryItem` | 下記レスポンス案。COM-3（未知フィールド禁止）に従い、最初に返すフィールドを確定させる |

レスポンス案（`GET /api/video/gift-history`）:

```json
{
  "histories": [
    {
      "supporterName": "送信者名",
      "giftHistoryId": 273984092,
      "itemName": "感謝",
      "point": 100,
      "contribution": 100,
      "publishedAt": 1796086348,
      "userId": 12345
    }
  ],
  "cachedAt": "2026-12-11T00:00:00Z",
  "fromCache": false,
  "nextOffsetId": 115769436
}
```

- `userId` は、元のレスポンスに `supporterId` のキーがない場合に `null`。
- 広告側の命名（`advertiserName`）に揃えるか、ギフト側の意味（`supporterName`）にするかは Q3 で確認する。本計画では、意味が正確な `supporterName` を提案する。

### 4.2 フロントエンド（`frontend/`）

| ファイル | 変更内容 |
|---|---|
| `frontend/src/lib/api.ts` | `GiftHistoryItem` / `GiftHistoryResult` 型と `fetchGiftHistory()` を追加。`fetchNicoadHistory` の継続ループ（最大25回、`refresh` の引き継ぎ、最古の `cachedAt`、`fromCache` のAND）を共通化し、両方から使う |
| `frontend/src/pages/AdvertisersPage.tsx` | 3つのAPIを並列に取得する（FE-070 の拡張）。表示設定に「対象」セレクトを追加する。件数・合計の表示をギフト用にも出す（例: 「ギフト件数」「ギフト総ポイント」）。キャッシュ表示（`cacheDisplay`）を3つのソースに対応させる |
| `frontend/src/lib/formatAdvertiserList.ts` | 整形アルゴリズムは変更しない。対象（広告/ギフト/両方）から名前配列を組み立てる純粋関数（例: `selectSupporterNames()`）を追加する。無料ギフト・匿名を除外するオプションを入れるならここに置く |
| `frontend/index.html` / ページ文言 | タイトル・説明文に「ギフト」を追記する（OGP・`<title>` を変えるかは Q7） |
| `frontend/src/lib/analytics.ts` | （任意）対象の切り替えをイベントとして計測する |

エラー処理の方針: ギフトの取得が失敗しても、広告主リストは表示し続ける（今の FE-073 の「; 」連結表示に入れる）。ギフトAPIの404は発生しない想定（200 + 空）。

### 4.3 ドキュメント

- `docs/WORKERS_API_SPEC.md`: 新しい節「ギフト履歴 `GET /api/video/gift-history`（GH-1〜GH-8）」を AH-* にならって追加し、用語の「ニコニコ」に koken ギフトAPIを加える。CA-1 / CA-5 にギフトのTTLとキーを追記し、§8 テスト対応表を更新する。
- `docs/FRONTEND_REQUIREMENTS.md`: FE-070 / FE-077 系を「3ソース」に拡張する。表示設定に「対象」（FE-098 など）を追加する。付録D にギフトを含むテストベクタを追加し、付録F を更新する。
- `docs/PHASE0_SPIKE_RESULTS.md`（または新しく `GIFT_SPIKE_RESULTS.md`）: §2.2 の実測結果を記録する。
- `README.md`: 機能説明・API一覧・アーキテクチャ図に「ギフト」を追記する。

### 4.4 テスト

| 種別 | 追加内容 |
|---|---|
| `workers/test/helpers.ts` | `giftRoute(videoId, count)` モック（`publishedAt`/`itemName` 入り。匿名のときは `supporterId` のキーを省略） |
| `workers/test/gift-history.test.ts`（新規） | GH-1 複数ページの結合とフィールド対応 / GH-2 40ページ上限と `nextOffsetId` / GH-3 終端で `nextOffsetId` を含まない / GH-4 `offsetId` から再開 / GH-5 ページ間の遅延 / GH-6 存在しない動画は200 + 空 / GH-7・8 400のバリデーション / 匿名で `userId: null` / COM-1 User-Agent / COM-3 キー集合の厳密一致 / COM-4 上流エラーで500 |
| `workers/test/cache.test.ts` | ギフトのキー粒度・TTL |
| `frontend/test/api.test.ts` | `fetchGiftHistory` のループ・refresh・25回打ち切り・cachedAt/fromCache の集約 |
| `frontend/test/formatAdvertiserList.test.ts`（または新規 `selectSupporterNames.test.ts`） | 対象切り替え（広告/ギフト/両方）、結合順、匿名・0ptの除外オプション |
| `workers/scripts/contract-check.mjs` | 旧環境にはギフトAPIがないため互換比較の対象外。代わりに、実エンドポイントへの疎通スモーク（手動）を追加するか検討する |

---

## 5. 実装ステップ案（フェーズ2以降）

| # | 作業 | 成果物 |
|---|---|---|
| T0 | **スパイク**: 100件を超えるギフトがある動画で `offsetId` によるページングを確認する。Cloudflareのエッジから koken ギフトAPIに届くかも確認する。匿名・退会の判別方法を確認する | 実測記録（docs） |
| T1 | 仕様書の更新（WORKERS_API_SPEC GH-*, FRONTEND_REQUIREMENTS）。オーナー確認事項の反映 | docs の差分 |
| T2 | テスト先行で workers の `gift-history` を実装する（ページングの共通化を含む） | `gift.ts`, `app.ts`, テスト |
| T3 | フロントのAPI層とロジック層を実装する（テスト先行） | `api.ts`, 名前選択ロジック, テスト |
| T4 | `AdvertisersPage` のUI拡張（対象切り替え・件数表示・キャッシュ表示） | UI |
| T5 | `pnpm ci:build`、`wrangler dev` で実データ（sm9 など）を目視確認 | 動作確認 |
| T6 | README の更新、PR作成 → develop → main（自動デプロイ）。デプロイ後にKV書き込み数を観測する | リリース |

---

## 6. 未確定事項・オーナーに確認すべき点

| # | 確認事項 | 計画上の仮定 |
|---|---|---|
| Q1 | 表示方法: 同じページで「広告主 / ギフト送信者 / 両方」を切り替える案（F1）でよいか。「両方」を既定にするか | F1、既定は「広告主」（今の挙動を維持） |
| Q2 | 「両方」のときの並び順: 広告→ギフトの連結でよいか、時刻で混ぜて並べるか | 連結 |
| Q3 | APIのフィールド名: ギフトでも `advertiserName` に揃えるか、`supporterName` にするか | `supporterName` |
| Q4 | **匿名（「名無し」）・退会（「もういません」）の送り主**をリストに含めるか。広告の現行仕様（名前をそのまま出す）に合わせるか、除外オプションを付けるか | 現行に合わせてそのまま含め、除外オプションは任意 |
| Q5 | **0ptの無料ギフト**（例: ニコ動アワード無料投票ギフト）の送り主を含めるか | 含める + 「0ptを除外」オプション |
| Q6 | KV書き込みの増加（1表示あたり最大3回）は許容できるか。現在の1日の書き込み数に余裕はあるか | 許容（デプロイ後に観測） |
| Q7 | サイト名・ページタイトル・OGPに「ギフト」を入れるか（`/advertisers/` のURLは変えない想定） | 説明文だけ追記 |
| Q8 | **生放送（lv）への対応**は今回の範囲に入れるか。koken には `…/gift/live/{lv}/histories` と `…/nicoad/live/{lv}/histories` があるが、今の動画情報取得（watchページ）は動画専用 | 範囲外（将来のフェーズ） |
| Q9 | ギフト名（`itemName`）やポイントをリストに出したいか（例: 「◯◯様（感謝）」） | 出さない（APIでは返し、UI表示は将来対応） |
| Q10 | ランキングAPI（手段B、上位N名・広告とギフトの合算と推測）を「貢献ランキング上位」表示に使いたいか | 使わない |

技術的に未検証のこと:

- ギフト履歴の2ページ目以降の `offsetId` の挙動（T0で確認）。
- Cloudflare のエッジIPから koken ギフトAPIに届くか（広告APIでは確認済みなので、同じホストとして問題ない見込み）。
- 「もういません」が退会ユーザーを意味するのか（推測）。
- ランキングAPIの `contentTotalContribution` が広告とギフトの合算なのか（推測）。
- koken API は非公式なので、予告なく仕様が変わる可能性がある（今の広告取得と同じリスク）。

---

## 7. 出典

調査日: 2026-12-11

**実測したエンドポイント**（web-fetch で取得）:
- https://api.koken.nicovideo.jp/v1/userperspective/contents/nicoad/video/sm9/histories?limit=2
- https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/sm9/histories?limit=100
- https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/sm9/histories?limit=100&offsetId=115769436
- https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/sm999999999999/histories?limit=2
- https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/so38016254/histories?limit=2
- https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/sm9/histories?limit=101 （400）
- https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/live/lv345678901/histories?limit=2
- https://api.koken.nicovideo.jp/v1/userperspective/contents/nicoad/live/lv345678901/histories?limit=2
- https://api.gift.nicovideo.jp/v1/contents/video/sm9/ranking/contribution
- https://api.gift.nicovideo.jp/v1/contents/video/sm9/ranking/contribution?limit=50
- https://koken.nicovideo.jp/ ・ https://gift.nicovideo.jp/ （JavaScriptで描画するSPA。本文にデータなし）

**公式ヘルプ・報道**:
- ニコニコヘルプ「ギフト（動画）を贈る方法」 https://qa.nicovideo.jp/faq/show/18710
- ニコニコヘルプ「ギフトチケット」 https://qa.nicovideo.jp/faq/show/12676
- ニコニコヘルプ「貢献度とは」 https://qa.nicovideo.jp/faq/show/9767
- ニコニコヘルプ「貢献成績」 https://qa.nicovideo.jp/faq/show/9768
- ニコニコヘルプ「ニコニ貢献」カテゴリ https://qa.nicovideo.jp/category/show/441
- クリエイター奨励プログラム https://commons.nicovideo.jp/cpp/about/
- AV Watch「ニコニコ動画にギフト機能」（2021-10-11） https://av.watch.impress.co.jp/docs/news/1357434.html
- AV Watch「nicocasアプリがニコニコ生放送アプリに新生。一般会員がギフトでプレミアム会員化」（2019-07-25） https://av.watch.impress.co.jp/docs/news/1198209.html

**取得できなかったもの**: ニコニコ大百科「ギフト」「ニコニ貢献」（403）。

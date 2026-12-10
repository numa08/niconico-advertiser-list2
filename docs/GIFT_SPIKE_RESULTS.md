# ギフト対応スパイク検証結果（T0）

実施日: 2026-12-11
実施環境: ローカル（Node.js 24 の `fetch` で直接アクセス。Chrome 相当の User-Agent を付与）
関連: [PLAN-gift.md](../PLAN-gift.md)、[WORKERS_API_SPEC.md](./WORKERS_API_SPEC.md) §3a（GH）

## 結果サマリ

| 検証項目 | 結果 | 備考 |
|---|---|---|
| koken ギフト履歴API（`…/contents/gift/video/{id}/histories`） | ✅ | ログイン不要。User-Agent 付きで 200 |
| `offsetId` によるカーソルページング | ✅ | sm46691366（190件）で2ページ目を取得。重複・欠落なし |
| `nextCount` の意味 | ✅ | **カーソル以降の残件数**（1ページ目で 90 → 2ページ目の件数 90 と一致） |
| 終端の判定 | ✅ | 最終ページで `nextCount: 0`。終端以降を `offsetId` で取得すると空ページ |
| `limit` の上限 | ✅ | 100。`limit=101` は HTTP 400 |
| 存在しない動画 / チャンネル動画（so） | ✅ | どちらも 200 + 空リスト（広告APIと同じ） |
| 匿名・退会ユーザー | ✅ | `supporterId` キー自体が**欠落**（`null` ではない）。`supporterName` は「名無し」または「もういません」 |
| Cloudflare 実エッジからの疎通 | 未実施 | 広告APIと同一ホスト（`api.koken.nicovideo.jp`）で、エッジからの疎通はフェーズ0で確認済み。リリース後に観測する |

## 詳細

### 1. エンドポイントとレスポンス

```
GET https://api.koken.nicovideo.jp/v1/userperspective/contents/gift/video/{videoId}/histories?limit=100[&offsetId={id}]
```

```json
{
  "meta": { "status": 200 },
  "data": {
    "nextCount": 90,
    "totalPoint": 5100,
    "histories": [
      {
        "id": 273984092,
        "supporterId": 123,
        "supporterName": "…",
        "supporterThumbnailUrl": "…",
        "itemName": "感謝",
        "itemThumbnailUrl": "…",
        "point": 100,
        "contribution": 100,
        "publishedAt": 1796086348
      }
    ]
  }
}
```

- `id` は降順（新しい順）。
- `point` の合計は `totalPoint` と一致する（sm9: 78件で 38,200、sm46691366: 190件で 5,100）。
- `point: 0` の無料ギフトがある（例: 「ニコ動アワード無料投票ギフト」）。

### 2. ページングの実測（sm46691366）

ランキング（`nvapi.nicovideo.jp/v1/ranking/genre/all?term={24h,week,month,total}`、計377本）の上位から順にギフト履歴を確認し、69本目で1ページ目が100件・`nextCount > 0` の動画を見つけた。

| ページ | リクエスト | 件数 | nextCount | totalPoint | 備考 |
|---|---|---|---|---|---|
| 1 | `limit=100` | 100 | 90 | 5100 | |
| 2 | `limit=100&offsetId={1ページ目最後のid}` | 90 | 0 | 5100 | 全件の `id` が `offsetId` より小さい（カーソル自身は含まない） |

- 2ページ合計190件、`id` の重複なし。`point` の合計 5,100 は `totalPoint` と一致。
- `supporterId` キーがない履歴は16件で、名前はすべて「名無し」。
- **結論: 広告APIと同じカーソル方式（前ページ最後の `id` を `offsetId` に渡し、`nextCount <= 0` または空ページで終了）がそのまま使える。** 実装は `nicoad.ts` と共通のページングループで扱う。

### 3. ギフトが少ない傾向

sm9 は78件、他の有名動画（sm1097445, sm2057168, sm500873 など）は数件〜数十件だった。ランキング377本のうち100件を超えたのは最初の69本中1本だけ。ほとんどの動画は1ページ（外部 fetch 1回）で取得が完了する見込み。

### 4. 表示名の正規化（オーナー決定 2026-12-11）

- 退会ユーザーの表示名「もういません」は、匿名の「名無し」と同じ表示に統一する。
- 正規化はバックエンドのレスポンス生成段階で行う（WORKERS_API_SPEC GH-9）。

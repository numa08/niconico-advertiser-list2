import { KOKEN_HEADERS, UpstreamHttpError } from "./http";

/**
 * koken（ニコニ貢献）APIの履歴エンドポイントに共通するカーソルページング。
 * 広告履歴（AH-1〜AH-5）とギフト履歴（GH-1〜GH-5）で同じ規則を使う:
 * - limit=100、前ページ最後の id を offsetId に渡す（offsetId自身は含まれない）
 * - nextCount <= 0 または空ページで終端
 * - 1リクエスト最大40ページ。未完了なら最後の id を継続カーソルとして返す
 */

/** koken APIの履歴要素に共通するフィールド（カーソルに使う id のみ必須） */
export interface KokenHistoryBase {
  id: number;
}

interface KokenHistoriesResponse<T extends KokenHistoryBase> {
  meta: { status: number };
  data: {
    nextCount: number;
    totalPoint: number;
    histories: T[];
  };
}

/** 1リクエスト分の集約結果。nextOffsetIdありは継続カーソル（仕様: AH-3, GH-3） */
export interface KokenHistoryChunk<Item> {
  histories: Item[];
  nextOffsetId?: number;
}

/** koken履歴の種類。URLパス `…/contents/{kind}/video/{videoId}/histories` に入る */
export type KokenHistoryKind = "nicoad" | "gift";

export const KOKEN_PAGE_LIMIT = 100;
// 無料プランのサブリクエスト上限50回/リクエストに対し、KV読み書きを含めて余裕を残す（仕様: AH-2, GH-2, NF-1）
export const MAX_PAGES_PER_REQUEST = 40;
const MIN_PAGE_DELAY_MS = 10;
const MAX_PAGE_DELAY_MS = 100;

function kokenUrl(kind: KokenHistoryKind, videoId: string, offsetId: number | undefined): string {
  const base = `https://api.koken.nicovideo.jp/v1/userperspective/contents/${kind}/video/${videoId}/histories?limit=${KOKEN_PAGE_LIMIT}`;
  return offsetId === undefined ? base : `${base}&offsetId=${offsetId}`;
}

/** 連続アクセスによる負荷を避けるためのページ間ランダム遅延（仕様: AH-5, GH-5） */
function randomPageDelay(): Promise<void> {
  const ms =
    MIN_PAGE_DELAY_MS + Math.floor(Math.random() * (MAX_PAGE_DELAY_MS - MIN_PAGE_DELAY_MS + 1));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * koken履歴APIをカーソル方式で取得し、最大40ページを1チャンクに集約する。
 * 各要素は mapItem でAPIレスポンス形式に変換する
 */
export async function fetchKokenHistoryChunk<Raw extends KokenHistoryBase, Item>(options: {
  kind: KokenHistoryKind;
  videoId: string;
  initialOffsetId: number | undefined;
  mapItem: (raw: Raw) => Item;
  /** 上流エラー時のメッセージに入れる名称（例: "nicoad histories"） */
  label: string;
}): Promise<KokenHistoryChunk<Item>> {
  const { kind, videoId, initialOffsetId, mapItem, label } = options;
  const histories: Item[] = [];
  let cursor = initialOffsetId;
  let nextOffsetId: number | undefined;

  for (let page = 0; page < MAX_PAGES_PER_REQUEST; page++) {
    if (page > 0) {
      await randomPageDelay();
    }
    const res = await fetch(kokenUrl(kind, videoId, cursor), { headers: KOKEN_HEADERS });
    if (!res.ok) {
      await res.body?.cancel();
      throw new UpstreamHttpError(res.status, `Failed to fetch ${label}: HTTP ${res.status}`);
    }
    const body = (await res.json()) as KokenHistoriesResponse<Raw>;
    const items = body.data.histories;
    for (const item of items) {
      histories.push(mapItem(item));
    }
    // 存在しない動画もkokenは200 + 空リストを返すため、そのまま空チャンクになる（AH-6, GH-6）
    const lastItem = items.at(-1);
    if (body.data.nextCount <= 0 || lastItem === undefined) {
      nextOffsetId = undefined;
      break;
    }
    cursor = lastItem.id;
    nextOffsetId = cursor;
  }

  return nextOffsetId === undefined ? { histories } : { histories, nextOffsetId };
}

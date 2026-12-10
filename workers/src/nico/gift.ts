import { fetchKokenHistoryChunk, type KokenHistoryChunk } from "./koken";

/** ギフト履歴1件（APIレスポンス形式。仕様: GH-1） */
export interface GiftHistoryItem {
  supporterName: string;
  giftHistoryId: number;
  itemName: string;
  point: number;
  contribution: number;
  publishedAt: number;
  userId: number | null;
}

/** 1リクエスト分の集約結果。nextOffsetIdありは継続カーソル（仕様: GH-3） */
export type GiftHistoryChunk = KokenHistoryChunk<GiftHistoryItem>;

/** koken ギフト履歴APIの履歴要素。匿名・退会時は supporterId キー自体が欠落する（実測） */
interface KokenGiftHistory {
  id: number;
  supporterId?: number | null;
  supporterName: string;
  itemName: string;
  point: number;
  contribution: number;
  publishedAt: number;
}

/** 匿名送信者の表示名 */
export const ANONYMOUS_SUPPORTER_NAME = "名無し";
/** 退会ユーザーの表示名。匿名と同じ表示に統一する（仕様: GH-9） */
const WITHDRAWN_SUPPORTER_NAME = "もういません";

/** 表示名の正規化（仕様: GH-9）。完全一致の「もういません」のみ置き換える */
export function normalizeSupporterName(name: string): string {
  return name === WITHDRAWN_SUPPORTER_NAME ? ANONYMOUS_SUPPORTER_NAME : name;
}

/**
 * koken ギフト履歴APIをカーソル方式で取得し、最大40ページを1チャンクに集約する
 * （仕様: GH-1〜GH-6, GH-9, GH-10）
 */
export function fetchGiftHistoryChunk(
  videoId: string,
  initialOffsetId: number | undefined,
): Promise<GiftHistoryChunk> {
  return fetchKokenHistoryChunk<KokenGiftHistory, GiftHistoryItem>({
    kind: "gift",
    videoId,
    initialOffsetId,
    label: "gift histories",
    mapItem: (item) => ({
      supporterName: normalizeSupporterName(item.supporterName),
      giftHistoryId: item.id,
      itemName: item.itemName,
      point: item.point,
      contribution: item.contribution,
      publishedAt: item.publishedAt,
      userId: item.supporterId ?? null,
    }),
  });
}

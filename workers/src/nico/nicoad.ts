import { fetchKokenHistoryChunk, type KokenHistoryChunk } from "./koken";

/** 広告履歴1件（APIレスポンス形式。現行JVM実装のNicoadHistoryと同一スキーマ） */
export interface NicoadHistoryItem {
  advertiserName: string;
  nicoadId: number;
  adPoint: number;
  contribution: number;
  startedAt: number;
  endedAt: number;
  userId: number | null;
  message: string | null;
}

/** 1リクエスト分の集約結果。nextOffsetIdありは継続カーソル（仕様: AH-3） */
export type NicoadHistoryChunk = KokenHistoryChunk<NicoadHistoryItem>;

interface KokenNicoadHistory {
  id: number;
  supporterId: number | null;
  supporterName: string;
  point: number;
  contribution: number;
  startedAt: number;
  endedAt: number;
}

/**
 * koken広告APIをカーソル方式で取得し、最大40ページを1チャンクに集約する
 * （仕様: AH-1〜AH-5。継続カーソル方式=案b）
 */
export function fetchNicoadHistoryChunk(
  videoId: string,
  initialOffsetId: number | undefined,
): Promise<NicoadHistoryChunk> {
  return fetchKokenHistoryChunk<KokenNicoadHistory, NicoadHistoryItem>({
    kind: "nicoad",
    videoId,
    initialOffsetId,
    label: "nicoad histories",
    mapItem: (item) => ({
      advertiserName: item.supporterName,
      nicoadId: item.id,
      adPoint: item.point,
      contribution: item.contribution,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
      userId: item.supporterId ?? null,
      message: null,
    }),
  });
}

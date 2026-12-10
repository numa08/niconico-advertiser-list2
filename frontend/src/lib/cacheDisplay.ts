// キャッシュ表示（仕様: FRONTEND_REQUIREMENTS.md FE-077〜FE-077c）
import { olderCachedAt } from "./api";
import { formatDateTimeYmdHms } from "./dateFormat";

/** キャッシュ情報を持つ取得結果（動画情報・広告履歴・ギフト履歴） */
export interface CacheSource {
  cachedAt: string | null;
  fromCache: boolean;
}

/**
 * 「キャッシュ: {利用中|更新済} ({日時})」の表示内容を算出する。
 * 未取得（null）のソースは cachedAt なし・fromCache 偽として扱う（FE-077a）。
 * 表示対象の cachedAt が1つもなければ null（非表示）を返す（FE-077）
 */
export function cacheDisplay(
  sources: readonly (CacheSource | null)[],
): { label: string; datetime: string } | null {
  let oldest: string | null = null;
  for (const source of sources) {
    if (source !== null && source.cachedAt !== null) {
      oldest = olderCachedAt(oldest, source.cachedAt);
    }
  }
  if (oldest === null) {
    return null;
  }
  const allFromCache = sources.every(
    (source) => source !== null && source.cachedAt !== null && source.fromCache,
  );
  return { label: allFromCache ? "利用中" : "更新済", datetime: formatDateTimeYmdHms(oldest) };
}

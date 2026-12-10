// 整形対象の名前配列の組み立て（仕様: FRONTEND_REQUIREMENTS.md FE-098, FE-099, FE-111、付録D-10）

/** 「対象」の選択肢（FE-098）。仕様の表示ラベルをそのまま値として使う */
export const SUPPORTER_TARGETS = ["広告主", "ギフト送信者", "両方"] as const;

export type SupporterTarget = (typeof SUPPORTER_TARGETS)[number];

/** 「対象」の初期値。ギフト対応前の挙動を維持する（FE-098） */
export const DEFAULT_SUPPORTER_TARGET: SupporterTarget = "広告主";

/** 対象にギフト送信者が含まれるか。「0ptのギフトを除外」の表示条件（FE-099） */
export function targetIncludesGifts(target: SupporterTarget): boolean {
  return target !== "広告主";
}

/**
 * 表示設定の「対象」に応じて整形対象の名前配列を組み立てる（FE-111）。
 * 両方の場合は広告主→ギフト送信者の順に連結する。重複除去は後段の整形（FE-103）が連結後の配列に対して行う。
 * 未取得（null）の履歴は空として扱う（FE-082a）
 */
export function selectSupporterNames(
  advertisers: readonly { advertiserName: string }[] | null,
  gifts: readonly { supporterName: string; point: number }[] | null,
  target: SupporterTarget,
  excludeZeroPointGifts: boolean,
): string[] {
  const advertiserNames =
    target === "ギフト送信者" || advertisers === null
      ? []
      : advertisers.map((item) => item.advertiserName);
  const giftNames =
    target === "広告主" || gifts === null
      ? []
      : gifts
          // 0ptの無料ギフトの除外は広告主には影響しない（FE-099）
          .filter((item) => !excludeZeroPointGifts || item.point !== 0)
          .map((item) => item.supporterName);
  return [...advertiserNames, ...giftNames];
}

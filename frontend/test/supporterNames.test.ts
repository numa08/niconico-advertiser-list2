// 対応仕様: docs/FRONTEND_REQUIREMENTS.md
//   FE-098（対象の選択肢と初期値）、FE-099（0ptのギフトを除外）、FE-111（名前配列の組み立て）、付録D-10
import { describe, expect, it } from "vitest";
import { formatAdvertiserList } from "../src/lib/formatAdvertiserList";
import {
  DEFAULT_SUPPORTER_TARGET,
  SUPPORTER_TARGETS,
  selectSupporterNames,
  targetIncludesGifts,
} from "../src/lib/supporterNames";

// 付録D-10の入力
const advertisers = [{ advertiserName: "A" }, { advertiserName: "B" }];
const gifts = [
  { supporterName: "C", point: 100 },
  { supporterName: "名無し", point: 0 },
  { supporterName: "A", point: 500 },
];

describe("対象の選択肢", () => {
  it("FE-098: 選択肢は 広告主 / ギフト送信者 / 両方 の3択で、初期値は 広告主", () => {
    expect([...SUPPORTER_TARGETS]).toEqual(["広告主", "ギフト送信者", "両方"]);
    expect(DEFAULT_SUPPORTER_TARGET).toBe("広告主");
  });

  it("FE-099: 0pt除外チェックボックスを出すのは ギフト送信者 / 両方 のとき", () => {
    expect(targetIncludesGifts("広告主")).toBe(false);
    expect(targetIncludesGifts("ギフト送信者")).toBe(true);
    expect(targetIncludesGifts("両方")).toBe(true);
  });
});

describe("selectSupporterNames（付録D-10）", () => {
  const cases: {
    target: (typeof SUPPORTER_TARGETS)[number];
    excludeZeroPoint: boolean;
    expected: string[];
  }[] = [
    { target: "広告主", excludeZeroPoint: false, expected: ["A", "B"] },
    { target: "広告主", excludeZeroPoint: true, expected: ["A", "B"] },
    { target: "ギフト送信者", excludeZeroPoint: false, expected: ["C", "名無し", "A"] },
    { target: "ギフト送信者", excludeZeroPoint: true, expected: ["C", "A"] },
    { target: "両方", excludeZeroPoint: false, expected: ["A", "B", "C", "名無し", "A"] },
    { target: "両方", excludeZeroPoint: true, expected: ["A", "B", "C", "A"] },
  ];

  for (const { target, excludeZeroPoint, expected } of cases) {
    it(`FE-111/FE-099: 対象=${target}、0pt除外=${excludeZeroPoint ? "オン" : "オフ"}`, () => {
      expect(selectSupporterNames(advertisers, gifts, target, excludeZeroPoint)).toEqual(expected);
    });
  }

  it("FE-111: 一方の履歴が未取得（null）でも、取得済みの側だけで組み立てる", () => {
    expect(selectSupporterNames(null, gifts, "両方", false)).toEqual(["C", "名無し", "A"]);
    expect(selectSupporterNames(advertisers, null, "両方", false)).toEqual(["A", "B"]);
    expect(selectSupporterNames(null, null, "両方", false)).toEqual([]);
    expect(selectSupporterNames(advertisers, null, "ギフト送信者", false)).toEqual([]);
  });

  it("FE-111/D-10: 両方＋同じ名前をまとめるでは、連結後に重複除去する", () => {
    const names = selectSupporterNames(advertisers, gifts, "両方", false);
    expect(formatAdvertiserList(names, "同じ名前をまとめる", "様", "、", 50)).toBe(
      "A様、B様、C様、名無し様",
    );
  });

  it("入力配列を変更しない", () => {
    const giftsCopy = structuredClone(gifts);
    selectSupporterNames(advertisers, gifts, "両方", true);
    expect(gifts).toEqual(giftsCopy);
  });
});

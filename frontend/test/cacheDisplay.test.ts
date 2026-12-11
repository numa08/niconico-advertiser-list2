// 対応仕様: docs/FRONTEND_REQUIREMENTS.md
//   FE-077（最古のcachedAtを表示。null除外、すべてnullなら非表示）
//   FE-077a（すべてのfromCacheが真のときのみ「利用中」。cachedAtがnull・未取得は偽扱い）
//   FE-077b（日時の整形は formatDateTimeYmdHms に委譲）
import { describe, expect, it } from "vitest";
import { cacheDisplay } from "../src/lib/cacheDisplay";
import { formatDateTimeYmdHms } from "../src/lib/dateFormat";

const OLD = "2026-12-10T23:00:00Z";
const MID = "2026-12-11T00:00:00Z";
const NEW = "2026-12-11T01:00:00Z";

describe("cacheDisplay", () => {
  it("FE-077: 3ソースのうち最古のcachedAtを表示する", () => {
    const result = cacheDisplay([
      { cachedAt: MID, fromCache: true },
      { cachedAt: NEW, fromCache: true },
      { cachedAt: OLD, fromCache: true },
    ]);
    expect(result).toEqual({ label: "利用中", datetime: formatDateTimeYmdHms(OLD) });
  });

  it("FE-077: cachedAtがnullのソースと未取得（null）のソースは比較から除外する", () => {
    const result = cacheDisplay([
      { cachedAt: null, fromCache: true },
      null,
      { cachedAt: NEW, fromCache: true },
    ]);
    expect(result?.datetime).toBe(formatDateTimeYmdHms(NEW));
  });

  it("FE-077: すべてのcachedAtがnull（または未取得）なら表示しない", () => {
    expect(cacheDisplay([null, { cachedAt: null, fromCache: false }, null])).toBeNull();
    expect(cacheDisplay([])).toBeNull();
  });

  it("FE-077a: いずれかのfromCacheが偽なら「更新済」", () => {
    const result = cacheDisplay([
      { cachedAt: MID, fromCache: true },
      { cachedAt: NEW, fromCache: true },
      { cachedAt: OLD, fromCache: false },
    ]);
    expect(result?.label).toBe("更新済");
  });

  it("FE-077a: 未取得（null）のソースやcachedAtがnullのソースがあれば「更新済」", () => {
    expect(
      cacheDisplay([{ cachedAt: MID, fromCache: true }, { cachedAt: NEW, fromCache: true }, null])
        ?.label,
    ).toBe("更新済");
    expect(
      cacheDisplay([
        { cachedAt: MID, fromCache: true },
        { cachedAt: null, fromCache: true },
        { cachedAt: NEW, fromCache: true },
      ])?.label,
    ).toBe("更新済");
  });
});

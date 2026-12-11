// 対応仕様: docs/WORKERS_API_SPEC.md
//   GH-1〜GH-10, COM-1, COM-3, COM-4（/api/video/gift-history 分）
//   NF-1（一部: 上限ページ数到達時のサブリクエスト数をGH-2で検証）
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import {
  expectJson,
  KOKEN_ORIGIN,
  KOKEN_PAGE_SIZE,
  type KokenGiftHistory,
  kokenGiftRoute,
  kokenRoute,
  mockNicoFetch,
} from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
});

const MAX_PAGES_PER_REQUEST = 40;
const GIFT_PATH = "/v1/userperspective/contents/gift/video/";

interface GiftHistoryBody {
  histories: Record<string, unknown>[];
  nextOffsetId?: number;
}

function giftItem(overrides: Partial<KokenGiftHistory> & { id: number }): KokenGiftHistory {
  return {
    supporterName: "送信者",
    supporterThumbnailUrl: "https://example.com/icon.png",
    itemName: "感謝",
    itemThumbnailUrl: "https://example.com/item.png",
    point: 100,
    contribution: 100,
    publishedAt: 1796086348,
    ...overrides,
  };
}

describe("GET /api/video/gift-history", () => {
  it("GH-1: 複数ページをカーソル方式で取得し1リストに結合して返す", async () => {
    // 2.5ページ分 = 250件
    const recorded = mockNicoFetch([kokenGiftRoute("sm500001", 250)]);

    const res = await app.request("/api/video/gift-history?videoId=sm500001", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GiftHistoryBody;
    expect(body.histories.length).toBe(250);
    // ギフト履歴APIを叩いている（広告履歴APIではない）
    const kokenCalls = recorded.filter((r) => r.url.origin === KOKEN_ORIGIN);
    expect(kokenCalls.length).toBe(3);
    for (const call of kokenCalls) {
      expect(call.url.pathname).toBe(`${GIFT_PATH}sm500001/histories`);
      expect(call.url.searchParams.get("limit")).toBe(String(KOKEN_PAGE_SIZE));
    }
    // 終端まで取得できたので継続カーソルは含めない
    expect(body.nextOffsetId).toBeUndefined();
  });

  it("GH-1: フィールド対応（supporterName/giftHistoryId/itemName/point/contribution/publishedAt/userId）", async () => {
    mockNicoFetch([
      kokenGiftRoute("sm500002", 0, [
        giftItem({
          id: 273984092,
          supporterId: 12345,
          supporterName: "送信者A",
          itemName: "最高",
          point: 500,
          contribution: 500,
          publishedAt: 1796086348,
        }),
      ]),
    ]);

    const body = (await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500002", {}, env),
    )) as unknown as GiftHistoryBody;
    expect(body.histories).toEqual([
      {
        supporterName: "送信者A",
        giftHistoryId: 273984092,
        itemName: "最高",
        point: 500,
        contribution: 500,
        publishedAt: 1796086348,
        userId: 12345,
      },
    ]);
  });

  it("GH-1: supporterIdキーが欠落している、またはnullの場合はuserIdをnullにする", async () => {
    const nullSupporter = { ...giftItem({ id: 2, supporterName: "名無し" }), supporterId: null };
    mockNicoFetch([
      kokenGiftRoute("sm500003", 0, [
        giftItem({ id: 3, supporterName: "名無し" }),
        nullSupporter as unknown as KokenGiftHistory,
      ]),
    ]);

    const body = (await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500003", {}, env),
    )) as unknown as GiftHistoryBody;
    expect(body.histories.map((h) => h.userId)).toEqual([null, null]);
  });

  it("COM-3: レスポンスと履歴要素に定義済みスキーマ以外のフィールドを含めない", async () => {
    mockNicoFetch([kokenGiftRoute("sm500004", 3)]);

    const body = await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500004", {}, env),
    );
    // 終端到達時: nextOffsetIdなし
    expect(Object.keys(body).sort()).toEqual(["cachedAt", "fromCache", "histories"].sort());
    for (const item of body.histories as Record<string, unknown>[]) {
      // supporterThumbnailUrl / itemThumbnailUrl は返さない
      expect(Object.keys(item).sort()).toEqual(
        [
          "supporterName",
          "giftHistoryId",
          "itemName",
          "point",
          "contribution",
          "publishedAt",
          "userId",
        ].sort(),
      );
    }
  });

  it("GH-2/GH-3/NF-1: 上限40ページで打ち切り、継続カーソルを返す", async () => {
    // 41ページ分（4,100件）用意し、40ページで打ち切られることを確認する
    const recorded = mockNicoFetch([kokenGiftRoute("sm500005", 4100)]);

    const res = await app.request("/api/video/gift-history?videoId=sm500005", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GiftHistoryBody;
    expect(body.histories.length).toBe(MAX_PAGES_PER_REQUEST * KOKEN_PAGE_SIZE);
    // 4000件目のid = 20000000 - 4000 + 1
    expect(body.nextOffsetId).toBe(20_000_000 - 4000 + 1);
    // kokenへのfetchはちょうど40回（NF-1: KV操作と合わせても50回未満）
    const kokenCalls = recorded.filter((r) => r.url.origin === KOKEN_ORIGIN);
    expect(kokenCalls.length).toBe(MAX_PAGES_PER_REQUEST);
  });

  it("GH-3: 終端ページちょうど（nextCount=0）で取得を止め、余分なリクエストをしない", async () => {
    // 200件 = 2ページ。2ページ目で nextCount=0 になる
    const recorded = mockNicoFetch([kokenGiftRoute("sm500006", 200)]);

    const res = await app.request("/api/video/gift-history?videoId=sm500006", {}, env);
    const body = (await res.json()) as GiftHistoryBody;
    expect(body.histories.length).toBe(200);
    expect(body.nextOffsetId).toBeUndefined();
    expect(recorded.filter((r) => r.url.origin === KOKEN_ORIGIN).length).toBe(2);
  });

  it("GH-4: offsetIdパラメータを指定するとそのカーソル位置から取得を開始する", async () => {
    const cursorId = 20_000_000 - 4000 + 1;
    const recorded = mockNicoFetch([kokenGiftRoute("sm500007", 4100)]);

    const res = await app.request(
      `/api/video/gift-history?videoId=sm500007&offsetId=${cursorId}`,
      {},
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as GiftHistoryBody;
    // 残り100件をすべて取得し終端に達する
    expect(body.histories.length).toBe(100);
    expect(body.histories[0]!.giftHistoryId).toBe(cursorId - 1);
    expect(body.nextOffsetId).toBeUndefined();
    const firstKokenCall = recorded.find((r) => r.url.origin === KOKEN_ORIGIN);
    expect(firstKokenCall?.url.searchParams.get("offsetId")).toBe(String(cursorId));
  });

  it("GH-5: ページ間に10ms以上の遅延を挿入する", async () => {
    // 3ページ分 = ページ間の遅延2回 = 最低20ms
    mockNicoFetch([kokenGiftRoute("sm500008", 300)]);

    const started = Date.now();
    const res = await app.request("/api/video/gift-history?videoId=sm500008", {}, env);
    const elapsed = Date.now() - started;
    expect(res.status).toBe(200);
    expect(elapsed).toBeGreaterThanOrEqual(20);
  });

  it("GH-6: 存在しない動画IDは200と空のhistoriesを返す", async () => {
    mockNicoFetch([kokenGiftRoute("sm500009", 0)]);

    const res = await app.request("/api/video/gift-history?videoId=sm500009", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as GiftHistoryBody;
    expect(body.histories).toEqual([]);
    expect(body.nextOffsetId).toBeUndefined();
  });

  it("GH-7: videoId未指定・空文字列は400を返す", async () => {
    mockNicoFetch([]);
    expect((await app.request("/api/video/gift-history", {}, env)).status).toBe(400);
    expect((await app.request("/api/video/gift-history?videoId=", {}, env)).status).toBe(400);
  });

  it("GH-8: videoIdに英数字以外が含まれる場合は400を返し、ニコニコへアクセスしない", async () => {
    const recorded = mockNicoFetch([]);
    const res = await app.request(
      `/api/video/gift-history?videoId=${encodeURIComponent("sm9/../evil")}`,
      {},
      env,
    );
    expect(res.status).toBe(400);
    expect(recorded.length).toBe(0);
  });

  it("GH-8: offsetIdが正の整数でない場合は400を返す", async () => {
    mockNicoFetch([]);
    for (const bad of ["abc", "-5", "0", "1.5"]) {
      const res = await app.request(
        `/api/video/gift-history?videoId=sm500010&offsetId=${bad}`,
        {},
        env,
      );
      expect(res.status, `offsetId=${bad}`).toBe(400);
    }
  });

  it("GH-9: 退会ユーザーの表示名「もういません」を「名無し」に統一する", async () => {
    mockNicoFetch([
      kokenGiftRoute("sm500011", 0, [
        giftItem({ id: 5, supporterId: 1, supporterName: "送信者A" }),
        giftItem({ id: 4, supporterName: "名無し" }),
        giftItem({ id: 3, supporterName: "もういません" }),
      ]),
    ]);

    const body = (await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500011", {}, env),
    )) as unknown as GiftHistoryBody;
    expect(body.histories.map((h) => h.supporterName)).toEqual(["送信者A", "名無し", "名無し"]);
  });

  it("GH-9: 「もういません」を含むだけの名前や、それ以外の名前は変更しない", async () => {
    mockNicoFetch([
      kokenGiftRoute("sm500012", 0, [
        giftItem({ id: 3, supporterId: 1, supporterName: "もういませんよ" }),
        giftItem({ id: 2, supporterId: 2, supporterName: " もういません" }),
        giftItem({ id: 1, supporterId: 3, supporterName: "名無しさん" }),
      ]),
    ]);

    const body = (await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500012", {}, env),
    )) as unknown as GiftHistoryBody;
    expect(body.histories.map((h) => h.supporterName)).toEqual([
      "もういませんよ",
      " もういません",
      "名無しさん",
    ]);
  });

  it("GH-9: 複数ページにわたっても全件で正規化される", async () => {
    // ヘルパーは各ページで i%3===2 を「もういません」にする
    mockNicoFetch([kokenGiftRoute("sm500013", 150)]);

    const body = (await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500013", {}, env),
    )) as unknown as GiftHistoryBody;
    const names = body.histories.map((h) => h.supporterName);
    expect(names).not.toContain("もういません");
    expect(names.filter((n) => n === "名無し").length).toBeGreaterThan(0);
  });

  it("GH-10: 0ptの無料ギフトも除外せずに返す", async () => {
    mockNicoFetch([
      kokenGiftRoute("sm500014", 0, [
        giftItem({ id: 2, supporterId: 1, point: 0, contribution: 0, itemName: "無料投票ギフト" }),
        giftItem({ id: 1, supporterId: 2, point: 100, contribution: 100 }),
      ]),
    ]);

    const body = (await expectJson(
      await app.request("/api/video/gift-history?videoId=sm500014", {}, env),
    )) as unknown as GiftHistoryBody;
    expect(body.histories.map((h) => h.point)).toEqual([0, 100]);
  });

  it("COM-1: koken ギフト履歴APIへのリクエストにChrome相当のUser-Agentを付与する", async () => {
    const recorded = mockNicoFetch([kokenGiftRoute("sm500015", 10)]);

    await app.request("/api/video/gift-history?videoId=sm500015", {}, env);
    const kokenCalls = recorded.filter((r) => r.url.origin === KOKEN_ORIGIN);
    expect(kokenCalls.length).toBeGreaterThan(0);
    for (const r of kokenCalls) {
      expect(r.headers.get("user-agent")).toMatch(/Chrome/);
    }
  });

  it("COM-4: koken ギフト履歴APIがエラーを返す場合は500とerrorボディを返す", async () => {
    mockNicoFetch([
      {
        origin: KOKEN_ORIGIN,
        handler: () => new Response("oops", { status: 500 }),
      },
    ]);

    const res = await app.request("/api/video/gift-history?videoId=sm500016", {}, env);
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.error).toBe("string");
  });

  it("広告履歴APIとは独立している（ギフトのリクエストで広告履歴APIを呼ばない）", async () => {
    const recorded = mockNicoFetch([kokenRoute("sm500017", 10), kokenGiftRoute("sm500017", 10)]);

    await app.request("/api/video/gift-history?videoId=sm500017", {}, env);
    expect(recorded.some((r) => r.url.pathname.includes("/contents/nicoad/"))).toBe(false);
  });
});

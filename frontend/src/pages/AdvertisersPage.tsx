// 広告主・ギフト送信者リストページ（仕様: FRONTEND_REQUIREMENTS.md FE-070〜FE-099, FE-005）
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { ErrorBox } from "../components/ErrorBox";
import { VideoSearchForm } from "../components/VideoSearchForm";
import {
  type ApiResult,
  fetchGiftHistory,
  fetchNicoadHistory,
  fetchVideoInfo,
  type GiftHistoryResult,
  type NicoadHistoryResult,
  type VideoInfo,
} from "../lib/api";
import { cacheDisplay } from "../lib/cacheDisplay";
import {
  DEFAULT_NAME_SEPARATOR_OPTION,
  DISPLAY_FORMATS,
  type DisplayFormat,
  formatAdvertiserList,
  HONORIFIC_OPTIONS,
  type HonorificOption,
  NAME_SEPARATOR_OPTIONS,
  type NameSeparatorOption,
  parseCharsPerLine,
  resolveHonorific,
  resolveNameSeparator,
} from "../lib/formatAdvertiserList";
import {
  DEFAULT_SUPPORTER_TARGET,
  SUPPORTER_TARGETS,
  type SupporterTarget,
  selectSupporterNames,
  targetIncludesGifts,
} from "../lib/supporterNames";

type FailedResult = Extract<ApiResult<unknown>, { ok: false }>;

export function AdvertisersPage() {
  const { videoId } = useParams<{ videoId: string }>();
  const navigate = useNavigate();
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [history, setHistory] = useState<NicoadHistoryResult | null>(null);
  const [giftHistory, setGiftHistory] = useState<GiftHistoryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 表示設定（FE-090〜FE-099）
  const [target, setTarget] = useState<SupporterTarget>(DEFAULT_SUPPORTER_TARGET);
  const [excludeZeroPointGifts, setExcludeZeroPointGifts] = useState(false);
  const [honorific, setHonorific] = useState<HonorificOption>("様");
  const [customHonorific, setCustomHonorific] = useState("");
  const [nameSeparator, setNameSeparator] = useState<NameSeparatorOption>(
    DEFAULT_NAME_SEPARATOR_OPTION,
  );
  const [customNameSeparator, setCustomNameSeparator] = useState("");
  const [displayFormat, setDisplayFormat] = useState<DisplayFormat>("すべて表示");
  const [charsPerLineInput, setCharsPerLineInput] = useState("50");

  const load = useCallback(
    async (refresh: boolean, isActive: () => boolean) => {
      if (videoId === undefined) {
        return;
      }
      // 3つのAPIを並列に発行し、すべての完了（履歴は全チャンク）を待つ（FE-070, FE-070a, FE-075）
      const [infoResult, historyResult, giftResult] = await Promise.all([
        fetchVideoInfo(videoId, { refresh }),
        fetchNicoadHistory(videoId, { refresh }),
        fetchGiftHistory(videoId, { refresh }),
      ]);
      if (!isActive()) {
        return;
      }
      const results = [infoResult, historyResult, giftResult];
      // いずれかが404なら/404へ遷移する（FE-005, FE-072）
      if (results.some((result) => !result.ok && result.status === 404)) {
        navigate("/404");
        return;
      }
      // 404以外のエラーは"; "で連結して表示する（FE-073）。成功した側の表示は維持する（FE-082a）
      const messages = results
        .filter((result): result is FailedResult => !result.ok)
        .map((result) => result.message);
      setError(messages.length > 0 ? messages.join("; ") : null);
      if (infoResult.ok) {
        setInfo(infoResult.data);
      }
      if (historyResult.ok) {
        setHistory(historyResult.data);
      }
      if (giftResult.ok) {
        setGiftHistory(giftResult.data);
      }
    },
    [videoId, navigate],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setInfo(null);
    setHistory(null);
    setGiftHistory(null);
    setError(null);
    void load(false, () => active).finally(() => {
      if (active) {
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [load]);

  const handleRefresh = () => {
    setRefreshing(true);
    void load(true, () => true).finally(() => setRefreshing(false));
  };

  // 対象（広告主/ギフト送信者/両方）と0pt除外から整形対象の名前配列を組み立てる（FE-098, FE-099, FE-111）
  const supporterNames = useMemo(
    () =>
      selectSupporterNames(
        history?.histories ?? null,
        giftHistory?.histories ?? null,
        target,
        excludeZeroPointGifts,
      ),
    [history, giftHistory, target, excludeZeroPointGifts],
  );

  // 表示設定の変更は再取得せず即座に反映する（FE-095）
  const formattedList = useMemo(
    () =>
      formatAdvertiserList(
        supporterNames,
        displayFormat,
        resolveHonorific(honorific, customHonorific),
        resolveNameSeparator(nameSeparator, customNameSeparator),
        parseCharsPerLine(charsPerLineInput),
      ),
    [
      supporterNames,
      displayFormat,
      honorific,
      customHonorific,
      nameSeparator,
      customNameSeparator,
      charsPerLineInput,
    ],
  );

  const totalContribution = useMemo(
    () =>
      history === null ? 0 : history.histories.reduce((sum, item) => sum + item.contribution, 0),
    [history],
  );

  const totalGiftPoint = useMemo(
    () =>
      giftHistory === null ? 0 : giftHistory.histories.reduce((sum, item) => sum + item.point, 0),
    [giftHistory],
  );

  const cache = cacheDisplay([info, history, giftHistory]);
  const hasAnyData = info !== null || history !== null || giftHistory !== null;
  const hasAnyHistory = history !== null || giftHistory !== null;

  return (
    <div className="content-narrow">
      <h1 className="page-title">ニコニコ動画 広告主リスト取得</h1>
      <p className="page-description">
        動画URLまたは動画IDを入力すると、広告主・ギフト送信者のリストを整形して表示します。感謝メッセージの作成などにご利用ください。
      </p>
      <div className="card">
        {/* 検索フォームの初期値は現在のvideoId（FE-080） */}
        <VideoSearchForm key={videoId} initialValue={videoId ?? ""} />
      </div>

      {loading && <p className="loading">読み込み中...</p>}
      {error !== null && <ErrorBox message={error} />}

      {hasAnyData && (
        <>
          <button
            type="button"
            className="button button--secondary button--full"
            disabled={loading || refreshing}
            onClick={handleRefresh}
          >
            {refreshing ? "更新中..." : "データを更新"}
          </button>
          {cache !== null && (
            <p className="cache-note">
              キャッシュ: {cache.label} ({cache.datetime})
            </p>
          )}
        </>
      )}

      {info !== null && (
        <section className="card">
          <h2>動画情報</h2>
          <div className="video-info">
            <img className="video-info__thumbnail" src={info.thumbnail} alt={info.title} />
            <div>
              <p className="video-info__title">{info.title}</p>
              <p className="video-info__meta">動画ID: {info.videoId}</p>
              <p className="video-info__meta">投稿者ID: {info.userId}</p>
            </div>
          </div>
        </section>
      )}

      {hasAnyHistory && (
        <section className="card">
          <h2>広告主・ギフト送信者リスト</h2>
          <div className="stats-row">
            {history !== null && (
              <>
                <span>
                  広告件数: <strong>{history.histories.length}</strong>
                </span>
                <span>
                  総貢献度: <strong>{totalContribution}</strong>pt
                </span>
              </>
            )}
            {giftHistory !== null && (
              <>
                <span>
                  ギフト件数: <strong>{giftHistory.histories.length}</strong>
                </span>
                <span>
                  ギフト総ポイント: <strong>{totalGiftPoint}</strong>pt
                </span>
              </>
            )}
          </div>

          <h2>表示設定</h2>
          <div className="settings-grid">
            <label>
              対象:
              <select
                className="select-input"
                value={target}
                onChange={(event) => setTarget(event.target.value as SupporterTarget)}
              >
                {SUPPORTER_TARGETS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            {targetIncludesGifts(target) && (
              <label>
                <input
                  type="checkbox"
                  checked={excludeZeroPointGifts}
                  onChange={(event) => setExcludeZeroPointGifts(event.target.checked)}
                />
                0ptのギフトを除外
              </label>
            )}
            <label>
              敬称:
              <select
                className="select-input"
                value={honorific}
                onChange={(event) => setHonorific(event.target.value as HonorificOption)}
              >
                {HONORIFIC_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            {honorific === "カスタム" && (
              <label>
                カスタム敬称:
                <input
                  type="text"
                  className="text-input"
                  placeholder="例: 殿"
                  value={customHonorific}
                  onChange={(event) => setCustomHonorific(event.target.value)}
                />
              </label>
            )}
            <label>
              区切り文字:
              <select
                className="select-input"
                value={nameSeparator}
                onChange={(event) => setNameSeparator(event.target.value as NameSeparatorOption)}
              >
                {NAME_SEPARATOR_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            {nameSeparator === "カスタム" && (
              <label>
                カスタム区切り文字:
                <input
                  type="text"
                  className="text-input"
                  placeholder="例: /"
                  value={customNameSeparator}
                  onChange={(event) => setCustomNameSeparator(event.target.value)}
                />
              </label>
            )}
            <label>
              リスト表示形式:
              <select
                className="select-input"
                value={displayFormat}
                onChange={(event) => setDisplayFormat(event.target.value as DisplayFormat)}
              >
                {DISPLAY_FORMATS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label>
              1行の文字数:
              <input
                type="text"
                className="text-input chars-input"
                value={charsPerLineInput}
                onChange={(event) => setCharsPerLineInput(event.target.value)}
              />
            </label>
          </div>

          <div className="formatted-list">{formattedList}</div>
          <button
            type="button"
            className="button button--full"
            onClick={() => {
              void navigator.clipboard.writeText(formattedList);
            }}
          >
            クリップボードにコピー
          </button>
        </section>
      )}
    </div>
  );
}

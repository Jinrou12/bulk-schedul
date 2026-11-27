import fs from "fs";
import path from "path";

const GROWTH_STORE_PATH = path.join(process.cwd(), ".growth-studio-data.json");

const YT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
};

export type ChannelNicheId = "dhamma" | "news" | "shorts" | "general";

export type ScrapedYouTubeVideo = {
  videoId: string;
  title: string;
  views: number;
  viewsText: string;
  publishedText: string;
  publishedAt: string | null;
  ageDays: number | null;
  viewsPerDay: number;
  durationText: string;
  durationSeconds: number;
  isShort: boolean;
  thumbnailUrl: string;
  outlierScore: number;
  hasTitleHashtag: boolean;
  titleLength: number;
  channelId?: string;
  channelTitle?: string;
};

export type ChannelAuditCheckItem = {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  impact: "high" | "medium" | "low";
};

export type ChannelAuditReport = {
  channelId: string;
  title: string;
  handle: string;
  avatarUrl: string;
  subscriberCount: number;
  subscriberText: string;
  videoCount: number;
  hasBanner: boolean;
  hasDescription: boolean;
  description: string;
  playlistCount: number;
  healthScore: number;
  medianViews: number;
  avgViews: number;
  avgDurationSeconds: number;
  uploadsLast30Days: number;
  daysSinceLastUpload: number | null;
  checks: ChannelAuditCheckItem[];
  lowViewRefreshAlerts: ScrapedYouTubeVideo[];
  topVideos: ScrapedYouTubeVideo[];
  videos: ScrapedYouTubeVideo[];
  auditedAt: string;
};

export type TrackedCompetitor = {
  channelId: string;
  title: string;
  handle: string;
  avatarUrl?: string;
  subscriberText?: string;
  addedAt: string;
};

export type CompetitorScanSummary = {
  competitors: ChannelAuditReport[];
  topOutliers: ScrapedYouTubeVideo[];
  winningKeywords: Array<{ word: string; count: number; avgOutlier: number }>;
  sweetSpotDurationLabel: string;
  avgCompetitorMedianViews: number;
  avgCompetitorUploadsPerMonth: number;
  gapRecommendations: string[];
  scannedAt: string;
};

export type PrivateStudioAnalyticsSnapshot = {
  channelId: string;
  views28d: string | null;
  watchTimeHours28d: string | null;
  impressions28d: string | null;
  ctrPercent28d: string | null;
  avgViewDuration28d: string | null;
  subscribersDelta28d: string | null;
  fetchedAt: string;
  note?: string;
};

export type ChannelGrowthProfileConfig = {
  channelId: string;
  niche: ChannelNicheId;
  defaultPlaylistName: string;
  defaultPinnedComment: string;
  autoImportEndScreen: boolean;
  competitors: TrackedCompetitor[];
  checklistDoneIds: string[];
  privateAnalytics?: PrivateStudioAnalyticsSnapshot | null;
  lastAudit?: ChannelAuditReport | null;
  lastCompetitorSummary?: CompetitorScanSummary | null;
  lastDiscoveredCompetitors?: TrackedCompetitor[];
  updatedAt: string;
};

type GrowthStoreSchema = {
  channels: Record<string, ChannelGrowthProfileConfig>;
};

export type SeoRewritePackage = {
  cleanedTopic: string;
  titleOptions: Array<{ style: string; title: string; reason: string }>;
  description: string;
  tags: string[];
  pinnedComments: string[];
  warnings: string[];
};

function readGrowthStore(): GrowthStoreSchema {
  try {
    if (!fs.existsSync(GROWTH_STORE_PATH)) {
      return { channels: {} };
    }
    const raw = JSON.parse(
      fs.readFileSync(GROWTH_STORE_PATH, "utf-8")
    ) as GrowthStoreSchema;
    return { channels: raw?.channels || {} };
  } catch {
    return { channels: {} };
  }
}

function writeGrowthStore(store: GrowthStoreSchema): void {
  fs.writeFileSync(GROWTH_STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
}

export function inferNicheFromChannelName(channelName: string): ChannelNicheId {
  const lower = (channelName || "").toLowerCase();
  if (/ភិក្ខុ|ធម្ម|ទេសនា|ពិសី|ព្រះ|dharma|buddh|monk/i.test(lower)) {
    return "dhamma";
  }
  if (/មួងណារ៉េត|news|ព័ត៌មាន|វិភាគ|នយោបាយ|rfa|voa/i.test(lower)) {
    return "news";
  }
  if (/short|reel|clip|afe/i.test(lower)) {
    return "shorts";
  }
  return "general";
}

export function getDefaultPinnedCommentForNiche(niche: ChannelNicheId): string {
  if (niche === "dhamma") {
    return "🙏 សាធុ! សាធុ! សាធុ! បើបងប្អូនស្ដាប់ធម៌នេះហើយមានអារម្មណ៍ស្ងប់ចិត្ត សូមជួយសរសេរ «សាធុ» និងចែករំលែកមតិខាងក្រោមដើម្បីជាធម្មទានផង។ កុំភ្លេចចុច Subscribe ដើម្បីទទួលបានធម្មទេសនាថ្មីៗជារៀងរាល់ថ្ងៃ!";
  }
  if (niche === "news") {
    return "💬 តើបងប្អូនយល់យ៉ាងណាដែរចំពោះប្រធានបទថ្ងៃនេះ? សូមជួយបញ្ចេញមតិដោយសុភាពរាបសារខាងក្រោម និងចុច Subscribe ដើម្បីតាមដានព័ត៌មានថ្មីៗបន្ទាប់ទៀត!";
  }
  return "💬 អរគុណបងប្អូនដែលបានទស្សនា! តើបងប្អូនចង់ឱ្យធ្វើវីដេអូប្រធានបទអ្វីបន្ទាប់ទៀត? សូម Comment ខាងក្រោមណា!";
}

export function getChannelGrowthConfig(
  channelId: string,
  channelName = ""
): ChannelGrowthProfileConfig {
  const store = readGrowthStore();
  const existing = store.channels[channelId];
  if (existing) return existing;

  const inferred = inferNicheFromChannelName(channelName);
  return {
    channelId,
    niche: inferred,
    defaultPlaylistName:
      inferred === "dhamma"
        ? "ធម្មទេសនាអប់រំចិត្ត"
        : inferred === "news"
          ? "វិភាគព័ត៌មានថ្មីៗ"
          : "",
    defaultPinnedComment: getDefaultPinnedCommentForNiche(inferred),
    autoImportEndScreen: true,
    competitors: [],
    checklistDoneIds: [],
    privateAnalytics: null,
    updatedAt: new Date().toISOString(),
  };
}

export function updateChannelGrowthConfig(
  channelId: string,
  patch: Partial<ChannelGrowthProfileConfig>,
  channelName = ""
): ChannelGrowthProfileConfig {
  const store = readGrowthStore();
  const current = getChannelGrowthConfig(channelId, channelName);
  const next: ChannelGrowthProfileConfig = {
    ...current,
    ...patch,
    channelId,
    updatedAt: new Date().toISOString(),
  };
  store.channels[channelId] = next;
  writeGrowthStore(store);
  return next;
}

export function parseCompactNumber(text: string): number {
  if (!text) return 0;
  const cleaned = text.replace(/,/g, "").trim();
  const m = cleaned.match(/(\d+(?:\.\d+)?)\s*(thousand|million|billion|[KMB])?/i);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  const unit = (m[2] || "").toLowerCase();
  if (unit === "k" || unit === "thousand") return Math.round(val * 1_000);
  if (unit === "m" || unit === "million") return Math.round(val * 1_000_000);
  if (unit === "b" || unit === "billion") return Math.round(val * 1_000_000_000);
  return Math.round(val);
}

export function parseDurationToSeconds(text: string): number {
  if (!text) return 0;
  const parts = text
    .trim()
    .split(":")
    .map((p) => parseInt(p, 10))
    .filter((n) => !isNaN(n));
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return 0;
}

export function parseRelativeAgeDays(text: string): number | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  const m = lower.match(/(\d+)\s*(sec|second|min|minute|hr|hour|h|d|day|w|wk|week|mo|month|y|yr|year)/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const u = m[2].toLowerCase();
  if (u.startsWith("s") || u.startsWith("mi")) return 0.05;
  if (u === "h" || u.startsWith("hr") || u.startsWith("ho")) return Math.max(0.05, n / 24);
  if (u === "d" || u.startsWith("da")) return n;
  if (u === "w" || u.startsWith("wk") || u.startsWith("we")) return n * 7;
  if (u.startsWith("mo")) return n * 30;
  if (u === "y" || u.startsWith("yr") || u.startsWith("ye")) return n * 365;
  return null;
}

function extractYtInitialData(html: string): Record<string, unknown> | null {
  const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function normalizeChannelBaseUrl(input: string): string {
  const raw = (input || "").trim();
  if (!raw) throw new Error("សូមបញ្ចូល Channel ID ឬ Link ឆានែល YouTube!");
  if (/^UC[a-zA-Z0-9_-]{18,}$/.test(raw)) {
    return `https://www.youtube.com/channel/${raw}`;
  }
  if (raw.startsWith("@")) {
    return `https://www.youtube.com/${encodeURIComponent(raw)}`;
  }
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    const u = new URL(raw);
    const cleanedPath = u.pathname
      .replace(/\/(videos|shorts|streams|playlists|about|featured)\/?$/i, "")
      .replace(/\/$/, "");
    return `https://www.youtube.com${cleanedPath}`;
  }
  return `https://www.youtube.com/@${encodeURIComponent(raw.replace(/^@/, ""))}`;
}

async function fetchRssTimestamps(channelId: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!channelId || !channelId.startsWith("UC")) return map;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(
      `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
      { headers: YT_HEADERS, signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return map;
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
    for (const entry of entries) {
      const idMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
      const pubMatch = entry.match(/<published>([^<]+)<\/published>/);
      if (idMatch?.[1] && pubMatch?.[1]) {
        map.set(idMatch[1].trim(), pubMatch[1].trim());
      }
    }
  } catch {
    // ignore RSS errors
  }
  return map;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseGridItemsToVideos(items: any[], isShortList: boolean): ScrapedYouTubeVideo[] {
  const out: ScrapedYouTubeVideo[] = [];
  for (const item of items) {
    const content = item?.richItemRenderer?.content;
    if (!content) continue;

    // 1. Modern YouTube lockupViewModel (2025/2026)
    if (content.lockupViewModel) {
      const lv = content.lockupViewModel;
      const videoId = String(lv.contentId || "").trim();
      if (!videoId) continue;

      const metaVm = lv.metadata?.lockupMetadataViewModel;
      const title = String(metaVm?.title?.content || "").trim();
      const parts =
        metaVm?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [];
      const viewsRaw = String(
        parts[0]?.accessibilityLabel || parts[0]?.text?.content || ""
      );
      const pubRaw = String(
        parts[1]?.accessibilityLabel || parts[1]?.text?.content || ""
      );
      const views = parseCompactNumber(viewsRaw);

      let durationText = "";
      const overlays = lv.contentImage?.thumbnailViewModel?.overlays || [];
      for (const ov of overlays) {
        const badgeText =
          ov?.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel?.text;
        if (badgeText && /\d+:\d+/.test(badgeText)) {
          durationText = String(badgeText);
          break;
        }
      }

      const durSec = parseDurationToSeconds(durationText);
      const ageDays = parseRelativeAgeDays(pubRaw);
      const thumbSrc =
        lv.contentImage?.thumbnailViewModel?.image?.sources?.[0]?.url ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      out.push({
        videoId,
        title,
        views,
        viewsText: String(parts[0]?.text?.content || `${views}`),
        publishedText: String(parts[1]?.text?.content || pubRaw),
        publishedAt: null,
        ageDays,
        viewsPerDay: ageDays && ageDays > 0 ? Math.round(views / ageDays) : views,
        durationText,
        durationSeconds: durSec,
        isShort: isShortList || (durSec > 0 && durSec <= 60),
        thumbnailUrl: thumbSrc,
        outlierScore: 1,
        hasTitleHashtag: /#\S+/.test(title),
        titleLength: title.length,
      });
      continue;
    }

    // 2. Modern YouTube shortsLockupViewModel
    if (content.shortsLockupViewModel) {
      const sv = content.shortsLockupViewModel;
      const videoId = String(
        sv.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || ""
      ).trim();
      if (!videoId) continue;

      const a11y = String(sv.accessibilityText || "");
      const viewsMatch = a11y.match(/([\d.,]+\s*(?:[KMB]|thousand|million)?)\s+views?/i);
      const views = viewsMatch ? parseCompactNumber(viewsMatch[1]) : 0;
      const title =
        String(sv.overlayMetadata?.primaryText?.content || "").trim() ||
        a11y.replace(/,\s*[\d.,]+\s*(?:[KMB]|thousand|million)?\s+views?.*$/i, "").trim();

      out.push({
        videoId,
        title,
        views,
        viewsText: viewsMatch ? viewsMatch[1] : `${views}`,
        publishedText: "Short",
        publishedAt: null,
        ageDays: null,
        viewsPerDay: views,
        durationText: "Short",
        durationSeconds: 45,
        isShort: true,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        outlierScore: 1,
        hasTitleHashtag: /#\S+/.test(title),
        titleLength: title.length,
      });
      continue;
    }

    // 3. Classic YouTube videoRenderer
    if (content.videoRenderer) {
      const vr = content.videoRenderer;
      const videoId = String(vr.videoId || "").trim();
      if (!videoId) continue;

      const title = String(
        vr.title?.runs?.[0]?.text || vr.title?.simpleText || ""
      ).trim();
      const viewsText = String(vr.viewCountText?.simpleText || "0");
      const views = parseCompactNumber(viewsText);
      const publishedText = String(vr.publishedTimeText?.simpleText || "");
      const durationText = String(vr.lengthText?.simpleText || "");
      const durSec = parseDurationToSeconds(durationText);
      const ageDays = parseRelativeAgeDays(publishedText);

      out.push({
        videoId,
        title,
        views,
        viewsText,
        publishedText,
        publishedAt: null,
        ageDays,
        viewsPerDay: ageDays && ageDays > 0 ? Math.round(views / ageDays) : views,
        durationText,
        durationSeconds: durSec,
        isShort: isShortList || (durSec > 0 && durSec <= 60),
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        outlierScore: 1,
        hasTitleHashtag: /#\S+/.test(title),
        titleLength: title.length,
      });
    }
  }
  return out;
}

function calcMedian(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

export async function analyzeYouTubeChannel(
  channelInput: string
): Promise<ChannelAuditReport> {
  const baseUrl = normalizeChannelBaseUrl(channelInput);

  const [videosRes, shortsRes, playlistsRes] = await Promise.allSettled([
    fetch(`${baseUrl}/videos`, { headers: YT_HEADERS }),
    fetch(`${baseUrl}/shorts`, { headers: YT_HEADERS }),
    fetch(`${baseUrl}/playlists`, { headers: YT_HEADERS }),
  ]);

  if (videosRes.status !== "fulfilled" || !videosRes.value.ok) {
    throw new Error(
      `មិនអាចទាញទិន្នន័យឆានែល YouTube បានទេ (${baseUrl}) — សូមពិនិត្យ Link ឬ Channel ID ម្ដងទៀត!`
    );
  }

  const videosHtml = await videosRes.value.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = extractYtInitialData(videosHtml);
  if (!data) {
    throw new Error("មិនអាចអានទិន្នន័យឆានែលពី YouTube បានទេ។");
  }

  const meta = data.metadata?.channelMetadataRenderer || {};
  const channelId =
    String(meta.externalId || "").trim() ||
    (baseUrl.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/)?.[1] || "");
  const title = String(meta.title || "YouTube Channel").trim();
  const description = String(meta.description || "").trim();
  const avatarUrl = String(meta.avatar?.thumbnails?.[0]?.url || "");

  const headerVm = data.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || {};
  const hasBanner = Boolean(
    headerVm.banner || data.header?.c4TabbedHeaderRenderer?.banner
  );

  let handle = "";
  let subscriberText = "0 subscribers";
  let videoCount = 0;

  const metaRows = headerVm.metadata?.contentMetadataViewModel?.metadataRows || [];
  for (const row of metaRows) {
    for (const part of row.metadataParts || []) {
      const txt = String(part?.text?.content || "").trim();
      if (txt.startsWith("@")) handle = txt;
      else if (/subscriber/i.test(txt)) subscriberText = txt;
      else if (/video/i.test(txt)) videoCount = parseCompactNumber(txt);
    }
  }
  const subscriberCount = parseCompactNumber(subscriberText);

  // Extract long-form videos
  const vTabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const selectedVTab = vTabs.find((t: any) => t.tabRenderer?.selected);
  const vGridItems =
    selectedVTab?.tabRenderer?.content?.richGridRenderer?.contents || [];
  const longVideos = parseGridItemsToVideos(vGridItems, false);

  // Extract Shorts
  let shortVideos: ScrapedYouTubeVideo[] = [];
  if (shortsRes.status === "fulfilled" && shortsRes.value.ok) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sData: any = extractYtInitialData(await shortsRes.value.text());
    const sTabs = sData?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sSelected = sTabs.find((t: any) => t.tabRenderer?.selected);
    const sGrid =
      sSelected?.tabRenderer?.content?.richGridRenderer?.contents || [];
    shortVideos = parseGridItemsToVideos(sGrid, true);
  }

  // Count playlists
  let playlistCount = 0;
  if (playlistsRes.status === "fulfilled" && playlistsRes.value.ok) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pData: any = extractYtInitialData(await playlistsRes.value.text());
    const pTabs = pData?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pSelected = pTabs.find((t: any) => t.tabRenderer?.selected);
    const pItems =
      pSelected?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
        ?.itemSectionRenderer?.contents?.[0]?.gridRenderer?.items || [];
    const pRich =
      pSelected?.tabRenderer?.content?.richGridRenderer?.contents || [];
    playlistCount = Math.max(pItems.length, pRich.length);
  }

  // Merge videos + shorts (dedupe by videoId) and enrich with exact RSS ISO dates
  const rssMap = await fetchRssTimestamps(channelId);
  const videoMap = new Map<string, ScrapedYouTubeVideo>();
  for (const v of [...longVideos, ...shortVideos]) {
    if (!videoMap.has(v.videoId)) {
      const iso = rssMap.get(v.videoId) || null;
      let ageDays = v.ageDays;
      if (iso) {
        const diffDays = (Date.now() - new Date(iso).getTime()) / (1000 * 60 * 60 * 24);
        if (!isNaN(diffDays) && diffDays >= 0) {
          ageDays = Math.max(0.05, Number(diffDays.toFixed(2)));
        }
      }
      videoMap.set(v.videoId, {
        ...v,
        channelId,
        channelTitle: title,
        publishedAt: iso,
        ageDays,
        viewsPerDay: ageDays && ageDays > 0 ? Math.round(v.views / ageDays) : v.views,
      });
    }
  }

  const allVideos = Array.from(videoMap.values());
  const effectiveVideoCount = Math.max(videoCount, allVideos.length);
  const medianViews = calcMedian(allVideos.map((v) => v.views));
  const avgViews =
    allVideos.length > 0
      ? Math.round(allVideos.reduce((s, v) => s + v.views, 0) / allVideos.length)
      : 0;
  const timedVideos = allVideos.filter((v) => v.durationSeconds > 0);
  const avgDurationSeconds =
    timedVideos.length > 0
      ? Math.round(
          timedVideos.reduce((s, v) => s + v.durationSeconds, 0) / timedVideos.length
        )
      : 0;

  // Compute Outlier Scores per video (Views / Channel Median)
  const baseline = Math.max(medianViews, 10);
  for (const v of allVideos) {
    v.outlierScore = Number((v.views / baseline).toFixed(2));
  }

  // Activity metrics
  const ages = allVideos
    .map((v) => v.ageDays)
    .filter((a): a is number => typeof a === "number" && a >= 0);
  const daysSinceLastUpload = ages.length > 0 ? Math.round(Math.min(...ages)) : null;
  const uploadsLast30Days = ages.filter((a) => a <= 30).length;

  // Real Channel Health Audit Checks (0-100 Score)
  const checks: ChannelAuditCheckItem[] = [];
  let score = 100;

  if (hasBanner) {
    checks.push({
      id: "banner",
      label: "រូបភាព Banner ឆានែល",
      status: "pass",
      detail: "ឆានែលមានរូបភាព Banner រួចរាល់ មើលទៅមានទំនុកចិត្ត។",
      impact: "medium",
    });
  } else {
    score -= 12;
    checks.push({
      id: "banner",
      label: "ខ្វះរូបភាព Banner ឆានែល",
      status: "fail",
      detail: "ឆានែលមិនទាន់មាន Banner ទេ! គួរដាក់ Banner បង្ហាញប្រធានបទឆានែល និងម៉ោងផុសប្រចាំថ្ងៃ ដើម្បីឱ្យអ្នកមើលថ្មីចុច Subscribe។",
      impact: "medium",
    });
  }

  if (description.length >= 40) {
    checks.push({
      id: "about",
      label: "ពិពណ៌នា About & ពាក្យគន្លឹះឆានែល",
      status: "pass",
      detail: `មានការពិពណ៌នាឆានែល (${description.length} តួអក្សរ) ជួយ YouTube Algorithm ស្គាល់ប្រធានបទឆានែល។`,
      impact: "high",
    });
  } else {
    score -= 15;
    checks.push({
      id: "about",
      label: "ខ្វះការពិពណ៌នា About ឆានែល",
      status: "fail",
      detail: "ប្រអប់ About ឆានែលកំពុងទទេ! សូមសរសេរ ២–៣ ប្រយោគដាក់ពាក្យគន្លឹះប្រចាំប្រធានបទក្នុង YouTube Studio ➔ Customization ➔ Description។",
      impact: "high",
    });
  }

  if (playlistCount > 0) {
    checks.push({
      id: "playlists",
      label: `Playlist តភ្ជាប់វីដេអូ (${playlistCount})`,
      status: "pass",
      detail: "ឆានែលមាន Playlist ជួយឱ្យអ្នកមើលស្ដាប់បន្តពីវីដេអូមួយទៅវីដេអូមួយ (បង្កើន Session Time)។",
      impact: "high",
    });
  } else {
    score -= 15;
    checks.push({
      id: "playlists",
      label: "មិនទាន់មាន Playlist (បាត់ Session Time)",
      status: "fail",
      detail: "គួរបង្កើត Playlist ២–៣ តាមប្រធានបទ រួចបើកមុខងារ Auto-Playlist ក្នុងផ្ទាំងទី ៤ ដើម្បីឱ្យ YouTube លេងវីដេអូបន្ទាប់ក្នុងឆានែលយើងស្វ័យប្រវត្តិ!",
      impact: "high",
    });
  }

  const hashtagTitleVideos = allVideos.filter((v) => v.hasTitleHashtag);
  const hashtagRatio =
    allVideos.length > 0 ? hashtagTitleVideos.length / allVideos.length : 0;
  if (hashtagRatio > 0.35 && allVideos.length > 0) {
    score -= 18;
    checks.push({
      id: "title_hashtags",
      label: `ចំណងជើងជាប់ #Hashtag បែប TikTok (${hashtagTitleVideos.length}/${allVideos.length})`,
      status: "warn",
      detail: "វីដេអូភាគច្រើនដាក់ #hashtag លើចំណងជើង! គួរប្រើប៊ូតុង 1-Click YouTube SEO Rewriter ក្នុងផ្ទាំងទី ៣ ដើម្បីសម្អាតចំណងជើង និងទម្លាក់ Hashtag ទៅបាត Description វិញ។",
      impact: "high",
    });
  } else {
    checks.push({
      id: "title_hashtags",
      label: "ទម្រង់ចំណងជើងស្ដង់ដារ YouTube",
      status: "pass",
      detail: "ចំណងជើងភាគច្រើនស្អាត មិនសូវជាប់ #hashtag រញ៉េរញ៉ៃលើ Title ទេ។",
      impact: "high",
    });
  }

  if (uploadsLast30Days >= 8) {
    checks.push({
      id: "consistency",
      label: `ភាពទៀងទាត់នៃការផុស (${uploadsLast30Days} វីដេអូ / ៣០ ថ្ងៃ)`,
      status: "pass",
      detail: "ល្អណាស់! ឆានែលមានសកម្មភាពផុសទៀងទាត់ ជួយរក្សាសន្ទុះ YouTube Algorithm។",
      impact: "high",
    });
  } else {
    score -= uploadsLast30Days === 0 ? 20 : 10;
    checks.push({
      id: "consistency",
      label: `ការផុសមិនទាន់ញឹកញាប់ (${uploadsLast30Days} វីដេអូ / ៣០ ថ្ងៃ)`,
      status: uploadsLast30Days === 0 ? "fail" : "warn",
      detail: "គួរប្រើ Smart Auto-Schedule កំណត់ផុសយ៉ាងតិច ៣–៧ វីដេអូ/សប្ដាហ៍ នៅម៉ោងមាសប្រចាំ Niche ដើម្បីដាស់ Algorithm ឱ្យ Suggest ជាប្រចាំ។",
      impact: "high",
    });
  }

  const shortTitleCount = allVideos.filter((v) => v.titleLength < 18).length;
  if (allVideos.length > 0 && shortTitleCount / allVideos.length > 0.4) {
    score -= 10;
    checks.push({
      id: "title_length",
      label: `ចំណងជើងខ្លីពេក (${shortTitleCount} វីដេអូ < 18 តួអក្សរ)`,
      status: "warn",
      detail: "ចំណងជើងខ្លីពេកមិនមានពាក្យគន្លឹះគ្រប់គ្រាន់ឱ្យ YouTube ដឹងថាត្រូវ Suggest ទៅអ្នកណាទេ។ ប្រវែងល្អបំផុតគឺ ៤៥–៧០ តួអក្សរ។",
      impact: "medium",
    });
  }

  const healthScore = Math.max(10, Math.min(100, score));

  // 48-Hour+ Low-View Refresh Alerts (videos published 1–14 days ago with < 50% of channel median)
  const lowViewRefreshAlerts = allVideos
    .filter(
      (v) =>
        typeof v.ageDays === "number" &&
        v.ageDays >= 1.5 &&
        v.ageDays <= 14 &&
        medianViews >= 30 &&
        v.views < medianViews * 0.55
    )
    .sort((a, b) => a.views - b.views)
    .slice(0, 6);

  const topVideos = [...allVideos]
    .sort((a, b) => b.views - a.views)
    .slice(0, 8);

  return {
    channelId,
    title,
    handle,
    avatarUrl,
    subscriberCount,
    subscriberText,
    videoCount: effectiveVideoCount,
    hasBanner,
    hasDescription: description.length >= 40,
    description,
    playlistCount,
    healthScore,
    medianViews,
    avgViews,
    avgDurationSeconds,
    uploadsLast30Days,
    daysSinceLastUpload,
    checks,
    lowViewRefreshAlerts,
    topVideos,
    videos: allVideos,
    auditedAt: new Date().toISOString(),
  };
}

export async function discoverCompetitorChannelsByKeyword(
  query: string,
  excludeChannelId?: string
): Promise<TrackedCompetitor[]> {
  const cleanQuery = (query || "").trim();
  if (!cleanQuery) return [];

  const res = await fetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`,
    { headers: YT_HEADERS }
  );
  if (!res.ok) return [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = extractYtInitialData(await res.text());
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents
      ?.sectionListRenderer?.contents || [];

  const foundMap = new Map<string, TrackedCompetitor & { topViews: number }>();

  for (const sec of sections) {
    const items = sec?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const vr = item?.videoRenderer;
      if (!vr) continue;
      const run = vr.ownerText?.runs?.[0];
      const chId = String(run?.navigationEndpoint?.browseEndpoint?.browseId || "").trim();
      const chTitle = String(run?.text || "").trim();
      if (!chId || !chTitle || chId === excludeChannelId) continue;

      const views = parseCompactNumber(String(vr.viewCountText?.simpleText || "0"));
      const canonical = String(
        run?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || ""
      );
      const handle = canonical.startsWith("/@") ? canonical.slice(1) : "";
      const avatarUrl = String(
        vr.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer
          ?.thumbnail?.thumbnails?.[0]?.url || ""
      );

      const prev = foundMap.get(chId);
      if (!prev || views > prev.topViews) {
        foundMap.set(chId, {
          channelId: chId,
          title: chTitle,
          handle,
          avatarUrl,
          subscriberText: views > 0 ? `Top Video: ${views.toLocaleString()} views` : "",
          addedAt: new Date().toISOString(),
          topViews: views,
        });
      }
    }
  }

  return Array.from(foundMap.values())
    .sort((a, b) => b.topViews - a.topViews)
    .slice(0, 8)
    .map(({ topViews: _unused, ...rest }) => {
      void _unused;
      return rest;
    });
}

export async function scanCompetitorsAndGapAnalysis(
  ownAudit: ChannelAuditReport | null,
  competitors: TrackedCompetitor[]
): Promise<CompetitorScanSummary> {
  const settled = await Promise.allSettled(
    competitors.slice(0, 6).map((c) => analyzeYouTubeChannel(c.channelId))
  );

  const reports: ChannelAuditReport[] = [];
  for (const s of settled) {
    if (s.status === "fulfilled") reports.push(s.value);
  }

  const allCompVideos: ScrapedYouTubeVideo[] = [];
  for (const rep of reports) {
    allCompVideos.push(...rep.videos);
  }

  const topOutliers = allCompVideos
    .filter((v) => v.views >= 100)
    .sort((a, b) => b.outlierScore - a.outlierScore || b.views - a.views)
    .slice(0, 15);

  // Extract winning keywords from top outlier titles (Khmer & English words >= 3 chars)
  const keywordStats = new Map<string, { count: number; totalOutlier: number }>();
  const stopWords = new Set([
    "the",
    "and",
    "for",
    "with",
    "this",
    "that",
    "from",
    "video",
    "shorts",
    "youtube",
    "2025",
    "2026",
  ]);
  for (const v of topOutliers) {
    const tokens = v.title
      .replace(/[#|()[\]!?.,៖។""'']+/g, " ")
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 3 && !stopWords.has(t.toLowerCase()));
    const seenInVid = new Set<string>();
    for (const tok of tokens) {
      if (seenInVid.has(tok)) continue;
      seenInVid.add(tok);
      const cur = keywordStats.get(tok) || { count: 0, totalOutlier: 0 };
      cur.count += 1;
      cur.totalOutlier += v.outlierScore;
      keywordStats.set(tok, cur);
    }
  }

  const winningKeywords = Array.from(keywordStats.entries())
    .map(([word, st]) => ({
      word,
      count: st.count,
      avgOutlier: Number((st.totalOutlier / st.count).toFixed(1)),
    }))
    .sort((a, b) => b.count - a.count || b.avgOutlier - a.avgOutlier)
    .slice(0, 12);

  // Sweet-spot duration bucket among winning videos
  const outlierDurs = topOutliers
    .map((v) => v.durationSeconds)
    .filter((s) => s > 0);
  const medianOutlierDur = calcMedian(outlierDurs);
  const sweetSpotDurationLabel =
    medianOutlierDur === 0
      ? "មិនទាន់មានទិន្នន័យ"
      : medianOutlierDur <= 60
        ? "Shorts (≤ 60 វិនាទី)"
        : medianOutlierDur <= 300
          ? "ខ្លីល្មម (1 – 5 នាទី)"
          : medianOutlierDur <= 900
            ? `មធ្យម (${Math.round(medianOutlierDur / 60)} នាទី — ល្អបំផុតសម្រាប់ Retention!)`
            : `វែង (${Math.round(medianOutlierDur / 60)} នាទី — ស៊ី Watch Time ខ្ពស់!)`;

  const avgCompetitorMedianViews =
    reports.length > 0
      ? Math.round(
          reports.reduce((s, r) => s + r.medianViews, 0) / reports.length
        )
      : 0;
  const avgCompetitorUploadsPerMonth =
    reports.length > 0
      ? Math.round(
          reports.reduce((s, r) => s + r.uploadsLast30Days, 0) / reports.length
        )
      : 0;

  const gapRecommendations: string[] = [];
  if (ownAudit && reports.length > 0) {
    if (ownAudit.uploadsLast30Days < avgCompetitorUploadsPerMonth) {
      gapRecommendations.push(
        `📅 ភាពញឹកញាប់នៃការផុស៖ គូប្រជែងផុសមធ្យម ${avgCompetitorUploadsPerMonth} វីដេអូ/ខែ ឯឆានែលបងផុស ${ownAudit.uploadsLast30Days} វីដេអូ/ខែ — គួរបង្កើនកាលវិភាគ Auto-Schedule ឱ្យដល់ឬលើសគូប្រជែង!`
      );
    }
    if (!ownAudit.hasBanner || !ownAudit.hasDescription || ownAudit.playlistCount === 0) {
      gapRecommendations.push(
        `🏗️ គ្រឹះឆានែល៖ ឆានែលបងនៅខ្វះ ${[
          !ownAudit.hasBanner ? "Banner" : "",
          !ownAudit.hasDescription ? "About Description" : "",
          ownAudit.playlistCount === 0 ? "Playlist" : "",
        ]
          .filter(Boolean)
          .join(", ")} — សូមបំពេញភ្លាមដើម្បីបង្កើនទំនុកចិត្ត និង Session Time។`
      );
    }
    if (medianOutlierDur > 0 && ownAudit.avgDurationSeconds > 0) {
      const ownMin = Math.round(ownAudit.avgDurationSeconds / 60);
      const compMin = Math.round(medianOutlierDur / 60);
      if (Math.abs(ownMin - compMin) >= 4) {
        gapRecommendations.push(
          `⏱️ រយៈពេលវីដេអូ៖ វីដេអូផ្ទុះរបស់គូប្រជែងមានរយៈពេលមធ្យម ~${compMin} នាទី (ឆានែលបង ~${ownMin} នាទី) — គួរសាកល្បងកាត់វីដេអូឱ្យកៀក ~${compMin} នាទី!`
        );
      }
    }
  }
  if (topOutliers[0]) {
    gapRecommendations.push(
      `🔥 ប្រធានបទកំពុងផ្ទុះខ្លាំងបំផុត (${topOutliers[0].outlierScore}x)៖ "${topOutliers[0].title}" (${topOutliers[0].views.toLocaleString()} views) — គួរយកគំនិតសាច់រឿង និងរចនា Thumbnail ប្រភេទនេះមកធ្វើលើឆានែលយើង!`
    );
  }

  return {
    competitors: reports,
    topOutliers,
    winningKeywords,
    sweetSpotDurationLabel,
    avgCompetitorMedianViews,
    avgCompetitorUploadsPerMonth,
    gapRecommendations,
    scannedAt: new Date().toISOString(),
  };
}

export function generateYouTubeSeoPackage(
  rawTitle: string,
  channelName = "",
  nicheOverride?: ChannelNicheId
): SeoRewritePackage {
  const niche = nicheOverride || inferNicheFromChannelName(channelName);
  const warnings: string[] = [];

  if (/#\S+/.test(rawTitle)) {
    warnings.push(
      "ចំណងជើងដើមមានជាប់ #hashtag បែប TikTok — បានសម្អាតចេញពីចំណងជើង និងទម្លាក់ទៅបាត Description វិញហើយ!"
    );
  }
  if (rawTitle.length > 85) {
    warnings.push(
      "ចំណងជើងដើមវែងពេក (ងាយដាច់កន្ទុយលើទូរស័ព្ទ) — បានបង្រួមឱ្យស្ថិតក្នុងចន្លោះ ៥០–៧០ តួអក្សរ!"
    );
  }

  const cleanedTopic = (rawTitle || "")
    .replace(/#[^\s#]+/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(clip|tiktok|final|dharma_16x9|video)[\s_-]*\d+/gi, " ")
    .replace(/[!]{2,}/g, "!")
    .replace(/\s+/g, " ")
    .trim();

  const core =
    cleanedTopic ||
    (niche === "dhamma"
      ? "ធម៌អប់រំចិត្តឱ្យស្ងប់សុខ"
      : niche === "news"
        ? "វិភាគព័ត៌មានសំខាន់ប្រចាំថ្ងៃ"
        : "វីដេអូពិសេសថ្ងៃនេះ");

  const brandSuffix =
    niche === "dhamma"
      ? channelName.includes("ពិសី")
        ? "ព្រះភិក្ខុអគ្គធម្មោ ពិសី"
        : "ធម្មទេសនាខ្មែរ"
      : niche === "news"
        ? channelName.replace(/\bfans?\b/gi, "").trim() || "ព័ត៌មានខ្មែរ"
        : channelName || "YouTube Cambodia";

  const shortCore = core.slice(0, 46).trim();

  const titleOptions =
    niche === "dhamma"
      ? [
          {
            style: "🔥 ចំណងជើងចាក់ដោត + Authority (ណែនាំ)",
            title: `${shortCore}! | ធម្មទេសនា ${brandSuffix}`.slice(0, 95),
            reason: "ស្អាតគ្មាន #hashtag លាយឡំ បង្ហាញឈ្មោះគ្រូទេសនាច្បាស់ បង្កើន CTR លើទូរស័ព្ទ",
          },
          {
            style: "❓ សំណួរទាក់ទាញចិត្ត (Curiosity Gap)",
            title: `ស្ដាប់ហើយភ្ញាក់ខ្លួនភ្លាម! ${shortCore} | ${brandSuffix}`.slice(0, 95),
            reason: "ជំរុញឱ្យអ្នកមើលចង់ចុចចូលស្ដាប់ ៣០ វិនាទីដំបូង",
          },
          {
            style: "🙏 ស្ងប់ចិត្ត & អប់រំជីវិត",
            title: `${shortCore} — ធម៌អប់រំចិត្ត (${brandSuffix})`.slice(0, 95),
            reason: "ត្រូវពាក្យគន្លឹះស្វែងរកលើ YouTube Search របស់អ្នកស្ដាប់ធម៌",
          },
        ]
      : niche === "news"
        ? [
            {
              style: "🔥 ព័ត៌មានក្ដៅ + វិភាគច្បាស់ (ណែនាំ)",
              title: `${shortCore}! | វិភាគស៊ីជម្រៅ ${brandSuffix}`.slice(0, 95),
              reason: "ច្បាស់លាស់ ទាក់ទាញអ្នកតាមដានព័ត៌មានប្រចាំថ្ងៃ",
            },
            {
              style: "❓ សំណួរចង់ដឹងការពិត",
              title: `រឿងពិតនៅពីក្រោយ៖ ${shortCore}? | ${brandSuffix}`.slice(0, 95),
              reason: "បង្កើត Curiosity Gap ជួយឱ្យ CTR កើនខ្ពស់",
            },
            {
              style: "📰 សង្ខេបរហ័ស",
              title: `ថ្មីៗ! ${shortCore} — ការវិភាគចុងក្រោយ`.slice(0, 95),
              reason: "ត្រូវចិត្តអ្នកស្វែងរកព័ត៌មានថ្មីៗប្រចាំថ្ងៃ",
            },
          ]
        : [
            {
              style: "🔥 High-CTR Hook (ណែនាំ)",
              title: `${shortCore}! — រឿងដែលអ្នកត្រូវដឹង`.slice(0, 95),
              reason: "ប្រវែងល្អ ៥០–៧០ តួអក្សរ មិនដាច់អក្សរលើទូរស័ព្ទ",
            },
            {
              style: "❓ Curiosity Question",
              title: `ហេតុអ្វីបានជា ${shortCore}? (មើលឱ្យចប់!)`.slice(0, 95),
              reason: "ជំរុញការចុចមើល និងរក្សា Retention",
            },
            {
              style: "⚡ ខ្លីច្បាស់សម្រាប់ Shorts/Clips",
              title: `${shortCore} | ${brandSuffix}`.slice(0, 95),
              reason: "ងាយអានលឿនលើ Mobile Feed",
            },
          ];

  const tags =
    niche === "dhamma"
      ? [
          "ព្រះធម៌ទេសនា",
          "ធម្មទេសនាខ្មែរ",
          "ព្រះភិក្ខុអគ្គធម្មោ ពិសី",
          "ភិក្ខុពិសី",
          "ធម៌អប់រំចិត្ត",
          "ធម៌កាត់ទុក្ខ",
          "ស្ដាប់ធម៌មុនគេង",
          "ធម៌ខ្មែរថ្មីៗ",
          "khmer dhamma",
          "bhikkhu pisey",
          core.slice(0, 30),
        ]
      : niche === "news"
        ? [
            "ព័ត៌មានខ្មែរថ្មីៗ",
            "វិភាគព័ត៌មាន",
            brandSuffix,
            "ព័ត៌មានកម្ពុជា",
            "នយោបាយខ្មែរ",
            "khmer news today",
            "cambodia news",
            core.slice(0, 30),
          ]
        : [
            brandSuffix,
            "khmer video",
            "cambodia",
            "trending khmer",
            core.slice(0, 30),
          ];

  const hashtags =
    niche === "dhamma"
      ? "#ធម្មទេសនា #ព្រះធម៌ #ភិក្ខុពិសី #ធម៌អប់រំចិត្ត"
      : niche === "news"
        ? "#ព័ត៌មានខ្មែរ #វិភាគព័ត៌មាន #CambodiaNews"
        : "#YouTubeCambodia #KhmerVideo #TrendingKhmer";

  const description = `${titleOptions[0].title}
សូមស្វាគមន៍មកកាន់ឆានែល ${channelName || brandSuffix}! ក្នុងវីដេអូនេះយើងនឹងស្ដាប់ និងស្វែងយល់អំពី៖ ${core}។

⏱️ មាតិកាសង្ខេប (Chapters)៖
00:00 ចាប់ផ្ដើមសាច់រឿងសំខាន់ (Hook)
01:30 ខ្លឹមសារស្នូល និងការបកស្រាយ
04:30 គតិអប់រំ និងការយកទៅអនុវត្តក្នុងជីវិត

🔔 កុំភ្លេចចុច Subscribe និងរូបកណ្ដឹង ដើម្បីទទួលបានវីដេអូថ្មីៗជារៀងរាល់ថ្ងៃ!
💬 មានមតិយោបល់ ឬចង់ស្ដាប់ប្រធានបទអ្វីបន្ទាប់ សូម Comment ខាងក្រោមណា។

${hashtags}`;

  const pinnedComments = [
    getDefaultPinnedCommentForNiche(niche),
    niche === "dhamma"
      ? `🙏 តើបងប្អូនចូលចិត្តចំណុចណាជាងគេក្នុងធម្មទេសនា "${shortCore}" នេះ? សូមជួយសរសេរ «សាធុ» ខាងក្រោមដើម្បីជាកម្លាំងចិត្តផ្សព្វផ្សាយព្រះធម៌បន្តទៀត!`
      : `💬 បងប្អូនគិតយ៉ាងណាដែរចំពោះ "${shortCore}"? សូម Comment ខាងក្រោមដើម្បីជជែកគ្នា!`,
  ];

  return {
    cleanedTopic: core,
    titleOptions,
    description,
    tags: Array.from(new Set(tags.filter(Boolean))),
    pinnedComments,
    warnings,
  };
}
